import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveConfig } from '../lib/config.js'
import { createRunner } from '../lib/exec.js'
import { seamSpawn } from './helpers/subprocess.js'

const cwd = fileURLToPath(new URL('..', import.meta.url))
const stateDir = join(tmpdir(), 'dsh-taste-smoke-state')
const runner = () => createRunner(resolveConfig({ stateDir }, {}), seamSpawn)
const fixture = (name: string) => fileURLToPath(new URL(`fixtures/${name}`, import.meta.url))
const failCount = (stdout: string) => (JSON.parse(stdout).files ?? [])
  .flatMap((file: any) => file.findings ?? [])
  .filter((finding: any) => finding.sev === 'FAIL')
  .length

test('start.mjs lists type pairings for a page kind', async () => {
  const result = await runner().run({ script: 'scripts/start.mjs', args: ['types', '--page', 'software'], cwd })
  assert.equal(result.exitCode, 0, result.stderr)
  assert.match(result.stdout, /Geist/)
})

test('style.mjs deals 2.6 directions and start.mjs plan writes a plan', async () => {
  const style = await runner().run({
    script: 'scripts/style.mjs',
    args: ['site', 'Kaldi Coffee roastery in Hà Nội; beans roasted this week; see this week\'s beans', '--media', 'photo', '--json'],
    cwd,
  })
  assert.equal(style.exitCode, 0, style.stderr)
  const dealt = JSON.parse(style.stdout)
  assert.equal(dealt.kind, 'site')
  assert.equal(Array.isArray(dealt.options), true)
  assert.equal(dealt.options.length > 0, true)
  assert.equal(dealt.mix.length > 0, true)

  const project = await mkdtemp(join(tmpdir(), 'dsh-taste-plan-'))
  const plan = await runner().run({
    script: 'scripts/start.mjs',
    args: [
      'plan', '--page', 'place', '--trade', 'cafe', '--sections', '5',
      '--brief', 'Kaldi Coffee roasts single-origin beans in Hà Nội and serves them at one counter.',
      '--has', 'photo', '--carry', 'words,figures', '--action', 'visit',
    ],
    cwd: project,
  })
  assert.equal(plan.exitCode, 0, plan.stderr)
  assert.match(plan.stdout, /PLAN/)
  await rm(project, { recursive: true, force: true })
})

test('copy-lint clears the clean page and fails the salted one', async () => {
  const clean = await runner().run({ script: 'scripts/copy-lint.mjs', args: [fixture('clean.html'), '--json'], cwd })
  const salted = await runner().run({ script: 'scripts/copy-lint.mjs', args: [fixture('findings.html'), '--json'], cwd })
  assert.equal(clean.exitCode, 0, clean.stdout)
  assert.equal(clean.state, 'CLEAN')
  assert.equal(salted.exitCode, 1, salted.stdout)
  assert.equal(salted.state, 'FINDINGS')
  assert.equal(failCount(clean.stdout), 0)
  assert.ok(failCount(salted.stdout) > 0, salted.stdout)
})

test('a browser check runs only when opted in', { skip: process.env.TASTE_BROWSER_TESTS !== '1' }, async () => {
  const result = await runner().run({
    script: 'scripts/consistency.mjs',
    args: [
      fixture('clean.html'), '--quick',
      '--profile', join(stateDir, 'smoke-profile'),
      '--out', join(stateDir, 'consistency-smoke'),
    ],
    cwd,
    timeoutMs: 600000,
  })
  assert.equal([0, 1, 2].includes(result.exitCode ?? -1), true, result.stderr)
})
