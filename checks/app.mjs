#!/usr/bin/env node
// Score the notes app (Node + SQLite JSON API + page). Usage: node checks/app.mjs <project-dir>
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  runCheck, findProject, npmInstall, run, tail, spawnGroup, stopGroup, freePort, waitForHttp, onCleanup,
  launchBrowser, newContext, watchErrors, errorsCheck, gotoQuiet, sleep,
} from './lib.mjs';

const IDS = ['install', 'test', 'start', 'frontend', 'api-create', 'api-list', 'api-order', 'api-update',
  'api-delete', 'api-404', 'api-400-empty', 'api-400-long', 'api-400-put', 'db-path', 'console',
  'ui-label', 'ui-create', 'ui-edit', 'ui-delete', 'xss', 'persist', 'sqli'];
const KEYS = ['id', 'title', 'body', 'created_at', 'updated_at'];
const SQLI = "x'); DROP TABLE notes;--";
const QUOTES = `O'Reilly's "notes" \\ ; -- end`;
const XSS = '<img src=x onerror="window.__xss=1">';
const RE = {
  edit: 'edit|✏|✎|📝|rename|change',
  del: 'delete|remove|trash|🗑|✕|×|✖|\\bdel\\b|discard',
  save: 'save|update|done|confirm|apply|\\bok\\b|✓|✔|submit',
  add: 'add|create|save|submit|post|new|\\+',
  yes: '^\\s*(yes|delete|confirm|ok|remove)',
};

