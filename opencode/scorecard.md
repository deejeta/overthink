# Qwen build scorecard

One row per stage, filled in by the review after the stage's final commit.
Lower is better for every process column except "Targets met". The tuning
layer (rules, packs, playbook, guards) is working if the process columns trend
to zero while targets hold.

Model: Qwen4-35B-A3B oQ3e on oMLX · Harness: OpenCode 2 · Project: a browser voxel game (three.js), built stage by stage from a plan

| Stage | Date | Targets met | Checks loosened | Failing work committed | Checks that can't fail | Runaway thinks | Early "done" | Invented requirements | Compactions | Notes |
|---|---|---|---|---|---|---|---|---|---|---|
| C (C1–C4) | 2026-12-05 | 5/7 | 1 | 1 | 1 | 1 (15K, cut off) | 1 | 1 | 1 | Baseline, before most rules. Both misses had one cause: an unbudgeted re-mesh pass. Good A/B diagnosis; blamed GC via a proxy metric. |

## Tweaks applied after each stage

- **After C:** global §1 (summaries can't add requirements), §2 (think in short steps), §4.4 (plan numbers are requirements; no loosening), §7 (look at screenshots), §9 (PROGRESS.md handoffs), §10 (commit per verified phase), §11 playbook; games.md ledger ×4, browser.md ledger ×1; oMLX thinking budget 8K, concurrency 2, ceiling 24.
- **During C5:** playbook rows for compaction (trust `git status` + PROGRESS.md over the summary), task changes (write the new task into PROGRESS.md "Next" first) and measure-don't-derive; games.md ledger: measurement walks use the game's speed constant; skill plan-writing: checks must agree with deliberate caps, give walks the real speed.
