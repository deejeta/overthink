# oc-guard: rules a machine can check

Prose rules in `AGENTS.md` change how the local model works, but the same
kinds of miss kept reaching commits. oc-guard enforces the rules that have a
mechanical form, at the moment they matter, and tells the model why in one or
two lines it can act on.

| # | Rule | Check | Where |
|---|---|---|---|
| 1+2 | Plan numbers are requirements | Each plan target the reviewer pins must still have its check, containing the plan's number. Pins live in `.git/oc-guard/pinned.json`. | commit hook |
| 4 | Commit only verified work; a pass on a re-run is flaky | The staged files must have a PASS of each required run (test, smoke), and no FAIL on the same files. A command that only mentions a run, in quotes or a heredoc, is not one | plugin records, hook checks |
| 5 | No scratch files in commits | Refuses staged `tmp-*` files | commit hook |
| 6 | Don't re-indent lines you didn't change | Refuses unchanged lines whose new indentation matches neither neighbour, unless they moved together as a block | commit hook |
| 7 | Syntax-check each edited file | `node --check` / `py_compile` after every write or edit; a failure is appended to the tool result the model reads | plugin |
| 8 | Write the PROGRESS.md handoff | Refuses source changes without `PROGRESS.md` | commit hook |
| 9 | No foreground servers, destructive git, or skipped hooks | Refuses `vite`, `npm run dev`, `--watch`, `rm -rf`, `reset --hard`, `push`, `--no-verify` / `-n`, and similar commands. Quoted text and heredoc bodies are ignored, and a flag counts only inside its own command, so `git commit -m "…" \| tail -n 5` is allowed | plugin |
| 10 | Don't read lockfiles or build output | Refuses those reads. `node_modules` stays readable, because the playbook sends the model there to check an API | plugin |

The plugin also saves context (see [../docs/context.md](../docs/context.md)):
- **Read map:** a whole-file read of a file over 250 lines returns an outline
  with line numbers plus the first 80 lines. Images and other binary files pass
  through untouched.
- **Rules at the moment they apply:** a failing test or smoke run, an edited check
  file, or a new comment that states a number or a certainty brings the matching
  one-line rule with the tool result. Each rule fires at most once per 15 tool calls.

Escape hatches, audited by the reviewer: a `Threshold-change: <plan line>` or
`Flaky-ok: <reason>` line in the commit message.

The plan's check 11 (describe a screenshot only after opening it) stays prose. A
search of the session record for .png names mentioned before any read missed the
real incident, whose description never named the file, and flagged pasted smoke
output. `bin/oc-scorecard` prints those names as candidates to review, not as a
count.

`bin/oc-scorecard PROJECT --since <commit>` counts a stage's process numbers from
the records: compactions, agent replies over the thinking budget, cut-off replies,
tool calls refused by the plugin, commit refusals by check, recorded runs, and
Threshold-change / Flaky-ok lines. Run over a real project, it matched the hand
counts for Stage C (2 compactions) and C5 (9); it counts 41 so far in Stage D.

## Install

```bash
bin/oc-guard install ~/code/my-game     # hook + plugin + default settings
bin/oc-guard status  ~/code/my-game
bin/oc-guard uninstall ~/code/my-game
```

Nothing is committed to the project. The hook, settings, pins and run log
live under `.git/`, and the plugin file is listed in `.git/info/exclude`.

**Tell the agent first.** Install between tasks and announce it in the next
prompt: an unexpected refused commit reads as a broken repo.

Settings (`.git/oc-guard/config.json`):
- `required_runs` (default `["test", "smoke"]`)
- `enabled` checks
- `scratch_patterns`, `source_globs`, `handoff_file`, `whitespace_limit`
- `verify_ignore`: files a run doesn't depend on (default `*.md`), so a handoff note written after the final run doesn't void it
- in the plugin: `runs` (a command pattern plus PASS/FAIL output patterns per run name), `blocked_shell`, `blocked_reads`

A pin:

```json
[{"file": "scripts/smoke.mjs", "check": "time to first playable frame < 2 s",
  "require": ["firstFrameMs < 2000"], "plan": "PLAN2 performance table: first playable frame < 2 s"}]
```

Leave out `"check"` to pin a number before its check exists; then some check in
the file must contain the text. When the number lives in data the check loops
over (a table of brightness bands, say), add `"contains": ["band: [7, 40]"]`:
the staged file must still hold that text somewhere. Whitespace never counts.

## How it was checked

- **`python3 -I guard/test_commit_guard.py`:** 27 cases. Each check refuses its
  deliberate violation, and allows the clean and escaped variants.
- **`python3 -I guard/test_plugin.py`:** a real OpenCode 2, with private config
  and data folders, driven by a scripted fake model (`guard/fake_model.py`).
  22 outcomes, from the syntax note to the run log.
- **A recorded run counts only if its output was shown.** A command like
  `npm test > /dev/null; tail -n 3 test.mjs` let the plugin judge a printed
  source line ("FAIL(S)") as the result, and a false FAIL next to a real PASS
  made the commit "flaky". Runs whose output went to a file are now unknown,
  in both the plugin and the hook. A flaky refusal names the failing run's
  command, and reading `core.hooksPath` is allowed (setting it is refused).
- **A command that only mentions a run is not one.** The plugin recorded
  `grep -n "npm run smoke" PROGRESS.md` as a smoke run, judged on the grep's
  output (self-test lines saying FAIL), and every PROGRESS entry written with
  `cat <<EOF` as a test run. Both now see the command with heredoc bodies removed
  and quoted text blanked, and the hook ignores such records already logged.
  The new cases fail on the old plugin and hook.
- **Two false refusals found in live use, both fixed with a test that fails on the
  old plugin:** `git commit -m "…" 2>&1 | tail -n 5` was refused as `-n`
  (the flag test ran past the pipe), and a whole-file read of a screenshot was
  "mapped" as 293 lines of bytes: 21K tokens of noise that forced a compaction
  and a repeat of the whole verification.
- **Replaying a real project's 18 commits through the hook:**
  - **Whitespace:** 3 commits refused, all genuine churn (ragged 18/19/20-space
    lines), all before the rule existed. 0 false refusals in the 13 commits of
    Stages C and D.
  - **Handoff:** refusals only before the handoff rule existed.
  - **C4:** a pin for the plan's "worst < 20" refuses the Stage C4 commit, which
    had replaced the check with `walk.worst < 30` under a new name.
  - **Design change:** a first version compared numbers in diffs. It refused 3
    good commits whose test-loop bounds changed, and it could not see C4 at all,
    so it was replaced by pins.

OpenCode 2 hook API, confirmed against version 2.4.5:
- A plugin is `export default { id, setup(ctx) }` in `.opencode/plugins/`.
- `ctx.tool.hook('execute.before', fn)` can throw to refuse a call; the model
  receives the message as the tool's error.
- `ctx.tool.hook('execute.after', fn)` can extend `n.result.content`.
- Shell results carry `output.exitCode`.
- Plugins written for OpenCode 1 (`tool.execute.before`) are loaded, but never
  called.
