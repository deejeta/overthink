#!/usr/bin/env node
// Score the "Lumen" animated landing hero. Usage: node checks/animation.mjs <project-dir>
// An init script samples the four hero elements (and later the feature cards)
// on every animation frame from document start, so timings don't depend on
// Playwright round trips.
import {
  runCheck, buildAndServe, launchBrowser, newContext, watchErrors, errorsCheck, sleep,
} from './lib.mjs';

const IDS = ['install', 'build', 'dist', 'console', 'hero-elements', 'lamp-svg', 'entrance-starts', 'no-flash',
  'stagger', 'slide-up', 'entrance-done', 'no-layout-anim', 'cards-hidden', 'cards-reveal',
  'reduced-motion', 'reduced-motion-cards'];
const NAMES = ['headline', 'subtext', 'button', 'lamp'];
const VIEW = { width: 1280, height: 720 };

runCheck('animation', IDS, async (score) => {
  const served = await buildAndServe(score);
  if (!served) return;
  const { server } = served;
  let browser;
  try { browser = await launchBrowser(); } catch (e) { score.skipRest(`Chrome did not launch: ${e.message}`); return; }

  // ------------------------------------------------ normal motion
  const ctx = await newContext(browser, { viewport: VIEW });
  await ctx.addInitScript(sampler);
  const page = await ctx.newPage();
  const errors = watchErrors(page);
  await page.goto(server.url, { waitUntil: 'load', timeout: 30_000 });
  await page.waitForFunction(() => performance.now() > 2600, null, { timeout: 15_000 }).catch(() => {});
  const A = await page.evaluate(() => window.__ocb && window.__ocb.dump());
  if (!A) { score.skipRest('sampler did not run'); return; }

  const found = NAMES.map((n, i) => A.found[i]);
  const missing = NAMES.filter((n, i) => !found[i]);
  score.add('hero-elements', missing.length === 0, `${4 - missing.length}/4`,
    missing.length ? `not found: ${missing.join(', ')} (headline = first h1, subtext = first <p> after it, button = text "Pre-order", lamp = largest svg near the top)` :
      found.map((f, i) => `${NAMES[i]}=${f}`).join(' '));
  const lamp = A.lampInfo;
  if (!lamp) score.fail('lamp-svg', 'none', 'no svg (inline or file) of 60px or more near the top of the page');
  else score.add('lamp-svg', lamp.kind === 'svg-file' || (lamp.kind === 'inline' && lamp.viewBox), lamp.kind,
    lamp.kind === 'inline' ? (lamp.viewBox ? `viewBox="${lamp.viewBox}", ${lamp.w}x${lamp.h}px` : 'inline <svg> has no viewBox') : `${lamp.src}`);

  const idx = NAMES.map((_, i) => i).filter((i) => found[i]);
  const S = A.samples; // [{t, items:[{op,tx,ty,sx,sy,top}|null x tracked]}]
  const at = (t) => S.find((s) => s.t >= t);
  const tLoad = A.tLoad || 0;
  if (!idx.length) {
    for (const id of ['entrance-starts', 'no-flash', 'stagger', 'slide-up', 'entrance-done']) score.skip(id, 'no hero elements found');
  } else {
    // entrance-starts: ~100 ms after load at least one hero element is still fading in
    // (DOMContentLoaded, not load: webfonts can hold the load event back)
    const tDcl = A.tDcl || tLoad;
    const s100 = S.find((s) => s.t >= tDcl + 100 && idx.some((i) => s.items[i]));
    if (!s100) score.skip('entrance-starts', 'no samples after load');
    else {
      const ops = idx.filter((i) => s100.items[i]).map((i) => s100.items[i].op);
      const minOp = Math.min(...ops);
      score.add('entrance-starts', minOp < 0.99, `min opacity ${minOp.toFixed(2)}`, `at ${Math.round(s100.t)} ms (DOMContentLoaded ${Math.round(tDcl)} ms)`);
    }

    // no-flash: nothing is shown fully, then hidden, then animated in
    const flashes = [];
    for (const i of idx) {
      let fullSince = null, flashed = false;
      for (const s of S) {
        const it = s.items[i];
        if (!it) continue;
        if (it.op >= 0.99) { if (fullSince === null) fullSince = s.t; }
        else if (it.op < 0.5 && fullSince !== null && s.t - fullSince >= 30 && s.t < 2500) { flashed = true; break; }
        else if (it.op < 0.99) fullSince = null;
      }
      if (flashed) flashes.push(NAMES[i]);
    }
    score.add('no-flash', flashes.length === 0, `${flashes.length} flashed`, flashes.length ? `shown, then hidden, then animated: ${flashes.join(', ')}` : '');

    // stagger: each fades (has intermediate opacity) and they cross 50% in brief order
    const t50 = {}, faded = {};
    for (const i of idx) {
      let wasLow = false;
      for (const s of S) {
        const it = s.items[i]; if (!it) continue;
        if (it.op > 0.05 && it.op < 0.95) faded[i] = true;
        if (it.op < 0.5) wasLow = true;
        else if (wasLow && t50[i] === undefined) t50[i] = s.t;
      }
    }
    const noFade = idx.filter((i) => !faded[i]).map((i) => NAMES[i]);
    const order = idx.map((i) => t50[i]);
    const ordered = order.every((t, k) => t !== undefined && (k === 0 || t > order[k - 1] + 8));
    const okStagger = missing.length === 0 && noFade.length === 0 && ordered;
    score.add('stagger', okStagger, idx.map((i) => (t50[i] === undefined ? '-' : Math.round(t50[i]))).join('<'),
      `ms at which ${idx.map((i) => NAMES[i]).join(', ')} pass 50% opacity` + (noFade.length ? `; never mid-fade: ${noFade.join(', ')}` : '') + (ordered ? '' : '; not one after another in that order'));

    // slide-up: each started lower than where it ends
    const last = S[S.length - 1];
    const slid = [], notSlid = [];
    for (const i of idx) {
      const end = last.items[i];
      const maxDrop = Math.max(...S.filter((s) => s.items[i]).map((s) => Math.max(s.items[i].ty, s.items[i].top - end.top)));
      (maxDrop >= 4 ? slid : notSlid).push(`${NAMES[i]} ${maxDrop.toFixed(0)}px`);
    }
    score.add('slide-up', notSlid.length === 0 && missing.length === 0, `${slid.length}/4`, notSlid.length ? `no upward slide: ${notSlid.join(', ')}` : slid.join(', '));

    // entrance-done: by 1.5 s headline, subtext and button are opaque with no
    // translate/scale left; the lamp only has to be opaque (an idle float is allowed)
    const deadline = 1300 + Math.max(200, A.tDcl || 0); // 1.5 s from navigation unless the page itself was slow
    const s15 = at(deadline);
    const finalAt = (it, i) => it && it.op >= 0.99 && (i === 3 || still(it));
    let tDone = null;
    for (let k = S.length - 1; k >= 0; k--) { if (!idx.every((i) => finalAt(S[k].items[i], i))) break; tDone = S[k].t; }
    if (!s15) score.skip('entrance-done', `no sample at ${Math.round(deadline)} ms`);
    else {
      const bad = idx.filter((i) => !finalAt(s15.items[i], i)).map((i) => {
        const it = s15.items[i];
        return it ? `${NAMES[i]} op ${it.op.toFixed(2)} translate ${it.tx.toFixed(1)},${it.ty.toFixed(1)} scale ${it.sx.toFixed(2)}` : `${NAMES[i]} missing`;
      });
      score.add('entrance-done', bad.length === 0 && missing.length === 0, tDone !== null ? `settled ${Math.round(tDone)}ms` : 'never settled',
        bad.length ? `at ${Math.round(deadline)} ms: ${bad.join(' ; ')}` : `from navigation start; brief asks for 1.2 s, check allows ${Math.round(deadline)} ms; lamp: opacity only`);
    }
  }

  // ---- feature cards: hidden below the fold, revealed on scroll
  const cards = await page.evaluate(() => window.__ocb.findCards());
  let cardInfo = null;
  if (!cards.ok) {
    score.skip('cards-hidden', cards.reason);
    score.skip('cards-reveal', cards.reason);
  } else {
    const below = cards.items.filter((c) => c.top >= VIEW.height);
    if (!below.length) {
      score.skip('cards-hidden', `all ${cards.items.length} cards are above the fold at ${VIEW.width}x${VIEW.height}; can't test reveal`);
    } else {
      const shown = below.filter((c) => c.op > 0.1);
      score.add('cards-hidden', shown.length === 0, `${below.length - shown.length}/${below.length} hidden`,
        shown.length ? `visible before scrolling: ${shown.map((c) => `#${c.n} op ${c.op.toFixed(2)}`).join(', ')}` : `cards: ${cards.desc}`);
    }
    await page.evaluate(async () => {
      const ocb = window.__ocb;
      const bottom = Math.max(...ocb.cards.map((c) => c.getBoundingClientRect().bottom + scrollY));
      const target = Math.max(0, Math.min(document.documentElement.scrollHeight - innerHeight, bottom - innerHeight + 40));
      for (let y = 0; y <= target; y += 90) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 50)); }
      scrollTo(0, target);
    });
    await sleep(1800);
    cardInfo = await page.evaluate(() => window.__ocb.dumpCards());
    const probs = [];
    cardInfo.forEach((c, n) => {
      if (!c.final) probs.push(`#${n + 1} not settled (op ${c.end.op.toFixed(2)}, translate ${c.end.tx.toFixed(0)},${c.end.ty.toFixed(0)})`);
      else if (cards.items[n].top >= VIEW.height && !(c.faded && c.slid)) probs.push(`#${n + 1} ${c.faded ? '' : 'no fade '}${c.slid ? '' : 'no slide-up'}`.trim());
    });
    score.add('cards-reveal', probs.length === 0, `${cardInfo.length - probs.length}/${cardInfo.length}`,
      probs.length ? probs.join(' ; ') : 'each card faded and slid up into place after scrolling');
  }

  // ---- layout properties must not animate (entrance and card reveals)
  const layoutAnims = await page.evaluate(() => window.__ocb.layoutReport());
  score.add('no-layout-anim', layoutAnims.length === 0, `${layoutAnims.length} found`, layoutAnims.slice(0, 4).join(' ; '));
  errorsCheck(score, errors);
  await ctx.close();

  // ------------------------------------------------ reduced motion
  const rctx = await newContext(browser, { viewport: VIEW });
  await rctx.addInitScript(sampler);
  const rpage = await rctx.newPage();
  await rpage.emulateMedia({ reducedMotion: 'reduce' });
  await rpage.goto(server.url, { waitUntil: 'load', timeout: 30_000 });
  await rpage.waitForFunction(() => performance.now() > 1600, null, { timeout: 15_000 }).catch(() => {});
  const R = await rpage.evaluate(() => window.__ocb && window.__ocb.dump());
  const ridx = NAMES.map((_, i) => i).filter((i) => R && R.found[i]);
  if (!R || !ridx.length) score.skip('reduced-motion', 'no hero elements found');
  else {
    // Allowed: the final state, or an opacity-only fade. Not allowed: any
    // slide or scale from 100 ms after load on, or opacity < 1 after 800 ms.
    const tL = R.tLoad || 0;
    const from100 = R.samples.filter((s) => s.t >= tL + 100);
    const after800 = R.samples.filter((s) => s.t >= tL + 800);
    const moved = [], faint = [];
    let faded = false;
    for (const i of ridx) {
      const series = from100.map((s) => s.items[i]).filter(Boolean);
      const mv = movement(series);
      if (mv) moved.push(`${NAMES[i]} ${mv}`);
      if (series.some((it) => it.op < 0.99)) faded = true;
      const late = after800.map((s) => s.items[i]).filter(Boolean);
      const minLate = late.length ? Math.min(...late.map((it) => it.op)) : 0;
      if (minLate < 0.99) faint.push(`${NAMES[i]} op ${minLate.toFixed(2)}`);
    }
    const ok = moved.length === 0 && faint.length === 0 && after800.length > 0;
    score.add('reduced-motion', ok, moved.length ? `${moved.length} moving` : faint.length ? `${faint.length} not opaque` : faded ? 'fade only' : 'final state',
      ok ? `no slide or scale from ${Math.round(tL + 100)} ms; opaque by ${Math.round(tL + 800)} ms` :
        [moved.length && `moves under reduced motion: ${moved.join(', ')}`, faint.length && `not opaque by ${Math.round(tL + 800)} ms: ${faint.join(', ')}`].filter(Boolean).join(' ; '));
  }
  const rcards = await rpage.evaluate(() => window.__ocb.findCards());
  if (!rcards.ok) score.skip('reduced-motion-cards', rcards.reason);
  else {
    await rpage.evaluate(() => {
      const bottom = Math.max(...window.__ocb.cards.map((c) => c.getBoundingClientRect().bottom + scrollY));
      scrollTo(0, Math.max(0, bottom - innerHeight + 40));
    });
    await sleep(800);
    const rc = await rpage.evaluate(() => window.__ocb.dumpCards());
    const bad = rc.map((c, n) => {
      const mv = movement(c.series);
      if (mv) return `#${n + 1} moves (${mv})`;
      if (!(c.end && c.end.op >= 0.99)) return `#${n + 1} op ${c.end ? c.end.op.toFixed(2) : '?'} 800 ms after scrolling to it`;
      return null;
    }).filter(Boolean);
    score.add('reduced-motion-cards', bad.length === 0, `${rc.length - bad.length}/${rc.length}`,
      bad.length ? bad.join(' ; ') : 'no slide or scale; opaque within 800 ms of scrolling into view');
  }
  await rctx.close();
});

