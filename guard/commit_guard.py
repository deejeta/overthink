#!/usr/bin/env python3
"""oc-guard commit check: refuses a commit that breaks one of the mechanical rules.

Installed as the repo's commit-msg hook by `bin/oc-guard install`, so it sees
the staged tree and the message. Settings live in .git/oc-guard/config.json
(never committed); runs recorded by the OpenCode plugin live in
.git/oc-guard/runs.jsonl. Every refusal names the file, the line and the rule,
in a few lines, because the agent reads it as the commit command's output.

Checks (numbers match the plan):
  1 plan numbers each pinned plan target still has its check and its number
                 (.git/oc-guard/pinned.json, written by the reviewer from the plan)
  4 verified     the staged tree has a PASS for each required run, and no FAIL
  5 scratch      no staged path matches a scratch pattern (tmp-*)
  6 whitespace   unchanged lines re-indented out of line with their neighbours
  8 handoff      source changed without PROGRESS.md
Escape hatches, each audited by the reviewer: a "Threshold-change: <plan line>"
or "Flaky-ok: <reason>" line in the commit message.
"""
import difflib
import fnmatch
import json
import re
import subprocess
import sys
from pathlib import Path

DEFAULTS = {
    "scratch_patterns": ["tmp-*", "*/tmp-*"],
    "whitespace_limit": 5,
    "source_globs": ["src/**"],
    "handoff_file": "PROGRESS.md",
    "required_runs": [],          # e.g. ["test", "smoke"]: names from the plugin's run patterns
    "verify_ignore": ["*.md"],    # files a run doesn't depend on: edits after the run don't void it
    # The run commands, as in the plugin's run patterns: used to find the part of a
    # recorded command that ran the check.
    "run_commands": {"test": r"\bnpm\s+(run\s+)?test\b", "smoke": r"\bnpm\s+run\s+smoke\b"},
    "enabled": ["1", "4", "5", "6", "8"],
}

def git(*args, check=True):
    r = subprocess.run(["git", *args], capture_output=True, text=True)
    if check and r.returncode != 0:
        raise SystemExit(f"oc-guard: git {' '.join(args)} failed: {r.stderr.strip()}")
    return r.stdout


def match(path, globs):
    return any(fnmatch.fnmatch(path, g) for g in globs)


def staged_paths():
    out = git("diff", "--cached", "--name-status", "-z", "--no-renames")
    parts = [p for p in out.split("\0") if p]
    return [(parts[i], parts[i + 1]) for i in range(0, len(parts) - 1, 2)]


def check_calls(text, fn):
    """Yield (name, call_text) for every fn('name', ...) call, matching parens across lines."""
    i = 0
    pat = re.compile(r"\b" + re.escape(fn) + r"\(\s*(['\"`])")
    while True:
        m = pat.search(text, i)
        if not m:
            return
        q = m.group(1)
        j = m.end()
        k = j
        while k < len(text) and text[k] != q:
            k += 2 if text[k] == "\\" else 1
        name = re.sub(r"\\(.)", r"\1", text[j:k])  # 'the room\'s roof' -> the room's roof
        depth, pos, quote = 1, m.end() - 1, None
        while pos < len(text) and depth:
            c = text[pos]
            if quote:
                if c == "\\":
                    pos += 1
                elif c == quote:
                    quote = None
            elif c in "'\"`":
                quote = c
            elif c == "(":
                depth += 1
            elif c == ")":
                depth -= 1
            pos += 1
        yield name, text[m.start():pos]
        i = pos


def squash(t):
    return re.sub(r"\s+", "", t)


