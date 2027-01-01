import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveConfig } from '../lib/config.js'
import { createRunner, resolveScriptPath, stateOf } from '../lib/exec.js'
import type { ScriptSpawnSpec } from '../lib/exec.js'
import type { PluginConfig } from '../lib/config.js'
import { seamSpawn } from './helpers/subprocess.js'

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
  ...(options.skillDir === undefined ? {} : { skillDir: options.skillDir }),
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
  assert.equal(findings.spillPath, null)
  assert.equal(Object.values(findings).every((value) => value !== undefined), true)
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
  assert.equal(stateOf('shoot.mjs', 1, {}), 'ERROR')
  assert.equal(stateOf('perf.mjs', 1, { stdout: 'SUMMARY desktop: 1 FAIL, 0 WARN  -> FAIL\n' }), 'FAIL')
  assert.equal(stateOf('perf.mjs', 1, { stdout: '' }), 'ERROR')
  assert.equal(stateOf('start.mjs', 0, {}), 'OK')
  assert.equal(stateOf('start.mjs', 1, {}), 'ERROR')
  assert.equal(stateOf('start.mjs', 2, {}), 'USAGE')
  assert.equal(stateOf('start.mjs', 7, {}), 'UNKNOWN')
  assert.equal(stateOf('style.mjs', 1, {}), 'ERROR')
  assert.equal(stateOf('look.mjs', 1, {}), 'FAIL')
  assert.equal(stateOf('look.mjs', 2, {}), 'ERROR')
  assert.equal(stateOf('gate.mjs', null, { timedOut: true }), 'TIMED_OUT')
  assert.equal(stateOf('gate.mjs', 1, { stdout: 'GATE: OPEN 2 (rounds used up)\n' }), 'OPEN')
  assert.equal(stateOf('gate.mjs', 0, { stdout: 'GATE: OFF (no build active)\n' }), 'OFF')
  assert.equal(stateOf('gate.mjs', 0, { stdout: 'GATE: DONE (ship it now please)\n' }), 'DONE')
  assert.equal(stateOf('gate.mjs', 1, { stdout: 'GATE: QUICK 1 (not a round)\n' }), 'QUICK')
  assert.equal(stateOf('motion-lint.mjs', 1, {}), 'FINDINGS')
  assert.equal(stateOf('ground.mjs', 1, { stdout: 'FAIL index.html: contrast\n' }), 'FAIL')
  assert.equal(stateOf('ground.mjs', 1, { stdout: '' }), 'ERROR')
  assert.equal(stateOf('moments.mjs', 1, { stdout: '  FAULT hero twice\n' }), 'FAIL')
  assert.equal(stateOf('type.mjs', 1, { stdout: '3 to fix\n' }), 'FINDINGS')
  assert.equal(stateOf('lineup.mjs', 1, {}), 'ERROR')
})

test('a completed child is followed by managed-range quiescence', async () => {
  const dir = await skillsFixture()
  let waited = false
  const spySpawn = (spec: ScriptSpawnSpec) => {
    const handle = seamSpawn(spec)
    return {
      ...handle,
      waitForExit: async () => {
        await new Promise((resolve) => setTimeout(resolve, 20))
        waited = true
        return true
      },
    }
  }
  const result = await createRunner(CFG, spySpawn, { skillDir: dir }).run({ script: 'scripts/ok.mjs', cwd: dir })
  assert.equal(result.exitCode, 0)
  assert.equal(waited, true)
  await rm(dir, { recursive: true, force: true })
})

