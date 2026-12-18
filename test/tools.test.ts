import test from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveConfig } from '../lib/config.js'
import { buildTools, flagify, TOOL_NAMES } from '../lib/tools.js'

const defineTool = (options: any) => options
const CFG = resolveConfig({}, {})
const runner: any = {
  run: async (request: any) => ({
    ok: true,
    state: 'OK',
    script: request.script,
    argv: request.args,
    exitCode: 0,
    signal: null,
    stdout: '',
    stderr: '',
    truncated: false,
    timedOut: false,
    spawnFailed: false,
    spillPath: undefined,
    durationMs: 1,
  }),
}
const tools = (): any[] => buildTools(CFG, runner, { defineTool })
const textOf = (tool: any, value: unknown): string => tool.output.render({}, value)
  .map((block: any) => block.text)
  .join('\n')

test('all nine tools are built, named and serialized', () => {
  const built = tools()
  assert.equal(built.length, 9)
  assert.deepEqual(built.map((t) => t.name), [...TOOL_NAMES])
  assert.equal(TOOL_NAMES.includes('taste_style' as any), true)
  assert.equal(TOOL_NAMES.includes('taste_look' as any), true)
  for (const tool of built) {
    assert.equal(typeof tool.description, 'string')
    assert.equal(tool.description.length > 20, true)
    assert.equal(tool.isConcurrencySafe(), false)
    assert.equal(typeof tool.output.render, 'function')
    assert.equal(typeof tool.output.schema, 'object')
  }
})

test('required parameters are declared required', () => {
  const byName: Record<string, any> = Object.fromEntries(tools().map((t) => [t.name, t]))
  assert.equal(byName.taste_copy_lint.parameters.targets.required, true)
  assert.equal(byName.taste_consistency.parameters.target.required, true)
  assert.equal(byName.taste_shoot.parameters.url.required, true)
  assert.equal(byName.taste_shoot.parameters.out.required, true)
  assert.equal(byName.taste_start.parameters.mode.required, true)
  assert.equal(byName.taste_style.parameters.kind.required, true)
  assert.equal(byName.taste_style.parameters.brief.required, true)
  assert.equal(byName.taste_look.parameters.target.required, true)
  assert.equal(byName.taste_run.parameters.script.required, true)
  assert.equal(byName.taste_run.parameters.args.required, true)
})

test('2.6 parameter shapes: plan mode, style enums, repeat flags and tile directory', () => {
  const byName: Record<string, any> = Object.fromEntries(tools().map((t) => [t.name, t]))
  assert.deepEqual(byName.taste_start.parameters.mode.enum, ['deal', 'plan', 'swap-palette', 'css', 'brand', 'types'])
  assert.equal(byName.taste_start.parameters.sectionPlan.type, 'string')
  assert.equal(byName.taste_start.parameters.redeal.type, 'boolean')
  assert.deepEqual(byName.taste_style.parameters.kind.enum, ['site', 'product', 'portfolio', 'place', 'software', 'dashboard'])
  assert.equal(byName.taste_style.parameters.image.type, 'array')
  assert.equal(byName.taste_look.parameters.task.type, 'array')
  assert.equal(byName.taste_shoot.parameters.tiles.type, 'string')
  assert.equal(byName.taste_gate.parameters.start.type, 'string')
})

test('parameter values become flags in a stable order', () => {
  assert.deepEqual(flagify({ app: true, json: false, widths: '1440,390', out: 'shots dir' }, {
    app: { flag: '--app' },
    json: { flag: '--json' },
    widths: { flag: '--widths', value: 'string' },
    out: { flag: '--out', value: 'string' },
  }), ['--app', '--widths', '1440,390', '--out', 'shots dir'])
})

test('repeatable flags emit one pair per value', () => {
  assert.deepEqual(flagify({ image: ['a.jpg', 'b c.jpg'], start: true, count: 3 }, {
    image: { flag: '--image', value: 'string', repeat: true },
    start: { flag: '--start' },
    count: { flag: '--count', value: 'number' },
  }), ['--image', 'a.jpg', '--image', 'b c.jpg', '--start', '--count', '3'])
})

test('argv shapes for 2.6 style, plan, look, gate start and shoot', async () => {
  const seen: any[] = []
  const spy = { run: async (request: any) => { seen.push(request.args); return { ...(await runner.run(request)), argv: request.args } } }
  const built: any[] = buildTools(CFG, spy, { defineTool, resolveCwd: async () => '/work' })
  const byName: Record<string, any> = Object.fromEntries(built.map((t) => [t.name, t]))
  await byName.taste_style.execute({
    kind: 'portfolio', brief: 'Alpine essays', media: 'photo', image: ['a.jpg', 'b.jpg'], start: true, type: true, json: false,
  }, {})
  await byName.taste_start.execute({ mode: 'plan', page: 'product', sections: 8, redeal: true }, {})
  await byName.taste_look.execute({ target: 'index.html', task: ['one.json', 'two.json'], full: true, kind: 'product' }, {})
  await byName.taste_gate.execute({ start: 'index.html', kind: 'service', new: true }, {})
  await byName.taste_shoot.execute({ url: 'index.html', out: 'shot.png', width: 390, tiles: 'tiles dir', noTiles: true }, {})
  assert.deepEqual(seen[0], ['portfolio', 'Alpine essays', '--media', 'photo', '--image', 'a.jpg', '--image', 'b.jpg', '--start', '--type'])
  assert.deepEqual(seen[1], ['plan', '--page', 'product', '--sections', '8', '--redeal'])
  assert.deepEqual(seen[2], ['index.html', '--task', 'one.json', '--task', 'two.json', '--full', '--kind', 'product'])
  assert.deepEqual(seen[3], ['--start', 'index.html', '--kind', 'service', '--new'])
  assert.deepEqual(seen[4], ['--url', 'index.html', '--out', 'shot.png', '--w', '390', '--tiles', 'tiles dir', '--no-tiles'])
})

