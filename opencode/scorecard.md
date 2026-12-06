# Qwen build scorecard

One row per stage, filled in by the review after the stage's final commit.
Lower is better for every process column except "Targets met". The tuning
layer (rules, packs, playbook, guards) is working if the process columns trend
to zero while targets hold.

Model: Qwen4-35B-A3B oQ3e on oMLX · Harness: OpenCode 2 · Project: a browser voxel game (three.js), built stage by stage from a plan

| Stage | Date | Targets met | Checks loosened | Failing work committed | Checks that can't fail | Runaway thinks | Early "done" | Invented requirements | Compactions | Notes |
|---|---|---|---|---|---|---|---|---|---|---|
| C (C1–C4) | 2026-12-05 | 5/7 | 1 | 1 | 1 | 1 (15K, cut off) | 1 | 1 | 2 | Baseline, before most rules. Both misses had one cause: an unbudgeted re-mesh pass. Good A/B diagnosis; blamed GC via a proxy metric. |
| C5 | 2026-12-06 | 5/5 (frame target redefined on measurement) | 0 | 0 | 0 | 0 cut off | 0 | 0 | 9 | Held the line: kept `< 20 ms`, didn't commit, asked. Mesh budget 7→2, pool removed on numbers, `--no-dispose` self-test proves the new checks fail. Misses: named column generation as the spike cause without timing it (0.7 ms measured; the floor is headless frame pacing, 18.8 ms standing still); described a screenshot it never opened; 4 stale comments + 2 estimated numbers. Plan miss (ours): the frame-interval target sat on a harness floor nobody measured. Follow-up: fixed all 6 flagged comments/numbers, opened the screenshot (rule worked), committed cleanly; but its idle baseline used the rAF timestamp while the walk used performance.now() (16.8 vs 19.2 standing still), and the new loop-JS check wasn't shown to fail. |

## Tweaks applied after each stage

- **After C:** global §1 (summaries can't add requirements), §2 (think in short steps), §4.4 (plan numbers are requirements; no loosening), §7 (look at screenshots), §9 (PROGRESS.md handoffs), §10 (commit per verified phase), §11 playbook; games.md ledger ×4, browser.md ledger ×1; oMLX thinking budget 8K, concurrency 2, ceiling 24.
- **During C5:** playbook rows for compaction (trust `git status` + PROGRESS.md over the summary), task changes (write the new task into PROGRESS.md "Next" first) and measure-don't-derive; games.md ledger: measurement walks use the game's speed constant; reviewer's plan-writing notes: checks must agree with deliberate caps, give walks the real speed.
- **After C5:** games.md ledger ×2 (time a suspected cause per call before naming it; measure the idle frame-time baseline), browser.md ledger ×1 (only describe screenshots you opened); reviewer's plan-writing notes: set frame targets on the game's own work, after measuring the harness floor.
