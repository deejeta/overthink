# Prior art: adaptive sampling and loop control for local coding agents

Surveyed 2026-12-05. The goal is middleware between a coding harness (OpenCode)
and a local model server (oMLX) that sets sampling per request and deals with
reasoning loops. This page records what already exists, so we build on it.

## Proxies that already do part of this

| Project | What it does | Gap for us |
|---|---|---|
| [Adaptive-LLM-Sampling](https://github.com/ovadmani-sudo/Adaptive-LLM-Sampling) (Go) | Classifies each request into a task bucket by **keywords in the last user message**, injects per-bucket temperature/top_p/top_k/thinking budget, detects repetition, truncation, bad JSON and empty replies and retries with adjusted settings; aborts runaway reasoning mid-stream. Targets llama-server; names Cline and opencode as clients. | Closest match. Keyword classification misses agent steps (the last message is usually a tool result). Its own README says repetition false positives on agentic output are the main hazard. No measurement of whether penalties break exact copying. llama.cpp only. |
| [ollama-loop-guard](https://github.com/dustinmoon78/ollama-loop-guard) | Watches the stream, cuts the upstream on a loop, injects an intervention ("stop repeating", then thinking off) and regenerates inside the same response. | Ollama only; fixed rules. |
| [hikyaku stream loop detection](https://github.com/wentbackward/hikyaku/blob/main/docs/design/stream-loop-detection.md) | Detects in-stream loops by **deflate compression ratio** of a 2,000-char window, which catches near-repeats that exact matching misses. Aborts by closing the upstream. | A good detector to borrow. |
| [loopshield](https://pypi.org/project/loopshield/), [loopbreaker](https://github.com/TomasJank/loopbreaker) | Agent-level loops: repeated tool-call cycles and similar thoughts across requests. | Different layer (tool trajectories, not decoding). |
| [kimi-rp](https://github.com/iguanesolutions/kimi-rp), [llamaProxy](https://codeberg.org/randysimons/llamaproxy), [sampler](https://github.com/salch-cred/sampler) | Static per-mode or per-virtual-model sampling presets. | No per-request adaptation. |
| [vllm-default-thinking-budget](https://github.com/palmfuture/vllm-default-thinking-budget) | Injects a default thinking budget and presence penalty into vLLM to stop Qwen3 thinking loops. | Static defaults. |

## Server-side work

- vLLM [#52673](https://github.com/vllm-project/vllm/issues/52673) / [PR #52677](https://github.com/vllm-project/vllm/pull/52677): on a detected exact cycle **inside the reasoning section**, force the reasoning-end string so the model answers from what it has. Observed with Qwen3.8-27B under MTP. This is the phase-aware control we want; oMLX has no equivalent.
- Hermes agent [PR #158310](https://github.com/NousResearch/hermes-agent/pull/158310): detects reasoning that restates itself mid-stream and retries once with feedback naming the repeated statements.

## Research worth knowing

- **Loops vs stalls.** [Why Loop Detectors Miss Most Reasoning Stalls](https://mtclinton.com/posts/why-loop-detectors-miss-most-reasoning-stalls/) (2 Dec 2026): on a low-bit Qwen3.6-35B-A3B, a 12-gram loop detector caught 6 of 17 capped runs; the rest were non-verbatim stalls (re-checking work already done). A plain reasoning-token budget beat it. `presence_penalty = 1.5` cut verbatim loop triggers (6/17 → 1/13) but 13 of 36 runs still hit the cap. Penalties hide surface loops without fixing stalls.
- [When Do Repetition Loops Lock?](https://arxiv.org/html/2610.24715v1) (Oct 2026): theory of when loops lock under truncation sampling, a blind spot in the DRY sampler, and DRY-C. Free-generation loops for Qwen3.6-35B (Q4): default 9, +DRY 4, +presence 1 → 1, +repetition 1.1 → 0.
- [Reasoning Again with a Quarter of the Experts](https://arxiv.org/html/2611.20419): presence penalty 1.5 **over a 20,480-token window** helped a pruned 2-bit MoE; the server's default window (64 tokens) was too short because loop periods are long. A "stop on loop, redraw with a new seed" rule stopped 72 of 74 runaway replies with 2 false stops in 360. Going from 4-bit to 2-bit without pruning added no loops on their problems.
- Overthinking and early exit: Word Salad Chopper (EMNLP 2025), ROM (hidden-state detector), REFRAIN (ACL 2026), SABER (EMNLP 2026), DEER. Adaptive decoding: AdapT ("Hot or Cold?", AAAI 2024), Entropix, min-p.

## Harnesses

- OpenCode v1 had `doom_loop` (3 identical tool calls). OpenCode v2 does not, and its runner has a TODO: "Bound provider retries and repeated identical tool calls".
- A survey of agent CLIs ([Error Recovery & Doom Loops](https://igniting.github.io/coding-cli/10-error-recovery.html)) found no agent with real loop detection; all rely on step caps, budgets and compaction.

## What this means for our setup (oMLX, Apple Silicon)

- **oMLX's `presence_penalty` only sees the last 20 tokens** (mlx-lm's `presence_context_size` default; oMLX does not pass it). It cannot touch a loop whose period is hundreds of tokens. `repetition_penalty` with `repetition_context_size` can be set per request, but it covers the prompt tail too, so it may stop the model copying text it just read (edit fidelity measures this).
- Our "wait / actually" circling is mostly a **stall**, which the thinking budget already handles. The opening for a gain is in: smarter redraws on loops, per-request-type settings (thinking off for titles and compaction), and the budget's size.
- Nothing above targets oMLX/MLX, measures edit fidelity under penalties, or classifies requests from the agent protocol (tool results, compaction, titles) rather than keywords. Those are the parts we can add.