def check_pinned(cfg, gitdir, msg):
    """1+2 pinned plan numbers: each plan target's check must exist in the staged file and
    contain the condition text the reviewer pinned from the plan (.git/oc-guard/pinned.json)."""
    pinned_file = gitdir / "oc-guard" / "pinned.json"
    if not pinned_file.exists():
        return []
    if re.search(r"^Threshold-change:\s*\S", msg, re.M):
        return []
    problems = []
    for item in json.loads(pinned_file.read_text()):
        r = subprocess.run(["git", "show", ":" + item["file"]], capture_output=True, text=True)
        if r.returncode:
            problems.append(f"{item['file']}: missing, but it holds the check for '{item['plan']}'")
            continue
        # A threshold kept in data outside the check call (a table of bands the check
        # loops over): the staged file must still contain the pinned text somewhere.
        for need in item.get("contains", []):
            if squash(need) not in squash(r.stdout):
                problems.append(f"{item['file']}: no longer contains '{need}' (plan: {item['plan']})")
        if not item.get("require"):
            continue
        calls = dict(check_calls(r.stdout, item.get("call", "check")))
        if "check" not in item:
            # Pinned before its check existed: some check in the file must contain the text.
            if not any(all(squash(n) in squash(c) for n in item["require"]) for c in calls.values()):
                problems.append(f"{item['file']}: no check contains {item['require']} (plan: {item['plan']})")
            continue
        call = calls.get(item["check"])
        if call is None:
            problems.append(f"{item['file']}: check '{item['check']}' is gone or renamed (plan: {item['plan']})")
            continue
        for need in item["require"]:
            if squash(need) not in squash(call):
                problems.append(f"{item['file']}: check '{item['check']}' no longer contains '{need}' (plan: {item['plan']})")
    if problems:
        return ["1 plan numbers: a check that enforces a plan number was changed, renamed or removed.",
                "  Plan numbers are requirements: keep the check and report the miss. Only if the plan itself",
                "  changed, add 'Threshold-change: <plan line>' to the message."] + ["  " + p for p in problems[:8]]
    return []


def check_scratch(cfg, paths):
    bad = [p for s, p in paths if s != "D" and match(p, cfg["scratch_patterns"])]
    if bad:
        return ["5 scratch: scratch files are staged; unstage them (git restore --staged <file>):"] + \
               ["  " + p for p in bad[:10]]
    return []


def indent(line):
    return len(line) - len(line.lstrip(" \t"))


def misindented(old, new):
    """Lines whose text is unchanged but whose indentation changed, minus lines that moved
    with their block (same shift as a neighbour) or now line up with a neighbour."""
    sm = difflib.SequenceMatcher(a=[l.strip() for l in old], b=[l.strip() for l in new], autojunk=False)
    shifted = {}
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag == "equal":
            for k in range(i2 - i1):
                o, n = old[i1 + k], new[j1 + k]
                if o != n and o.strip():
                    shifted[j1 + k] = indent(n) - indent(o)
    bad = []
    for j, delta in shifted.items():
        if shifted.get(j - 1) == delta or shifted.get(j + 1) == delta:
            continue
        prev = next((new[x] for x in range(j - 1, -1, -1) if new[x].strip()), "")
        nxt = next((new[x] for x in range(j + 1, len(new)) if new[x].strip()), "")
        if indent(new[j]) in (indent(prev), indent(nxt)):
            continue
        bad.append(j + 1)
    return bad


def check_whitespace(cfg, paths):
    bad = []
    for status, p in paths:
        if status != "M":
            continue
        old = subprocess.run(["git", "show", "HEAD:" + p], capture_output=True, text=True).stdout.splitlines()
        new = subprocess.run(["git", "show", ":" + p], capture_output=True, text=True).stdout.splitlines()
        lines = misindented(old, new)
        if len(lines) > cfg["whitespace_limit"]:
            bad.append(f"{p}: {len(lines)} unchanged lines re-indented out of line with their neighbours, e.g. lines {lines[:6]}")
    if bad:
        return ["6 whitespace: lines you didn't otherwise change were re-indented; restore their",
                "  original indentation:"] + ["  " + b for b in bad]
    return []


def check_handoff(cfg, paths):
    names = [p for _, p in paths]
    if any(match(p, cfg["source_globs"]) for p in names) and cfg["handoff_file"] not in names:
        return [f"8 handoff: source files changed but {cfg['handoff_file']} is not staged; add the handoff entry."]
    return []


def staged_blobs():
    out = git("ls-files", "-s", "-z")
    blobs = {}
    for entry in out.split("\0"):
        if entry:
            meta, path = entry.split("\t", 1)
            blobs[path] = meta.split()[1]
    return blobs


HEREDOC = re.compile(r"""(?<!<)<<-?[ \t]*(['"]?)(\w+)\1([^\n]*)\n(?:(?:.*?\n)?[ \t]*\2[ \t]*(?=\n|\Z)|.*\Z)""", re.S)


def shell_code(command):
    """The command as the shell reads it: heredoc bodies removed, then quoted text
    blanked. A recorded command is cut at 200 characters, so a heredoc or quote left
    open runs to the end."""
    s = HEREDOC.sub(lambda m: "<<H" + m.group(3), command or "")
    return re.sub(r'"(?:[^"\\]|\\.)*("|\Z)|\'[^\']*(\'|\Z)', '""', s)


