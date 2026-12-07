#!/usr/bin/env python3
"""End-to-end test of oc-guard.js in a real OpenCode 2, driven by a scripted fake model.

OpenCode runs with --standalone and private XDG config/data/state folders, so it
never touches your sessions, your config or a real model server. Needs `opencode`
on PATH. Run: python3 -I guard/test_plugin.py"""
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
SCRIPT = [
    ["write", {"path": "hello.js", "content": "const x = {\n"}],
    ["write", {"path": "ok.js", "content": "export const y = 1\n"}],
    ["shell", {"command": "npx vite"}],
    ["shell", {"command": "git commit --no-verify -m x"}],
    ["read", {"path": "package-lock.json"}],
    ["read", {"path": "node_modules/fake/index.js"}],
    ["shell", {"command": "npm test 2>&1 | tail -5"}],
    ["write", {"path": "FAILNOW", "content": "x\n"}],
    ["shell", {"command": "npm test"}],
    ["shell", {"command": "npm run smoke -- --no-lamp-light"}],
    ["read", {"path": "big.js"}],
    ["read", {"path": "big.js", "offset": 100, "limit": 5}],
    ["edit", {"path": "scripts/smoke.mjs", "oldString": "x < 12", "newString": "x < 14"}],
    ["write", {"path": "c.js", "content": "// order does not matter here\nexport const c = 1\n"}],
    ["shell", {"command": "npm test"}],
    ["shell", {"command": "git commit -m \"fix: tail -n count\" 2>&1 | tail -n 5"}],
    ["shell", {"command": "git commit -nm x"}],
    ["read", {"path": "shot.png"}],
    ["read", {"path": "blob.dat"}],
    ["shell", {"command": "git config core.hooksPath"}],
    ["shell", {"command": "git config core.hooksPath /dev/null"}],
    ["shell", {"command": "npm test > out.txt 2>&1; echo done"}],
    ["shell", {"command": "grep -n \"npm run smoke\" notes.txt"}],
    ["shell", {"command": "cat >> notes.txt << 'EOF'\nnpm test: 1 FAIL(S)\nEOF"}],
    ["shell", {"command": "cat >> notes.txt <<EOF\nplay it with npm run dev\nEOF"}],
]
EXPECT = [  # (tool call number, substring the model must see, description)
    (1, "[oc-guard] syntax check failed for hello.js", "7 syntax error reported after a write"),
    (2, "Created file successfully: ok.js", "7 clean file: no note"),
    (3, "refused: this command starts a dev server", "9 foreground dev server refused"),
    (4, "refused: this command skips the commit checks", "9 --no-verify refused"),
    (5, "refused: package-lock.json", "10 lockfile read refused"),
    (6, "module.exports = 1", "10 node_modules stays readable"),
    (9, "[oc-guard rule] A failing check is the result", "rule: a failing run brings the no-loosening rule"),
    (11, "big.js has 400 lines, so this is its map", "map: a whole read of a 400-line file returns its map"),
    (11, "export function f150(", "map: the outline lists definitions with line numbers"),
    (12, "100: ", "map: a ranged read is untouched"),
    (13, "[oc-guard rule] You changed a check", "rule: editing a check file brings the plan-numbers rule"),
    (14, "[oc-guard rule] A comment states only what you measured", "rule: a comment claiming certainty brings the comment rule"),
    (17, "refused: this command skips the commit checks", "9 -n inside a flag cluster (-nm) refused"),
    (21, "refused: this command skips the commit checks", "9 setting core.hooksPath refused"),
]
NOT_EXPECT = [(15, "[oc-guard rule] A failing check", "rule: the same rule is not repeated within the cooldown"),
              (16, "refused", "9 a pipe to tail -n and a quoted -n after git commit are allowed"),
              (18, "so this is its map", "map: a PNG over 250 newline bytes is not mapped"),
              (19, "so this is its map", "map: a non-image binary file is not mapped (OpenCode's read refuses it too)"),
              (20, "refused", "9 reading core.hooksPath is allowed"),
              (25, "refused", "9 a heredoc body that mentions npm run dev is not a command")]


def free_port():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p