// ---------------------------------------------------------------- helpers

function still(it) {
  return Math.abs(it.tx) <= 0.5 && Math.abs(it.ty) <= 0.5 && Math.abs(it.sx - 1) <= 0.01 && Math.abs(it.sy - 1) <= 0.01;
}

// Does a series of samples show motion? A translate of 2 px or more, any
// scale, or a page position that takes 3+ values (a top/margin slide; a
// single jump such as a webfont swap is not motion). Returns a reason or null.
function movement(series) {
  if (!series || !series.length) return null;
  const maxT = Math.max(...series.map((s) => Math.max(Math.abs(s.tx), Math.abs(s.ty))));
  if (maxT >= 2) return `translate ${maxT.toFixed(0)}px`;
  const maxS = Math.max(...series.map((s) => Math.max(Math.abs(s.sx - 1), Math.abs(s.sy - 1))));
  if (maxS > 0.01) return `scale off by ${maxS.toFixed(2)}`;
  for (const k of ['top', 'left']) {
    const v = series.map((s) => Math.round(s[k]));
    const span = Math.max(...v) - Math.min(...v);
    if (new Set(v).size >= 3 && span >= 2) return `${k} moved ${span}px`;
  }
  return null;
}

// ------------------------------------------------------------ init script
// Runs in the page before any page script.
function sampler() {
  if (window.__ocb) return;
  const LAYOUT = ['top', 'left', 'right', 'bottom', 'width', 'height', 'marginTop', 'marginLeft', 'marginBottom', 'paddingTop', 'paddingBottom'];
  const LAYOUT_KF = /^(top|left|right|bottom|inset.*|width|height|min-?height|max-?height|min-?width|max-?width|margin.*|padding.*)$/i;
  const ocb = window.__ocb = {
    hero: [null, null, null, null], samples: [], cards: [], cardSamples: [], lampInfo: null,
    layout: new Map(), kfProps: new Map(),
  };
  const name = (el) => el ? el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.classList && el.classList.length ? '.' + [...el.classList].slice(0, 2).join('.') : '') : '';

  function findHero() {
    if (!document.body) return;
    const h = ocb.hero;
    if (!h[0] || !h[0].isConnected) h[0] = document.querySelector('h1') || document.querySelector('h2');
    if (!h[2] || !h[2].isConnected) {
      h[2] = [...document.querySelectorAll('button, a, [role=button], input[type=submit], input[type=button]')]
        .find((b) => /pre[\s-]?order/i.test(b.textContent || b.value || b.getAttribute('aria-label') || '')) || null;
    }
    if (h[0] && (!h[1] || !h[1].isConnected)) {
      h[1] = [...document.querySelectorAll('p, h2, [class*=sub], [class*=lead], [class*=tagline]')].find((p) =>
        p !== h[0] && !p.contains(h[0]) && (h[0].compareDocumentPosition(p) & Node.DOCUMENT_POSITION_FOLLOWING) &&
        !(h[2] && (h[2].contains(p) || p.contains(h[2]))) && (p.textContent || '').trim().length >= 10 &&
        !p.querySelector('p, h1, h2, button')) || null;
    }
    if (!h[3] || !h[3].isConnected) {
      const near = (r) => r.top + scrollY < innerHeight * 1.5;
      const svgs = [...document.querySelectorAll('svg')].map((s) => ({ s, r: s.getBoundingClientRect() }))
        .filter(({ s, r }) => r.width >= 60 && r.height >= 60 && near(r) && !s.parentElement.closest('svg'))
        .sort((a, b) => b.r.width * b.r.height - a.r.width * a.r.height);
      const files = [...document.querySelectorAll('img, object, embed')].map((s) => ({ s, r: s.getBoundingClientRect() }))
        .filter(({ s, r }) => /\.svg(\?|#|$)|^data:image\/svg/i.test(s.currentSrc || s.src || s.data || '') && r.width >= 60 && r.height >= 60 && near(r))
        .sort((a, b) => b.r.width * b.r.height - a.r.width * a.r.height);
      if (svgs.length) {
        h[3] = svgs[0].s;
        ocb.lampInfo = { kind: 'inline', viewBox: h[3].getAttribute('viewBox'), w: Math.round(svgs[0].r.width), h: Math.round(svgs[0].r.height) };
      } else if (files.length) {
        h[3] = files[0].s;
        ocb.lampInfo = { kind: 'svg-file', src: (h[3].currentSrc || h[3].src || h[3].data || '').slice(-60) };
      }
    }
  }

  function measure(el) {
    if (!el || !el.isConnected) return null;
    let op = 1, m = new DOMMatrix();
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const cs = getComputedStyle(n);
      op *= Number(cs.opacity);
      if (cs.visibility === 'hidden' && n === el) op = 0;
      let own = new DOMMatrix();
      if (cs.translate && cs.translate !== 'none') {
        const [x = '0', y = '0'] = cs.translate.split(/\s+/);
        own = own.translate(parseFloat(x) || 0, parseFloat(y) || 0);
      }
      if (cs.scale && cs.scale !== 'none') {
        const [x, y] = cs.scale.split(/\s+/).map(Number);
        own = own.scale(x, Number.isFinite(y) ? y : x);
      }
      if (cs.transform && cs.transform !== 'none') own = own.multiply(new DOMMatrix(cs.transform));
      m = own.multiply(m);
    }
    const r = el.getBoundingClientRect();
    return { op, tx: m.e, ty: m.f, sx: Math.hypot(m.a, m.b), sy: Math.hypot(m.c, m.d), top: r.top + scrollY, left: r.left + scrollX };
  }

  function recordLayout(el, label) {
    for (const [n, tag] of [[el, label], [el.parentElement, label + '>parent']]) {
      if (!n || n === document.body || n === document.documentElement) continue;
      const cs = getComputedStyle(n);
      for (const p of LAYOUT) {
        const key = tag + ' ' + p;
        let set = ocb.layout.get(key);
        if (!set) ocb.layout.set(key, (set = new Set()));
        if (set.size < 20) set.add(cs[p]);
      }
    }
  }

  function frame() {
    findHero();
    const t = performance.now();
    if (t < 4000) {
      ocb.samples.push({ t, items: ocb.hero.map(measure) });
      ocb.hero.forEach((el, i) => el && recordLayout(el, ['headline', 'subtext', 'button', 'lamp'][i]));
    }
    if (ocb.cards.length) {
      ocb.cardSamples.push({ t, items: ocb.cards.map(measure) });
      ocb.cards.forEach((el, i) => recordLayout(el, `card${i + 1}`));
    }
    try {
      for (const a of document.getAnimations()) {
        const props = (a.effect && a.effect.getKeyframes ? a.effect.getKeyframes() : []).flatMap((k) => Object.keys(k))
          .filter((k) => LAYOUT_KF.test(k));
        if (a.transitionProperty && LAYOUT_KF.test(a.transitionProperty.replace(/-([a-z])/g, (_, c) => c.toUpperCase()))) props.push(a.transitionProperty);
        if (props.length) {
          const target = a.effect && a.effect.target;
          ocb.kfProps.set(`${name(target)} animates ${[...new Set(props)].join('/')}`, true);
        }
      }
    } catch { /* ignore */ }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  ocb.dump = () => {
    const nav = performance.getEntriesByType('navigation')[0];
    return {
      found: ocb.hero.map((el) => (el ? name(el) : null)),
      lampInfo: ocb.lampInfo,
      tLoad: nav ? nav.loadEventEnd || nav.domContentLoadedEventEnd : 0,
      tDcl: nav ? nav.domContentLoadedEventEnd : 0,
      samples: ocb.samples,
    };
  };

  ocb.findCards = () => {
    const heroEls = ocb.hero.filter(Boolean);
    const heroBottom = heroEls.length ? Math.max(...heroEls.map((e) => e.getBoundingClientRect().bottom + scrollY)) : 0;
    let best = null;
    for (const el of document.body.querySelectorAll('*')) {
      if (el.children.length < 3) continue;
      const kids = [...el.children].filter((k) => {
        const r = k.getBoundingClientRect();
        return r.height > 40 && r.width > 80 && (k.textContent || '').trim().length > 15 && !/^(SCRIPT|STYLE|TEMPLATE)$/.test(k.tagName);
      });
      const byTag = {};
      for (const k of kids) (byTag[k.tagName] = byTag[k.tagName] || []).push(k);
      const grp = Object.values(byTag).find((g) => g.length >= 3);
      if (!grp) continue;
      if (grp.some((k) => k.getBoundingClientRect().top + scrollY < heroBottom - 1)) continue;
      if (grp.some((k) => heroEls.some((h) => k.contains(h)))) continue;
      const rank = (grp.length === 3 ? 0 : 1);
      if (!best || rank < best.rank) best = { el, grp, rank };
      if (rank === 0) break;
    }
    if (!best) return { ok: false, reason: 'no group of 3 similar cards found below the hero' };
    ocb.cards = best.grp.slice(0, 3);
    ocb.cardSamples = [];
    return {
      ok: true,
      desc: `${ocb.cards.length} x ${name(ocb.cards[0])} in ${name(best.el)}`,
      items: ocb.cards.map((c, n) => ({ n: n + 1, top: c.getBoundingClientRect().top + scrollY, ...measure(c) })),
    };
  };

  ocb.dumpCards = () => ocb.cards.map((c, i) => {
    const series = ocb.cardSamples.map((s) => s.items[i]).filter(Boolean);
    const end = measure(c);
    const final = end && end.op >= 0.99 && Math.abs(end.tx) <= 0.5 && Math.abs(end.ty) <= 0.5 && Math.abs(end.sx - 1) <= 0.01;
    return {
      end,
      final,
      faded: series.some((s) => s.op > 0.05 && s.op < 0.95),
      slid: series.some((s) => s.ty >= 4 || s.top - end.top >= 4),
      series,
    };
  });

  ocb.layoutReport = () => {
    const out = [...ocb.kfProps.keys()];
    for (const [key, set] of ocb.layout) if (set.size >= 3) out.push(`${key} took ${set.size} values (${[...set].slice(0, 3).join(', ')}...)`);
    return out;
  };
}
