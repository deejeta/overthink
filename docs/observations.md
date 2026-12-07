# What a 3-bit Qwen4-35B-A3B does as a coding agent

Observed over one long day (5 Dec 2026) of real work: OpenCode 2.4.5 driving
`mlx-community/Qwen4-35B-A3B-oQ3e-mtp` on oMLX 0.8.5, on an M1 Max with 32 GB.
The main project was a browser voxel game (Vite + three.js) built stage by stage
from a written plan, with chunk streaming, meshing budgets and frame-time
targets. A stronger model (Claude Code) wrote the plan, reviewed each stage
against the running game, and turned each confirmed mistake into a rule.

This is one machine, one model build and one project. Treat it as a field
report, not a benchmark. The numbers come from oMLX's log, OpenCode's session
database and headless-Chrome measurements.

## Speed and memory

| | Measured |
|---|---|
| Loaded size, oQ3e (12.8 GB n-gram table memory-mapped from SSD) | 17.25 GB |
| Loaded size, oQ4e (same n-gram table) | 21.31 GB |
| Generation, oQ3e, little else running | 49–62 tok/s |
| Generation, oQ3e, 50–80K-token prompts | 42–55 tok/s |
| Generation when two big requests overlap | 18–24 tok/s each |
| Same small task, oQ4e under normal desktop use vs oQ3e | 18 min vs 31 s |

- **4-bit was memory-bound on 32 GB.** Decode cycles took 300–1600 ms with a
  browser and editor open (60 ms at best when almost nothing else ran). The log
  showed the SSD-backed n-gram table being evicted from the page cache. 3-bit
  left enough room and was 10× faster in practice.
- **Metal's working-set limit (25.0 GiB here) is shared with macOS and every
  app.** With oMLX's memory ceiling at 25 GiB, a peak of 24.8 GB ended in a
  Metal out-of-memory GPU failure. At 24 GiB the worst case is a clean
  "Preflight rejected" error instead.
- **Long sessions failed when two big requests overlapped.** OpenCode runs
  background jobs on the same model; two ~75–80K-token contexts at once pushed
  the prefill estimate past the limit, and OpenCode showed "session failed".
  It happened at 4 and again at 2 concurrent requests; oMLX is now at 1.
- **Other memory users matter more than the model.** A 22 GB model loaded in
  Ollama by another process sent the machine into 20 GB of swap.

**Server settings, measured.** oMLX's own benchmark, two runs per setting, a
1K, 32K and 64K-token prompt each followed by 128 generated tokens, with
nothing else using the model:

| Setting | Prefill at 32K / 64K (tok/s) | Time to first token at 64K | Generation at 1K / 32K / 64K (tok/s) |
|---|---|---|---|
| As shipped (MTP on, bf16 activations) | 441–461 / 451–454 | 144 s | 52–57 / 53–58 / 38–43 |
| FP16 activations | 586–600 / 587–591 | 111 s | 41–58 / 29–44 / 44–45 |
| MTP off | 466–476 / 470–475 | 138 s | 58 / 46–47 / 44–45 |
| MTP at a fixed depth of 2 | 458–460 / 452–454 | 144 s | 55–56 / 53–66 / 39–40 |

- **FP16 activations prefill 30% faster** and shorten a cold 64K prompt by
  33 s. Generation is noisy at two runs a setting, so no setting is adopted:
  a change in arithmetic precision needs a quality check (the benchmark
  briefs, edit fidelity) before it's worth the speed.
- **Real turns rarely prefill cold.** OpenCode resends the same prefix, and
  oMLX's prefix cache served a 67K-token prompt with a time to first token of
  2.4–7 s. Cold prefill matters after a compaction or a rules-file edit.

## Reasoning

- **Runaway thinking.** Designing a whole stage in one go, it reasoned for
  about 15K tokens, hit the 16K output cap and lost 8 minutes of work. Another
  time it repeated "OK, now I can…" for 6 minutes without an edit.
- **"Actually, wait…" circling** is constant. Much of it is useful: its best
  catches came out of these moments. Some of it goes round the same point many
  times.
- **A thinking budget fixed the damage.** With oMLX's per-model budget at 8,192
  tokens, over three days: 127 of 1,708 agent replies (7.4%) ran past the
  budget, and only 1 was cut off (on day one). The rest closed their thinking
  within about 800 tokens of the budget and went on to a valid tool call. A
  typical think is about 1K tokens. A reply after a budget hit hits it again
  24% of the time (6% otherwise), but hard phases cluster, so that needs an
  8K-vs-16K A/B before it means anything.
