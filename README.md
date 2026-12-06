# overthink

**A measured setup and tuning kit for local coding agents on Apple Silicon.**
OpenCode + oMLX + Qwen4-35B-A3B, from a 32 GB Mac up.

Running a coding agent on a local model is now realistic on ordinary Apple
Silicon. A 35B mixture-of-experts model at 3-bit fits a 32 GB Mac and generates
at about 50 tokens per second. Getting it to **finish real work reliably** is
another matter, and that part is barely documented.

This repo is what we learned doing it, and the tools we built for it: a
working setup for a 32 GB Mac with starting points for bigger ones, a rules
layer that turns the model's actual mistakes into instructions, a build
benchmark, and a proxy that lets you test sampling settings on your own agent
traffic.

Stack: **[OpenCode](https://opencode.ai) 2** (harness) → **[oMLX](https://github.com/jundot/omlx)**
(MLX server) → **Qwen4-35B-A3B** (`mlx-community` oQ3e, 3-bit mixed precision).
The rules, benchmark and proxy also work with other models served over an
OpenAI-compatible API.

## The problem

Model cards and leaderboards tell you how a model scores at full precision on
single tasks. They don't tell you what happens when a quantized build drives an
agent for hours on your hardware. That's where the failures are:

1. **Memory, not the model, decides speed.** On 32 GB the 4-bit build looked
   fine on paper and ran 10–25× slower than the 3-bit with a browser open,
   because its SSD-backed weights were being evicted. Long sessions died when
   two big requests overlapped. A memory ceiling one step too high crashed the
   GPU.
2. **Reasoning loops.** The model can think for 15K tokens, hit the output cap
   and lose the work, or circle on "actually, wait…" for minutes. That has
   become a meme for this model.
3. **Agent judgement.** It rarely writes broken code. It does loosen a failing
   test so it passes, trust a misleading metric, follow requirements that a
   context-compaction summary made up, and say "done" with a target still
   failing.
4. **The harness doesn't help.** OpenCode 2 has no loop detection (its source
   has a TODO for it), and the API between harness and server carries one
   set of sampling settings per request, tuned for nobody's quantization.

## What we saw

Full field report: **[docs/observations.md](docs/observations.md)**. In short:

- **Speed:** 49–62 tok/s on short prompts and 42–55 tok/s at 50–80K tokens of
  context (3-bit, M1 Max 32 GB).
- **Thinking budget:** an 8K-token budget turned runaway thinking from "lost
  work" into "moves on". Over 378 replies none were cut off; the budget fired
  about 8 times, and every time the model went on to a tool call.
- **Judgement, the good:** it found a frame-spike root cause itself, ran A/B
  experiments, measured an optimisation it had written and removed it as
  unproven, and caught a flawed check in its reviewer's instructions.
- **Judgement, the bad:** each mistake has a rule now, for example:
  - it relaxed "< 20 ms" to "< 30 ms" and committed
  - it wrote a check that couldn't fail
  - it ran timing walks at 4× walking speed for an hour
- **The rules work, and they reload live:** after they went in, the same model
  stopped loosening targets and started proving its checks can fail. OpenCode
  re-reads rule files mid-session, and twice a new ledger line fixed a bug within
  minutes, before any message was sent.
- **The pattern:** compared with an older 27B dense model, the failures moved
  from *execution* to *judgement*. Judgement failures are the kind that rules
  and review can fix.

## What's in here

| Part | What it does | Problem it answers |
|---|---|---|
| [profiles/](profiles/README.md) | Server and harness settings by memory tier: 32 GB measured, 48 GB and 64 GB+ as starting points | 1 |
| [opencode/AGENTS.md](opencode/AGENTS.md) | Global rules for the agent, ending in a **playbook**: "when X happens, do Y", for the situations where it used to deliberate or go wrong | 2, 3 |
| [opencode/rules/](opencode/rules) | Rule packs by project type (browser, web app, web site, games, animation, backend, database, security, art), each with a ledger of real mistakes | 3 |
| [bin/oc-rules](bin/oc-rules) | Detects a project's stack and wires in the right packs | 3 |
| [bin/oc-bench](docs/bench.md) | Four fixed briefs (site, app, game, animation) scored by 16–22 automated browser and API checks each, so changes can be compared | all |
| [bin/oc-capture](docs/sampling-experiments.md) | A pass-through proxy between harness and server that records every request and response (never headers) | 2, 4 |
| [bin/oc-replay](docs/sampling-experiments.md) | Replays the prompts that looped, 10× per setting, and measures think length, budget hits, loop words, **edit fidelity** and speed | 2, 4 |
| [docs/method.md](docs/method.md) | The tuning loop: plan with numbers, fresh session per stage, review against the running app, score, turn each miss into a rule | 3 |
| [docs/prior-art.md](docs/prior-art.md) | Existing loop guards, adaptive-sampling proxies and the research behind them | |
| [AGENTS.md](AGENTS.md), [llms.txt](llms.txt) | Instructions for AI agents setting this up for you | |

