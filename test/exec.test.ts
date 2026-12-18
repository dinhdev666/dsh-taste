import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn as nodeSpawn } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveConfig } from '../lib/config.js'
import { createRunner, resolveScriptPath, stateOf } from '../lib/exec.js'
import type { ScriptSpawnSpec } from '../lib/exec.js'
import type { PluginConfig } from '../lib/config.js'

const seamSpawn = (spec: ScriptSpawnSpec) => {
  const child = nodeSpawn(spec.argv[0], spec.argv.slice(1), {
    cwd: spec.cwd,
    env: { ...process.env, ...spec.env },
    signal: spec.signal,
  })
  const collect = (stream: NodeJS.ReadableStream, cap: number) => {
    let text = ''
    let truncated = false
    stream.on('data', (chunk: Buffer | string) => {
      text += String(chunk)
      if (text.length > cap) {
        text = text.slice(-cap)
        truncated = true
      }
    })
    return { readFrom: () => ({ text, nextOffset: text.length, lossy: truncated }) }
  }
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  const collected = {
    stdout: collect(child.stdout, spec.stdio.stdout.maxBytes),
    stderr: collect(child.stderr, spec.stdio.stderr.maxBytes),
  }
  return {
    collected,
    done: new Promise<{ exitCode: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
      child.on('error', (error) => {
        // The real seam rejects a spawn failure but resolves after a kill: an
        // aborted signal surfaces here as AbortError, which is not a failure.
        if (error.name === 'AbortError') return
        reject(error)
      })
      child.on('close', (exitCode, signal) => resolve({ exitCode, signal }))
    }),
    terminate: () => child.kill(),
  }
}

async function skillsFixture() {
  const dir = await mkdtemp(join(tmpdir(), 'taste-exec-'))
  await mkdir(join(dir, 'scripts'), { recursive: true })
  await writeFile(join(dir, 'scripts', 'ok.mjs'), 'process.stdout.write("OUT:" + process.argv.slice(2).join("|"))\n')
  await writeFile(join(dir, 'scripts', 'exit1.mjs'), 'process.stdout.write("findings\\n"); process.exit(1)\n')
  await writeFile(join(dir, 'scripts', 'usage.mjs'), 'process.exit(2)\n')
  await writeFile(join(dir, 'scripts', 'sleep.mjs'), 'setTimeout(() => {}, 60000)\n')
  await writeFile(join(dir, 'scripts', 'big.mjs'), 'process.stdout.write("x".repeat(40000))\n')
  return dir
}

const CFG = resolveConfig({}, {})
const runner = (cfg: PluginConfig, options: { skillDir?: string } = {}) => createRunner(cfg, seamSpawn, {
  maxStdoutBytes: 8192,
  maxStderrBytes: 2048,
  skillDir: options.skillDir,
})

test('argv is passed verbatim, including spaces and backslashes', async () => {
  const dir = await skillsFixture()
  const result = await runner(CFG, { skillDir: dir }).run({
    script: 'scripts/ok.mjs',
    args: ['C:\\my work\\a b.html', '--out', 'x y'],
    cwd: dir,
  })
  assert.equal(result.exitCode, 0)
  assert.equal(result.stdout, 'OUT:C:\\my work\\a b.html|--out|x y')
  assert.equal(result.ok, true)
  await rm(dir, { recursive: true, force: true })
})

test('exit codes map to states and never throw', async () => {
  const dir = await skillsFixture()
  const r = runner(CFG, { skillDir: dir })
  const findings = await r.run({ script: 'scripts/exit1.mjs', cwd: dir })
  assert.equal(findings.exitCode, 1)
  assert.equal(findings.state, 'UNKNOWN')
  const usage = await r.run({ script: 'scripts/usage.mjs', cwd: dir })
  assert.equal(usage.state, 'USAGE')
  assert.equal(usage.ok, false)
  await rm(dir, { recursive: true, force: true })
})

test('oversized output is truncated to the tail rather than throwing', async () => {
  const dir = await skillsFixture()
  const result = await runner(CFG, { skillDir: dir }).run({ script: 'scripts/big.mjs', cwd: dir })
  assert.equal(result.truncated, true)
  assert.equal(result.stdout.length, 8192)
  await rm(dir, { recursive: true, force: true })
})

