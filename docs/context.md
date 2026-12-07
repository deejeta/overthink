# What fills the context, and two ways to slow it down

A long OpenCode session with Qwen4-35B-A3B on a 131K window compacted 41 times
in one lighting stage, about every 30 minutes once the prompt neared 110K
tokens. A compaction replaces the history with a summary. Afterwards the model
re-reads the files it had open: 26% of all file-read output in the stage was a
re-read made after a compaction.

## Measured in that stage

All numbers are from OpenCode's session database and oMLX's log, for one
project and two sessions.

| Content that enters the context | Characters | Share |
|---|---|---|
| The model's own reasoning | 7,459,212 | 68% |
| Tool output | 3,424,114 | 31% |
| The model's visible text | 177,116 | 2% |

Inside tool output:
- **File reads:** 81%. Whole-file reads are 34% of read output; reads of the same range repeated are 26%, and almost all of those come after a compaction.
- **Test and smoke output:** 5%.

**Earlier reasoning stays in the prompt:**
- OpenCode 2.4.5 sends every earlier `reasoning_content` back on every request. This was checked with a scripted fake model (`guard/fake_model.py`).
- In oMLX's log, 98% of consecutive requests grew by at least 90% of the previous reply, reasoning included.
- Qwen4's chat code keeps reasoning by default (`preserve_thinking`). Setting it to false only drops reasoning from before the last user message. An agent task is one user message followed by hundreds of tool steps, so that setting changes almost nothing.

## Two context savers

**1. Reasoning trim (`bin/oc-capture --trim-reasoning-at TOKENS`).** The capture
proxy sits between OpenCode and oMLX. When a request's estimated size passes the
threshold, it cuts the reasoning of all but the last `--keep-reasoning`
assistant messages (default 8) to their last `--stub-chars` characters (default
240), which usually hold the decision.
- **Why it trims in batches:** trimming changes the start of the prompt, and oMLX's prefix cache only reuses an unchanged start. So the proxy holds the cut point fixed between trims.
- **When the cut moves:** only when the already-trimmed prompt is over the threshold again, and at least twice `keep` whole reasoning blocks have built up since the last cut.
- **After a compaction:** if OpenCode's compaction rewrites the history before the cut point, the cut resets.
- **Fake-model test:** 12 steps with a deliberately tiny threshold. The prompt stayed identical between trims, and the cut moved at most every other step.

**2. Read map (`guard/oc-guard.js`).** A whole-file read of a file over 250
lines returns an outline of its definitions with line numbers, plus the first
80 lines. The model then reads the range it needs. Recomputed on that stage's
real reads, it would have cut whole-file read output by 34% (319,307
characters). That's about 9% of all tool output, before the ranged reads it
causes.

## Not measured yet

Neither saver has been run on the real model. The open questions:
- **Context and time:** do compactions per hour fall, and how does time per step change once trims force re-prefills?
- **Quality:** does trimming old reasoning cost anything? On another harness board, dropping all earlier reasoning cost other models about 20 points; this keeps the recent reasoning whole.

The fair test is the same tasks run with and without each saver, at least 3
attempts each (`bin/oc-bench`), counting compactions, time to done and checks
passed.
