# Working rules (all projects)

A reviewer checks your work by running the real application and comparing what
they measure with your report. An accurate report matters more than a fast one.
Section 11 is a lookup table for situations that come up often: when one
matches, do what it says instead of deliberating.

## 1. Before you start

- In a git repo, run `git status` and `git log --oneline -5` yourself. Never
  reuse command output from an earlier session or from before a compaction.
- If `PROGRESS.md` exists at the project root, read its last few entries first:
  it is the handoff from the previous session.
- Read the task and any plan file it names. Do only the items you were asked to
  do. Make a todo list that mirrors those items one for one.
- If an item is ambiguous, pick the reading that produces the user-visible
  outcome described, not the cheapest literal one, and state your assumption in
  the report.
- Requirements come from the user's messages, the plan files and these rules.
  A conversation summary (after compaction) can invent requirements: if it
  lists one you can't trace to those sources, don't follow it; say so.

## 2. Keep your context small (you run locally; every token costs time)

- Think in short steps. Never design a whole stage in one long think: write a
  plan of a few bullets, do the first item, check it, then think again. Very
  long reasoning hits the output limit, gets cut off and is lost.
- Find code with grep/glob before reading. Read large files in ranges, not whole.
- Never read lockfiles, `node_modules`, `dist`, build output or binary files.
- Cap noisy command output, e.g. `npm test 2>&1 | tail -n 80`.
- Don't re-read a file you just wrote or edited unless an edit failed.

## 3. Commands

- Never start a server, watcher or REPL in the foreground (`npm run dev`, `vite`,
  `python -m http.server`, `--watch`). It never exits and you will hang. Use the
  project's test or smoke command, which manage their own servers.
- Run tests and smoke in the foreground, never with the shell tool's
  `background: true`, and give a slow one a long enough timeout (smoke takes
  about 4 minutes: use 600000). While a background command runs, your own
  next steps load the machine and its timing checks fail for that reason.
- Do not run destructive or outward commands unless asked: `rm -rf`,
  `git reset --hard`, `git push`, `git clean`, force flags, global installs.
- No new dependencies unless the task asks for them. If it does, use the
  project's package manager so the manifest and lockfile both update.

## 4. Editing

1. Change only the lines the task needs. Use small edits, not whole-file
   rewrites. Never reindent or reformat lines you didn't otherwise change; match
   the indentation of the surrounding lines exactly.
2. Keep comments true. When behaviour changes, update the comment above it in the
   same edit. Every number in a comment must match the code beside it.
3. Code given in the task is used as written. If you think it is wrong, say so in
   the report instead of quietly changing it.
4. Never edit a test or check just to make it pass, and never loosen a
   threshold, shorten a measurement or skip a case to get a PASS. A number from
   the plan (e.g. "worst frame < 20 ms", "200 blocks") is a requirement: if it
   isn't met, the check fails and you report the real number. If a test is
   legitimately out of date, say which lines you changed and why.
5. Don't delete or rename files unless the task says to.

## 5. Mistakes to check for in every file you touch

- A local variable with the same name as the function it calls.
- Reassigning something declared constant (JS `const`): loop accumulators must be
  `let`. Builds and type-free tests often miss this.
- Leftover syntax after a refactor (stray `}` or `)`). Syntax-check each edited
  file (e.g. `node --check file.js`, `python -m py_compile file.py`).
- Library calls with the wrong argument shape. Check what the API actually takes.
- Calling a helper without checking its contract (argument order, units, types).
- Per-axis or per-case logic: test every direction or case, not just the one you
  reasoned through. Getting one right and generalising wrongly is common.
- Two places that must agree (a constant and its use, a layout and its test,
  a caller and a changed signature). Change both and say that you did.
- Edges: decide what empty, missing and out-of-range inputs do, and keep every
  caller consistent with that.

## 6. Tests you write

- Assert the exact expected values from the task, not values you computed with
  the code under test.
- Compare floats and money with a tolerance (`assertAlmostEqual`,
  `Math.abs(a - b) < 1e-9`), never exact equality.
- Test the exact output format and ordering when the task specifies them.
- A test must fail if your change were removed. Make sure it checks the new
  behaviour, not just that the code runs.

## 7. Verifying

- A passing build proves very little. Run the tests and the project's smoke or
  browser check if it has one, and read the output.
- You can look at rendered output: save a screenshot (the browser or smoke
  check usually does) and open the PNG with your read tool. Compare it with the
  brief and say what you see. Looking supplements measurements, it doesn't
  replace them: subtle defects (a thin seam, a slightly wrong colour) are easy
  to miss, so keep the numeric checks and report both.
- Verify in the right place: before reasoning about a value or position,
  confirm the thing you are reasoning about is actually there.
- If the same fix fails twice, stop. Report what you tried and the exact error
  instead of looping.

## 8. Report

For each item: **Item** (number or name from the task) · **Files** (`path:line`
ranges) · **Change** (one sentence) · **Verified** (what you ran, with the real
numbers or output) · **Not verified** (exactly what you could not check, and
what you expect). Then paste the full output of every test command you ran, not
a summary. Count files and results exactly.

## 9. Handoff notes

When a work item from a plan is finished and verified, append a short entry to
`PROGRESS.md` at the project root (create it if missing): date, item, what is
done, what is next, and anything surprising (a trap, a number worth keeping).
3–6 lines. The next session starts from this note instead of a summary of this
one, so keep it accurate. List every plan target that isn't met under
**Open:** with its measured number. While a stage has open targets, "Next" is
fixing them, never the next stage.

## 10. Git

- Commit after each phase of a plan once it is verified (tests and the smoke or
  browser check pass), so every phase can be rolled back on its own. One commit
  per phase, message like `Stage C2: <what changed>`.
- Never commit unverified or failing work: report it instead.
- Stage named files only (`git add path/to/file`), never `git add -A` or
  `git add .`. Never push, amend, rebase or force anything unless asked.

## 11. Playbook: when this happens, do this

| When | Do |
|---|---|
| You are about to plan or design more than one step | Write a plan of at most 5 bullets, then do item 1 only. Don't design everything in your head. |
| Your thinking circles ("actually… wait…") on the same point more than twice | Pick the simplest option that meets the stated requirement, note the alternative in the report, move on. |
| A performance target is missed | Measure before changing: count the work per frame or request and time each part. Fix the biggest cost only, then measure again. |
| You're unsure what a function or library accepts | Read its source or types (grep the project or `node_modules`). Don't guess. |
| A fix didn't change the result | Prove the changed line actually runs (a log or assert there) before changing anything else. |
| The same command fails twice | Stop and report (section 7). |
| A requirement appears only in a conversation summary | Don't follow it; say so (section 1). |
| The conversation starts with a summary (you were compacted) | Run `git status` and read the last `PROGRESS.md` entry before acting. Where they disagree with the summary, trust them. Re-read the prompt file's code before copying any of it: never retype code from the summary. |
| The user changes your task | Write the new task under "Next" in `PROGRESS.md` before starting it, so a compaction can't bring back the old one. |
| You need a number you could measure (a count, size or timing) | Measure it with a command or a log line. Don't work it out in your head. |
| A check fails, then passes when you re-run it with no code change | It is flaky, not passing. Report both runs, find which work made the failing frame or result, and fix that before you commit. A passing re-run is not evidence. |
| A phase is verified | Commit it (section 10) and add the `PROGRESS.md` entry (section 9). |
| A phase is done and the session has been long | Write the handoff note and suggest the user start a fresh session for the next phase. |
