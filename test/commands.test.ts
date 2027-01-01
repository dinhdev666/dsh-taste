import test from 'node:test'
import assert from 'node:assert/strict'
import { splitArgs, parseFlags, buildCommands, resultKind } from '../lib/commands.js'

const tool = (name: string, value: unknown) => ({
  name,
  execute: async () => value,
  output: { render: () => [{ type: 'text', text: 'rendered' }] },
})

const tools = [
  tool('taste_gate', { ok: true, state: 'FAIL', exitCode: 1 }),
  tool('taste_copy_lint', { ok: false, state: 'USAGE', exitCode: 2 }),
  tool('taste_status', { ok: true }),
]

const commands = () => buildCommands({ tools })
const invocation = (rawInput: string): any => ({
  rawInput,
  signal: new AbortController().signal,
  agent: undefined,
  commandId: 'test',
  attachments: [],
})

test('splitArgs keeps Windows paths and joins quoted runs', () => {
  assert.deepEqual(splitArgs('"C:\\my work\\index.html" --json'), ['C:\\my work\\index.html', '--json'])
  assert.deepEqual(splitArgs('a "b c" d'), ['a', 'b c', 'd'])
  assert.deepEqual(splitArgs('  '), [])
  assert.deepEqual(splitArgs('"C:\\shots dir\\" --json'), ['C:\\shots dir\\', '--json'])
})

test('parseFlags handles --flag, --flag=value, --key value and passthrough', () => {
  assert.deepEqual(
    parseFlags(['--json', '--kind', 'place', '--out=x y'], ['json'], ['kind', 'out']).flags,
    { json: true, kind: 'place', out: 'x y' },
  )
  assert.throws(() => parseFlags(['--out'], [], ['out']), /--out/)
  assert.deepEqual(parseFlags(['--mystery', 'v', 'page.html'], [], []).rest, ['--mystery', 'v', 'page.html'])
  assert.throws(() => parseFlags(['--json=false'], ['json'], []), /--json does not take a value/)
  assert.throws(() => parseFlags(['--quick=no', 'index.html'], ['quick'], []), /--quick does not take a value/)
  assert.deepEqual(
    parseFlags(['--json', '--', '--odd.html', '--kind', 'place'], ['json'], ['kind']),
    { flags: { json: true }, rest: ['--odd.html', '--kind', 'place'] },
  )
})

test('all commands are registered with a hint', () => {
  const built = commands()
  assert.deepEqual(built.map((c) => c.name), ['taste-gate', 'taste-lint', 'taste-status'])
  for (const command of built) {
    assert.equal(typeof command.description, 'string')
    assert.ok(command.input)
    assert.equal(typeof command.input.hint, 'string')
    assert.equal(command.input.hint.length > 0, true)
  }
})

test('/taste-gate reports findings as success, /taste-lint reports usage as error', async () => {
  const [gate, lint] = commands()
  assert.deepEqual(await gate.handler(invocation('index.html')), { kind: 'success', text: 'rendered' })
  assert.deepEqual(await lint.handler(invocation('index.html')), { kind: 'error', text: 'rendered' })
})

test('a missing required argument renders usage as an error', async () => {
  const [gate] = commands()
  const result = await gate.handler(invocation('   '))
  assert.equal(result.kind, 'error')
  assert.match(result.text, /taste-gate/)
})

test('/taste-gate accepts --done without a page, as the hint documents', async () => {
  const [gate] = commands()
  assert.equal((await gate.handler(invocation('--done "shipped it"'))).kind, 'success')
  assert.equal((await gate.handler(invocation('--quick'))).kind, 'error')
})

test('/taste-gate accepts --start without a positional page', async () => {
  const [gate] = commands()
  const result = await gate.handler(invocation('--start index.html --kind service'))
  assert.equal(result.kind, 'success')
})

test('/taste-status accepts only --verify', async () => {
  const status = commands().find((command) => command.name === 'taste-status')!
  assert.equal((await status.handler(invocation(''))).kind, 'success')
  assert.equal((await status.handler(invocation('--verify'))).kind, 'success')
  const invalid = await status.handler(invocation('--verify extra'))
  assert.equal(invalid.kind, 'error')
  assert.match(invalid.text, /taste-status/)
})

test('resultKind maps the exit vocabulary', () => {
  assert.equal(resultKind({ ok: true, state: 'FINDINGS', exitCode: 1 }), 'success')
  assert.equal(resultKind({ ok: true, state: 'SETUP', exitCode: 3 }), 'success')
  assert.equal(resultKind({ ok: false, state: 'USAGE', exitCode: 2 }), 'error')
  assert.equal(resultKind({ ok: false, state: 'TIMED_OUT' }), 'error')
})
