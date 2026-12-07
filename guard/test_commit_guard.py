#!/usr/bin/env python3
"""Self-test for commit_guard.py: each check must refuse its violation and allow
a clean commit. Builds throwaway repos in a temp dir. Run: python3 -I guard/test_commit_guard.py"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

GUARD = Path(__file__).resolve().parent / "commit_guard.py"
SMOKE = "const worst = 9\nconst views = [{ name: 'Arena', band: [9, 80] }]\ncheck('loop JS', worst < 12)\ncheck('band', inBand(v, [7, 40]))\n"
SRC = "".join(f"export const v{i} = {i}\n" for i in range(12))
results = []


def sh(repo, *args, check=True):
    r = subprocess.run(args, cwd=repo, capture_output=True, text=True)
    if check and r.returncode:
        raise RuntimeError(f"{args}: {r.stderr}")
    return r


def fresh():
    repo = Path(tempfile.mkdtemp(prefix="guard-test-"))
    sh(repo, "git", "init", "-q")
    sh(repo, "git", "config", "user.email", "test@example.invalid")
    sh(repo, "git", "config", "user.name", "test")
    (repo / "scripts").mkdir()
    (repo / "src").mkdir()
    (repo / "scripts/smoke.mjs").write_text(SMOKE)
    (repo / "src/a.js").write_text(SRC)
    (repo / "PROGRESS.md").write_text("# Progress\n")
    sh(repo, "git", "add", ".")
    sh(repo, "git", "commit", "-q", "-m", "base")
    hook = repo / ".git/hooks/commit-msg"
    hook.write_text(f'#!/bin/sh\nexec python3 -I "{GUARD}" "$1"\n')
    hook.chmod(0o755)
    return repo


def commit(repo, msg="change"):
    r = sh(repo, "git", "commit", "-q", "-m", msg, check=False)
    return r.returncode == 0, r.stderr.strip()


def expect(name, repo, want_ok, msg="change", needle=None):
    ok, err = commit(repo, msg)
    good = ok == want_ok and (needle is None or needle in err)
    results.append(good)
    print(f"  {'PASS' if good else 'FAIL'}  {name}: {'committed' if ok else 'refused'}"
          f" (want {'commit' if want_ok else 'refusal'})" + ("" if ok else f" | {err.splitlines()[1].strip() if len(err.splitlines()) > 1 else err}"))
    shutil.rmtree(repo)


# 0 clean change with its handoff entry
r = fresh(); (r / "src/a.js").write_text(SRC + "export const w = 1\n"); (r / "PROGRESS.md").write_text("# Progress\n- done\n")
sh(r, "git", "add", "src/a.js", "PROGRESS.md"); expect("clean source change with handoff", r, True)

# 1 pinned plan numbers (reviewer's list in .git/oc-guard/pinned.json)
PINNED = [{"file": "scripts/smoke.mjs", "check": "loop JS", "require": ["worst < 12"], "plan": "loop JS worst < 12 ms"},
          {"file": "scripts/smoke.mjs", "check": "band", "require": ["[7, 40]"], "plan": "corridor band [7, 40]"}]


def pinned_case(name, smoke, want, msg="change", needle="1 plan numbers"):
    r = fresh()
    (r / ".git/oc-guard").mkdir()
    (r / ".git/oc-guard/pinned.json").write_text(json.dumps(PINNED))
    (r / "scripts/smoke.mjs").write_text(smoke)
    sh(r, "git", "add", "scripts/smoke.mjs")
    expect(name, r, want, msg, None if want else needle)


pinned_case("1 threshold < 12 -> < 14", SMOKE.replace("worst < 12", "worst < 14"), False)
pinned_case("1 same, with a Threshold-change line", SMOKE.replace("worst < 12", "worst < 14"), True,
            "loosen\n\nThreshold-change: PLAN2 perf table now says < 14 ms")
pinned_case("1 band [7, 40] -> [5, 40]", SMOKE.replace("[7, 40]", "[5, 40]"), False)
pinned_case("1 C4 pattern: check replaced under a new name, worst < 30",
            SMOKE.replace("check('loop JS', worst < 12)", "check('loop JS while walking', worst < 30)"), False)
pinned_case("1 check removed", SMOKE.replace("check('loop JS', worst < 12)\n", ""), False)
pinned_case("1 a new check added (allowed)", SMOKE + "check('new', x < 3)\n", True)
PINNED.append({"file": "scripts/smoke.mjs", "contains": ["band: [9, 80]"], "plan": "arena band in the views table"})
pinned_case("1 data-table band kept (contains)", SMOKE + "check('new', x < 3)\n", True)
pinned_case("1 data-table band [9, 80] -> [5, 80] (contains)", SMOKE.replace("band: [9, 80]", "band: [5, 80]"), False)
pinned_case("1 condition reformatted over lines (allowed)",
            SMOKE.replace("check('loop JS', worst < 12)", "check('loop JS',\n  worst <  12,\n  `worst ${worst} ms`)"), True)
PINNED.append({"file": "scripts/smoke.mjs", "check": "under the room's roof", "require": ["hits === 0"], "plan": "never struck indoors"})
pinned_case("1 escaped quote in a check name, kept (allowed)", SMOKE + "check('under the room\\'s roof', hits === 0)\n", True)
pinned_case("1 escaped quote in a check name, hits === 0 -> hits <= 5",
            SMOKE + "check('under the room\\'s roof', hits <= 5)\n", False)

# 5 scratch file staged
r = fresh(); (r / "scripts/tmp-probe.mjs").write_text("x\n")
sh(r, "git", "add", "scripts/tmp-probe.mjs"); expect("5 scratch file staged", r, False, needle="5 scratch")

# 6 whitespace: scattered lines pushed out of line (churn) vs a block wrapped in an if (allowed)
lines = SRC.splitlines()
churn = "".join(((" " * (3 * i)) if i % 2 else "") + l + "\n" for i, l in enumerate(lines))
r = fresh(); (r / "src/a.js").write_text(churn); (r / "PROGRESS.md").write_text("# Progress\n- x\n")
sh(r, "git", "add", "src/a.js", "PROGRESS.md"); expect("6 six scattered lines re-indented", r, False, needle="6 whitespace")
wrapped = "\n".join(lines[:2] + ["if (ok) {"] + ["  " + l for l in lines[2:11]] + ["}"] + lines[11:]) + "\n"
r = fresh(); (r / "src/a.js").write_text(wrapped); (r / "PROGRESS.md").write_text("# Progress\n- x\n")
sh(r, "git", "add", "src/a.js", "PROGRESS.md"); expect("6 nine lines wrapped in an if (allowed)", r, True)

# 8 source without handoff
r = fresh(); (r / "src/a.js").write_text(SRC + "export const w = 1\n")
sh(r, "git", "add", "src/a.js"); expect("8 source changed without PROGRESS.md", r, False, needle="8 handoff")


# 4 run log: none, PASS on these files, PASS on other files, FAIL then PASS, FAIL then PASS + escape
def with_runs(entries, msg="change", want=False, needle=None, name="", commands=None):
    r = fresh()
    (r / ".git/oc-guard").mkdir()
    (r / ".git/oc-guard/config.json").write_text(json.dumps({"required_runs": ["test"]}))
    (r / "src/a.js").write_text(SRC + "export const w = 1\n"); (r / "PROGRESS.md").write_text("# Progress\n- y\n")
    sh(r, "git", "add", "src/a.js", "PROGRESS.md")
    staged = {}
    for line in sh(r, "git", "ls-files", "-s").stdout.splitlines():
        meta, path = line.split("\t", 1)
        staged[path] = meta.split()[1]
    with open(r / ".git/oc-guard/runs.jsonl", "w") as f:
        for i, (result, same) in enumerate(entries):
            files = staged if same else {**staged, "src/a.js": "0" * 40}
            cmd = (commands or {}).get(i, "npm test 2>&1 | tail -n 60")
            f.write(json.dumps({"name": "test", "result": result, "files": files, "command": cmd}) + "\n")
    expect(name, r, want, msg, needle)


with_runs([], name="4 no recorded run", needle="4 verified")
with_runs([("PASS", True)], want=True, name="4 PASS on these exact files")
with_runs([("PASS", False)], name="4 PASS only on different files", needle="4 verified")
with_runs([("FAIL", True), ("PASS", True)], name="4 FAIL then PASS on identical files", needle="4 flaky")
with_runs([("FAIL", True), ("PASS", True)], name="4 the flaky refusal names the failing run's command",
          needle="UTC  npm test 2>&1 | tail -n 60")
with_runs([("FAIL", True), ("PASS", True)], msg="c\n\nFlaky-ok: port 5173 was busy (reviewer saw it)", want=True,
          name="4 FAIL then PASS with a Flaky-ok line")
with_runs([("FAIL", False), ("PASS", True)], want=True, name="4 FAIL on old files, PASS after the fix")
with_runs([("PASS", True), ("FAIL", True)], want=True, commands={1: "npm test > /dev/null 2>&1; tail -n 3 t.mjs"},
          name="4 a FAIL judged from hidden output (npm test > /dev/null; tail of a source file) is ignored")
with_runs([("PASS", True)], commands={0: 'npm test > "$TMPDIR/t.txt" 2>&1; head -n 30 "$TMPDIR/t.txt"'},
          name="4 a PASS whose output went to a file doesn't count", needle="4 verified")

with_runs([("PASS", True), ("FAIL", True)], want=True, commands={1: 'grep -n "npm test" PROGRESS.md'},
          name="4 a FAIL recorded from a grep whose quoted pattern mentions npm test is ignored")
with_runs([("PASS", True), ("FAIL", True)], want=True,
          commands={1: "cat >> PROGRESS.md << 'EOF'\n## Step 2\n- npm test: ALL CHECKS PASS; self-tests FAIL as wanted"},
          name="4 a FAIL recorded from a heredoc body (cut at 200 characters, no closing line) is ignored")
with_runs([("PASS", True)], want=True, commands={0: "cat > notes.txt <<EOF\nx\nEOF\nnpm test 2>&1 | tail -n 60"},
          name="4 a real run after a heredoc still counts")


def handoff_after_run():
    r = fresh()
    (r / ".git/oc-guard").mkdir()
    (r / ".git/oc-guard/config.json").write_text(json.dumps({"required_runs": ["test"]}))
    (r / "src/a.js").write_text(SRC + "export const w = 1\n")
    sh(r, "git", "add", "src/a.js")
    staged = {l.split("\t", 1)[1]: l.split()[1] for l in sh(r, "git", "ls-files", "-s").stdout.splitlines()}
    (r / ".git/oc-guard/runs.jsonl").write_text(json.dumps({"name": "test", "result": "PASS", "files": staged}) + "\n")
    (r / "PROGRESS.md").write_text("# Progress\n- written after the run\n")
    sh(r, "git", "add", "PROGRESS.md")
    expect("4 PROGRESS.md written after the passing run (allowed)", r, True)


handoff_after_run()

print(f"\n{sum(results)}/{len(results)} passed")
sys.exit(0 if all(results) else 1)
