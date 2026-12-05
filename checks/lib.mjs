// Shared helpers for the oc-bench checks: scoring, processes, ports, static
// server, browser setup and error collection. No dependencies except
// playwright-core (installed at the repo root by npm install).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import zlib from 'node:zlib';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The model server. Nothing in the bench may talk to it.
const FORBIDDEN_PORTS = new Set([8000]);

// ---------------------------------------------------------------- scoring

export class Score {
  constructor(type, projectDir, ids) {
    this.type = type;
    this.dir = path.resolve(projectDir || '.');
    this.ids = ids;
    this.results = new Map();
    this.notes = [];
    this.started = Date.now();
    console.log(`oc-bench ${type} check: ${this.dir}`);
  }
  has(id) { return this.results.has(id); }
  // ok is coerced to true/false; only skip() records a SKIP (ok: null).
  add(id, ok, value = '', detail = '') { return this._rec(id, !!ok, value, detail); }
  _rec(id, ok, value, detail) {
    if (!this.ids.includes(id)) throw new Error(`unknown check id ${id}`);
    if (this.results.has(id)) return this.results.get(id).ok; // first result wins
    const rec = { id, ok, value: fmtValue(value), detail: String(detail ?? '') };
    this.results.set(id, rec);
    const tag = rec.ok === null ? 'SKIP' : rec.ok ? 'PASS' : 'FAIL';
    const line = `${tag}  ${id.padEnd(18)} ${rec.value.padEnd(16)} ${rec.detail}`.trimEnd();
    console.log(line.length > 400 ? line.slice(0, 397) + '...' : line);
    return rec.ok;
  }
  pass(id, value, detail) { return this.add(id, true, value, detail); }
  fail(id, value, detail) { return this.add(id, false, value, detail); }
  skip(id, reason) { return this._rec(id, null, '-', reason); }
  skipRest(reason) { for (const id of this.ids) if (!this.results.has(id)) this.skip(id, reason); }
  note(s) { this.notes.push(s); console.log(`note  ${s}`); }
  write() {
    this.skipRest('not reached');
    const checks = this.ids.map((id) => this.results.get(id));
    const passed = checks.filter((c) => c.ok === true).length;
    const out = {
      type: this.type,
      checks,
      passed,
      total: checks.length,
      skipped: checks.filter((c) => c.ok === null).length,
      notes: this.notes,
      checked_at: new Date().toISOString(),
      seconds: Math.round((Date.now() - this.started) / 1000),
    };
    try {
      fs.writeFileSync(path.join(this.dir, 'score.json'), JSON.stringify(out, null, 2) + '\n');
    } catch (e) {
      console.log(`note  could not write score.json: ${e.message}`);
    }
    console.log(`RESULT ${this.type}: ${passed}/${checks.length} passed (${out.skipped} skipped) in ${out.seconds}s`);
    return out;
  }
}

function fmtValue(v) {
  if (v === undefined || v === null) return '';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : v.toFixed(2);
  return String(v);
}

// Run a check's main() so that it always writes score.json, kills what it
// started and exits 0, even on crash, Ctrl-C or the overall time limit.
export function runCheck(type, ids, main, { limitMs = 15 * 60_000 } = {}) {
  const dir = process.argv[2];
  if (!dir || dir === '-h' || dir === '--help') {
    console.log(`usage: node checks/${type}.mjs <project-dir>`);
    process.exit(0);
  }
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    console.log(`oc-bench ${type} check: not a folder: ${dir}`);
    process.exit(0);
  }
  const score = new Score(type, dir, ids);
  let finished = false;
  const finish = async (reason) => {
    if (finished) return;
    finished = true;
    if (reason) score.skipRest(reason);
    await cleanupAll();
    score.write();
    process.exit(0);
  };
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => finish(`interrupted (${sig})`));
  const timer = setTimeout(() => finish(`time limit ${Math.round(limitMs / 60000)} min reached`), limitMs);
  timer.unref();
  Promise.resolve()
    .then(() => main(score, path.resolve(dir)))
    .then(() => finish(), (err) => {
      score.note(`check crashed: ${err && err.stack ? err.stack.split('\n').slice(0, 3).join(' | ') : err}`);
      return finish(`check crashed: ${err && err.message}`);
    });
}

