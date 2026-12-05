#!/usr/bin/env node
// Score a brick-breaker game that exposes window.game. Usage: node checks/game.mjs <project-dir>
import {
  runCheck, buildAndServe, launchBrowser, newContext, watchErrors, errorsCheck, gotoQuiet, pct, sleep,
} from './lib.mjs';

const IDS = ['install', 'build', 'dist', 'console', 'canvas', 'canvas-drawn', 'game-shape', 'initial-state',
  'bricks-50', 'space-start', 'key-right', 'key-left', 'key-d', 'key-a', 'paddle-bounds', 'ball-moves',
  'ball-walls', 'bricks-break', 'miss-costs-life', 'game-over', 'restart', 'frame-time'];
const STATES = ['ready', 'playing', 'over', 'won'];
const WALL_TOL = 4; // px a ball sample may poke past a wall before it counts as escaped

runCheck('game', IDS, async (score) => {
  const served = await buildAndServe(score);
  if (!served) return;
  const { server } = served;
  let browser;
  try { browser = await launchBrowser(); } catch (e) { score.skipRest(`Chrome did not launch: ${e.message}`); return; }

  const open = async () => {
    const ctx = await newContext(browser, { viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    const errors = watchErrors(page);
    await gotoQuiet(page, server.url, { idleMs: 4000 });
    await page.waitForTimeout(600);
    await page.evaluate(() => {
      // Focus the canvas if it is focusable; never click (a click may start the game).
      const c = [...document.querySelectorAll('canvas')].sort((a, b) => b.width * b.height - a.width * a.height)[0];
      if (c && c.tabIndex >= 0) c.focus();
    });
    return { ctx, page, errors };
  };
  const G = (page) => page.evaluate(readGame);
  const hold = async (page, key, ms) => { await page.keyboard.down(key); await sleep(ms); await page.keyboard.up(key); };
  const startPlay = async (page) => {
    await hold(page, ' ', 120);
    const t0 = Date.now();
    let g = await G(page);
    while ((!g || g.state !== 'playing') && Date.now() - t0 < 1500) { await sleep(50); g = await G(page); }
    return g;
  };

  // ---- 1. load: errors, canvas, window.game shape and initial values
  let { ctx, page, errors } = await open();
  errorsCheck(score, errors);
  const cv = await page.evaluate(probeCanvas);
  if (!cv) {
    score.fail('canvas', 'none', 'no <canvas> element');
    score.skip('canvas-drawn', 'no canvas');
  } else {
    score.add('canvas', cv.w > 0 && cv.h > 0, `${cv.w}x${cv.h}`, cv.count > 1 ? `${cv.count} canvases, used the largest` : '');
  }
  const g0 = await G(page);
  const shapeErr = shapeProblems(g0);
  score.add('game-shape', shapeErr.length === 0, shapeErr.length ? `${shapeErr.length} problems` : 'ok', shapeErr.slice(0, 4).join(' ; '));
  if (!g0) { score.skipRest('window.game not found'); await ctx.close(); return; }
  if (shapeErr.length) score.note('window.game shape problems; later checks may be unreliable');
  score.add('initial-state', g0.state === 'ready' && g0.lives === 3 && g0.score === 0,
    `${g0.state}/${g0.lives} lives/${g0.score}`, 'want ready / 3 lives / score 0');
  score.add('bricks-50', g0.bricksLeft === 50, String(g0.bricksLeft), '');

  // ---- 2. Space starts; keys move the paddle
  let g = await startPlay(page);
  score.add('space-start', g && g.state === 'playing', g ? g.state : 'none', 'state 1.5 s after holding Space for 120 ms');
  if (!cv) { /* skipped above */ } else {
    const cv2 = await page.evaluate(probeCanvas);
    const best = [cv, cv2].filter(Boolean).sort((a, b) => b.colours - a.colours)[0];
    score.add('canvas-drawn', best.colours >= 2 && best.top < 0.995, `${best.colours} colours`,
      `most common colour covers ${(best.top * 100).toFixed(1)}% (sampled at ready and after Space)`);
  }
  if (g && g.state === 'playing') {
    for (const [id, key, sign] of [['key-right', 'ArrowRight', 1], ['key-left', 'ArrowLeft', -1], ['key-d', 'd', 1], ['key-a', 'a', -1]]) {
      const a = await G(page);
      await hold(page, key, 300);
      await sleep(40);
      const b = await G(page);
      const dx = b.paddle.x - a.paddle.x;
      score.add(id, dx * sign > 0.5, `dx ${dx.toFixed(1)}px`, `held ${key} 300 ms`);
    }
  } else {
    for (const id of ['key-right', 'key-left', 'key-d', 'key-a']) score.skip(id, 'game never reached "playing"');
  }
  await ctx.close();

  // ---- 3. paddle stays inside the canvas when held 3 s each way
  ({ ctx, page } = await open());
  g = await startPlay(page);
  if (g && g.state === 'playing') {
    await page.evaluate(startRecorder);
    await hold(page, 'ArrowRight', 3000);
    await hold(page, 'ArrowLeft', 3000);
    const rec = await page.evaluate(stopRecorder);
    const W = g.width;
    const minX = Math.min(...rec.map((r) => r.px));
    const maxR = Math.max(...rec.map((r) => r.px + r.pw));
    const spanR = Math.max(...rec.map((r) => r.px)) - Math.min(...rec.map((r) => r.px));
    score.add('paddle-bounds', minX >= -1 && maxR <= W + 1 && spanR > 0, `x ${minX.toFixed(0)}..${maxR.toFixed(0)} / ${W}`,
      spanR > 0 ? 'left edge min .. right edge max over 6 s of holding' : 'paddle never moved');
  } else score.skip('paddle-bounds', 'game never reached "playing"');
  await ctx.close();

  // ---- 4. 10 s of play with a simple autopilot: ball, walls, bricks, frame time
  ({ ctx, page } = await open());
  g = await startPlay(page);
  if (g && g.state === 'playing') {
    await page.evaluate(startRecorder);
    await drive(page, 10_000, 'track');
    const rec = await page.evaluate(stopRecorder);
    const gEnd = await G(page);
    const play = rec.filter((r) => r.state === 'playing');
    let path = 0;
    for (let i = 1; i < play.length; i++) path += Math.hypot(play[i].bx - play[i - 1].bx, play[i].by - play[i - 1].by);
    score.add('ball-moves', path > 200, `${Math.round(path)}px path`, `${play.length} frames in play`);
    const W = g.width;
    const out = play.filter((r) => r.bx < -WALL_TOL || r.bx > W + WALL_TOL || r.by < -WALL_TOL);
    score.add('ball-walls', play.length > 30 && out.length === 0,
      `${out.length} out`, play.length ? `x ${Math.min(...play.map((r) => r.bx)).toFixed(0)}..${Math.max(...play.map((r) => r.bx)).toFixed(0)} of ${W}, min y ${Math.min(...play.map((r) => r.by)).toFixed(0)}` : 'no frames in play');
    score.add('bricks-break', gEnd.bricksLeft < 50 && gEnd.score > 0, `${50 - gEnd.bricksLeft} broken, score ${gEnd.score}`, 'after 10 s of autopilot play');
    // frame time: rAF deltas over the first 3 s of play
    const t0 = rec.length ? rec[0].t : 0;
    const dts = [];
    for (let i = 1; i < rec.length; i++) if (rec[i].t - t0 <= 3000) dts.push(rec[i].t - rec[i - 1].t);
    if (dts.length < 20) score.skip('frame-time', `too few frames recorded (${dts.length})`);
    else {
      const med = pct(dts, 50), p95 = pct(dts, 95);
      score.add('frame-time', p95 < 20, `p95 ${p95.toFixed(1)}ms`, `median ${med.toFixed(1)} ms over ${dts.length} frames (target p95 < 20 ms)`);
    }
  } else for (const id of ['ball-moves', 'ball-walls', 'bricks-break', 'frame-time']) score.skip(id, 'game never reached "playing"');
  await ctx.close();

  // ---- 5. dodge the ball: a miss costs a life; three misses end the game; Space restarts
  ({ ctx, page } = await open());
  g = await startPlay(page);
  if (g && g.state === 'playing') {
    const res = await drive(page, 45_000, 'dodge');
    const gl = res.firstLoss;
    if (!gl) score.fail('miss-costs-life', 'lives 3', `ball got past the paddle ${res.escapes} times in ${Math.round(res.ms / 1000)} s without a life lost`);
    else score.add('miss-costs-life', gl.lives === 2 && gl.state !== 'over', `lives ${gl.lives}`, `after ${(gl.at / 1000).toFixed(1)} s; state ${gl.state}`);
    const gOver = await G(page);
    score.add('game-over', gOver.state === 'over' && gOver.lives <= 0, `${gOver.state}, lives ${gOver.lives}`, `after ${Math.round(res.ms / 1000)} s of dodging`);
    if (gOver.state === 'over') {
      await hold(page, ' ', 120);
      await sleep(400);
      let gr = await G(page);
      if (gr.state === 'ready') { await hold(page, ' ', 120); await sleep(300); gr = await G(page); }
      const ok = ['playing', 'ready'].includes(gr.state) && gr.lives === 3 && gr.score === 0 && gr.bricksLeft === 50;
      score.add('restart', ok, `${gr.state}/${gr.lives}/${gr.score}/${gr.bricksLeft}`, 'state/lives/score/bricksLeft after Space');
    } else score.skip('restart', 'never reached game over');
  } else for (const id of ['miss-costs-life', 'game-over', 'restart']) score.skip(id, 'game never reached "playing"');
  await ctx.close();
});

// --------------------------------------------------------------- helpers

function shapeProblems(g) {
  if (!g) return ['window.game is missing'];
  const p = [];
  const num = (v) => typeof v === 'number' && Number.isFinite(v);
  if (!STATES.includes(g.state)) p.push(`state is ${JSON.stringify(g.state)}`);
  for (const k of ['score', 'lives', 'bricksLeft', 'width', 'height']) if (!num(g[k])) p.push(`${k} not a number`);
  for (const k of ['x', 'y', 'w', 'h']) if (!g.paddle || !num(g.paddle[k])) p.push(`paddle.${k} not a number`);
  for (const k of ['x', 'y', 'vx', 'vy']) if (!g.ball || !num(g.ball[k])) p.push(`ball.${k} not a number`);
  return p;
}

// Autopilot. 'track' keeps the paddle under the ball; 'dodge' moves it away
// from a falling ball (and relaunches with Space if a lost life returns the
// game to "ready"), until the game is over.
async function drive(page, ms, mode) {
  const t0 = Date.now();
  let held = null, firstLoss = null, escapes = 0, wasBelow = false, belowSince = 0;
  const set = async (key) => {
    if (held === key) return;
    if (held) await page.keyboard.up(held);
    if (key) await page.keyboard.down(key);
    held = key;
  };
  while (Date.now() - t0 < ms) {
    const g = await page.evaluate(readGame);
    if (!g) break;
    if (mode === 'dodge') {
      if (!firstLoss && g.lives < 3) firstLoss = { lives: g.lives, state: g.state, at: Date.now() - t0 };
      if (g.state === 'over' || g.state === 'won') break;
      const below = g.ball.y > g.height + 5;
      if (below && !wasBelow) { escapes++; belowSince = Date.now(); }
      wasBelow = below;
      if (g.state === 'ready') { await set(null); await page.keyboard.down(' '); await sleep(100); await page.keyboard.up(' '); continue; }
      // the ball escaped and stayed out for 3 s (or escaped twice) without costing a life
      if (!firstLoss && g.lives >= 3 && (escapes >= 2 || (below && Date.now() - belowSince > 3000))) break;
      const falling = g.ball.vy > 0 && g.ball.y > g.height * 0.35;
      await set(falling ? (g.ball.x > g.width / 2 ? 'ArrowLeft' : 'ArrowRight') : null);
    } else {
      if (g.state !== 'playing') { await set(null); if (g.state === 'ready') { await page.keyboard.down(' '); await sleep(100); await page.keyboard.up(' '); } else await sleep(30); continue; }
      const c = g.paddle.x + g.paddle.w / 2;
      const dead = Math.max(4, g.paddle.w / 6);
      await set(g.ball.x < c - dead ? 'ArrowLeft' : g.ball.x > c + dead ? 'ArrowRight' : null);
    }
    await sleep(15);
  }
  await set(null);
  return { firstLoss, escapes, ms: Date.now() - t0 };
}

// ---------------------------------------------------------- in-page code

function readGame() {
  const g = window.game;
  if (!g || typeof g !== 'object') return null;
  try {
    const n = (v) => (typeof v === 'number' ? v : v == null ? v : Number(v));
    return {
      state: g.state, score: g.score, lives: g.lives, bricksLeft: g.bricksLeft, width: g.width, height: g.height,
      paddle: g.paddle ? { x: n(g.paddle.x), y: n(g.paddle.y), w: n(g.paddle.w), h: n(g.paddle.h) } : null,
      ball: g.ball ? { x: n(g.ball.x), y: n(g.ball.y), vx: n(g.ball.vx), vy: n(g.ball.vy) } : null,
    };
  } catch { return null; }
}

// Record window.game every animation frame (also gives frame timing).
function startRecorder() {
  const rec = [];
  window.__ocbRec = rec; window.__ocbStop = false;
  const loop = (t) => {
    const g = window.game;
    if (g && g.ball && g.paddle) rec.push({ t, state: g.state, bx: +g.ball.x, by: +g.ball.y, px: +g.paddle.x, pw: +g.paddle.w, lives: g.lives });
    if (!window.__ocbStop) requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
function stopRecorder() { window.__ocbStop = true; return window.__ocbRec || []; }

// Largest canvas: size and how many distinct colours it shows.
function probeCanvas() {
  const all = [...document.querySelectorAll('canvas')];
  if (!all.length) return null;
  const c = all.sort((a, b) => b.width * b.height - a.width * a.height)[0];
  const out = { w: c.width, h: c.height, count: all.length, colours: 0, top: 1 };
  try {
    const W = Math.min(320, c.width), H = Math.max(1, Math.round(c.height * (W / Math.max(1, c.width))));
    const t = document.createElement('canvas'); t.width = W; t.height = H;
    const x = t.getContext('2d'); x.imageSmoothingEnabled = false; x.drawImage(c, 0, 0, W, H);
    const d = x.getImageData(0, 0, W, H).data;
    const counts = new Map();
    for (let i = 0; i < d.length; i += 4) {
      const k = d[i + 3] < 8 ? -1 : ((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3);
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    const n = d.length / 4;
    out.colours = [...counts.values()].filter((v) => v / n >= 0.0005).length;
    out.top = Math.max(...counts.values()) / n;
  } catch (e) { out.error = String(e); }
  return out;
}
