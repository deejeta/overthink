# Results

One row per machine, model build and setting in [results.csv](results.csv).
Add yours with a pull request. Empty cells are fine: a speed row without
benchmark scores is still useful.

| Column | How to get it |
|---|---|
| `date` | when you measured (YYYY-MM-DD) |
| `chip`, `ram_gb` | e.g. `M1 Max`, `32` |
| `model`, `quant` | repo name and build, e.g. `mlx-community/Qwen4-35B-A3B-oQ3e-mtp`, `oQ3e` |
| `server`, `harness` | e.g. `oMLX 0.8.5`, `OpenCode 2.4.5` |
| `loaded_gb` | oMLX `model_memory_used` after load |
| `gen_tok_s` | generation speed from oMLX's `Chat completion:` log lines |
| `prompt_tokens` | prompt size those speeds were measured at |
| `ceiling_gib`, `concurrency` | oMLX memory ceiling and `max_concurrent_requests` that ran without failures |
| `bench_site` … `bench_animation` | `passed/total` from `bin/oc-bench report` |
| `budget_hit_pct` | share of replies where the thinking budget fired (`bin/oc-replay compare`, or count replies just over the budget in the log) |
| `notes` | anything surprising |

Measure with nothing else heavy running, and say so in `notes` if you didn't.
