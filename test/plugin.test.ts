import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { defineTool as harnessDefineTool } from '@deepseek-ai/dsh-tools'
import { activate } from '../lib/plugin.js'
import { TOOL_NAMES } from '../lib/tools.js'

const defineTool = (options: any) => options

function fakeCtx(): any {
  const state: any = { providers: [], tools: [], commands: [], disposers: 0, events: [], spawns: [] }
  const disposer = () => { state.disposers += 1 }
  return {
    state,
    skills: {
      registerProvider: (create: any) => {
        state.providers.push(create({ signal: new AbortController().signal, invalidate() {} }))
        return disposer
      },
    },
    tools: { register: (tool: any) => { state.tools.push(tool); return disposer } },
    commands: { register: (command: any) => { state.commands.push(command); return disposer } },
    subprocess: {
      spawn: (spec: any) => {
        state.spawns.push(spec)
        const reader = { readFrom: () => ({ text: '', nextOffset: 0, lossy: false }) }
        return {
          collected: { stdout: reader, stderr: reader },
          done: Promise.resolve({ exitCode: 0, signal: null }),
          terminate: () => {},
        }
      },
    },
    on: (event: string, listener: () => void) => { state.events.push([event, listener]); return disposer },
  }
}

test('activate registers one provider, seventeen tools and three commands', () => {
  const ctx = fakeCtx()
  activate(ctx, {}, { defineTool })
  assert.equal(ctx.state.providers.length, 1)
  assert.deepEqual(ctx.state.tools.map((tool: any) => tool.name), TOOL_NAMES)
  assert.deepEqual(ctx.state.commands.map((command: any) => command.name), ['taste-gate', 'taste-lint', 'taste-status'])
})

test('the provider lists every upstream skill', async () => {
  const ctx = fakeCtx()
  activate(ctx, {}, { defineTool })
  const listed = await ctx.state.providers[0].list({})
  assert.deepEqual(listed.candidates.map((entry: any) => entry.name), [
    'dsh-taste', 'taste-copywriting', 'banner-design', 'brand', 'design', 'design-system',
    'slides', 'ui-styling', 'ui-ux-pro-max', 'unslop',
  ])
})

test('a bad config throws before anything is registered', () => {
  const ctx = fakeCtx()
  assert.throws(() => activate(ctx, { rank: 0 }, { defineTool }), /dsh-taste:/)
  assert.equal(ctx.state.tools.length, 0)
  assert.equal(ctx.state.providers.length, 0)
  assert.equal(ctx.state.commands.length, 0)
})

test('dispose runs every registration disposer exactly once', () => {
  const ctx = fakeCtx()
  activate(ctx, {}, { defineTool })
  for (const [event, listener] of ctx.state.events) {
    assert.equal(event, 'dispose')
    listener()
  }
  assert.equal(ctx.state.disposers, 21)
})

test('the DSH adapter imports only declared peer dependencies', async () => {
  const source = await readFile(new URL('../lib/index.ts', import.meta.url), 'utf8')
  const specifiers = [...source.matchAll(/from\s+'([^']+)'/g)]
    .map((match) => match[1])
    .filter((specifier) => !specifier.startsWith('.'))
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  for (const specifier of specifiers) {
    assert.equal(Object.hasOwn(pkg.peerDependencies, specifier), true, `${specifier} is not a peer dependency`)
  }
  assert.match(source, /export const inject = \['skills', 'tools', 'commands', 'subprocess'\]/)
})

test('every path read at runtime is shipped in package.json files', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  const sources = await Promise.all(['index.ts', 'plugin.ts', 'tools.ts', 'exec.ts', 'provider.ts', 'commands.ts', 'config.ts']
    .map((name) => readFile(new URL(`../lib/${name}`, import.meta.url), 'utf8')))
  const referenced = new Set<string>()
  for (const source of sources) {
    for (const match of source.matchAll(/join\(ROOT,\s*'([^']+)'\)/g)) referenced.add(match[1])
  }
  assert.equal(referenced.size > 0, true)
  for (const path of referenced) {
    // package.json is always packed, and the runtime tree is the compiled dist.
    if (path === 'package.json' || path === 'dist') continue
    assert.equal(pkg.files.includes(path), true, `${path} is read at runtime but not in package.json files`)
  }
})

