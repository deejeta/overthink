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

## Reasoning

- **Runaway thinking.** Designing a whole stage in one go, it reasoned for
  about 15K tokens, hit the 16K output cap and lost 8 minutes of work. Another
  time it repeated "OK, now I can…" for 6 minutes without an edit.
- **"Actually, wait…" circling** is constant. Much of it is useful: its best
  catches came out of these moments. Some of it goes round the same point many
  times.
- **A thinking budget fixed the damage.** With oMLX's per-model budget at 8,192
  tokens: 378 replies, none cut off; the budget fired about 8 times and every
  time the model closed its thinking and went on to a tool call. A typical think
  is about 1K tokens.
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
| Context compaction | summaries invented a requirement and reset the task | still routine on long stages (9 in C5, 25 in D: about every 30 minutes once the prompt nears ~110K tokens), but after the compaction playbook row (added early in C5) the reviews found no invented requirement or reset task |

One project, one stage at a time, and no controlled comparison: treat this as
a field report. `bin/oc-bench` with and without the rules is the proper test.

An earlier version of this table said C5 and D had no compactions. That was
our counting error: OpenCode 2 records compactions as `session_message` rows
of type `compaction`, not as session parts.

**Rules reload live.** OpenCode re-reads its rule files during a session. Twice,
a ledger line added during review changed the model's work within minutes,
before any message was sent: it fixed the ambient-occlusion bug, and it put
its per-frame work under a budget. Lines that named the exact bad expression
or number got acted on. A line that only described the symptom ("sky 0 one
way, 10 the other") didn't.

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