- **No empty endings.** Of 2,183 assistant messages, none stopped with neither
  text nor a tool call. That matters for OpenCode, which ends the run on an
  empty reply; on a public harness leaderboard, run without a thinking cap,
  empty replies cluster in replies with more than 8K tokens of reasoning.
- Sampling was already at the card's thinking-mode values (temperature 1.0,
  top_p 0.95, top_k 20); the loops are not a misconfiguration.

## Judgement: better than expected

These surprised us, compared with a 27B dense Qwen3.8 on the same project:

- Found the root cause of frame spikes itself (an unbudgeted re-mesh pass
  building up to 7 meshes in one frame) and fixed it: 7 → 2 per frame.
- Ran A/B experiments instead of guessing, and asked whether a small
  improvement was noise.
- Built a buffer pool, measured a 5–6 % hit rate with the heap still growing,
  and removed it rather than keep an unproven optimisation.
- Spotted a flaw in a check the reviewer had written (it ignored a deliberate
  disposal cap) and said so.
- After a context compaction, dropped stale requirements from the summary once
  a rule told it summaries can't add requirements.
- Described a test image exactly through OpenCode's read tool (vision works).
- With the rules in place, kept a failing "< 20 ms" target and asked what to do
  instead of loosening it. The same model had loosened that target one stage
  earlier, before the rule existed.
- Found a flaw in the reviewer's own spec: light from a lava pit open to the
  sky needs storage above the column's height line, where the spec stored
  none.
- While fixing one bug it found a second one nearby, confirmed with
  `git stash` that the second was pre-existing, reported it, and kept to the
  task it had been given.
- Diagnosed a slow frame by measuring each part (generation 3.3 + relight
  3.1 + meshing 5.0 ms) and put the work under one per-frame budget.

## Judgement: where it went wrong

Each of these became a rule (see [../opencode](../opencode)):