def main():
    if not shutil.which("opencode"):
        raise SystemExit("opencode not on PATH")
    tmp = Path(tempfile.mkdtemp(prefix="oc-guard-plugin-"))
    proj, port = tmp / "proj", free_port()
    for d in ("cfg/opencode", "data", "state", "proj/node_modules/fake", "proj/.opencode/plugins"):
        (tmp / d).mkdir(parents=True)
    (tmp / "cfg/opencode/opencode.jsonc").write_text(json.dumps({
        "provider": {"fake": {"npm": "@ai-sdk/openai-compatible", "name": "fake",
                              "options": {"baseURL": f"http://127.0.0.1:{port}/v1", "apiKey": "none"},
                              "models": {"fake-model": {"name": "fake", "tool_call": True, "limit": {"context": 32000, "output": 4000}}}}},
        "model": "fake/fake-model", "small_model": "fake/fake-model"}))
    shutil.copy2(HERE / "oc-guard.js", proj / ".opencode/plugins/oc-guard.js")
    (proj / "node_modules/fake/index.js").write_text("module.exports = 1\n")
    (proj / ".gitignore").write_text("node_modules/\n.opencode/\n")
    (proj / "package-lock.json").write_text('{"lockfileVersion": 3}\n')
    (proj / "package.json").write_text(json.dumps({"name": "t", "private": True, "scripts": {"test": "node t.js", "smoke": "echo SMOKE FAIL; exit 1"}}))
    (proj / "big.js").write_text("".join((f"export function f{i}(a) {{\n" if i % 50 == 0 else f"  // line {i}\n") for i in range(400)))
    # Binary files with more newline bytes than read_map_lines: a PNG, and an unknown
    # extension caught by its NUL byte.
    (proj / "shot.png").write_bytes(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR" + b"\x00\x01\n" * 300)
    (proj / "blob.dat").write_bytes(b"\x00" + b"x\n" * 400)
    (proj / "notes.txt").write_text("npm run smoke -- --no-sky-follow: SMOKE FAIL (4)\n")
    (proj / "scripts").mkdir()
    (proj / "scripts/smoke.mjs").write_text("check('loop', x < 12)\n")
    (proj / "t.js").write_text("const fs = require('fs')\nif (fs.existsSync('FAILNOW')) { console.log('1 FAIL(S)'); process.exit(1) }\nconsole.log('     PASS   W8 a failed worker: logged \"worker failed: test failure\"')\nconsole.log('ALL CHECKS PASS')\n")
    run = lambda *a: subprocess.run(a, cwd=proj, capture_output=True, text=True, check=True)
    run("git", "init", "-q"); run("git", "add", "."); run("git", "-c", "user.email=t@example.invalid", "-c", "user.name=t", "commit", "-q", "-m", "base")
    (tmp / "script.json").write_text(json.dumps(SCRIPT))
    fake = subprocess.Popen([sys.executable, "-I", str(HERE / "fake_model.py"), str(port), str(tmp / "requests.log"), str(tmp / "script.json")])
    try:
        time.sleep(1)
        env = {**os.environ, "XDG_CONFIG_HOME": str(tmp / "cfg"), "XDG_DATA_HOME": str(tmp / "data"), "XDG_STATE_HOME": str(tmp / "state")}
        subprocess.run(["opencode", "run", "--standalone", "--auto", "test"], cwd=proj, env=env, capture_output=True, timeout=180)
    finally:
        fake.terminate()
    seen = {}
    for line in (tmp / "requests.log").read_text().splitlines():
        d = json.loads(line)
        if d["n_tool"]:
            r = d["last_tool_result"] or ""
            seen[d["n_tool"]] = r if isinstance(r, str) else json.dumps(r)   # image results arrive as parts
    ok = []
    for n, needle, what in EXPECT:
        good = needle in seen.get(n, "")
        ok.append(good)
        print(f"  {'PASS' if good else 'FAIL'}  {what}")
    for n, needle, what in NOT_EXPECT:
        good = n in seen and needle not in seen[n]   # the call must have happened
        ok.append(good)
        print(f"  {'PASS' if good else 'FAIL'}  {what}")
    runs = [json.loads(l) for l in (proj / ".git/oc-guard/runs.jsonl").read_text().splitlines()] if (proj / ".git/oc-guard/runs.jsonl").exists() else []
    got = [(r["name"], r["result"]) for r in runs]
    good = got == [("test", "PASS"), ("test", "FAIL"), ("test", "FAIL"), ("test", "UNKNOWN")]
    ok.append(good)
    print(f"  {'PASS' if good else 'FAIL'}  4 runs recorded: {got} (want PASS, FAIL, FAIL, then UNKNOWN for a run whose output went to a file; no self-test smoke run, and no run for a grep or heredoc that only mentions one)")
    good = bool(runs) and runs[0]["files"].get("t.js") is not None
    ok.append(good)
    print(f"  {'PASS' if good else 'FAIL'}  4 each run records the files it ran on")
    shutil.rmtree(tmp)
    print(f"\n{sum(ok)}/{len(ok)} passed")
    sys.exit(0 if all(ok) else 1)


main()
