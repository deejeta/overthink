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
    ['\\bgit\\s+commit\\b.*--amend\\b', 'amends a commit; make a new commit instead'],
    ['--no-verify\\b|\\bgit\\s+commit\\b.*\\s-[a-zA-Z]*n\\b|core\\.hooksPath', 'skips the commit checks; fix what they report instead'],
  ],
  blocked_reads: [
    ['(^|/)(package-lock\\.json|yarn\\.lock|pnpm-lock\\.yaml|bun\\.lockb|Cargo\\.lock|poetry\\.lock)$', 'lockfiles are huge and never needed'],
    ['(^|/)(dist|build|out|\\.next|coverage)(/|$)', 'build output; read the source instead'],
  ],
  // name -> { match: regex on the command, ignore: regex for self-test runs that
  // are meant to fail, pass / fail: regexes on the output }
  runs: {
    test: { match: '\\bnpm\\s+(run\\s+)?test\\b', pass: 'ALL CHECKS PASS|\\bpassed\\b', fail: '\\bFAIL(S|\\(S\\))?\\b|\\bfailed\\b' },
    smoke: { match: '\\bnpm\\s+run\\s+smoke\\b', ignore: '\\s--(selftest|no-|slow-)', pass: 'SMOKE PASS', fail: 'SMOKE FAIL|\\bFAIL\\b' },
  },
}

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

export default {
  id: 'oc-guard',
  setup: async (ctx) => {
    const dir = ctx.location?.directory || process.cwd()

    await ctx.tool.hook('execute.before', async (n) => {
      const { cfg } = load(dir)
      if (n.tool === 'shell') {
        const cmd = String(n.input?.command ?? '')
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
      if (n.status !== 'completed' || !n.result) return
      const { gitdir, cfg } = load(dir)
      if (n.tool === 'write' || n.tool === 'edit') {
        const rel = String(n.input?.path ?? n.input?.filePath ?? '')
        const note = rel && syntaxCheck(path.resolve(dir, rel))
        if (note) n.result = { ...n.result, content: [...(n.result.content || []), { type: 'text', text: note }] }
        return
      }
      if (n.tool !== 'shell' || !gitdir) return
      const cmd = String(n.input?.command ?? '')
      const out = n.result.output || {}
      const text = String(out.output ?? (n.result.content || []).map(c => c.text || '').join('\n'))
      for (const [name, r] of Object.entries(cfg.runs)) {
        if (!new RegExp(r.match).test(cmd) || (r.ignore && new RegExp(r.ignore).test(cmd))) continue
        const exit = typeof out.exitCode === 'number' ? out.exitCode : null
        const failed = (exit !== null && exit !== 0) || (r.fail && new RegExp(r.fail).test(text))
        const passed = !failed && (!r.pass || new RegExp(r.pass).test(text))
        const result = failed ? 'FAIL' : passed ? 'PASS' : 'UNKNOWN'
        try {
          fs.mkdirSync(path.join(gitdir, 'oc-guard'), { recursive: true })
          fs.appendFileSync(path.join(gitdir, 'oc-guard', 'runs.jsonl'),
            JSON.stringify({ time: new Date().toISOString(), name, result, exit, command: cmd.slice(0, 200), files: manifest(dir) }) + '\n')
        } catch {}
      }
    })
  },
}