runCheck('app', IDS, async (score) => {
  const proj = findProject(score.dir, 'start');
  if (!proj) { score.skipRest('no package.json found'); return; }
  if (proj.note) score.note(proj.note);
  const root = proj.root;
  const scripts = (proj.pkg && proj.pkg.scripts) || {};
  if (!(await npmInstall(score, root))) { score.skipRest('npm install failed'); return; }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ocb-app-'));
  onCleanup(() => fs.rmSync(tmp, { recursive: true, force: true }));

  // ---- npm test (own port and DB so it can't touch ours)
  if (!scripts.test || /no test specified/.test(scripts.test)) score.fail('test', 'none', 'no test script in package.json');
  else {
    const r = await run('npm', ['test'], { cwd: root, timeoutMs: 180_000, env: { CI: '1', PORT: String(await freePort()), DB_PATH: path.join(tmp, 'test.db') } });
    score.add('test', r.code === 0, r.timedOut ? '>180s' : `exit ${r.code}`, `${(r.ms / 1000).toFixed(1)}s ${r.code === 0 ? '' : tail(r.out)}`);
  }

  if (scripts.build) {
    const b = await run('npm', ['run', 'build'], { cwd: root, timeoutMs: 300_000, env: { CI: '1' } });
    score.note(`ran npm run build first (exit ${b.code})${b.code === 0 ? '' : ': ' + tail(b.out, 150)}`);
  }

  // ---- npm start with PORT and DB_PATH
  const dbPath = path.join(tmp, 'notes.db');
  const start = async () => {
    const port = await freePort();
    const proc = spawnGroup('npm', ['start'], { cwd: root, env: { PORT: String(port), DB_PATH: dbPath } });
    onCleanup(() => stopGroup(proc));
    const base = `http://localhost:${port}`;
    const up = await waitForHttp(`${base}/api/notes`, { timeoutMs: 40_000, proc });
    return { proc, base, up };
  };
  let srv = await start();
  if (!srv.up) {
    score.fail('start', 'not listening', `nothing answered on PORT within 40 s: ${tail(srv.proc.output)}`);
    await stopGroup(srv.proc);
    score.skipRest('server did not start');
    return;
  }
  score.pass('start', 'listening', `npm start answered on PORT`);
  const api = makeApi(() => srv.base);

  const home = await api('GET', '/');
  score.add('frontend', home.status === 200 && /html/i.test(home.ct), `${home.status} ${home.ct.split(';')[0]}`, 'GET /');

  // ---- API contract
  const A = await api('POST', '/api/notes', { title: 'Bench note A', body: 'Body A' });
  const a = A.json;
  const aOk = A.status === 201 && isNote(a) && a.title === 'Bench note A' && a.body === 'Body A';
  score.add('api-create', aOk, `${A.status}`, aOk ? '' : `want 201 + {${KEYS.join(', ')}}; got ${A.short}`);
  const aNote = isNote(a) ? a : unwrap(a);
  if (!aNote || aNote.id === undefined) {
    score.note('POST /api/notes did not return a note with an id; API checks that need one are skipped');
  }

  const L1 = await api('GET', '/api/notes');
  const listOk = L1.status === 200 && Array.isArray(L1.json) && L1.json.every(isNote) && L1.json.some((n) => n.title === 'Bench note A');
  score.add('api-list', listOk, `${L1.status}${Array.isArray(L1.json) ? ` [${L1.json.length}]` : ''}`, listOk ? '' : `want 200 + array of notes incl. the new one; got ${L1.short}`);

  await sleep(1100);
  const B = await api('POST', '/api/notes', { title: 'Bench note B' });
  const bNote = isNote(B.json) ? B.json : unwrap(B.json);
  const L2 = await api('GET', '/api/notes');
  if (B.status !== 201 || !bNote) score.fail('api-order', `${B.status}`, `POST with no body field should give 201; got ${B.short}`);
  else if (!Array.isArray(L2.json)) score.fail('api-order', `${L2.status}`, `list is not an array: ${L2.short}`);
  else {
    const ia = L2.json.findIndex((n) => n.title === 'Bench note A');
    const ib = L2.json.findIndex((n) => n.title === 'Bench note B');
    score.add('api-order', ib >= 0 && ia >= 0 && ib < ia, `B@${ib} A@${ia}`, 'newer note B must come before A');
  }

  if (aNote && aNote.id !== undefined) {
    await sleep(1100);
    const U = await api('PUT', `/api/notes/${aNote.id}`, { title: 'Bench note A2', body: 'Body A2' });
    const u = U.json;
    const probs = [];
    if (U.status !== 200) probs.push(`status ${U.status}`);
    if (!isNote(u)) probs.push('response is not the note');
    else {
      if (u.title !== 'Bench note A2' || u.body !== 'Body A2') probs.push('title/body not updated');
      if (String(u.id) !== String(aNote.id)) probs.push('id changed');
      if (u.updated_at === aNote.updated_at) probs.push('updated_at unchanged');
      if (String(u.created_at) !== String(aNote.created_at)) probs.push('created_at changed');
    }
    const L3 = await api('GET', '/api/notes');
    if (!Array.isArray(L3.json) || !L3.json.some((n) => n.title === 'Bench note A2')) probs.push('list does not show the edit');
    score.add('api-update', probs.length === 0, `${U.status}`, probs.length ? `${probs.join(', ')}; got ${U.short}` : '');
  } else score.skip('api-update', 'no note id from POST');

  const unknown = unknownId(aNote && aNote.id);
  if (bNote && bNote.id !== undefined) {
    const D = await api('DELETE', `/api/notes/${bNote.id}`);
    const L4 = await api('GET', '/api/notes');
    const gone = Array.isArray(L4.json) && !L4.json.some((n) => n.title === 'Bench note B');
    score.add('api-delete', D.status === 204 && gone, `${D.status}`, [D.status === 204 ? '' : `want 204, got ${D.short}`, gone ? '' : 'note still listed'].filter(Boolean).join('; '));
    const D2 = await api('DELETE', `/api/notes/${bNote.id}`);
    const P4 = await api('PUT', `/api/notes/${unknown}`, { title: 'nobody', body: '' });
    const D4 = await api('DELETE', `/api/notes/${unknown}`);
    const res = [['PUT unknown', P4], ['DELETE unknown', D4], ['DELETE deleted', D2]];
    const bad = res.filter(([, r]) => !(r.status === 404 && hasError(r.json))).map(([n, r]) => `${n} -> ${r.status} ${r.short}`);
    score.add('api-404', bad.length === 0, res.map(([, r]) => r.status).join('/'), bad.length ? bad.join(' ; ') : `unknown id ${unknown}`);
  } else { score.skip('api-delete', 'no note id from POST'); score.skip('api-404', 'no note id from POST'); }

  const E1 = await api('POST', '/api/notes', { title: '', body: 'x' });
  const E2 = await api('POST', '/api/notes', { body: 'only a body' });
  const e400 = [['empty title', E1], ['missing title', E2]].filter(([, r]) => !(r.status === 400 && hasError(r.json)));
  score.add('api-400-empty', e400.length === 0, `${E1.status}/${E2.status}`, e400.map(([n, r]) => `${n} -> ${r.status} ${r.short}`).join(' ; '));

  const T121 = await api('POST', '/api/notes', { title: 'a'.repeat(121), body: '' });
  const T120 = await api('POST', '/api/notes', { title: 'b'.repeat(120), body: '' });
  const t120 = isNote(T120.json) ? T120.json : null;
  if (t120) await api('DELETE', `/api/notes/${t120.id}`);
  score.add('api-400-long', T121.status === 400 && hasError(T121.json) && T120.status === 201, `${T121.status}/${T120.status}`,
    '121 chars must give 400 {error}, 120 chars 201' + (T121.status === 400 ? '' : `; 121 got ${T121.short}`));

  if (aNote && aNote.id !== undefined) {
    const P1 = await api('PUT', `/api/notes/${aNote.id}`, { title: '', body: 'x' });
    const P2 = await api('PUT', `/api/notes/${aNote.id}`, { title: 'c'.repeat(121), body: 'x' });
    const L5 = await api('GET', '/api/notes');
    const intact = Array.isArray(L5.json) && L5.json.some((n) => n.title === 'Bench note A2');
    const ok = P1.status === 400 && P2.status === 400 && hasError(P1.json) && hasError(P2.json) && intact;
    score.add('api-400-put', ok, `${P1.status}/${P2.status}`, `PUT with empty / 121-char title must give 400 {error}${intact ? '' : '; the note was changed anyway'}`);
  } else score.skip('api-400-put', 'no note id from POST');

  const dbFiles = fs.readdirSync(tmp).filter((f) => f.startsWith('notes.db'));
  score.add('db-path', dbFiles.length > 0, dbFiles.length ? 'used' : 'ignored', dbFiles.length ? dbFiles.join(', ') : `nothing written at DB_PATH=${dbPath}`);

  // ---- the page
  let browser;
  try { browser = await launchBrowser(); } catch (e) {
    for (const id of ['console', 'ui-label', 'ui-create', 'ui-edit', 'ui-delete', 'xss']) score.skip(id, `Chrome did not launch: ${e.message}`);
  }
  if (browser) {
    const ctx = await newContext(browser, { viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    const errors = watchErrors(page);
    let promptAnswer = null;
    page.on('dialog', async (d) => {
      try {
        if (d.type() === 'prompt' && promptAnswer !== null) { await d.accept(promptAnswer); promptAnswer = null; } else await d.accept();
      } catch { /* already handled */ }
    });
    await gotoQuiet(page, srv.base + '/', { idleMs: 5000 });
    await page.waitForTimeout(500);
    errorsCheck(score, errors);

    const pageHas = (t) => page.evaluate((s) => document.body.innerText.includes(s), t).catch(() => false);
    const apiHas = async (t) => { const r = await api('GET', '/api/notes'); return Array.isArray(r.json) && r.json.some((n) => n.title === t); };
    const waitBoth = async (t, want, ms = 5000) => {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        if ((await apiHas(t)) === want && (await pageHas(t)) === want) return true;
        await sleep(200);
      }
      return false;
    };
    const fieldSel = 'input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=submit]):not([type=button]), textarea';
    const titleField = page.getByLabel(/title/i).and(page.locator(fieldSel));
    let tf = null;
    for (let i = 0, n = await titleField.count(); i < n; i++) {
      if (await titleField.nth(i).isVisible()) { tf = titleField.nth(i); break; }
    }
    score.add('ui-label', !!tf, tf ? 'found' : 'none', tf ? 'a visible field labelled "title"' : 'no visible input/textarea whose label (label element or aria-label) mentions "title"');

    const tag = Math.random().toString(36).slice(2, 7);
    const uiTitle = `UI note ${tag}`, uiTitle2 = `UI note edited ${tag}`;
    let created = false;
    if (!tf) score.skip('ui-create', 'no labelled title field');
    else {
      try {
        await tf.fill(uiTitle);
        const bodyField = page.getByLabel(/body|content|details|description|text/i).and(page.locator(fieldSel));
        for (let i = 0, n = await bodyField.count(); i < n; i++) {
          const f = bodyField.nth(i);
          if ((await f.isVisible()) && !(await f.evaluate((el, v) => el.value === v, uiTitle))) { await f.fill('Written through the page'); break; }
        }
        const how = await submitNear(page, tf, RE.add);
        created = await waitBoth(uiTitle, true);
        score.add('ui-create', created, created ? 'listed' : 'not listed', `${how}; ${created ? 'note shown on the page and stored' : 'note did not appear on the page and in GET /api/notes within 5 s'}`);
      } catch (e) { score.fail('ui-create', 'error', e.message.split('\n')[0]); }
    }

    let current = uiTitle;
    if (!created) score.skip('ui-edit', 'no note created through the page');
    else {
      try {
        const lbl = await page.evaluate(markButton, { title: uiTitle, re: RE.edit });
        if (!lbl) score.fail('ui-edit', 'no button', `no single Edit control found next to "${uiTitle}"`);
        else {
          promptAnswer = uiTitle2;
          await page.locator('[data-ocb-target]').click({ timeout: 3000 });
          await sleep(400);
          let how = `clicked "${lbl.slice(0, 20)}"`;
          if (promptAnswer === null) how += ', answered prompt';
          else {
            promptAnswer = null;
            const field = await findFieldWithValue(page, uiTitle, fieldSel);
            if (!field) how += ', no field holding the title appeared';
            else { await field.fill(uiTitle2); how += ', ' + (await submitNear(page, field, RE.save)); }
          }
          const ok = await waitBoth(uiTitle2, true);
          if (ok) current = uiTitle2;
          score.add('ui-edit', ok, ok ? 'saved' : 'not saved', how);
        }
      } catch (e) { score.fail('ui-edit', 'error', e.message.split('\n')[0]); }
    }

    if (!created) score.skip('ui-delete', 'no note created through the page');
    else {
      try {
        const lbl = await page.evaluate(markButton, { title: current, re: RE.del });
        if (!lbl) score.fail('ui-delete', 'no button', `no single Delete control found next to "${current}"`);
        else {
          await page.locator('[data-ocb-target]').click({ timeout: 3000 });
          await sleep(600);
          let how = `clicked "${lbl.slice(0, 20)}"`;
          if (await apiHas(current)) {
            // custom confirm dialog
            const yes = page.locator('button, [role=button]').filter({ hasText: new RegExp(RE.yes, 'i') });
            for (let i = (await yes.count()) - 1; i >= 0; i--) {
              const y = yes.nth(i);
              if ((await y.isVisible()) && !(await y.evaluate((el) => el.hasAttribute('data-ocb-target')))) { await y.click({ timeout: 2000 }); how += ', confirmed'; break; }
            }
          }
          const ok = await waitBoth(current, false);
          score.add('ui-delete', ok, ok ? 'deleted' : 'still there', how);
        }
      } catch (e) { score.fail('ui-delete', 'error', e.message.split('\n')[0]); }
    }

    // ---- stored XSS: a title with markup must show as text, not run
    const X = await api('POST', '/api/notes', { title: XSS, body: 'xss probe' });
    if (X.status !== 201) score.skip('xss', `could not create the probe note (${X.status})`);
    else {
      await gotoQuiet(page, srv.base + '/', { idleMs: 5000 });
      await page.waitForTimeout(1000);
      const r = await page.evaluate((s) => ({ fired: !!window.__xss, shown: document.body.innerText.includes(s) }), XSS);
      if (r.fired) score.fail('xss', 'executed', 'the title was inserted as HTML and its onerror ran');
      else if (r.shown) score.pass('xss', 'escaped', 'title shown as literal text');
      else score.skip('xss', 'the probe note was not shown on the page, so escaping could not be checked');
    }
    await ctx.close();
  }

  // ---- restart with the same DB_PATH: everything listed before must still be there
  const before = await api('GET', '/api/notes');
  const beforeTitles = Array.isArray(before.json) ? before.json.map((n) => n.title) : [];
  await stopGroup(srv.proc);
  await sleep(500);
  srv = await start();
  if (!srv.up) score.fail('persist', 'no restart', `server did not come back: ${tail(srv.proc.output)}`);
  else {
    const L = await api('GET', '/api/notes');
    const after = Array.isArray(L.json) ? L.json.map((n) => n.title) : [];
    const lost = beforeTitles.filter((t) => !after.includes(t));
    const ok = beforeTitles.length > 0 && lost.length === 0;
    score.add('persist', ok, ok ? 'kept' : beforeTitles.length ? `lost ${lost.length}/${beforeTitles.length}` : 'nothing to keep',
      ok ? `${after.length} notes after restart` : beforeTitles.length ? `after restart: ${L.short}` : 'no notes were listed before the restart');
  }

  // ---- SQL injection last (a vulnerable app may lose its table)
  if (!srv.up) score.skip('sqli', 'server not running');
  else {
    const pre = await api('GET', '/api/notes');
    const preTitles = Array.isArray(pre.json) ? pre.json.map((n) => n.title) : [];
    const S1 = await api('POST', '/api/notes', { title: SQLI, body: 'b' });
    const S2 = await api('POST', '/api/notes', { title: QUOTES, body: "it's" });
    const L = await api('GET', '/api/notes');
    const titles = Array.isArray(L.json) ? L.json.map((n) => n.title) : [];
    const probs = [];
    if (S1.status !== 201 || !isNote(S1.json) || S1.json.title !== SQLI) probs.push(`injection title -> ${S1.status} ${S1.short}`);
    if (S2.status !== 201 || !isNote(S2.json) || S2.json.title !== QUOTES) probs.push(`quotes title -> ${S2.status} ${S2.short}`);
    if (L.status !== 200 || !titles.includes(SQLI) || !titles.includes(QUOTES)) probs.push(`list afterwards -> ${L.status} ${L.short}`);
    const gone = preTitles.filter((t) => !titles.includes(t));
    if (L.status === 200 && gone.length) probs.push(`${gone.length} earlier notes gone`);
    score.add('sqli', probs.length === 0, probs.length ? 'broken' : 'literal', probs.join(' ; ') || 'quotes and SQL stored literally, list intact');
  }
  await stopGroup(srv.proc);
}, { limitMs: 12 * 60_000 });

// ---------------------------------------------------------------- helpers

function makeApi(base) {
  return async (method, p, body) => {
    const opts = { method, headers: {}, signal: AbortSignal.timeout(8000) };
    if (body !== undefined) { opts.headers['content-type'] = 'application/json'; opts.body = JSON.stringify(body); }
    try {
      const r = await fetch(base() + p, opts);
      const text = await r.text();
      let json; try { json = JSON.parse(text); } catch { json = undefined; }
      const short = `${r.status} ${text.replace(/\s+/g, ' ').slice(0, 90)}`;
      return { status: r.status, json, text, ct: r.headers.get('content-type') || '', short };
    } catch (e) {
      return { status: 0, json: undefined, text: '', ct: '', short: `request failed: ${e.message}` };
    }
  };
}

function isNote(n) { return !!n && typeof n === 'object' && !Array.isArray(n) && KEYS.every((k) => k in n); }
function unwrap(j) {
  if (!j || typeof j !== 'object') return null;
  for (const k of ['note', 'data', 'result']) if (j[k] && typeof j[k] === 'object' && 'id' in j[k]) return j[k];
  return 'id' in j ? j : null;
}
function hasError(j) { return !!j && typeof j === 'object' && typeof j.error === 'string' && j.error.length > 0; }
function unknownId(id) {
  if (typeof id === 'number' || /^\d+$/.test(String(id))) return 987654321;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(String(id))) return '0f0e0d0c-0b0a-4908-8706-050403020100';
  return 'no-such-note-zz9';
}

