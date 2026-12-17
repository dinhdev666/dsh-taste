import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveConfig } from '../lib/config.js'
import { buildTools, flagify, TOOL_NAMES } from '../lib/tools.js'

const defineTool = (options) => options
const CFG = resolveConfig({}, {})
const runner = {
  run: async (request) => ({
    ok: true,
    state: 'OK',
    script: request.script,
    argv: request.args,
    exitCode: 0,
    stdout: '',
    stderr: '',
    truncated: false,
    timedOut: false,
    spawnFailed: false,
    durationMs: 1,
  }),
}
const tools = () => buildTools(CFG, runner, { defineTool })

test('all seven tools are built, named and serialized', () => {
  const built = tools()
  assert.deepEqual(built.map((t) => t.name), TOOL_NAMES)
  for (const tool of built) {
    assert.equal(typeof tool.description, 'string')
    assert.equal(tool.description.length > 20, true)
    assert.equal(tool.isConcurrencySafe(), false)
    assert.equal(typeof tool.output.render, 'function')
    assert.equal(typeof tool.output.schema, 'object')
  }
})

test('required parameters are declared required', () => {
  const byName = Object.fromEntries(tools().map((t) => [t.name, t]))
  assert.equal(byName.taste_copy_lint.parameters.targets.required, true)
  assert.equal(byName.taste_consistency.parameters.target.required, true)
  assert.equal(byName.taste_shoot.parameters.url.required, true)
  assert.equal(byName.taste_shoot.parameters.out.required, true)
  assert.equal(byName.taste_start.parameters.mode.required, true)
  assert.equal(byName.taste_run.parameters.script.required, true)
  assert.equal(byName.taste_run.parameters.args.required, true)
})

test('parameter values become flags in a stable order', () => {
  assert.deepEqual(flagify({ app: true, json: false, widths: '1440,390', out: 'shots dir' }, {
    app: { flag: '--app' },
    json: { flag: '--json' },
    widths: { flag: '--widths', value: 'string' },
    out: { flag: '--out', value: 'string' },
  }), ['--app', '--widths', '1440,390', '--out', 'shots dir'])
})

test('render reports state, exit code, stdout and the findings note', async () => {
  const gate = tools().find((t) => t.name === 'taste_gate')
  const value = await gate.execute({ target: 'index.html' }, {})
  const text = gate.output.render({}, { ...value, state: 'FAIL', ok: false, exitCode: 1, stdout: 'GATE: FAIL\n' })
    .map((block) => block.text)
    .join('\n')
  assert.match(text, /FAIL/)
  assert.match(text, /\[exit code: 1\]/)
  assert.match(text, /not an execution failure/)
})

test('taste_run refuses a path outside the skill and accepts a nested script', async () => {
  const run = tools().find((t) => t.name === 'taste_run')
  const rejected = await run.execute({ script: '../evil.mjs', args: [] }, {})
  assert.equal(rejected.ok, false)
  assert.equal(rejected.spawnFailed, true)
  const accepted = await run.execute({ script: 'assets/layout/deal.mjs', args: ['--type', 'software'] }, {})
  assert.equal(accepted.ok, true)
})

test('taste_status reports the interpreter and the vendored commit', async () => {
  const status = tools().find((t) => t.name === 'taste_status')
  const value = await status.execute({}, {})
  assert.equal(value.ok, true)
  assert.match(value.pluginVersion, /^\d+\.\d+\.\d+/)
  assert.match(value.commit, /^[0-9a-f]{40}$/)
  assert.equal(value.skillName, 'dsh-taste')
  assert.equal(Array.isArray(value.scripts), true)
  assert.equal(value.scripts.includes('gate.mjs'), true)
  const text = status.output.render({}, value).map((block) => block.text).join('\n')
  assert.match(text, /node/i)
})