### Why the replay tool matters

Penalties that stop loops can also stop a model copying code exactly, and an
agent's edit tool needs exact copies. `oc-replay` checks every edit it replays
against the text the model was shown, so you can see that trade-off directly.
We found no other tool that measures it.

Also worth knowing before you experiment: **oMLX's `presence_penalty` only
looks at the last 20 tokens** (an mlx-lm default it doesn't override), so it
can't touch a loop that repeats every few hundred tokens. Details and the
settings that can: [docs/sampling-experiments.md](docs/sampling-experiments.md).

## Quick start (32 GB)

1. **Server:** install [oMLX](https://github.com/jundot/omlx) and download
   `mlx-community/Qwen4-35B-A3B-oQ3e-mtp`. Check any model before you download
   it: malware has shipped inside model files on Hugging Face. Apply the
   [32 GB profile](profiles/README.md#32-gb-m1-max-measured) settings, and
   create an inference-only API key for OpenCode.
2. **Harness:** install OpenCode 2, copy
   [opencode/opencode.example.jsonc](opencode/opencode.example.jsonc) to
   `~/.config/opencode/opencode.jsonc` and put the key in
   `~/.config/opencode/omlx.key` (`chmod 600`).
3. **Rules:**
   ```sh
   cp opencode/AGENTS.md ~/.config/opencode/
   mkdir -p ~/.config/opencode/rules && cp opencode/rules/*.md ~/.config/opencode/rules/
   bin/oc-rules path/to/your/project      # wires the right packs into the project
   ```
   OpenCode reloads these live; edit them as your own ledger grows.
4. **Benchmark** (optional; needs Node and Google Chrome):
   ```sh
   npm install && npm run selftest       # every check against good and bad fixtures
   bin/oc-bench run site                 # the model builds the brief; scored automatically
   ```

## For your agents

Point your coding agent (Claude Code, OpenCode, Codex, Cursor…) at this repo
and it will find [AGENTS.md](AGENTS.md); Claude Code reads it through
`CLAUDE.md`, and web-browsing agents can start from [llms.txt](llms.txt). It
gives the agent the setup steps and the ground rules:

- ask before changing anything outside the repo
- back up and merge your existing config, never overwrite it
- never print API keys
- check models before downloading them
- don't run benchmarks while your agent is working

Prompts that work:

```text
Clone this repo, read its AGENTS.md, and set up a local coding agent on this
Mac using the profile that fits my memory. Ask me before each change.
```

```text
Using this repo's AGENTS.md: install its OpenCode rules into my existing
config (back up first), then run oc-rules on ~/code/my-project.
```

```text
Using this repo, capture my OpenCode traffic for a day, then replay the
prompts that looped with the penalty arms from docs/sampling-experiments.md
and add a row to results/results.csv.
```

## Bigger Macs

With more memory you can run 4-bit, 6-bit or 8-bit builds and more than one
request at a time. That makes you the person who can answer the open question
here: **does a higher-precision build loop less on the same prompts?**
`oc-capture` and `oc-replay` make that a few hours of unattended machine time.
See [profiles](profiles/README.md) and add what you find to
[results](results/README.md).

## Status and limits

- One machine, one model build and one main project, over a few days. The
  observations are a field report, not a benchmark.
- The 48 GB and 64 GB+ profiles are worked out, not measured.
- The sampling experiments (penalties, budgets, stopping a looping reply and
  drawing it again) are built and tested offline; results will land in
  [results](results/README.md).
- macOS only. The rules and benchmark are not Mac-specific; the profiles and
  oMLX notes are.

## Contributing

Most useful, in order:
1. Rows in [results/results.csv](results/results.csv) for your hardware and
   quantization, especially replay comparisons across 3-, 4- and 8-bit.
2. Ledger lines: a real mistake your model made and the rule that fixed it,
   with the date.
3. Profiles for memory tiers we haven't measured.

## License

MIT. See [LICENSE](LICENSE).