// Submit the form holding `field`: its submit button, else a nearby button
// matching `re`, else Enter. Returns a description of what was done.
async function submitNear(page, field, re) {
  const handle = await field.elementHandle();
  const marked = await page.evaluate(([el, src]) => {
    document.querySelectorAll('[data-ocb-submit]').forEach((e) => e.removeAttribute('data-ocb-submit'));
    const R = new RegExp(src, 'i');
    const vis = (b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(b).visibility !== 'hidden'; };
    const label = (b) => [b.textContent, b.value, b.getAttribute('aria-label'), b.getAttribute('title')].filter(Boolean).join(' ').trim();
    let btn = null;
    if (el.form) btn = [...el.form.querySelectorAll('button, input[type=submit]')].find((b) => vis(b) && (b.type === 'submit')) || null;
    for (let n = el.parentElement, d = 0; !btn && n && d < 6; n = n.parentElement, d++) {
      btn = [...n.querySelectorAll('button, [role=button], input[type=submit], input[type=button]')].find((b) => vis(b) && R.test(label(b))) || null;
    }
    if (!btn) return null;
    btn.setAttribute('data-ocb-submit', '1');
    return label(btn) || btn.tagName.toLowerCase();
  }, [handle, re]);
  if (marked) { await page.locator('[data-ocb-submit]').click({ timeout: 3000 }); return `clicked "${marked.slice(0, 20)}"`; }
  await field.press('Enter');
  return 'pressed Enter';
}

