# Pack: browser (base for every web app, site, game or animation)

## Measure the page, then look at it

- "It builds" and "no errors in the terminal" say nothing about the page. The
  page is checked in a headless browser, by the project's smoke/browser script
  if it has one (`npm run smoke`, `npm run test:e2e`, ...). Run it and paste the
  output.
- If the project has no browser check and the task is more than a one-line
  change, say so in the report and propose one. Add `playwright-core` only if
  the task allows new dev dependencies. Core of a check (Chrome is installed):

```js
import { chromium } from 'playwright-core'
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
const errors = []
// 404s are reported with their URL below; skip Chrome's duplicate console line
// (it also fires for the favicon Chrome requests on its own)
page.on('console', m => m.type() === 'error'
  && !m.text().startsWith('Failed to load resource') && errors.push(m.text()))
page.on('pageerror', e => errors.push(String(e)))
page.on('response', r => r.status() >= 400 && errors.push(`${r.status()} ${r.url()}`))
await page.goto(url, { waitUntil: 'networkidle' })  // url: where your server listens
// assert real things here: element counts, text, computed styles, pixels
await page.screenshot({ path: `${process.env.TMPDIR ?? '/tmp'}/smoke.png` })
console.log(errors.length ? `FAIL\n${errors.join('\n')}` : 'PASS no errors')
await browser.close(); process.exit(errors.length ? 1 : 0)
```

  The script starts its own server (spawn `vite`/`vite preview`/a static
  server on a spare port) and kills it at the end. Never leave one running.
- Console errors, uncaught exceptions and 4xx/5xx responses (missing images,
  fonts, modules) are failures, not noise.
- Then look: open the screenshot PNG with your read tool and compare it with the
  brief (layout, colours, text legible, nothing overlapping or cut off). Report
  what you see separately from the measured numbers.
- Check at a phone width (390×844) as well as desktop when layout matters.

## Modules and paths

- Named vs default imports must match the export exactly. Check the exporting
  file before writing the import.
- macOS ignores filename case; web hosts don't. `./Hero.js` and `./hero.js` are
  different files once deployed. Match case exactly.
- Without a bundler, browser import paths need the file extension (`./util.js`).
- Browser code has no Node APIs (`fs`, `path`, `require`, `process`). In Vite,
  env vars are `import.meta.env.VITE_*`; anything else is undefined.
- Vite serves `public/` at the site root (`/logo.png`); files under `src/` are
  imported. If the site deploys to a sub-path, set `base` and keep paths relative.
- Use a CDN `<script>` only if the project already does; otherwise use the
  installed package.

## Events and cleanup

- Every `addEventListener`, `setInterval`, `requestAnimationFrame` loop and
  observer you start needs a matching stop on teardown or re-init. Watch for
  listeners added twice (hot reload, re-mount, restart).

## Lessons from reviews (append one line per real mistake: date, what, rule)
- 2026-12-05: a code comment claimed `arr.length = 0` keeps the array's backing store for reuse (false in V8) → don't state engine or runtime behaviour in a comment unless you measured or looked it up.
- 2026-12-05: PROGRESS.md described a screenshot ("coherent render") that was never opened in the session → describe a screenshot only after reading the image file in this session; otherwise say it was saved but not looked at.
- 2026-12-06: smoke printed an idle frame-interval baseline from the rAF timestamp beside a walk measured with performance.now(); the rAF timestamp snaps to vsync (worst 16.8 vs 19.2 ms standing still), so the comparison flattered the baseline → two numbers printed side by side for comparison must be measured with the same clock and method.
- 2026-12-07: PROGRESS.md called a mismatch breakdown copied from the task "my own baseline run" (the session measured only the total) → attribute every number you write down: "I measured" only for output of a command you ran; numbers taken from the task are "the reviewer measured".
- 2026-12-07: smoke's settleMeshes reset its "stable since" timer on every 500 ms poll, so "unchanged for 1.5 s" could never be true; every call waited its 30 s timeout and `.then(() => true, () => false)` hid it (90 s per smoke run, since Stage D step 3) → restart a stability timer only when the value changes, and print or fail when a wait times out; a wait whose result is discarded is a sleep.
