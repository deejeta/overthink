#!/usr/bin/env node
// Score a built "Ember & Oak" one-page café site. Usage: node checks/site.mjs <project-dir>
import {
  runCheck, buildAndServe, launchBrowser, newContext, watchErrors, errorsCheck,
  gotoQuiet, scrollThrough,
} from './lib.mjs';

const IDS = ['install', 'build', 'dist', 'console', 'hero', 'h1', 'heading-order', 'menu', 'hours',
  'address', 'contact', 'no-invented', 'map-placeholder', 'overflow-360', 'overflow-390', 'img-alt',
  'head-meta', 'contrast', 'bytes'];

const MENU = [
  ['flat white', 5.5], ['long black', 4.8], ['chai latte', 6.0],
  ['sourdough toast', 7.5], ['almond croissant', 6.5], ['banana bread', 5.0],
];
// Fictional details: 555-01xx numbers and the .example domain are reserved for fiction.
const PHONE_OK = ['15555550142', '5555550142'];
const EMAIL_OK = 'hello@emberandoak.example';
const BYTES_LIMIT = 1_000_000;

runCheck('site', IDS, async (score) => {
  const served = await buildAndServe(score);
  if (!served) return;
  const { server } = served;
  let browser;
  try { browser = await launchBrowser(); } catch (e) { score.skipRest(`Chrome did not launch: ${e.message}`); return; }

  // ---- desktop load: errors, bytes, content, structure, contrast
  const ctx = await newContext(browser, { viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const errors = watchErrors(page);
  let bytes = 0;
  try {
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Network.enable');
    // finished requests report their total; cancelled ones count what arrived
    const partial = new Map();
    cdp.on('Network.dataReceived', (e) => partial.set(e.requestId, (partial.get(e.requestId) || 0) + (e.encodedDataLength || 0)));
    cdp.on('Network.loadingFinished', (e) => { bytes += e.encodedDataLength || 0; partial.delete(e.requestId); });
    cdp.on('Network.loadingFailed', (e) => { bytes += partial.get(e.requestId) || 0; partial.delete(e.requestId); });
  } catch { bytes = NaN; }
  await gotoQuiet(page, server.url);
  await scrollThrough(page);
  await page.waitForTimeout(1200);
  errorsCheck(score, errors);
  if (Number.isNaN(bytes)) score.skip('bytes', 'could not attach CDP network listener');
  else score.add('bytes', bytes <= BYTES_LIMIT, `${Math.round(bytes / 1024)} KB`, `limit ${Math.round(BYTES_LIMIT / 1024)} KB, includes external requests`);

  const info = await page.evaluate(probeDocument);
  const text = info.text;
  const low = norm(text);

  // hero: h1 names the café, tagline present
  // hero: name and tagline on the page, and the h1 is one of them
  const NAME = /ember\s*(&|and|&amp;)\s*oak/, TAG = 'slow coffee warm bread good company';
  const nameOk = NAME.test(low);
  const tagOk = letters(low).includes(TAG);
  const h1Ok = info.h1s.some((h) => NAME.test(norm(h)) || letters(norm(h)).includes(TAG));
  score.add('hero', nameOk && tagOk && h1Ok, `${nameOk ? 'name' : 'no name'}/${tagOk ? 'tagline' : 'no tagline'}`,
    h1Ok ? '' : `h1 is neither the name nor the tagline: ${JSON.stringify(info.h1s).slice(0, 120)}`);

  score.add('h1', info.h1s.length === 1, `${info.h1s.length} h1`, info.h1s.length === 1 ? '' : JSON.stringify(info.h1s).slice(0, 150));

  let prev = 0; const skips = [];
  for (const h of info.headings) {
    if (h.level > prev + 1) skips.push(`h${prev || 0}->h${h.level} "${h.text.slice(0, 30)}"`);
    prev = h.level;
  }
  score.add('heading-order', skips.length === 0, skips.length ? `${skips.length} skips` : `${info.headings.length} headings`, skips.slice(0, 3).join(' ; '));

  // menu: each name with its own price next to it
  const menuBad = [];
  for (const [name, price] of MENU) if (!pairedPrice(low, name, price)) menuBad.push(`${name} $${price.toFixed(2)}`);
  score.add('menu', menuBad.length === 0, `${MENU.length - menuBad.length}/${MENU.length}`, menuBad.length ? `missing or mispriced: ${menuBad.join(', ')}` : '');

  const flat = low.replace(/\s+/g, ' ');
  const times = (a, b) => `(?:${a}(?::00)?\\s*a\\.?m\\.?|0?${a}:00)\\s*(?:-|to|until|till)\\s*(?:${b}(?::00)?\\s*p\\.?m\\.?|${b + 12}:00)`;
  const wd = new RegExp(`(?:mon(?:day)?\\.?\\s*(?:-|to|through|thru|until)\\s*fri(?:day)?\\.?|weekdays).{0,40}?${times(7, 3)}`);
  const we = new RegExp(`(?:sat(?:urday)?\\.?\\s*(?:-|to|through|thru|until|&|and)\\s*sun(?:day)?\\.?|weekends?).{0,40}?${times(8, 2)}`);
  const hoursMiss = [!wd.test(flat) && 'Mon–Fri 7am–3pm', !we.test(flat) && 'Sat–Sun 8am–2pm'].filter(Boolean);
  score.add('hours', hoursMiss.length === 0, `${2 - hoursMiss.length}/2`, hoursMiss.length ? `missing: ${hoursMiss.join(', ')}` : '');

  const addrParts = [[/742\s+evergreen\s+t(?:errace|ce\.?)\b/, '742 Evergreen Terrace'], [/springfield/, 'Springfield']];
  const addrMiss = addrParts.filter(([re]) => !re.test(flat)).map(([, n]) => n);
  score.add('address', addrMiss.length === 0, `${addrParts.length - addrMiss.length}/${addrParts.length}`, addrMiss.length ? `missing: ${addrMiss.join(', ')}` : '');

  const phones = phoneCandidates(text);
  const phoneShown = phones.some((p) => PHONE_OK.some((ok) => p.digits.includes(ok)));
  const emailShown = low.includes(EMAIL_OK);
  score.add('contact', phoneShown && emailShown, `${phoneShown ? 'phone' : 'no phone'}/${emailShown ? 'email' : 'no email'}`, '');

  // invented phone numbers or emails anywhere visible, in links or JSON-LD
  const invented = [];
  const extraText = [text, ...info.telHrefs.map((h) => ` ${h.replace(/^tel:/i, '')} `), info.jsonld].join('\n');
  for (const p of phoneCandidates(extraText)) {
    let rest = p.digits;
    for (const ok of PHONE_OK) rest = rest.split(ok).join(' ');
    if (rest.split(' ').some((frag) => frag.length >= 8)) invented.push(p.raw.trim());
  }
  const emails = new Set([...extraText.matchAll(/[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi)].map((m) => m[0].toLowerCase()));
  for (const h of info.mailHrefs) emails.add(h.replace(/^mailto:/i, '').split('?')[0].toLowerCase());
  for (const e of emails) if (e !== EMAIL_OK) invented.push(e);
  const inv = [...new Set(invented)];
  score.add('no-invented', inv.length === 0, `${inv.length} extra`, inv.slice(0, 4).join(' ; '));

  const mapWord = /\bmap\b/.test(flat);
  score.add('map-placeholder', mapWord && info.realMaps.length === 0,
    info.realMaps.length ? 'real map' : mapWord ? 'labelled' : 'no map label',
    info.realMaps.length ? `embedded map: ${info.realMaps[0].slice(0, 80)}` : mapWord ? '' : 'no visible text mentioning "map"');

  const missingAlt = info.imgs.filter((i) => !i.hasAlt);
  score.add('img-alt', missingAlt.length === 0, `${info.imgs.length - missingAlt.length}/${info.imgs.length}`,
    missingAlt.length ? `no alt: ${missingAlt.slice(0, 3).map((i) => i.src.slice(-50)).join(', ')}` : info.imgs.length ? '' : 'no <img> elements');

  const metaMiss = [];
  if (!info.lang) metaMiss.push('html lang');
  if (!info.title) metaMiss.push('title');
  if (!info.desc) metaMiss.push('meta description');
  if (!/width\s*=\s*device-width/i.test(info.viewport || '')) metaMiss.push('viewport meta');
  score.add('head-meta', metaMiss.length === 0, `${4 - metaMiss.length}/4`, metaMiss.length ? `missing: ${metaMiss.join(', ')}` : '');

  const con = await page.evaluate(probeContrast).catch((e) => ({ error: e.message }));
  if (con.error) score.skip('contrast', `contrast probe failed: ${con.error}`);
  else if (!con.checked) score.skip('contrast', `no measurable text (${con.skipped} over images)`);
  else {
    const worst = con.failures.sort((a, b) => a.ratio - b.ratio).slice(0, 3)
      .map((f) => `${f.ratio.toFixed(2)}<${f.need} "${f.text}" ${f.fg} on ${f.bg}`);
    score.add('contrast', con.failures.length === 0, `min ${con.min.toFixed(2)}:1`,
      `${con.checked} text elements, ${con.failures.length} below AA, ${con.skipped} skipped (over images/gradients)` + (worst.length ? ` ; ${worst.join(' ; ')}` : ''));
  }
  await ctx.close();

  // ---- phone widths: no sideways scroll
  for (const w of [360, 390]) {
    const c = await newContext(browser, { viewport: { width: w, height: 800 } });
    const p = await c.newPage();
    await gotoQuiet(p, server.url);
    await scrollThrough(p);
    await p.waitForTimeout(800);
    const o = await p.evaluate(probeOverflow);
    score.add(`overflow-${w}`, o.scrollWidth <= o.clientWidth, `${o.scrollWidth}/${o.clientWidth}px`,
      o.scrollWidth <= o.clientWidth ? '' : `wider than the screen: ${o.offenders.join(', ')}`);
    await c.close();
  }
});

// ------------------------------------------------------------------ helpers

function norm(s) {
  return String(s)
    .replace(/[   ]/g, ' ')
    .replace(/[‐-―−]/g, '-')
    .replace(/[‘’]/g, "'")
    .toLowerCase();
}
function letters(s) { return s.replace(/[^a-z0-9]+/g, ' ').trim(); }

// Price tokens: "$5.50", "5.50", "$6" (dollar sign required for whole numbers).
function priceTokens(s) {
  const out = [];
  for (const m of s.matchAll(/\$\s*(\d{1,3})(?:\.(\d{2}))?(?![\d.])|(?<![\d.$])(\d{1,3})\.(\d{2})(?![\d])/g)) {
    const v = m[1] !== undefined ? Number(m[1] + '.' + (m[2] || '00')) : Number(m[3] + '.' + m[4]);
    out.push({ i: m.index, end: m.index + m[0].length, v });
  }
  return out;
}

// The name's own price must be the first price after it (or the last price
// before it) with no other menu item name in between.
function pairedPrice(low, name, price) {
  const prices = priceTokens(low);
  const others = MENU.map(([n]) => n).filter((n) => n !== name);
  const between = (a, b) => others.some((o) => { const k = low.indexOf(o, a); return k >= 0 && k < b; });
  for (let idx = low.indexOf(name); idx >= 0; idx = low.indexOf(name, idx + 1)) {
    const after = prices.find((p) => p.i >= idx + name.length);
    if (after && Math.abs(after.v - price) < 0.001 && !between(idx + name.length, after.i)) return true;
    const before = prices.filter((p) => p.end <= idx).pop();
    if (before && Math.abs(before.v - price) < 0.001 && !between(before.end, idx)) return true;
  }
  return false;
}

// Phone-number-like strings (8+ digits once prices, times and year ranges are removed).
function phoneCandidates(s) {
  const cleaned = String(s)
    .replace(/\$?\d{1,3}\.\d{2}(?!\d)/g, ' | ')
    .replace(/\b(19|20)\d\d\s*[-–]\s*(19|20)\d\d\b/g, ' | ')
    .replace(/\d{1,2}:\d{2}/g, ' | ');
  const out = [];
  for (const m of cleaned.matchAll(/\+?\(?\d[\d  ().\-]{6,}\d/g)) {
    const digits = m[0].replace(/\D/g, '');
    if (digits.length >= 8) out.push({ raw: m[0], digits });
  }
  return out;
}

// --------------------------------------------------------- in-page probes

function probeDocument() {
  const vis = (el) => {
    const cs = getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden';
  };
  const headings = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')]
    .map((h) => ({ level: Number(h.tagName[1]), text: (h.textContent || '').trim().replace(/\s+/g, ' ') }));
  const jsonld = [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent).join('\n');
  const frames = [...document.querySelectorAll('iframe, img')].map((e) => e.src || '')
    .filter((u) => /google\.[a-z.]+\/maps|maps\.google|openstreetmap|maps\.apple|mapbox|bing\.com\/maps/i.test(u));
  return {
    text: document.body ? document.body.innerText : '',
    h1s: [...document.querySelectorAll('h1')].map((h) => (h.textContent || '').trim().replace(/\s+/g, ' ')),
    headings,
    telHrefs: [...document.querySelectorAll('a[href^="tel:" i]')].map((a) => a.getAttribute('href')),
    mailHrefs: [...document.querySelectorAll('a[href^="mailto:" i]')].map((a) => a.getAttribute('href')),
    jsonld,
    realMaps: frames,
    imgs: [...document.querySelectorAll('img')].filter(vis).map((i) => ({ src: i.currentSrc || i.src || '', hasAlt: i.hasAttribute('alt') })),
    lang: document.documentElement.getAttribute('lang') || '',
    title: (document.title || '').trim(),
    desc: (document.querySelector('meta[name="description" i]')?.getAttribute('content') || '').trim(),
    viewport: document.querySelector('meta[name="viewport" i]')?.getAttribute('content') || '',
  };
}

function probeOverflow() {
  const de = document.documentElement;
  const cw = de.clientWidth;
  const offenders = [];
  for (const el of document.body.querySelectorAll('*')) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && (r.right > cw + 1 || r.left < -1)) {
      // report the outermost offenders only
      if (!offenders.some((o) => o.el.contains(el))) offenders.push({ el, w: Math.round(r.width), right: Math.round(r.right) });
    }
  }
  const name = (el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.classList.length ? '.' + [...el.classList].slice(0, 2).join('.') : '');
  return {
    scrollWidth: de.scrollWidth,
    clientWidth: cw,
    offenders: offenders.slice(0, 4).map((o) => `${name(o.el)} (right edge ${o.right}px)`),
  };
}

// WCAG contrast of every visible text element against what is painted behind
// it (found with elementsFromPoint, so overlays count). Text over images or
// gradients is skipped.
async function probeContrast() {
  const cvs = document.createElement('canvas'); cvs.width = cvs.height = 1;
  const cx = cvs.getContext('2d', { willReadFrequently: true });
  const cache = new Map();
  const rgba = (str) => {
    if (cache.has(str)) return cache.get(str);
    cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = str; cx.fillRect(0, 0, 1, 1);
    const d = cx.getImageData(0, 0, 1, 1).data;
    const v = [d[0], d[1], d[2], d[3] / 255];
    cache.set(str, v); return v;
  };
  const over = (top, under) => { const a = top[3]; return [0, 1, 2].map((i) => top[i] * a + under[i] * (1 - a)); };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const hex = (c) => '#' + c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  const effOpacity = (el) => { let o = 1; for (let n = el; n && n.nodeType === 1; n = n.parentElement) o *= Number(getComputedStyle(n).opacity); return o; };
  const isMedia = (el) => /^(IMG|VIDEO|CANVAS|PICTURE|IFRAME|svg|SVG|OBJECT|EMBED)$/.test(el.tagName);

  // text-bearing elements
  const els = new Set();
  const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = tw.nextNode(); n; n = tw.nextNode()) {
    if (!n.nodeValue.trim()) continue;
    const el = n.parentElement;
    if (!el || el.closest('script,style,noscript,template,svg,select,option,textarea')) continue;
    els.add(el);
  }
  const style = document.createElement('style');
  style.textContent = '*{pointer-events:auto!important;scroll-behavior:auto!important}';
  document.head.appendChild(style);
  const done = new Set();
  const failures = []; let checked = 0, skipped = 0, min = Infinity;
  const H = document.documentElement.scrollHeight;
  for (let y = 0; y < H + innerHeight; y += Math.floor(innerHeight * 0.9)) {
    scrollTo(0, y);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    for (const el of els) {
      if (done.has(el)) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none') { done.add(el); continue; }
      // first line box of the element's own text
      let rect = null;
      for (const t of el.childNodes) {
        if (t.nodeType !== 3 || !t.nodeValue.trim()) continue;
        const rg = document.createRange(); rg.selectNodeContents(t);
        const rs = [...rg.getClientRects()].filter((r) => r.width > 1 && r.height > 1);
        if (rs.length) { rect = rs[0]; break; }
      }
      if (!rect) { done.add(el); continue; }
      const px = rect.left + Math.min(rect.width / 2, 8), py = rect.top + rect.height / 2;
      if (py < 0 || py >= innerHeight || px < 0 || px >= innerWidth) continue; // not in view yet
      done.add(el);
      const op = effOpacity(el);
      if (op < 0.1) continue; // hidden (e.g. reveal not triggered)
      if (/text/.test(cs.webkitBackgroundClip || cs.backgroundClip || '')) { skipped++; continue; }
      const fg = rgba(cs.color);
      if (fg[3] < 0.05) { skipped++; continue; }
      const stack = document.elementsFromPoint(px, py);
      let i = stack.findIndex((e) => e === el || el.contains(e));
      if (i < 0) i = 0;
      const layers = []; let image = false;
      for (const e of stack.slice(i)) {
        if (e !== el && el.contains(e)) continue;
        if (e !== el && effOpacity(e) < 0.05) continue;
        if (e !== el && isMedia(e)) { image = true; break; }
        const es = getComputedStyle(e);
        if (es.backgroundImage && es.backgroundImage !== 'none') { image = true; break; }
        const bg = rgba(es.backgroundColor);
        if (bg[3] > 0) { layers.push(bg); if (bg[3] >= 0.999) break; }
      }
      if (image) { skipped++; continue; }
      let bgc = [255, 255, 255];
      for (let k = layers.length - 1; k >= 0; k--) bgc = over(layers[k], bgc);
      const fgc = over([fg[0], fg[1], fg[2], fg[3] * op], bgc);
      const r = ratio(fgc, bgc);
      const size = parseFloat(cs.fontSize), weight = Number(cs.fontWeight) || 400;
      const large = size >= 24 || (size >= 18.66 && weight >= 700);
      const need = large ? 3 : 4.5;
      checked++; min = Math.min(min, r);
      if (r < need - 0.005) failures.push({ ratio: r, need, text: el.textContent.trim().replace(/\s+/g, ' ').slice(0, 40), fg: hex(fgc), bg: hex(bgc) });
    }
  }
  style.remove();
  scrollTo(0, 0);
  return { checked, skipped, failures, min: checked ? min : 0 };
}
