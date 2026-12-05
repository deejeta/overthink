# Memory profiles

The 32 GB profile is measured. The others are starting points worked out from
the same arithmetic. If you run one, please add your numbers to
[results](../results/README.md) and correct this page.

## How to size it

- **Model:** the memory oMLX reports for the loaded model (`model_memory_used`
  in `/admin/api/stats`, or the admin page). Qwen4's 12.8 GB n-gram table can be
  memory-mapped from SSD (`qwen4_ple_ssd_offload`), so it isn't counted, but
  it needs free page cache to stay fast.
- **KV cache:** about 2 GB per request at 80K tokens of context for this model.
  Every request running at once needs its own.
- **Metal's working-set limit** is shared with macOS, WindowServer and your
  apps. It was 25.0 GiB on the 32 GB machine; oMLX shows yours.
- **oMLX's memory ceiling** must leave a margin under that limit. Going right
  up to it caused a Metal out-of-memory GPU failure; one GiB below it gave
  clean rejections instead.

## 32 GB (M1 Max, measured)

| Setting | Value | Why |
|---|---|---|
| Model | `Qwen4-35B-A3B-oQ3e-mtp` | 17.25 GB loaded; the 4-bit (21.3 GB) was memory-bound with normal apps open |
| oMLX `memory_guard_tier` | `custom`, ceiling 24 GiB | 25 caused a Metal OOM |
| oMLX `max_concurrent_requests` | 1 | two ~80K-token requests at once failed the session at 4 and at 2 |
| oMLX thinking budget | enabled, 8192 tokens | stops runaway thinking before the output cap |
| oMLX `qwen4_ple_ssd_offload`, `mtp_enabled` | on | n-gram table from SSD; multi-token prediction for speed |
| OpenCode model `limit` | context 131072, output 16384 | ~115K usable input before compaction |
| Other apps | close other model servers; keep browsers light | a second model or heavy browser makes it 10–25× slower |

## 48 GB (not yet measured)

The 4-bit build (21.3 GB) should leave room for its KV cache and a normal
desktop. Expect to keep concurrency low for long contexts. Worth measuring:
whether 4-bit loops less than 3-bit on the same replayed prompts
([sampling experiments](../docs/sampling-experiments.md)).

## 64 GB and up (not yet measured)

Room for higher-precision builds (6-bit, 8-bit) and for 2 concurrent requests,
so OpenCode's background jobs stop queueing behind the main step. The most
useful thing a 64 GB+ owner can contribute is the same replay set run on 3-, 4-
and 8-bit builds: loop rate by quantization is exactly the number nobody has
published for agent work.