test('render reports state, exit code, stdout and the findings note', async () => {
  const gate = tools().find((t) => t.name === 'taste_gate')
  const value = await gate.execute({ target: 'index.html' }, {})
  const text = textOf(gate, { ...value, state: 'FAIL', ok: false, exitCode: 1, stdout: 'GATE: FAIL\n' })
  assert.match(text, /FAIL/)
  assert.match(text, /\[exit code: 1\]/)
  assert.match(text, /not an execution failure/)
  assert.match(text, /^DSH Taste taste_gate — /)
})

test('taste_run refuses a path outside the skill and accepts a nested script', async () => {
  const run = tools().find((t) => t.name === 'taste_run')
  const rejected = await run.execute({ script: '../evil.mjs', args: [] }, {})
  assert.equal(rejected.ok, false)
  assert.equal(rejected.spawnFailed, true)
  const accepted = await run.execute({ script: 'assets/layout/deal.mjs', args: ['--type', 'software'] }, {})
  assert.equal(accepted.ok, true)
  const newTool = await run.execute({ script: 'tools/draw.mjs', args: ['--help'] }, {})
  assert.equal(newTool.ok, true)
})

test('taste_status reports the interpreter, vendored commit and both skills', async () => {
  const status = tools().find((t) => t.name === 'taste_status')
  const value = await status.execute({}, {})
  assert.equal(value.ok, true)
  assert.match(value.pluginVersion, /^2\.6\.\d+/)
  assert.match(value.commit, /^[0-9a-f]{40}$/)
  assert.equal(value.skillName, 'dsh-taste')
  assert.equal(Array.isArray(value.scripts), true)
  assert.equal(value.scripts.includes('gate.mjs'), true)
  assert.equal(value.scripts.includes('style.mjs'), true)
  assert.equal(value.scripts.includes('look.mjs'), true)
  assert.deepEqual(value.skills.map((skill: any) => skill.name), ['dsh-taste', 'taste-copywriting'])
  assert.equal(value.skills[0].upstreamName, 'design-taste-frontend')
  assert.equal(value.skills[0].primary, true)
  assert.equal(value.skills[1].primary, false)
  const text = textOf(status, value)
  assert.match(text, /node/i)
  assert.match(text, /^DSH Taste \d+\.\d+\.\d+/)
  assert.match(text, /dsh-taste \(upstream design-taste-frontend\)/)
  assert.match(text, /taste-copywriting at /)
})

test('taste_status says whether the configured interpreter exists', async () => {
  const missing: any = buildTools(resolveConfig({ nodePath: join(tmpdir(), 'no-such-node') }, {}), runner as any, { defineTool })
    .find((t) => t.name === 'taste_status')!
  const missingValue: any = await missing.execute({}, {})
  assert.equal(missingValue.nodeExists, false)
  assert.match(textOf(missing, missingValue), /node: .*not found/)

  const present = tools().find((t) => t.name === 'taste_status')
  const presentValue: any = await present.execute({}, {})
  assert.equal(presentValue.nodeExists, true)
})

test('the script inventory follows the listScripts config', async () => {
  const quiet = tools().find((t) => t.name === 'taste_status')
  const quietValue = await quiet.execute({}, {})
  assert.equal(textOf(quiet, quietValue).includes('script inventory'), false)

  const loud: any = buildTools(resolveConfig({ listScripts: true }, {}), runner as any, { defineTool })
    .find((t) => t.name === 'taste_status')!
  const loudValue = await loud.execute({}, {})
  assert.match(textOf(loud, loudValue), /script inventory: .*gate\.mjs/)
})

test('a truncated run tells the model where the rest of the output is', async () => {
  const lint = tools().find((t) => t.name === 'taste_copy_lint')
  const text = textOf(lint, {
    state: 'FINDINGS', ok: true, exitCode: 1, argv: [], stdout: 'tail only',
    truncated: true, spillPath: '/tmp/spill-1.txt',
  })
  assert.match(text, /truncated/i)
  assert.match(text, /\/tmp\/spill-1\.txt/)
})

test('render marks an aborted run', () => {
  const lint = tools().find((t) => t.name === 'taste_copy_lint')
  const text = textOf(lint, { state: 'ABORTED', ok: false, exitCode: null, argv: [] })
  assert.match(text, /\[aborted\]/)
})

test('the working directory comes from the resolver, not the session header', async () => {
  const seen: any[] = []
  const spyRunner: any = { run: async (request: any) => { seen.push(request.cwd); return { ok: true, state: 'OK', exitCode: 0, argv: [], stdout: '', stderr: '' } } }
  const built: any[] = buildTools(CFG, spyRunner, { defineTool, resolveCwd: async () => '/resolved/dir' })
  await built.find((t) => t.name === 'taste_copy_lint').execute({ targets: ['a.html'] }, { agent: { session: { header: { cwd: '/header/dir' } } } })
  assert.deepEqual(seen, ['/resolved/dir'])
})
