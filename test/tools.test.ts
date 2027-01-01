import test from 'node:test'
import assert from 'node:assert/strict'
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, delimiter, dirname, join } from 'node:path'
import { resolveConfig } from '../lib/config.js'
import { buildTools, flagify, TOOL_NAMES } from '../lib/tools.js'
import { SPECS } from '../lib/tool-specs.js'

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
    spillPath: null,
    durationMs: 1,
  }),
}
const tools = (): any[] => buildTools(CFG, runner, { defineTool })
const textOf = (tool: any, value: unknown): string => tool.output.render({}, value)
  .map((block: any) => block.text)
  .join('\n')

test('all seventeen tools are built, named and serialized', () => {
  const built = tools()
  assert.equal(built.length, 17)
  assert.deepEqual(built.map((t) => t.name), [...TOOL_NAMES])
  assert.equal(TOOL_NAMES.includes('taste_style' as any), true)
  assert.equal(TOOL_NAMES.includes('taste_look' as any), true)
  assert.equal(TOOL_NAMES.includes('taste_perf' as any), true)
  for (const name of ['taste_motion_lint', 'taste_inspect', 'taste_rates', 'taste_lineup']) {
    assert.equal(TOOL_NAMES.includes(name as any), true)
  }
  for (const name of ['taste_uiux_search', 'taste_unslop_snapshot', 'taste_unslop_story']) {
    assert.equal(TOOL_NAMES.includes(name as any), true, name)
  }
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
  assert.equal(byName.taste_motion_lint.parameters.targets.required, true)
  assert.equal(byName.taste_inspect.parameters.target.required, true)
  assert.equal(byName.taste_lineup.parameters.reports.required, true)
  assert.equal(byName.taste_look.parameters.target.required, undefined)
  assert.equal(byName.taste_rates.parameters.input.required, undefined)
  assert.equal(byName.taste_perf.parameters.target.required, true)
  assert.equal(byName.taste_uiux_search.parameters.query.required, true)
  assert.equal(byName.taste_unslop_snapshot.parameters.url.required, true)
  assert.equal(byName.taste_unslop_snapshot.parameters.out.required, true)
  assert.equal(byName.taste_unslop_story.parameters.input.required, true)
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

test('latest 2.6 options are typed without stale flags', () => {
  const byName: Record<string, any> = Object.fromEntries(tools().map((t) => [t.name, t]))
  const start = byName.taste_start.parameters
  for (const key of ['kind', 'brand', 'noMono', 'actionColour', 'primary', 'noRecord', 'seed', 'name', 'subjects', 'picture', 'view', 'opening']) {
    assert.equal(start[key] !== undefined, true, `taste_start.${key}`)
  }
  assert.equal(SPECS.taste_copy_lint!.fields.page!.flag, '--page')
  const consistency = byName.taste_consistency.parameters
  for (const key of ['narrow', 'noNarrow', 'noArea', 'noBasics', 'noStory', 'noChoices', 'noRules', 'noMotion', 'noFinish', 'noPictures2', 'noPhone2', 'noStudy', 'noScreens', 'noSlips']) {
    assert.equal(consistency[key] !== undefined, true, `taste_consistency.${key}`)
  }
  assert.equal(consistency.noTiles, undefined)
  const gate = byName.taste_gate.parameters
  assert.equal(SPECS.taste_gate!.fields.page!.flag, '--page')
  assert.equal(SPECS.taste_gate!.fields.fingerprint!.flag, '--fingerprint')
  assert.equal(gate.json, undefined)
  assert.equal(byName.taste_look.parameters.target.required, undefined)
  assert.match(byName.taste_look.description, /trusted local build/)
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

test('argv shapes for latest start, gate, inspect, rates, motion lint and lineup', async () => {
  const seen: any[] = []
  const spy = {
    run: async (request: any) => {
      seen.push(request)
      return { ...(await runner.run(request)), argv: request.args }
    },
  }
  const built: any[] = buildTools(CFG, spy, { defineTool, resolveCwd: async () => '/work' })
  const byName: Record<string, any> = Object.fromEntries(built.map((t) => [t.name, t]))
  await byName.taste_start.execute({
    mode: 'plan', kind: 'product', opening: 'none', actionColour: 'ink', primary: 'Buy the kit', noMono: true,
    noRecord: true, seed: 'replay-1', name: 'Atlas', subjects: 2, picture: 'field', view: 'wide',
  }, {})
  await byName.taste_gate.execute({ target: 'index.html', page: 'product', fingerprint: true }, {})
  await byName.taste_inspect.execute({ target: 'index.html', round: true, strip: true, out: 'shots/inspect', port: 5301 }, {})
  await byName.taste_rates.execute({ example: true, json: true }, {})
  await byName.taste_motion_lint.execute({ targets: ['index.html', 'app.css'], kind: 'product', kit: true, json: true }, {})
  await byName.taste_lineup.execute({ reports: ['a/report.json', 'b/report.json'], screens: true }, {})
  assert.deepEqual(seen[0].args, [
    'plan', '--kind', 'product', '--opening', 'none', '--action-colour', 'ink',
    '--primary', 'Buy the kit', '--no-mono', '--no-record', '--seed', 'replay-1', '--name', 'Atlas',
    '--subjects', '2', '--picture', 'field', '--view', 'wide',
  ])
  assert.deepEqual(seen[1].args, ['index.html', '--page', 'product', '--fingerprint'])
  assert.deepEqual(seen[2].args, ['index.html', '--round', '--strip', '--out', 'shots/inspect', '--port', '5301'])
  assert.deepEqual(seen[3].args, ['--example', '--json'])
  assert.deepEqual(seen[4].args, ['index.html', 'app.css', '--kind', 'product', '--kit', '--json'])
  assert.deepEqual(seen[5].args, ['--screens', 'a/report.json', 'b/report.json'])
  assert.equal(seen[5].script, 'tools/lineup.mjs')
  assert.equal(seen[5].scope, 'package')
  assert.equal(seen.some((request) => request.scope === 'package' && request.script !== 'tools/lineup.mjs'), false)
})

test('argv shape for taste_perf carries the typed flags', async () => {
  const seen: any[] = []
  const spy = {
    run: async (request: any) => {
      seen.push(request)
      return { ...(await runner.run(request)), argv: request.args }
    },
  }
  const built: any[] = buildTools(CFG, spy, { defineTool, resolveCwd: async () => '/work' })
  const perf = built.find((tool) => tool.name === 'taste_perf')
  await perf.execute({
    target: 'dist/index.html', profile: 'chrome-profile', json: 'out/perf.json',
    w: ['1440', '390'], runs: 3, port: 5750, root: 'dist',
  }, {})
  assert.equal(seen[0].script, 'scripts/perf.mjs')
  assert.deepEqual(seen[0].args, [
    'dist/index.html', '--profile', 'chrome-profile', '--json', 'out/perf.json',
    '--w', '1440', '--w', '390', '--runs', '3', '--port', '5750', '--root', 'dist',
  ])
})

test('argv shapes for ui-ux search and unslop tools carry their typed flags', async () => {
  const seen: any[] = []
  const spy = {
    run: async (request: any) => {
      seen.push(request)
      return { ...(await runner.run(request)), argv: request.args }
    },
  }
  const built: any[] = buildTools(CFG, spy, { defineTool, resolveCwd: async () => '/work' })
  const byName: Record<string, any> = Object.fromEntries(built.map((t) => [t.name, t]))
  await byName.taste_uiux_search.execute({
    query: 'fintech dashboard rtl', domain: 'style', rtl: 'full', maxResults: 5, json: true,
  }, {})
  await byName.taste_uiux_search.execute({
    query: 'clinic booking', designSystem: true, projectName: 'Clinic', persist: true,
    outputDir: '/tmp/project', preview: true, tokens: 'css', variance: 8, motion: 7, density: 6,
  }, {})
  await byName.taste_unslop_snapshot.execute({ url: 'https://example.com', out: 'unslop/original.html', dark: true, width: 1280 }, {})
  await byName.taste_unslop_story.execute({ input: 'unslop-story/story.html', out: 'unslop-story.mp4', wide: true }, {})
  await byName.taste_unslop_story.execute({ input: 'unslop-story/story.html', play: true }, {})
  assert.deepEqual(seen[0].args, [
    'fintech dashboard rtl', '--domain', 'style', '--rtl', 'full', '--max-results', '5', '--json',
  ])
  assert.equal(seen[0].skill, 'ui-ux-pro-max')
  assert.equal(seen[0].script, 'scripts/search.py')
  assert.deepEqual(seen[1].args, [
    'clinic booking', '--design-system', '--project-name', 'Clinic', '--persist', '--output-dir',
    '/tmp/project', '--preview', '--tokens', 'css', '--variance', '8', '--motion', '7', '--density', '6',
  ])
  assert.deepEqual(seen[2].args, [
    'https://example.com', 'unslop/original.html', '--dark', '--width', '1280',
  ])
  assert.equal(seen[2].skill, 'unslop')
  assert.equal(seen[2].script, 'scripts/snapshot.mjs')
  assert.deepEqual(seen[3].args, ['unslop-story/story.html', 'unslop-story.mp4', '--wide'])
  assert.equal(seen[3].skill, 'unslop')
  assert.equal(seen[3].script, 'scripts/story.mjs')
  assert.deepEqual(seen[4].args, ['unslop-story/story.html', '--play'])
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
  await assert.rejects(() => run.execute({ script: '../evil.mjs', args: [] }, {}), /escapes the skill directory/)
  const accepted = await run.execute({ script: 'assets/layout/deal.mjs', args: ['--type', 'software'] }, {})
  assert.equal(accepted.ok, true)
  const newTool = await run.execute({ script: 'tools/draw.mjs', args: ['--help'] }, {})
  assert.equal(newTool.ok, true)
  await assert.rejects(() => run.execute({ skill: '../evil', script: 'scripts/search.py', args: [] }, {}), /dsh-taste:/)
  await assert.rejects(() => run.execute({ skill: 'no-such-skill', script: 'scripts/search.py', args: [] }, {}), /unknown skill directory/)
})

test('taste_run targets another vendored skill by its directory name', async () => {
  const seen: any[] = []
  const spy = {
    run: async (request: any) => {
      seen.push(request)
      return { ...(await runner.run(request)), argv: request.args }
    },
  }
  const run: any = buildTools(CFG, spy, { defineTool, resolveCwd: async () => '/work' })
    .find((t) => t.name === 'taste_run')
  const result = await run.execute({ skill: 'design-system', script: 'scripts/search-slides.py', args: ['pitch'] }, {})
  assert.equal(result.ok, true)
  assert.equal(seen[0].skill, 'design-system')
  assert.equal(seen[0].script, 'scripts/search-slides.py')
  assert.deepEqual(seen[0].args, ['pitch'])
})

test('execution failures throw for DSH while findings remain successful conclusions', async () => {
  const cfg = resolveConfig({}, {})
  const scripted = (value: any) => buildTools(cfg, { run: async () => value } as any, { defineTool }) as any[]
  const gate = scripted({
    ok: true, state: 'FAIL', script: 'scripts/gate.mjs', argv: ['gate.mjs'], exitCode: 1,
    signal: null, timedOut: false, spawnFailed: false, stdout: 'GATE: FAIL 2', stderr: '',
    truncated: false, spillPath: null, durationMs: 1,
  }).find((tool) => tool.name === 'taste_gate')
  const finding = await gate.execute({ target: 'index.html' }, {})
  assert.equal(finding.state, 'FAIL')
  assert.equal(finding.ok, true)

  const failed = scripted({
    ok: false, state: 'ERROR', script: 'scripts/style.mjs', argv: ['style.mjs'], exitCode: 1,
    signal: null, timedOut: false, spawnFailed: false, stdout: '', stderr: 'bad brief',
    truncated: false, spillPath: null, durationMs: 1,
  }).find((tool) => tool.name === 'taste_style')
  await assert.rejects(() => failed.execute({ kind: 'site', brief: 'x' }, {}), /DSH Taste taste_style — ERROR[\s\S]*bad brief/)
})

test('taste_status reports the interpreters, vendored commits and every skill', async () => {
  const status = tools().find((t) => t.name === 'taste_status')
  const value = await status.execute({}, {})
  assert.equal(value.ok, true)
  assert.match(value.pluginVersion, /^2\.6\.\d+/)
  assert.match(value.commit, /^[0-9a-f]{40}$/)
  assert.equal(value.skillName, 'dsh-taste')
  assert.equal(typeof value.pythonPath, 'string')
  assert.equal(typeof value.pythonExists, 'boolean')
  assert.deepEqual(value.sources.map((source: any) => source.id), ['taste-skill', 'ui-ux-pro-max-skill', 'unslop'])
  assert.equal(value.sources.every((source: any) => /^[0-9a-f]{40}$/.test(source.commit)), true)
  assert.equal(Array.isArray(value.scripts), true)
  assert.equal(value.scripts.includes('gate.mjs'), true)
  assert.equal(value.scripts.includes('style.mjs'), true)
  assert.equal(value.scripts.includes('look.mjs'), true)
  assert.deepEqual(value.skills.map((skill: any) => skill.name), [
    'dsh-taste', 'taste-copywriting', 'banner-design', 'brand', 'design', 'design-system',
    'slides', 'ui-styling', 'ui-ux-pro-max', 'unslop',
  ])
  assert.equal(value.skills[0].upstreamName, 'design-taste-frontend')
  assert.equal(value.skills[0].primary, true)
  assert.equal(value.skills[1].primary, false)
  assert.deepEqual(value.extras.map((extra: any) => extra.to), ['tools', 'examples/v2.6', 'examples/unslop'])
  assert.equal(value.replayPath.endsWith(join('tools', 'replay.html')), true)
  assert.equal(value.stateDir, CFG.stateDir)
  const text = textOf(status, value)
  assert.match(text, /node/i)
  assert.match(text, /python: /)
  assert.match(text, /upstream sources:/)
  assert.match(text, /^DSH Taste \d+\.\d+\.\d+/)
  assert.match(text, /dsh-taste \(upstream design-taste-frontend\)/)
  assert.match(text, /taste-copywriting at /)
  assert.match(text, /ui-ux-pro-max at /)
  assert.match(text, /unslop at /)
  assert.match(text, /upstream extras:[\s\S]*tools at /)
  assert.match(text, /motion review viewer: .*replay\.html/)
  assert.match(text, /state: .*dsh-taste/)
  assert.equal(value.diagnostics, null)
})

test('taste_status honours an executable CHROME_PATH from the environment', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'taste-chrome-'))
  const fake = join(dir, process.platform === 'win32' ? 'chrome.exe' : 'chrome')
  await writeFile(fake, process.platform === 'win32' ? 'fake' : '#!/bin/sh\n')
  if (process.platform !== 'win32') await chmod(fake, 0o755)
  const previous = process.env.CHROME_PATH
  process.env.CHROME_PATH = fake
  try {
    const status = tools().find((t) => t.name === 'taste_status')
    const value: any = await status.execute({}, {})
    assert.equal(value.chromePath, fake)
  } finally {
    if (previous === undefined) delete process.env.CHROME_PATH
    else process.env.CHROME_PATH = previous
    await rm(dir, { recursive: true, force: true })
  }
})

test('taste_status verify reports ready and unready installations', async () => {
  const base = await mkdtemp(join(tmpdir(), 'taste-verify-'))
  try {
    const stateDir = join(base, 'state', 'nested')
    const ready: any = buildTools(resolveConfig({ stateDir }, {}), runner as any, { defineTool })
      .find((tool) => tool.name === 'taste_status')!
    const readyValue: any = await ready.execute({ verify: true }, {})
    assert.equal(readyValue.diagnostics.ok, true)
    for (const id of ['version', 'skill:taste-skill', 'skill:taste-copywriting', 'skill:ui-ux-pro-max', 'skill:unslop', 'extra:tools', 'extra:examples/v2.6', 'extra:examples/unslop', 'python', 'state-dir']) {
      assert.equal(readyValue.diagnostics.checks.some((check: any) => check.id === id && check.ok === true), true, id)
    }
    assert.match(textOf(ready, readyValue), /verification:[\s\S]*\[ok\] state-dir[\s\S]*ready/)

    const blocked = join(base, 'not-a-directory')
    await writeFile(blocked, 'file\n')
    const unready: any = buildTools(resolveConfig({ stateDir: blocked }, {}), runner as any, { defineTool })
      .find((tool) => tool.name === 'taste_status')!
    const unreadyValue: any = await unready.execute({ verify: true }, {})
    assert.equal(unreadyValue.diagnostics.ok, false)
    const stateCheck = unreadyValue.diagnostics.checks.find((check: any) => check.id === 'state-dir')
    assert.equal(stateCheck.ok, false)
    assert.match(textOf(unready, unreadyValue), /\[fail\] state-dir[\s\S]*not ready/)
  } finally {
    await rm(base, { recursive: true, force: true })
  }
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

  const previousPath = process.env.PATH
  process.env.PATH = `${dirname(process.execPath)}${delimiter}${previousPath ?? ''}`
  try {
    const bare: any = buildTools(resolveConfig({ nodePath: basename(process.execPath) }, {}), runner as any, { defineTool })
      .find((t) => t.name === 'taste_status')!
    const bareValue: any = await bare.execute({}, {})
    assert.equal(bareValue.nodePath, basename(process.execPath))
    assert.equal(bareValue.nodeExists, true)
  } finally {
    if (previousPath === undefined) delete process.env.PATH
    else process.env.PATH = previousPath
  }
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

test('tool results contain only lossless JSON values', async () => {
  const status = tools().find((tool) => tool.name === 'taste_status')
  const statusValue = await status.execute({}, {})
  const lint = tools().find((tool) => tool.name === 'taste_copy_lint')
  const lintValue = await lint.execute({ targets: ['index.html'] }, {})
  for (const value of [statusValue, lintValue]) {
    assert.equal(Object.values(value).every((entry) => entry !== undefined), true)
    assert.deepEqual(JSON.parse(JSON.stringify(value)), value)
    assert.equal(typeof value.spillPath === 'undefined' && 'spillPath' in value, false)
  }
  const aborted = new AbortController()
  aborted.abort(new Error('stop status'))
  await assert.rejects(() => status.execute({}, { signal: aborted.signal }), /stop status/)
})