// ------------------------------------------------------------ cleanup

const cleanups = new Set();
export function onCleanup(fn) { cleanups.add(fn); return () => cleanups.delete(fn); }
async function cleanupAll() {
  for (const fn of [...cleanups].reverse()) {
    try { await fn(); } catch { /* ignore */ }
  }
  cleanups.clear();
}
process.on('exit', () => {
  // Every process group we ever started, even if its leader already exited.
  for (const pid of allPgids) { try { process.kill(-pid, 'SIGKILL'); } catch { /* gone */ } }
});

// ---------------------------------------------------------- processes

const groups = new Set();
const allPgids = new Set();

// Start a command in its own process group so the whole tree can be killed.
export function spawnGroup(cmd, args, { cwd, env, logFile } = {}) {
  const p = spawn(cmd, args, {
    cwd,
    env: { ...process.env, ...env },
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  p.output = '';
  const keep = (b) => {
    p.output += b.toString();
    if (p.output.length > 200_000) p.output = p.output.slice(-100_000);
    if (logFile) { try { fs.appendFileSync(logFile, b); } catch { /* ignore */ } }
  };
  p.stdout.on('data', keep);
  p.stderr.on('data', keep);
  p.exited = new Promise((resolve) => {
    p.on('exit', (code, signal) => { groups.delete(p); p.exitCode_ = code; p.signal_ = signal; resolve({ code, signal }); });
    p.on('error', (err) => { groups.delete(p); p.output += `\nspawn error: ${err.message}`; resolve({ code: -1, signal: null }); });
  });
  groups.add(p);
  if (p.pid) allPgids.add(p.pid);
  return p;
}

export async function stopGroup(p, graceMs = 3000) {
  if (!p || !groups.has(p)) {
    // The leader may be gone while children live on; kill the group anyway.
    if (p) { try { process.kill(-p.pid, 'SIGKILL'); } catch { /* gone */ } }
    return;
  }
  try { process.kill(-p.pid, 'SIGTERM'); } catch { /* gone */ }
  const done = await Promise.race([p.exited.then(() => true), sleep(graceMs).then(() => false)]);
  try { process.kill(-p.pid, 'SIGKILL'); } catch { /* gone */ }
  if (!done) await Promise.race([p.exited, sleep(1000)]);
  groups.delete(p);
}

// Run a command to completion. Returns {code, out, ms, timedOut}.
export async function run(cmd, args, { cwd, env, timeoutMs = 300_000, logFile } = {}) {
  const t0 = Date.now();
  const p = spawnGroup(cmd, args, { cwd, env, logFile });
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; stopGroup(p); }, timeoutMs);
  const { code } = await p.exited;
  clearTimeout(timer);
  // Kill anything the command left behind in its group (stray servers).
  try { process.kill(-p.pid, 'SIGKILL'); } catch { /* gone */ }
  return { code: timedOut ? null : code, out: p.output, ms: Date.now() - t0, timedOut };
}

export function tail(s, n = 300) {
  s = String(s || '').replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trim();
  const lines = s.split('\n').filter((l) => l.trim());
  const t = lines.slice(-4).join(' | ');
  return t.length > n ? '...' + t.slice(-n) : t;
}

// ---------------------------------------------------------------- ports

export async function freePort() {
  for (let i = 0; i < 50; i++) {
    const port = 41000 + Math.floor(Math.random() * 900);
    if (FORBIDDEN_PORTS.has(port)) continue;
    if (await canListen(port)) return port;
  }
  throw new Error('no free port in 41000-41899');
}
function canListen(port) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.listen(port, () => s.close(() => resolve(true)));
  });
}