test('a deadline terminates the child and is not a script conclusion', async () => {
  const dir = await skillsFixture()
  const result = await runner(CFG, { skillDir: dir }).run({ script: 'scripts/sleep.mjs', cwd: dir, timeoutMs: 500 })
  assert.equal(result.timedOut, true)
  assert.equal(result.ok, false)
  assert.equal(result.state, 'TIMED_OUT')
  await rm(dir, { recursive: true, force: true })
})

test('a missing interpreter is reported, not thrown', async () => {
  const dir = await skillsFixture()
  const cfg = resolveConfig({ nodePath: join(dir, 'no-such-node') }, {})
  const result = await runner(cfg, { skillDir: dir }).run({ script: 'scripts/ok.mjs', cwd: dir })
  assert.equal(result.ok, false)
  assert.equal(result.spawnFailed, true)
  assert.match(result.stderr, /no-such-node/)
  await rm(dir, { recursive: true, force: true })
})

test('script paths cannot escape the skill directory', () => {
  assert.throws(() => resolveScriptPath('/skills', '../evil.mjs'), /dsh-taste:/)
  assert.throws(() => resolveScriptPath('/skills', '/etc/passwd.mjs'), /dsh-taste:/)
  assert.throws(() => resolveScriptPath('/skills', 'scripts/gate.js'), /dsh-taste:/)
  assert.match(resolveScriptPath('/skills', 'scripts/gate.mjs'), /gate\.mjs$/)
})

test('stateOf covers the documented vocabulary', () => {
  assert.equal(stateOf('gate.mjs', 0, {}), 'PASS')
  assert.equal(stateOf('gate.mjs', 1, { stdout: 'GATE: OPEN\n' }), 'OPEN')
  assert.equal(stateOf('gate.mjs', 1, { stdout: 'GATE: FAIL\n' }), 'FAIL')
  assert.equal(stateOf('gate.mjs', 3, {}), 'SETUP')
  assert.equal(stateOf('copy-lint.mjs', 1, {}), 'FINDINGS')
  assert.equal(stateOf('consistency.mjs', 2, {}), 'USAGE')
  assert.equal(stateOf('shoot.mjs', 1, {}), 'USAGE')
  assert.equal(stateOf('perf.mjs', 1, {}), 'USAGE')
  assert.equal(stateOf('start.mjs', 0, {}), 'OK')
  assert.equal(stateOf('start.mjs', 1, {}), 'USAGE')
  assert.equal(stateOf('start.mjs', 7, {}), 'UNKNOWN')
  assert.equal(stateOf('style.mjs', 1, {}), 'ERROR')
  assert.equal(stateOf('look.mjs', 1, {}), 'FAIL')
  assert.equal(stateOf('look.mjs', 2, {}), 'USAGE')
  assert.equal(stateOf('gate.mjs', null, { timedOut: true }), 'TIMED_OUT')
})

test('the runner exports DSH-safe upstream state paths to the child', async () => {
  const dir = await skillsFixture()
  let env: NodeJS.ProcessEnv = {}
  const spySpawn = (spec: ScriptSpawnSpec) => {
    env = spec.env
    return seamSpawn(spec)
  }
  await createRunner(resolveConfig({ stateDir: '/state/taste' }, {}), spySpawn, { skillDir: dir })
    .run({ script: 'scripts/ok.mjs', cwd: dir })
  assert.equal(env.TASTE_SKILL_RECENT, join('/state/taste', 'recent.json'))
  assert.equal(env.TASTE_SKILL_TMP, join('/state/taste', 'tmp'))
  await rm(dir, { recursive: true, force: true })
})

test('a caller cancellation aborts the child and is not a script conclusion', async () => {
  const dir = await skillsFixture()
  const controller = new AbortController()
  const pending = runner(CFG, { skillDir: dir }).run({
    script: 'scripts/sleep.mjs',
    cwd: dir,
    signal: controller.signal,
  })
  setTimeout(() => controller.abort(), 150)
  const result = await pending
  assert.equal(result.state, 'ABORTED')
  assert.equal(result.ok, false)
  assert.equal(result.timedOut, false)
  await rm(dir, { recursive: true, force: true })
})