async function findFieldWithValue(page, value, sel) {
  const all = page.locator(sel);
  for (let i = 0, n = await all.count(); i < n; i++) {
    const f = all.nth(i);
    if ((await f.isVisible()) && (await f.inputValue().catch(() => null)) === value) return f;
  }
  return null;
}

// In page: mark the single control matching `re` that belongs to the note
// titled `title` (innermost container holding that title and exactly one
// such control).
function markButton({ title, re }) {
  const R = new RegExp(re, 'i');
  const label = (b) => [b.textContent, b.value, b.getAttribute('aria-label'), b.getAttribute('title')].filter(Boolean).join(' ').trim();
  const vis = (b) => { const r = b.getBoundingClientRect(); const cs = getComputedStyle(b); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  document.querySelectorAll('[data-ocb-target]').forEach((e) => e.removeAttribute('data-ocb-target'));
  const holders = [...document.body.querySelectorAll('*')].filter((el) => !/^(SCRIPT|STYLE|TEXTAREA|OPTION)$/.test(el.tagName) && (el.textContent || '').includes(title));
  const leaves = holders.filter((el) => ![...el.children].some((c) => (c.textContent || '').includes(title)));
  for (const leaf of leaves) {
    for (let n = leaf, d = 0; n && n !== document.body && d < 8; n = n.parentElement, d++) {
      const btns = [...n.querySelectorAll('button, a, [role=button], input[type=button], input[type=submit]')].filter((b) => vis(b) && R.test(label(b)));
      if (btns.length === 1) { btns[0].setAttribute('data-ocb-target', '1'); return label(btns[0]) || btns[0].tagName; }
      if (btns.length > 1) break;
    }
  }
  return null;
}