// Wait until something answers HTTP on url. Gives up early if proc exits.
export async function waitForHttp(url, { timeoutMs = 30_000, proc } = {}) {
  const port = Number(new URL(url).port);
  if (FORBIDDEN_PORTS.has(port)) throw new Error('refusing to poll the model server port');
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (proc && !groups.has(proc)) return false;
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(1500) });
      await r.arrayBuffer().catch(() => {});
      return true;
    } catch { /* not yet */ }
    await sleep(250);
  }
  return false;
}

// --------------------------------------------------------- static server

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.avif': 'image/avif', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml', '.webmanifest': 'application/manifest+json', '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.wasm': 'application/wasm', '.map': 'application/json',
};
const COMPRESS = /^(text\/|application\/(json|javascript|xml|manifest)|image\/svg)/;

// Serve a built dist/ folder like a static host (gzip for text, 404 for
// missing files, no SPA fallback). Returns {url, port, close}.
export async function staticServer(root) {
  root = path.resolve(root);
  const resolveFile = (urlPath) => {
    let rel = decodeURIComponent(urlPath.split('?')[0].split('#')[0]);
    let p = path.normalize(path.join(root, rel));
    if (!p.startsWith(root)) return null;
    if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
    if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
    // Tolerate a non-root Vite `base` (e.g. /repo-name/assets/x.js).
    const parts = rel.split('/').filter(Boolean);
    if (parts.length > 1) {
      const q = path.normalize(path.join(root, ...parts.slice(1)));
      if (q.startsWith(root) && fs.existsSync(q) && fs.statSync(q).isFile()) return q;
    }
    return null;
  };
  const server = http.createServer((req, res) => {
    let file = null;
    try { file = resolveFile(new URL(req.url, 'http://x').pathname); } catch { /* bad url */ }
    if (!file) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); return; }
    const type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
    let body = fs.readFileSync(file);
    const headers = { 'content-type': type, 'cache-control': 'no-store' };
    if (COMPRESS.test(type) && /\bgzip\b/.test(req.headers['accept-encoding'] || '') && body.length > 512) {
      body = zlib.gzipSync(body);
      headers['content-encoding'] = 'gzip';
    }
    headers['content-length'] = body.length;
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
  });
  const port = await freePort();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  const close = () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); });
  onCleanup(close);
  return { url: `http://127.0.0.1:${port}/`, port, close };
}

// ------------------------------------------------------------- projects

// Find the npm project: the folder itself, or a single subfolder (up to two
// levels down) whose package.json has the wanted script.
export function findProject(dir, script) {
  const has = (d) => {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8'));
      return { pkg, hasScript: !!(pkg.scripts && pkg.scripts[script]) };
    } catch { return null; }
  };
  const top = has(dir);
  if (top && (top.hasScript || !script)) return { root: dir, pkg: top.pkg, note: '' };
  const found = [];
  const walk = (d, depth) => {
    if (depth > 2) return;
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.') || ['node_modules', 'dist', 'build'].includes(e.name)) continue;
      const sub = path.join(d, e.name);
      const h = has(sub);
      if (h && h.hasScript) found.push({ root: sub, pkg: h.pkg });
      walk(sub, depth + 1);
    }
  };
  walk(dir, 1);
  if (found.length >= 1) {
    found.sort((a, b) => a.root.length - b.root.length);
    return { ...found[0], note: `project found in subfolder ${path.relative(dir, found[0].root)}` };
  }
  if (top) return { root: dir, pkg: top.pkg, note: '' };
  return null;
}

export async function npmInstall(score, root, id = 'install') {
  const r = await run('npm', ['install', '--no-audit', '--no-fund'], { cwd: root, timeoutMs: 600_000 });
  if (r.timedOut) return score.fail(id, '>600s', 'npm install timed out');
  return score.add(id, r.code === 0, `${(r.ms / 1000).toFixed(1)}s`, r.code === 0 ? '' : `exit ${r.code}: ${tail(r.out)}`);
}

export async function npmBuild(score, root, id = 'build') {
  const r = await run('npm', ['run', 'build'], { cwd: root, timeoutMs: 300_000, env: { CI: '1' } });
  if (r.timedOut) return score.fail(id, '>300s', 'npm run build timed out');
  return score.add(id, r.code === 0, `${(r.ms / 1000).toFixed(1)}s`, r.code === 0 ? '' : `exit ${r.code}: ${tail(r.out)}`);
}

