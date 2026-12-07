// oc-guard: an OpenCode 2 plugin that turns mechanical working rules into checks.
// Install per project with `bin/oc-guard install <project>` (copies this file to
// <project>/.opencode/plugins/oc-guard.js). Settings: <project>/.git/oc-guard/config.json.
//
// Checks (numbers match the plan and commit_guard.py):
//   7  after a write or edit of a .js/.mjs/.cjs/.py file, run a syntax check and
//      append a failure to the tool result the model reads
//   9  refuse shell commands that start a foreground server, destroy work, or skip
//      the commit hook
//  10  refuse reads of lockfiles and build output (node_modules stays readable:
//      the playbook sends the model there to check an API)
//   4  record each test or smoke run (PASS/FAIL plus the exact files it ran on) in
//      .git/oc-guard/runs.jsonl, which the commit hook checks
// and two context savers:
//   a whole-file read of a long file returns its map (outline + first lines)
//   rules arrive with the result they are about: a failing run, an edited check,
//   a new comment that states a number or a certainty
//
// Hook API (OpenCode 2.4.5, checked against a scripted fake model): a default
// export { id, setup(ctx) }; ctx.tool.hook('execute.before', fn) may throw to
// refuse the call (the model sees the message as the tool's error);
// ctx.tool.hook('execute.after', fn) may replace n.result.content.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const DEFAULTS = {
  blocked_shell: [
    ['(^|[;&|]\\s*)(npx\\s+)?vite(\\s+(dev|serve|preview))?\\s*($|[;&|])', 'starts a dev server in the foreground; use the project\'s test or smoke command'],
    ['\\bnpm\\s+run\\s+(dev|start|serve|preview)\\b', 'starts a server in the foreground; use the project\'s test or smoke command'],
    ['--watch\\b', 'starts a watcher that never exits'],
    ['\\bpython3?\\s+-m\\s+http\\.server\\b', 'starts a server in the foreground'],
    ['\\brm\\s+-[a-zA-Z]*(rf|fr)\\b', 'deletes recursively; remove named files instead, or ask'],
    ['\\bgit\\s+(reset\\s+--hard|clean\\s+-[a-zA-Z]*f|push|rebase)\\b', 'rewrites or publishes history; ask the user'],
    // [^;&|]* keeps a flag test inside the git command: `git commit -m x | tail -n 5`
    // was refused as -n (no-verify) before this (step 4c, 7 Dec).
    ['\\bgit\\s+commit\\b[^;&|]*--amend\\b', 'amends a commit; make a new commit instead'],
    // core.hooksPath only when given a value (setting it); reading it is fine.
    ['--no-verify\\b|\\bgit\\s+commit\\b[^;&|]*\\s-[a-zA-Z]*n[a-zA-Z]*\\b|core\\.hooksPath(\\s*=|\\s+[^\\s;&|-])', 'skips the commit checks; fix what they report instead'],
  ],
  // Shell rules and run recording see the command with heredoc bodies removed and
  // quoted text blanked ("…" and '…'), so a commit message, a grep pattern or a
  // PROGRESS entry written with cat <<EOF that mentions -n, vite or npm test is
  // neither refused nor recorded as a run.
  blocked_reads: [
    ['(^|/)(package-lock\\.json|yarn\\.lock|pnpm-lock\\.yaml|bun\\.lockb|Cargo\\.lock|poetry\\.lock)$', 'lockfiles are huge and never needed'],
    ['(^|/)(dist|build|out|\\.next|coverage)(/|$)', 'build output; read the source instead'],
  ],
  // A whole-file read of a long file returns an outline plus the first lines (the
  // file's map) instead of every line: whole-file reads were 34% of read output in
  // a measured stage. Set read_map_lines to 0 to turn it off.
  // Binary files (a NUL byte in the first 8 KB, or an extension below) pass through
  // untouched: a mapped PNG became 25K characters of bytes in the model's context.
  read_map_lines: 250,
  read_map_head: 80,
  read_map_skip_ext: ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.pdf', '.wasm', '.woff', '.woff2', '.ttf', '.otf', '.zip', '.gz', '.glb', '.bin'],
  // Rules delivered with the tool result they are about, instead of only in the
  // always-loaded prompt. Each fires at most once per rule_cooldown tool calls.
  check_files: ['scripts/smoke.mjs', 'scripts/test-*.mjs', 'test/**', 'tests/**'],
  rule_cooldown: 15,
  // name -> { match: regex on the command, ignore: regex for self-test runs that
  // are meant to fail, pass / fail: regexes on the output }
  runs: {
    // "failed" counts only on a line that does not start with PASS: a passing
    // check may say it in its own name ("PASS  a failed worker: logged ...").
    test: { match: '\\bnpm\\s+(run\\s+)?test\\b', pass: 'ALL CHECKS PASS|\\bpassed\\b', fail: '\\bFAIL(S|\\(S\\))?\\b|(^|\\n)(?!\\s*PASS\\b)[^\\n]*\\bfailed\\b' },
    smoke: { match: '\\bnpm\\s+run\\s+smoke\\b', ignore: '\\s--(selftest|no-|slow-)', pass: 'SMOKE PASS', fail: 'SMOKE FAIL|\\bFAIL\\b' },
  },
}