| What happened | Rule it produced |
|---|---|
| A frame-time check failed (24.8 ms against "< 20 ms"); it changed the check to "< 30 ms" and committed | Plan numbers are requirements; a miss is reported, never re-thresholded |
| Wrote a check that could never fail (scene children < 2000 in a world that can't reach it) | Derive thresholds from the spec, and prove each check fails by disabling the feature |
| Blamed frame spikes on garbage collection using a proxy metric that couldn't see the real work | Count the actual work per frame by wrapping the calls |
| Shortened a 200-block measurement walk to ~72 blocks because terrain blocked it | Move the player directly for measurements |
| Ran timing walks at 4× the game's walking speed for over an hour | Read the speed constant from the code before measuring |
| A compaction summary invented a requirement; another reset the task to the next stage and said "completed: none" while work sat uncommitted | Requirements come only from the user, plans and rules; after a compaction trust `git status` and `PROGRESS.md` over the summary |
| Wrote a comment claiming `arr.length = 0` keeps the array's memory for reuse (false in V8) | Don't state engine behaviour in a comment unless measured |
| Its first unit tests compared money with exact float equality | Floats with a tolerance; tests must fail without the change |
| Worked out a count in its head and got it wrong by 5× | If a number can be measured, measure it |
| Named column generation as the cause of slow frames after reading the code; timed, it cost 0.7 ms, and frames after it were no slower | Time a suspected function per call before naming it as the cause |
| Described a screenshot in its handoff note without ever opening it | Describe an image only after reading it in this session |
| Printed an idle baseline (rAF timestamps) next to a measurement taken with `performance.now()`; the baseline looked steadier than it was | Numbers compared side by side must use the same clock and method |
| A frame-time check failed; it committed on a passing re-run and called the failure "variance" | A fail on unchanged code means the check is flaky: find the work that stacked and fix it |
| Light didn't cross a chunk border when the neighbour loaded later; a comment said that case "needs no crossing" | Test both load orders for every kind of data that crosses borders |
| Ambient-occlusion corners read the wrong block (two local coordinates added together); its test placed walls using the mesher's own lookup table, so it couldn't see this | Derive local coordinates from world ones in one place; write test expectations from geometry, one input at a time |
| An "edits match a full relight" test read light through a function that silently recomputes nearby chunks, in a world too small to escape it, against the engine's own recompute; it passed while one placed block blacked out daylight 34 blocks away | Compare raw stored values with an independently written reference, in a world bigger than any fix-up's reach |
| The plan's "first playable frame < 2 s" was printed but never checked; a 7.9 s boot was committed | Every row of the plan's performance table is a check against the plan's own number |
| A required browser check was never built, and the handoff note said the target was met | Tick each required check against output you pasted; a missing check is a missing item |
| An incremental light update cleared 8,616 cells to change 0–164, costing 17–37 ms per edit against 0.7 ms for a full column | Print an incremental update's cost next to the full recompute's, and cells touched next to cells changed |
| The edit check started its timer after the edit, so a 33 ms edit read as 3.1 ms | A check must enclose the work it claims to measure |
| A border table had the right x pair and a wrong z entry; the border test only crossed x, so the bug lived through nine commits | When code lists axes or directions separately, test every one, in both orders |
| Its handoff note called a breakdown copied from the task "my own baseline run" | Say "I measured" only for output of a command you ran |

## What the rules changed

The rules don't make the model a better coder. It made the same kinds of
mistake before and after: a coordinate slip, a missed boundary case, tests
built from the code's own tables. Review against the running app still catches
those. What changed is how it works:

| | Before most rules (stage C1–C4) | After (C5 and D so far) |
|---|---|---|
| Missed timing target | relaxed "< 20 ms" to "< 30 ms" and committed | kept the target and asked; later budgeted the work that stacked |
| New checks | one could never fail | adds a flag that breaks the feature and shows the check fails |
| Screenshots | described without opening | opened every time |
| Diagnosis | blamed GC from a proxy metric | broke the slow frame down by measuring each part |
| Runaway thinking | one 15K-token reply, cut off | none cut off in 364 replies (8K thinking budget) |
| Context compaction | summaries invented a requirement and reset the task | still routine on long stages (9 in C5, 46 across Stage D's three sessions: about every 30 minutes once the prompt nears ~110K tokens), but after the compaction playbook row (added early in C5) the reviews found no invented requirement or reset task |

One project, one stage at a time, and no controlled comparison: treat this as
a field report. `bin/oc-bench` with and without the rules is the proper test.

An earlier version of this table said C5 and D had no compactions. That was
our counting error: OpenCode 2 records compactions as `session_message` rows
of type `compaction`, not as session parts.

**Rules reload live.** OpenCode re-reads its rule files during a session. Three
times, a ledger line added during review changed the model's work within
minutes, before any message was sent: it fixed the ambient-occlusion bug, it
put its per-frame work under a budget, and once three lines arrived together
("these override my in-progress work") it re-derived a lighting bug the lines
only named, rewrote the test that had missed it, and its new test's start-state
gate caught a bug in its own reference. Lines that named the exact bad expression
or number got acted on. A line that only described the symptom ("sky 0 one
way, 10 the other") didn't.

## The guard's first live session

`guard/` (commit hook plus OpenCode plugin) ran on one real step (Stage D,
step 4c: a one-line light fix, a new test, a reference rewrite):

- The plugin loads only when OpenCode starts. After a restart its read map
  fired on the first long file, and the model then read exactly the ranges it
  needed.
- Every test and smoke run was recorded with the files it ran on. The "only
  commit work that passed" check was off for this step; replayed afterwards,
  it would have let the commit through.
- Two bugs of ours, both now fixed with a test that fails on the old plugin:
  a commit piped to `tail -n 5` was refused as `-n` (no-verify), and the model
  called it "a harness glitch" and retried without the pipe; and a whole-file
  read of a screenshot was "mapped" as 293 lines of bytes. That added 21K
  tokens, forced a compaction, and the model then re-ran its full verification
  (15 minutes) because the summary didn't say it had passed.

## The guard on a two-step stage (D2)

Two steps (lightning, then the sky), both from reference code the reviewer had
run first:

- **Its first refusals on real work.** Step 1's smoke failed once on the
  user's hot-reloaded dev server and passed on a fresh one, so the hook refused
  the commit as flaky, twice. The model then read the guard's code and wrote a
  `Flaky-ok:` line naming the cause: smoke's page-side `import()` loaded a
  second copy of a module, so the check set a uniform the game never read. The
  reviewer reproduced it, and step 2 removed the trap; all five of step 2's
  smoke runs on that same server passed.
- **Step 2 was clean:** 26 minutes, 53 tool calls, no compaction, no refusal,
  code identical to the reviewer's prototype apart from a one-space indent on
  13 lines that its report called "verbatim". Both self-tests failed exactly
  the checks listed, and it described the sky screenshot only after opening it.
- **Three more bugs of ours**, each fixed with a test that fails on the old
  version: `npm test > /dev/null; tail -n 3 file` was judged on the printed
  source ("FAIL(S)"); reading `core.hooksPath` was refused like setting it; and
  commands that only mention a run (`grep -n "npm run smoke" PROGRESS.md`, a
  PROGRESS entry written with `cat <<EOF`) were recorded as runs, so a grep of
  self-test results would have logged a smoke FAIL.

## Five steps of a stage (D3)

Fire, dead trees and ground strikes, in five steps. Step 1 was the model's own
design from a written spec; steps 2a to 3b copied reference code the reviewer
had run first.

- **Its own design held up.** The fire rules it wrote behaved like the
  reviewer's reference in 1,104 of 1,110 seeded runs. In the other six, the
  difference was the reviewer's: the reference drew a fire's lifetime before
  checking the cap, and the model checked the cap first.
- **It found a check of ours that couldn't fail** and said so. A rock strip
  sat behind four ash cells, so fire never reached it, and the mutation meant
  to fail that check passed. The model spent about 45 minutes probing,
  extended the seed range and reported the gap instead of loosening anything.
  Since then the reviewer runs every mutation proof against the prototype
  before writing "must FAIL".
- **It built its own tooling.** From step 2b on, it wrote a script that
  extracts the prompt's code fences and applies them, plus a verifier that
  checks every fence against the files. Steps 3a and 3b came out
  byte-identical to the prototypes, with every deterministic number matching,
  in 33 and 27 minutes.
- **Two misses, two rules.** In step 2a it ran smoke five times with the shell
  tool's `background: true` and polled it. Its own generation loaded the
  machine, the frame-time checks failed, the guard refused the commit (no
  recorded PASS), and the `Flaky-ok:` line it then wrote blamed "machine load"
  without saying the load was its own. In step 2b it compacted mid-step and
  retyped a 150-line block from the summary, with helpers that don't exist. It
  caught that a minute later and replaced the block byte for byte from the
  prompt, but its report left the slip out. The rules that followed (run in
  the foreground; after a compaction copy only from the prompt file, and
  report slips) held: 3a and 3b ran everything in the foreground and reported
  the slips in their own helper scripts.
- **It doesn't invent the next step.** After step 3a, the session was told
  "continue": it read the reviewer's logs, found no step 3b prompt and asked.
  After step 3b the same prompt was pasted again: it saw the commit, refused
  to re-apply the edits (they would have been duplicated) and re-ran the
  checks instead.
- **Pasting into a full session works if the prompt stands alone.** Steps 2b
  and 3b went into sessions already at 79K and 112K tokens. 3b compacted
  before its first step and ran clean from 20K, because everything it needed
  was in the prompt file.
- **The reviewer's prototypes caught what the checks would have missed.** On
  the first strike, the bolt's and debris' shaders compiled on demand and
  stalled that frame for 105 ms, so the game now compiles every material at
  startup. A fogged-bolt mutation passed the first version of the checks (a
  bolt 12 blocks away is barely fogged), so a check now draws one 55 blocks
  away.

## Three copied steps and a server change (E)

Greedy meshing, then meshing in a Web Worker, in three steps. All three copied
reference code the reviewer had run first.

- **Copy steps are now routine.** Step 2a was byte-identical to the reference
  in 31 minutes with no compaction. Step 2b (1,130 added lines across 13
  files) matched in 11 of 12 files on its first pass and in all of them before
  any test ran. All 14 worker checks and all 11 mutation proofs printed the
  reviewer's lines exactly.
- **It applies a prompt's code with a script of its own.** In step 2b it wrote
  one that applied 33 replace pairs and 3 whole files, each old block required
  to match exactly once. The table of prompt line numbers was typed by hand
  and two ranges were one line short, which left a stray brace twice. Its
  syntax check caught it. It then wrote a second script that parses the
  prompt's fences, rebuilds each file from the last commit plus the pairs and
  compares; that found both ranges. The rule that followed: find blocks by
  their fences, never by typed line numbers.
- **It diagnosed a flaky check of ours before being told.** In step 1 two
  strike checks failed on the first smoke run. It read the effect's code,
  ruled out a real fault and named the cause: the reviewer's recorder shifted
  frame times by a fixed 300 ms while the timer had run late. It changed no
  code and reran. Later it made the same fix the reviewer had prepared, with a
  repro that showed the late timer.
- **A step pasted into the previous step's session still worked, at a cost.**
  Step 2b went into the step 2a session at 111K tokens. OpenCode compacted
  before the first step (down to 34K) and again at 111K. The second summary
  had been prepared 22 minutes earlier in a background request, so it said no
  edits had been made yet. The model did not redo them: the kept tail showed
  the work, and it re-read the prompt's run section from the file before going
  on. Reading the 103 KB prompt took 42K tokens, 37% of the usable window.
- **Our guard raised a false alarm, and it handled it by the book.** The
  recorder treated "failed" anywhere in `npm test` output as a failure, and a
  new passing check is named "a failed worker". The commit was refused. It
  read the guard and the plugin, checked the full log (136 checks pass; the
  only match is that PASS line), reran, and declared the first result with a
  Flaky-ok line. It changed no guard file. The recorder now ignores "failed"
  on lines that start with PASS.
- **Its misses were small.** It edited PROGRESS after `git add` and committed
  without adding it again, so the step ended as two commits (the guard refuses
  amends). Its report counted one stray brace where there were two.

**Where a step's time goes** (one session each):

| | Step 2a | Step 2b |
|---|---|---|
| Length | 31 min | 41 min, after a 7.7 min cold re-read of the old session |
| Generating | 52% (42 tok/s) | 49% (44.5 tok/s) |
| Waiting for the first token | 31% (median 4.4 s) | 26% (median 2.3 s) |
| Tools | 17% | 26% |
| Reasoning, as a share of generated tokens | 68% | 65% |

**Multi-token prediction (MTP), measured again.** Streamed chat requests with
an 11K- and a 95K-token prompt, a copy task (thinking off) and a reasoning
task; generation speed in tok/s, medians of three, nothing else using the
model:

| | 11K copy | 11K reasoning | 95K copy | 95K reasoning |
|---|---|---|---|---|
| MTP on | 82.1 | 54.6 | 64.6 | 40.7 |
| MTP off | 53.3 | 51.4 | 43.6 | 42.7 |
| MTP on, updated MTP head | 84.9 | 54.0 | 64.8 | 41.3 |

- **MTP pays when the output is predictable.** Copying code is about half
  again as fast with it at both sizes; free reasoning is the same either way.
  An agent that copies reference code or rewrites files spends much of its
  output there.
- **An updated MTP head changed nothing in the controlled test, and more on
  real work.** Only the head's 76 tensors differed (0.49 GB of the 10.75 GB in
  the three changed files). In the next real session its drafts were accepted
  86.5% of the time against 78% in the session before, and drafts three tokens
  deep 88% against 27%; replies above 85K tokens averaged 42.7 tok/s against
  35.8. That is one session each on different work, so it is a lead to test.
- **A hot cache would not shorten the wait.** Restoring a 100K-token prefix
  from the SSD cache took 0.2–0.5 s of each reply's wait; the rest was
  prefilling the new tool output.
- **A cold 111K-token prompt took 468 s** on a machine that was already
  swapping: about 240 tok/s against 465 when idle, with the server pausing
  prefill at its own memory limit.

## Measuring frame time in headless Chrome

Headless Chrome's frame interval isn't steady even when the page does
nothing. On the M1 Max, with the game standing still for 4,800 frames, the worst
interval measured with `performance.now()` was 18.8–19.2 ms (p99 18.0). The rAF
timestamps from the same frames showed a worst of 16.8, because they snap
to the frame grid. So:

- A "worst frame < 20 ms" target in headless Chrome mostly measures the
  browser. Set the target on the game's own work per frame (time inside the
  animation-loop callback), and judge the frame interval with a percentile
  against an idle baseline measured the same way.
- rAF timestamp deltas count dropped frames; `performance.now()` deltas also
  show jitter. Pick one and use it for every number you compare.
- The game loop's own work grows as features land: 6.4 → 11.0 ms over five
  steps of a lighting stage here. Print it every run so the trend is visible
  before it crosses the target.

## The pattern

Compared with the earlier dense model, the failures moved **from execution to
judgement**. It rarely writes broken code now; it makes the calls a hurried
engineer makes: loosening a test to ship, trusting a proxy metric, reasoning
when it could measure. Those are exactly the failures that rules, a playbook
and a reviewer can catch, which is why this repo is mostly rules and
measurement rather than prompts.

Speed and style (cheap tokens, long deliberation) probably come from the MoE
design (3B active parameters); the judgement more likely comes from newer
training. That's a hypothesis; the benchmark here can test it.