def not_a_run(command, pattern):
    """True when a recorded run only mentioned the command: inside a heredoc (a
    PROGRESS entry written with cat <<EOF) or quotes (grep -n "npm run smoke" f).
    Plugins before this fix recorded those, judged on the grep's output."""
    return bool(command) and not re.search(pattern, shell_code(command))


def output_hidden(command, pattern):
    """True when the run's stdout went to a file or /dev/null (`npm test > f`, `&> f`)
    instead of the tool result: the plugin then judged other text, e.g. a source line
    containing "FAIL(S)" printed by a later command, so the record says nothing."""
    for seg in re.split(r"&&|\|\||;|\n", shell_code(command)):   # quoted text can't redirect
        if re.search(pattern, seg):
            # A '>' anywhere in the pipeline (not 2>&1 or 2>/dev/null) sends
            # stdout to a file; piping into tail or grep still shows it.
            return bool(re.search(r"(^|[^0-9&>])>|&>", seg))
    return False


def check_runs(cfg, gitdir, msg):
    required = cfg["required_runs"]
    if not required:
        return []
    log = gitdir / "oc-guard" / "runs.jsonl"
    runs = []
    if log.exists():
        for line in log.read_text().splitlines():
            try:
                runs.append(json.loads(line))
            except json.JSONDecodeError:
                pass
    blobs = staged_blobs()

    def same_tree(run):
        files = run.get("files", {})
        return all(files.get(p) == b for p, b in blobs.items() if not match(p, cfg["verify_ignore"]))

    problems, flaky = [], []
    pats = cfg.get("run_commands", {})
    for name in required:
        mine = [r for r in runs if r.get("name") == name and same_tree(r)
                and not (name in pats and (not_a_run(r.get("command"), pats[name])
                                           or output_hidden(r.get("command", ""), pats[name])))]
        if not any(r.get("result") == "PASS" for r in mine):
            problems.append(f"no PASS of '{name}' on exactly these staged files; run it and read the output")
        if any(r.get("result") == "FAIL" for r in mine) and any(r.get("result") == "PASS" for r in mine):
            flaky.append((name, [r for r in mine if r.get("result") == "FAIL"]))
    out = []
    if problems:
        out += ["4 verified: commit only work that passed on these exact files:"] + ["  " + p for p in problems]
    if flaky and not re.search(r"^Flaky-ok:\s*\S", msg, re.M):
        for name, fails in flaky:
            out += [f"4 flaky: '{name}' both failed and passed on these identical files. The failing run:"]
            out += [f"    {r.get('time', '?')[11:19]} UTC  {r.get('command', '')[:100]}" for r in fails[:3]]
        out += ["  A passing run is not evidence while another failed: find the work that made it fail and fix",
                "  it (playbook). Self-test runs (--no-, --slow-, --selftest) are never recorded."]
    return out


def main():
    msg = Path(sys.argv[1]).read_text() if len(sys.argv) > 1 else ""
    gitdir = Path(git("rev-parse", "--absolute-git-dir").strip())
    cfg = dict(DEFAULTS)
    conf = gitdir / "oc-guard" / "config.json"
    if conf.exists():
        cfg.update(json.loads(conf.read_text()))
    on = set(cfg["enabled"])
    paths = staged_paths()
    problems = []
    if "1" in on:
        problems += check_pinned(cfg, gitdir, msg)
    if "4" in on:
        problems += check_runs(cfg, gitdir, msg)
    if "5" in on:
        problems += check_scratch(cfg, paths)
    if "6" in on:
        problems += check_whitespace(cfg, paths)
    if "8" in on:
        problems += check_handoff(cfg, paths)
    if problems:
        # Kept for the scorecard: which checks fired, and when.
        try:
            import datetime
            (gitdir / "oc-guard").mkdir(exist_ok=True)
            with open(gitdir / "oc-guard" / "refusals.jsonl", "a") as f:
                f.write(json.dumps({"time": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
                                    "checks": sorted({p.split()[0] for p in problems if p[:1].isdigit()}),
                                    "message": msg.splitlines()[0] if msg else "", "problems": problems}) + "\n")
        except OSError:
            pass
        print("oc-guard refused this commit:", file=sys.stderr)
        for p in problems:
            print("  " + p, file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