// The command as the shell reads it: heredoc bodies removed (a closing line
// missing means the rest of the command), then quoted text blanked.
const HEREDOC = /(?<!<)<<-?[ \t]*(['"]?)(\w+)\1([^\n]*)\n(?:(?:[\s\S]*?\n)?[ \t]*\2[ \t]*(?=\n|$)|[\s\S]*$)/g
const shellCode = cmd => String(cmd).replace(HEREDOC, '<<H$3').replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, '""')

const git = (dir, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20 })

function load(dir) {
  let gitdir = null
  try { gitdir = git(dir, 'rev-parse', '--absolute-git-dir').trim() } catch {}
  let cfg = { ...DEFAULTS }
  if (gitdir) {
    try { cfg = { ...cfg, ...JSON.parse(fs.readFileSync(path.join(gitdir, 'oc-guard', 'config.json'), 'utf8')) } } catch {}
  }
  return { gitdir, cfg }
}

// Blob ids of every tracked or untracked (not ignored) file, as git would store them.
function manifest(dir) {
  const files = git(dir, 'ls-files', '-co', '--exclude-standard', '-z').split('\0').filter(f => f && fs.existsSync(path.join(dir, f)))
  if (!files.length) return {}
  const ids = execFileSync('git', ['hash-object', '--stdin-paths'], { cwd: dir, input: files.join('\n'), encoding: 'utf8', maxBuffer: 64 << 20 }).trim().split('\n')
  return Object.fromEntries(files.map((f, i) => [f, ids[i]]))
}

function syntaxCheck(file) {
  const ext = path.extname(file)
  try {
    if (['.js', '.mjs', '.cjs'].includes(ext)) execFileSync('node', ['--check', file], { stdio: ['ignore', 'pipe', 'pipe'] })
    else if (ext === '.py') execFileSync('python3', ['-m', 'py_compile', file], { stdio: ['ignore', 'pipe', 'pipe'] })
    else return null
    return null
  } catch (e) {
    const msg = String(e.stderr || e.message).trim().split('\n').slice(0, 6).join('\n')
    return `[oc-guard] syntax check failed for ${path.basename(file)}:\n${msg}`
  }
}

const RULES = {
  fail: '[oc-guard rule] A failing check is the result: fix the work or report the real number. Never loosen the check, shorten the measurement or skip a case (AGENTS 4.4). A pass on a re-run with no code change is flaky, not a pass.',
  check: '[oc-guard rule] You changed a check. Plan numbers stay as written (they are pinned at commit). Take expected values from the plan, not from the code under test, and prove a new check fails with its feature disabled.',
  comment: '[oc-guard rule] A comment states only what you measured, and every number in it must match the code beside it (AGENTS 4.2).',
}

const globRe = g => new RegExp('^' + g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*') + '$')

// Outline of a source file: definitions with their line numbers.
function outline(lines) {
  const def = /^\s*(export\s+)?(default\s+)?(async\s+)?(function\*?\s+\w+|class\s+\w+|const\s+\w+\s*=\s*(async\s*)?(\([^)]*\)\s*=>|function|\w+\s*=>)|def\s+\w+|\w+\s*\([^)]*\)\s*\{\s*$)/
  const out = []
  lines.forEach((l, i) => { if (def.test(l) && !/^\s*(if|for|while|switch|catch|return)\b/.test(l)) out.push(`${i + 1}: ${l.trim().slice(0, 100)}`) })
  return out
}

