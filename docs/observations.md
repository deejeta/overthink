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
