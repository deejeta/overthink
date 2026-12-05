# Sampling experiments: oc-capture and oc-replay

Model cards give sampling settings tuned on the full-precision model. Qwen4's
card, for thinking mode: temperature 1.0, top_p 0.95, top_k 20, min_p 0,
presence_penalty 0, repetition_penalty 1.0, with presence_penalty 0–2 suggested
"to reduce endless repetition" at some cost. Nobody publishes what works for a
3-bit, 4-bit or 8-bit build driving a coding agent. These tools measure it on
real agent traffic, on your own machine.

## Read this before testing penalties on oMLX

- **`presence_penalty` only sees the last 20 tokens.** oMLX builds its penalties
  with mlx-lm's `make_logits_processors` and passes no `presence_context_size`,
  so the default of 20 applies. A reasoning loop whose period is hundreds of
  tokens never enters that window. (vLLM applies presence penalty to the whole
  output, so results from vLLM users don't transfer.)
- **`repetition_penalty` window can be set per request** with
  `repetition_context_size`. A long window also covers the end of the prompt,
  which is usually the file the model just read, so it may stop the model from
  copying text exactly. That is what the edit-fidelity measure is for.
- **Loops are not the only failure.** On a low-bit Qwen3.6-35B-A3B, most runs
  that hit the length cap were *stalls* (re-checking finished work), not
  verbatim loops, and a plain token budget beat loop detectors (see
  [prior-art.md](prior-art.md)). Measure both: budget hits catch stalls,
  loop-word counts catch circling.

## 1. Capture

`bin/oc-capture` is a pass-through proxy (default :8001) in front of oMLX
(:8000). Point OpenCode's provider `baseURL` at `http://127.0.0.1:8001/v1`
**between sessions**. Every chat request and response is saved under
`captures/` (gzip). Headers, including the API key, are never written; request
bodies contain your code, so `captures/` is git-ignored and stays local.

`captures/index.jsonl` has one line per request, including the sampling values
the harness actually sent (`sampling_sent`). Check that first: if the harness
sends its own temperature or penalties, server-side defaults never apply.

To keep it running across logins, fill in the launchd template:

```sh
sed "s|__REPO__|$PWD|g" launchd/local.oc-capture.plist.template \
  > ~/Library/LaunchAgents/local.oc-capture.plist
launchctl load ~/Library/LaunchAgents/local.oc-capture.plist
```

Run it from the repo root; `$PWD` fills in the path. To
stop capturing, set `baseURL` back to `:8000` and `launchctl unload` the plist.

## 2. Find the loop-prone prompts

```sh
bin/oc-replay list --top 20     # ranked by reasoning length
```

## 3. Replay with different settings

```sh
bin/oc-replay run base  <capture> <capture> --n 10
bin/oc-replay run rep105 <capture> <capture> --n 10 \
  --set repetition_penalty=1.05 --set repetition_context_size=2048
```

Each sample waits until oMLX has been idle for 2 minutes (`--idle`), so it
never queues in front of a live session for long. Sampling at temperature 1.0
is random, so use at least 10 samples per prompt and setting. Results are
appended to `replays/<label>.jsonl`.

## 4. Compare

```sh
bin/oc-replay compare base rep105
```

| Column | Meaning |
|---|---|
| med tok / p90 tok | completion tokens per reply |
| budget% | replies where the thinking budget fired (uses `reasoning_tokens` when the server reports them) |
| med waits | "wait / actually / hmm" in the reasoning |
| fidelity | share of an edit's `oldString` lines found verbatim in the context the model was shown; below 1.0 means it misquoted code |
| bad json | tool calls whose arguments don't parse |
| tok/s | generation speed (penalties add a logits processor; check it doesn't cost speed) |

Confirm any winner with a full `bin/oc-bench run <type>` before adopting it:
fewer loops is no use if the code gets worse.

## Arms worth testing

| Arm | Settings | Why |
|---|---|---|
| base | card defaults | the reference |
| rep103-2k / rep105-2k | `repetition_penalty` 1.03 / 1.05, `repetition_context_size` 2048 | the only long-window penalty oMLX exposes per request |
| pres10 | `presence_penalty` 1.0 (20-token window on oMLX) | shows whether the card's knob does anything here |
| temp07 | temperature 0.7 | a lower temperature for quantized builds; expect *more* loops |

Thinking budget size (oMLX per-model `thinking_budget_tokens`) is a separate
experiment: it can't be set per request, so compare whole sessions.

Please add what you find to [results](../results/README.md), with your
hardware and quantization.