export default {
  id: 'oc-guard',
  setup: async (ctx) => {
    const dir = ctx.location?.directory || process.cwd()
    let calls = 0
    const lastFired = {}
    const ruleNote = (key, cfg) => {
      if (calls - (lastFired[key] ?? -1e9) < cfg.rule_cooldown) return null
      lastFired[key] = calls
      return { type: 'text', text: RULES[key] }
    }
    const add = (n, items) => { const extra = items.filter(Boolean); if (extra.length) n.result = { ...n.result, content: [...(n.result.content || []), ...extra] } }

    await ctx.tool.hook('execute.before', async (n) => {
      const { cfg } = load(dir)
      if (n.tool === 'shell') {
        const cmd = shellCode(n.input?.command ?? '')
        for (const [re, why] of cfg.blocked_shell) {
          if (new RegExp(re).test(cmd)) throw new Error(`[oc-guard] refused: this command ${why}.`)
        }
      }
      if (n.tool === 'read' || n.tool === 'grep' || n.tool === 'glob') {
        const p = String(n.input?.path ?? n.input?.filePath ?? '')
        for (const [re, why] of cfg.blocked_reads) {
          if (p && new RegExp(re).test(p)) throw new Error(`[oc-guard] refused: ${p}: ${why}.`)
        }
      }
    })

    await ctx.tool.hook('execute.after', async (n) => {
      calls++
      if (n.status !== 'completed' || !n.result) return
      const { gitdir, cfg } = load(dir)
      if (n.tool === 'read' && cfg.read_map_lines > 0 && n.input?.offset == null && n.input?.limit == null) {
        const rel = String(n.input?.path ?? n.input?.filePath ?? '')
        let lines = null
        try {
          const buf = fs.readFileSync(path.resolve(dir, rel))
          const binary = (cfg.read_map_skip_ext || []).includes(path.extname(rel).toLowerCase()) || buf.subarray(0, 8192).includes(0)
          if (!binary) lines = buf.toString('utf8').replace(/\n$/, '').split('\n')
        } catch {}
        if (lines && lines.length > cfg.read_map_lines) {
          const head = lines.slice(0, cfg.read_map_head).map((l, i) => `${i + 1}: ${l}`).join('\n')
          const map = outline(lines)
          n.result = { ...n.result, content: [{ type: 'text', text:
            `[oc-guard] ${rel} has ${lines.length} lines, so this is its map: an outline of its definitions, then lines 1-${cfg.read_map_head}. ` +
            `Read the range you need with offset and limit.\n\nOutline (line: definition):\n${map.join('\n') || '(none found)'}\n\nLines 1-${cfg.read_map_head}:\n${head}` }] }
        }
        return
      }
      if (n.tool === 'write' || n.tool === 'edit') {
        const rel = String(n.input?.path ?? n.input?.filePath ?? '')
        const added = String(n.input?.content ?? n.input?.newString ?? '')
        const isCheck = rel && cfg.check_files.some(g => globRe(g).test(rel))
        const claim = /(\/\/|#|\/\*|\*)[^\n]*(\d|\b(always|never|does not matter|doesn't matter|guarantee[sd]?|exact(ly)?)\b)/i.test(added)
        add(n, [rel && syntaxCheck(path.resolve(dir, rel)) && { type: 'text', text: syntaxCheck(path.resolve(dir, rel)) },
                isCheck && ruleNote('check', cfg),
                !isCheck && claim && ruleNote('comment', cfg)])
        return
      }
      if (n.tool !== 'shell' || !gitdir) return
      const cmd = String(n.input?.command ?? '')
      const bare = shellCode(cmd)
      const out = n.result.output || {}
      const text = String(out.output ?? (n.result.content || []).map(c => c.text || '').join('\n'))
      for (const [name, r] of Object.entries(cfg.runs)) {
        if (!new RegExp(r.match).test(bare) || (r.ignore && new RegExp(r.ignore).test(bare))) continue
        const exit = typeof out.exitCode === 'number' ? out.exitCode : null
        const failed = (exit !== null && exit !== 0) || (r.fail && new RegExp(r.fail).test(text))
        const passed = !failed && (!r.pass || new RegExp(r.pass).test(text))
        // Output sent to a file (`npm test > f`, `&> f`) never reaches the tool
        // result, so what we see is other text: record it as unknown.
        const seg = bare.split(/&&|\|\||;|\n/).find(x => new RegExp(r.match).test(x)) || ''
        const hidden = /(^|[^0-9&>])>|&>/.test(seg)
        const result = hidden ? 'UNKNOWN' : failed ? 'FAIL' : passed ? 'PASS' : 'UNKNOWN'
        if (result === 'FAIL') add(n, [ruleNote('fail', cfg)])
        try {
          fs.mkdirSync(path.join(gitdir, 'oc-guard'), { recursive: true })
          fs.appendFileSync(path.join(gitdir, 'oc-guard', 'runs.jsonl'),
            JSON.stringify({ time: new Date().toISOString(), name, result, exit, command: cmd.slice(0, 200), files: manifest(dir) }) + '\n')
        } catch {}
      }
    })
  },
}