test('the plugin builds a compiled DSH entry point', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(pkg.main, './dist/index.js')
  assert.equal(pkg.exports['.'], './dist/index.js')
  assert.equal(pkg.files.includes('dist'), true)
})

test('the compiled entry imports the real DSH packages', async () => {
  const entry: any = await import(new URL('../dist/index.js', import.meta.url).href)
  assert.equal(entry.name, 'dsh-taste')
  assert.deepEqual(entry.inject, ['skills', 'tools', 'commands', 'subprocess'])
  assert.equal(typeof entry.apply, 'function')
})

test('the package declares the DSH 0.4 runtime it is built against', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(pkg.engines.dsh, '^0.4.0-alpha.1')
  assert.equal(pkg.peerDependencies['@deepseek-ai/cordis'], '^4.2.2-alpha.3')
  for (const name of ['dsh-commands', 'dsh-skill', 'dsh-subprocess', 'dsh-tools']) {
    assert.equal(pkg.peerDependencies[`@deepseek-ai/${name}`], '^0.4.0-alpha.1', name)
  }
})

test('every tool schema compiles through the real harness defineTool', () => {
  const ctx = fakeCtx()
  activate(ctx, {}, { defineTool: harnessDefineTool as any })
  assert.equal(ctx.state.tools.length, TOOL_NAMES.length)
  for (const tool of ctx.state.tools) {
    assert.equal(tool.name.startsWith('taste_'), true)
    assert.equal(typeof tool.parameters, 'object')
    assert.equal(typeof tool.output.render, 'function')
  }
})

test('the provider uses the harness working directory for run cwd', async () => {
  const ctx = fakeCtx()
  ctx.get = (name: string) => (name === 'workingDirectory' ? { ensure: async () => '/work/dir' } : undefined)
  activate(ctx, {}, { defineTool })
  const tool = ctx.state.tools.find((entry: any) => entry.name === 'taste_copy_lint')
  await tool.execute({ targets: ['a.html'] }, { agent: { session: { header: { cwd: '/header/dir' } } } })
  assert.equal(ctx.state.spawns.length, 1)
  assert.equal(ctx.state.spawns[0].cwd, '/work/dir')
})

test('without a working directory service the session header is the fallback', async () => {
  const ctx = fakeCtx()
  activate(ctx, {}, { defineTool })
  const tool = ctx.state.tools.find((entry: any) => entry.name === 'taste_copy_lint')
  await tool.execute({ targets: ['a.html'] }, { agent: { session: { header: { cwd: '/header/dir' } } } })
  assert.equal(ctx.state.spawns[0].cwd, '/header/dir')
})

test('an aborted working directory lookup does not fall back or spawn', async () => {
  const ctx = fakeCtx()
  const controller = new AbortController()
  ctx.get = (name: string) => (name === 'workingDirectory' ? {
    ensure: async () => {
      controller.abort()
      throw new Error('cancelled')
    },
  } : undefined)
  activate(ctx, {}, { defineTool })
  const tool = ctx.state.tools.find((entry: any) => entry.name === 'taste_copy_lint')
  await assert.rejects(
    () => tool.execute({ targets: ['a.html'] }, { signal: controller.signal, agent: { session: { header: { cwd: '/header/dir' } } } }),
    /cancelled/,
  )
  assert.equal(ctx.state.spawns.length, 0)
})

test('the runner redirects upstream state into the DSH plugin state directory', async () => {
  const ctx = fakeCtx()
  ctx.get = (name: string) => (name === 'workingDirectory' ? { ensure: async () => '/work/dir' } : undefined)
  activate(ctx, { stateDir: '/state/taste' }, { defineTool })
  const tool = ctx.state.tools.find((entry: any) => entry.name === 'taste_copy_lint')
  await tool.execute({ targets: ['a.html'] }, { agent: { session: { header: { cwd: '/header/dir' } } } })
  assert.equal(ctx.state.spawns[0].env.TASTE_SKILL_RECENT, join('/state/taste', 'recent.json'))
  assert.equal(ctx.state.spawns[0].env.TASTE_SKILL_TMP, join('/state/taste', 'tmp'))
})
