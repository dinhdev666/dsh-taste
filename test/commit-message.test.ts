import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TYPES, resolveRange, validateMessage } from '../scripts/check-commit-messages.js'
import type { GitRunner } from '../scripts/check-commit-messages.js'

const errors = (message: unknown) => validateMessage(message).errors
const warnings = (message: unknown) => validateMessage(message).warnings

test('the types match CONTRIBUTING.md', () => {
  assert.deepEqual(TYPES, ['feat', 'fix', 'docs', 'style', 'refactor', 'perf', 'test', 'build', 'ci', 'chore', 'revert'])
})

test('the documented examples are accepted', () => {
  assert.deepEqual(errors('feat(auth): add token refresh on 401 responses'), [])
  assert.deepEqual(errors('docs: add DSH Taste plugin design'), [])
  assert.deepEqual(errors('chore: run the test suite through an explicit glob'), [])
  assert.deepEqual(errors([
    'fix(parser): handle empty input without throwing',
    '',
    'The parser dereferenced a null token when the input was empty.',
    'Return an empty node list instead.',
    '',
    'Closes: #17',
  ].join('\n')), [])
  assert.deepEqual(errors([
    'refactor!: drop support for the v1 config format',
    '',
    'BREAKING CHANGE: `config.json` must use the v2 schema.',
  ].join('\n')), [])
})

test('format violations are reported', () => {
  assert.match(errors('Add stuff')[0], /type/)
  assert.match(errors('feature: add a thing')[0], /type/)
  assert.match(errors('feat(Auth): add a thing')[0], /scope/)
  assert.match(errors('feat: add a thing.')[0], /period/)
  assert.match(errors('feat: ')[0], /format/)
  assert.match(errors(`feat: ${'x'.repeat(80)}`)[0], /72/)
})

test('the imperative mood rule rejects past and third-person openers', () => {
  assert.match(errors('feat: added token refresh')[0], /imperative/)
  assert.match(errors('fix: fixes the parser')[0], /imperative/)
  assert.deepEqual(errors('feat: add token refresh'), [])
})

test('a breaking marker requires the footer', () => {
  assert.match(errors('feat!: drop the v1 format')[0], /BREAKING CHANGE/)
  assert.deepEqual(errors('feat!: drop the v1 format\n\nBREAKING CHANGE: v1 is gone.'), [])
})

test('forge-generated messages are rejected, not skipped', () => {
  assert.match(errors('Merge pull request #12 from owner/branch')[0], /format/)
  assert.match(errors("Merge branch 'main' into feature")[0], /format/)
  assert.match(errors('Revert "feat: add token refresh"')[0], /format/)
  // No "skipped" escape hatch: the review of this standard lives on every commit.
  assert.equal(Object.hasOwn(validateMessage('Merge pull request #12 from owner/branch'), 'skipped'), false)
})

test('a merge commit with a conventional subject is accepted', () => {
  assert.deepEqual(errors([
    'feat: ship DSH Taste 2.5.1 (taste-skill port, locale metadata, CI)',
    '',
    'Merge pull request #1 from owner/branch',
  ].join('\n')), [])
})

test('a long body line is a warning, not a failure', () => {
  const message = `feat: add a thing\n\n${'word '.repeat(30).trim()}`
  assert.deepEqual(errors(message), [])
  assert.equal(warnings(message).length, 1)
  assert.match(warnings(message)[0], /72/)
})

test('the CLI exits 1 on a bad commit in the range and 0 when clean', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'taste-commits-'))
  const script = fileURLToPath(new URL('../scripts/check-commit-messages.ts', import.meta.url))
  const tsx = fileURLToPath(new URL('../node_modules/tsx/dist/cli.mjs', import.meta.url))
  const git = (...args: string[]) => execFileSync('git', [
    '-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args,
  ], { cwd: dir })
  git('init', '-q', '-b', 'main')
  await writeFile(join(dir, 'a.txt'), 'a\n')
  git('add', 'a.txt')
  git('commit', '-q', '-m', 'feat: add a file')
  await writeFile(join(dir, 'b.txt'), 'b\n')
  git('add', 'b.txt')
  git('commit', '-q', '-m', 'Added b file')

  // `HEAD` lists every commit of the branch, which is what a new-branch push
  // resolves to when the forge sends an all-zero `before`.
  const bad = spawnSync(process.execPath, [tsx, script, '--range', 'HEAD'], { cwd: dir, encoding: 'utf8' })
  assert.equal(bad.status, 1)
  assert.match(bad.stderr, /Added b file/)
  assert.match(bad.stderr, /1 of 2 commit/)

  const good = spawnSync(process.execPath, [tsx, script, '--rev', 'HEAD~1'], { cwd: dir, encoding: 'utf8' })
  assert.equal(good.status, 0, good.stderr)
  assert.match(good.stdout, /1 commit\(s\)/)

  const single = spawnSync(process.execPath, [tsx, script, '--rev', 'HEAD'], { cwd: dir, encoding: 'utf8' })
  assert.equal(single.status, 1)

  await rm(dir, { recursive: true, force: true })
})

test('the range adapts to a new branch and to a rewritten history', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'taste-range-'))
  const run: GitRunner = (args) => execFileSync('git', [
    '-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args,
  ], { cwd: dir, encoding: 'utf8' }).trim()

  run(['init', '-q', '-b', 'main'])
  await writeFile(join(dir, 'a.txt'), 'a\n')
  run(['add', 'a.txt'])
  run(['commit', '-q', '-m', 'feat: add a file'])
  const first = run(['rev-parse', 'HEAD'])
  await writeFile(join(dir, 'b.txt'), 'b\n')
  run(['add', 'b.txt'])
  run(['commit', '-q', '-m', 'feat: add another file'])
  const head = run(['rev-parse', 'HEAD'])
  const ZERO = '0'.repeat(40)
  const range = (args: { before?: string | undefined; head: string }) => resolveRange(args, run)

  // A normal push: the forge names the previous tip, and it is fetchable.
  assert.equal(range({ before: first, head }), `${first}..${head}`)
  // A brand-new branch: the forge sends zeros, so compare against main.
  run(['update-ref', 'refs/remotes/origin/main', first])
  assert.equal(range({ before: ZERO, head }), `${first}..${head}`)
  // A force-push: the old tip is unfetchable and origin/main already holds the
  // new one, so the whole pushed history is what has to be checked.
  run(['update-ref', 'refs/remotes/origin/main', head])
  assert.equal(range({ before: 'a'.repeat(40), head }), head)
  assert.equal(range({ before: ZERO, head }), head)

  await rm(dir, { recursive: true, force: true })
})

test('the CLI rejects options without values', () => {
  const script = fileURLToPath(new URL('../scripts/check-commit-messages.ts', import.meta.url))
  const tsx = fileURLToPath(new URL('../node_modules/tsx/dist/cli.mjs', import.meta.url))
  for (const args of [['--before'], ['--head'], ['--before', '--head', 'HEAD'], ['--range'], ['--rev']]) {
    const result = spawnSync(process.execPath, [tsx, script, ...args], { encoding: 'utf8' })
    assert.equal(result.status, 2, args.join(' '))
    assert.match(result.stderr, /needs a value/, args.join(' '))
  }
})