test('the package scope reaches generated upstream extras only when requested', async () => {
  const dir = await skillsFixture()
  const result = await createRunner(CFG, seamSpawn, { skillDir: dir }).run({
    script: 'tools/lineup.mjs',
    args: ['--help'],
    cwd: dir,
    scope: 'package',
  })
  assert.equal(result.exitCode, 0, result.stderr)
  assert.match(result.stdout, /Compare 2 to 26/)
  assert.equal(result.state, 'OK')
  await rm(dir, { recursive: true, force: true })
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

test('the runner invokes Python helpers with pythonPath and disables bytecode writes', async () => {
  const dir = await skillsFixture()
  await writeFile(join(dir, 'scripts', 'helper.py'), 'print("ok")\n')
  let spec: ScriptSpawnSpec | undefined
  const spySpawn = (input: ScriptSpawnSpec) => {
    spec = input
    return seamSpawn(input)
  }
  const cfg = resolveConfig({ pythonPath: 'python3' }, {})
  const result = await createRunner(cfg, spySpawn, { skillDir: dir })
    .run({ script: 'scripts/helper.py', args: ['--flag'], cwd: dir })
  assert.ok(spec)
  assert.equal(spec.argv[0], 'python3')
  assert.match(spec.argv[1], /scripts[\\/]helper\.py$/)
  assert.deepEqual(spec.argv.slice(2), ['--flag'])
  assert.equal(spec.env.PYTHONDONTWRITEBYTECODE, '1')
  assert.equal(spec.env.PYTHONIOENCODING, 'utf-8')
  assert.equal(spec.env.ELECTRON_RUN_AS_NODE, undefined)
  assert.equal(result.ok, true, result.stderr)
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

test('a pre-aborted signal is ABORTED without spawning', async () => {
  const dir = await skillsFixture()
  const controller = new AbortController()
  controller.abort(new Error('stop now'))
  let spawned = false
  const result = await createRunner(CFG, () => {
    spawned = true
    throw new Error('the spawner must not be called')
  }, { skillDir: dir }).run({ script: 'scripts/ok.mjs', cwd: dir, signal: controller.signal })
  assert.equal(spawned, false)
  assert.equal(result.state, 'ABORTED')
  assert.equal(result.ok, false)
  assert.match(result.stderr, /stop now/)
  await rm(dir, { recursive: true, force: true })
})

test('a managed range that outlives the deadline is TIMED_OUT', async () => {
  const dir = await skillsFixture()
  let observed: AbortSignal | undefined
  const spySpawn = (spec: ScriptSpawnSpec) => {
    const handle = seamSpawn(spec)
    return {
      ...handle,
      waitForExit: (signal?: AbortSignal) => {
        observed = signal
        return new Promise<boolean>((resolve) => {
          if (signal?.aborted === true) resolve(false)
          else signal?.addEventListener('abort', () => resolve(false), { once: true })
        })
      },
    }
  }
  const result = await createRunner(CFG, spySpawn, { skillDir: dir })
    .run({ script: 'scripts/sleep.mjs', cwd: dir, timeoutMs: 150 })
  assert.ok(observed)
  assert.equal(result.state, 'TIMED_OUT')
  assert.equal(result.timedOut, true)
  assert.equal(result.ok, false)
  await rm(dir, { recursive: true, force: true })
})

test('a cancellation while the managed range drains is ABORTED', async () => {
  const dir = await skillsFixture()
  const controller = new AbortController()
  const spySpawn = (spec: ScriptSpawnSpec) => {
    const handle = seamSpawn(spec)
    return {
      ...handle,
      waitForExit: (signal?: AbortSignal) => new Promise<boolean>((resolve) => {
        if (signal?.aborted === true) resolve(false)
        else signal?.addEventListener('abort', () => resolve(false), { once: true })
      }),
    }
  }
  const pending = createRunner(CFG, spySpawn, { skillDir: dir })
    .run({ script: 'scripts/ok.mjs', cwd: dir, signal: controller.signal })
  setTimeout(() => controller.abort(), 20)
  const result = await pending
  assert.equal(result.state, 'ABORTED')
  assert.equal(result.ok, false)
  assert.equal(result.timedOut, false)
  await rm(dir, { recursive: true, force: true })
})

test('a symlink inside the skill tree cannot escape it', async (t) => {
  const dir = await skillsFixture()
  const outside = await mkdtemp(join(tmpdir(), 'taste-outside-'))
  await writeFile(join(outside, 'evil.mjs'), 'process.stdout.write("ESCAPED")\n')
  try {
    await symlink(join(outside, 'evil.mjs'), join(dir, 'scripts', 'link.mjs'), 'file')
  } catch {
    await rm(dir, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
    t.skip('symlinks are unavailable on this platform')
    return
  }
  const result = await runner(CFG, { skillDir: dir }).run({ script: 'scripts/link.mjs', cwd: dir })
  assert.equal(result.ok, false)
  assert.equal(result.stdout, '')
  assert.match(result.stderr, /escapes the skill directory/)
  await rm(dir, { recursive: true, force: true })
  await rm(outside, { recursive: true, force: true })
})