// Standard start for the static types: find, install, build, check dist,
// serve it. Returns {root, server} or null (remaining checks skipped).
export async function buildAndServe(score) {
  const proj = findProject(score.dir, 'build');
  if (!proj) { score.skipRest('no package.json found'); return null; }
  if (proj.note) score.note(proj.note);
  if (!(await npmInstall(score, proj.root))) { score.skipRest('npm install failed'); return null; }
  if (!(await npmBuild(score, proj.root))) { score.skipRest('npm run build failed'); return null; }
  const dist = path.join(proj.root, 'dist');
  if (!fs.existsSync(path.join(dist, 'index.html'))) {
    score.fail('dist', 'missing', 'dist/index.html not produced by npm run build');
    score.skipRest('no dist/index.html');
    return null;
  }
  const files = listFiles(dist);
  score.pass('dist', `${files.length} files`, '');
  const server = await staticServer(dist);
  return { root: proj.root, server };
}

function listFiles(d) {
  const out = [];
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) out.push(...listFiles(p)); else out.push(p);
  }
  return out;
}

// --------------------------------------------------------------- browser

export async function launchBrowser() {
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  onCleanup(() => browser.close());
  return browser;
}

// New context that can never reach the model server.
export async function newContext(browser, opts = {}) {
  const ctx = await browser.newContext(opts);
  await ctx.route(/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\]|0\.0\.0\.0):8000(\/|$)/, (r) => r.abort());
  return ctx;
}

// Collect console errors, uncaught exceptions, 4xx/5xx responses and failed
// same-origin requests. Chrome's own /favicon.ico request is ignored, and so
// are "Failed to load resource" console lines (the response itself is
// recorded with its URL instead).
export function watchErrors(page) {
  const errors = [];
  let origin = null;
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) { try { origin = new URL(f.url()).origin; } catch { /* about:blank */ } } });
  const isFavicon = (u) => /\/favicon\.ico(\?|$)/.test(u);
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (t.startsWith('Failed to load resource')) return;
    errors.push(`console.error: ${t.slice(0, 200)}`);
  });
  page.on('pageerror', (e) => errors.push(`uncaught: ${String(e.message || e).slice(0, 200)}`));
  page.on('response', (r) => {
    if (r.status() >= 400 && !isFavicon(r.url())) errors.push(`HTTP ${r.status()} ${r.url()}`);
  });
  page.on('requestfailed', (r) => {
    const f = r.failure();
    if (!f || /ERR_ABORTED/.test(f.errorText) || isFavicon(r.url())) return;
    try { if (origin && new URL(r.url()).origin !== origin) return; } catch { return; }
    errors.push(`request failed: ${r.url()} (${f.errorText})`);
  });
  return errors;
}

export function errorsCheck(score, errors, id = 'console') {
  const uniq = [...new Set(errors)];
  score.add(id, uniq.length === 0, `${uniq.length} errors`, uniq.slice(0, 3).join(' ; '));
}

export async function gotoQuiet(page, url, { idleMs = 8000 } = {}) {
  await page.goto(url, { waitUntil: 'load', timeout: 30_000 });
  await page.waitForLoadState('networkidle', { timeout: idleMs }).catch(() => {});
}

// Scroll to the bottom in viewport steps (to trigger lazy/reveal code), then back to top.
export async function scrollThrough(page, stepWait = 120) {
  await page.evaluate(async (wait) => {
    const step = Math.max(200, Math.floor(innerHeight * 0.8));
    const pause = () => new Promise((r) => setTimeout(r, wait));
    for (let y = 0; y < document.documentElement.scrollHeight; y += step) { scrollTo(0, y); await pause(); }
    scrollTo(0, document.documentElement.scrollHeight); await pause();
    scrollTo(0, 0); await pause();
  }, stepWait);
}

export function pct(arr, p) {
  if (!arr.length) return NaN;
  const s = [...arr].sort((a, b) => a - b);
  const i = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1));
  return s[i];
}
