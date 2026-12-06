# The build benchmark (oc-bench)

Measures how well the local coding model (Qwen4 via the OpenCode CLI on oMLX) builds
four typical projects from a fixed brief: a one-page **site**, a notes **app**
(Node + SQLite), a brick-breaker **game** and an animated landing hero (**animation**).
Each run is scored by automated checks; runs are comparable over time because the
briefs and checks stay fixed.

## Run it

```sh
oc-bench run site        # new run folder + OpenCode on the brief + scoring (uses the model!)
oc-bench report          # table of all runs
```

Only start `run` when nobody else is using the model; it occupies oMLX for the whole build.
Other commands:

| command | what it does |
|---|---|
| `oc-bench new <type>` | make `runs/<type>-<YYYYMMDD-HHMM>/`, `git init`, copy the brief to `BRIEF.md`, run `oc-rules --packs ...` |
| `oc-bench run <type>` | `new`, then `~/.opencode/bin/opencode run --auto --title "bench <type>" "$(cat BRIEF.md)"` in it |
| `oc-bench check <dir>` | (re)score a folder; type comes from `run.json` or the folder name (`--type` overrides) |
| `oc-bench report` | type, date, passed/total, minutes, completion tokens, steps, failed checks |
| `oc-bench selftest` | score every fixture; good ones must pass everything, bad ones must fail something |

Types: `site`, `app`, `game`, `animation`. Rule packs given to `oc-rules`: site = browser,web-site;
app = browser,web-app,backend,database,security; game = browser,games,art; animation = browser,animation.

## What a run leaves behind

`runs/<type>-<stamp>/` holds the model's project plus:
- `run.log`: OpenCode output with start/end times and exit code
- `run.json`: wall time, plus totals from `~/.omlx/logs/server.log` `Chat completion:` lines
  logged between start and end (steps, completion tokens, generation seconds, max prompt size,
  finish reasons; `length` means a step hit the output cap). The log has no session id, so
  anything else using oMLX during the run is counted too.
- `score.json`: `{type, checks:[{id, ok, value, detail}], passed, total}`; `ok` is `null` for SKIP
- `check.log`: the PASS/FAIL/SKIP lines

## The checks (`checks/<type>.mjs <project-dir>`)

Each check installs, builds, serves (static `dist/` on a free 41xxx port, or `npm start`
with `PORT`/`DB_PATH`), measures in headless Chrome (`playwright-core`, channel `chrome`),
prints one line per check, writes `score.json`, kills what it started and exits 0.
The project may sit in a subfolder (found up to two levels down).
**Every type has a fixed list of checks and a SKIP counts as not passed**, so a project that
doesn't build scores 2/19, not 2/2.

- **all**: `npm install`, `npm run build` → `dist/index.html`; no console errors, uncaught
  exceptions, 4xx/5xx or failed same-origin requests on load (favicon ignored).
- **site** (19): hero (name + tagline, h1 is one of them), one `<h1>`, no skipped heading levels,
  all six menu items each next to its own price, both hours lines, address, phone + email,
  no other phone numbers or emails (text, `tel:`/`mailto:`, JSON-LD), a visible "map" label and
  no real map embed, no sideways scroll at 360 and 390 px, every `<img>` has `alt`, `lang` +
  `<title>` + meta description + viewport, WCAG AA contrast of all visible text against what is
  painted behind it (text over images/gradients skipped), ≤ 1 MB transferred.
- **app** (22): `npm test` (with `CI=1` and its own port/DB), server answers on `PORT`, `/` is HTML,
  the full API contract (201/200/204, newest first, `updated_at` changes, 404 `{error}` for
  unknown ids, 400 `{error}` for empty/missing/121-char titles on POST and PUT, 120 chars OK),
  data written to `DB_PATH`, no console errors, a field labelled "title", create/edit/delete
  through the page, an XSS title doesn't run, notes survive a restart, SQL-ish and quote-filled
  titles stored literally.
- **game** (22): canvas drawn (not one flat colour), `window.game` shape, starts `ready`/3 lives/
  score 0, 50 bricks, Space → `playing`, ArrowRight/ArrowLeft/D/A each move the paddle, paddle
  stays inside when held 3 s each way, ball moves and stays inside the side/top walls for 10 s of
  autopilot play, bricks break and score rises, a missed ball costs one life, three misses →
  `over`, Space restarts with fresh values, rAF frame time p95 < 20 ms over 3 s of play
  (rAF timestamps snap to the frame grid, so this counts dropped frames, not jitter; see
  [observations](observations.md#measuring-frame-time-in-headless-chrome)).
- **animation** (16): headline (first h1), subtext (first `<p>` after it), "Pre-order" button and
  lamp (largest svg near the top) found; lamp is inline `<svg viewBox>` or an SVG file; something
  is still fading 100 ms after DOMContentLoaded; nothing is shown, hidden, then animated (flash);
  each fades and they pass 50 % opacity in brief order; each slides up ≥ 4 px; by 1.5 s headline,
  subtext and button are opaque with no translate/scale left and the lamp is opaque (an idle float
  is allowed); no layout properties animate (keyframes, transitions or sampled
  `top/left/width/height/margin/padding`); feature cards below the fold at 1280×720 are hidden,
  then fade and slide in when scrolled to. Reduced motion (as the animation rule pack says, "a fade
  or the final state"): from 100 ms after load nothing slides or scales (translate under 2 px,
  scale 1, page position not changing), and the hero is opaque by 800 ms after load; cards must
  not move and be opaque within 800 ms of scrolling to them.

## Fixtures

`fixtures/<type>-good` and `<type>-bad` prove each check can tell good from bad
(`oc-bench selftest`, about 2.5 minutes). Any other `fixtures/<type>-<name>` must pass every check
and any `<type>-bad*` must fail some: `animation-fade` (opacity-only fades under reduced motion)
and `animation-float` (lamp floats after its entrance) guard against over-strict checks. They have no dependencies of their own: Vite comes from
`fixtures/node_modules` and the app uses Node's built-in `node:sqlite`. Run folders can't see
that Vite install, so a model project must declare its own dependencies (but note it *can*
resolve `playwright-core` from `~/oc-bench/node_modules`).

## Caveats

Frame time is headless Chrome's rAF cadence and suffers if the Mac is busy (for example if
oMLX is generating for someone else while a check runs). The UI edit/delete checks find
controls by text ("Edit", "Delete", "Save", ...) and handle `confirm()`/`prompt()` and simple
confirm modals; unusual interactions (double-click to edit, contenteditable) will fail them.
The win screen is not tested.

