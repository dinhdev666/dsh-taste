import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { activate } from '../lib/plugin.js'
import { TOOL_NAMES } from '../lib/tools.js'

const defineTool = (options) => options

function fakeCtx() {
  const state = { providers: [], tools: [], commands: [], disposers: 0, events: [], spawns: [] }
  const disposer = () => { state.disposers += 1 }
  return {
    state,
    skills: {
      registerProvider: (create) => {
        state.providers.push(create({ signal: new AbortController().signal, invalidate() {} }))
        return disposer
      },
    },
    tools: { register: (tool) => { state.tools.push(tool); return disposer } },
    commands: { register: (command) => { state.commands.push(command); return disposer } },
    subprocess: {
      spawn: (spec) => {
        state.spawns.push(spec)
        const reader = { readFrom: () => ({ text: '', nextOffset: 0, lossy: false }) }
        return {
          collected: { stdout: reader, stderr: reader },
          done: Promise.resolve({ exitCode: 0, signal: null }),
          terminate: () => {},
        }
      },
    },
    on: (event, listener) => { state.events.push([event, listener]); return disposer },
  }
}

test('activate registers one provider, seven tools and two commands', () => {
  const ctx = fakeCtx()
  activate(ctx, {}, { defineTool })
  assert.equal(ctx.state.providers.length, 1)
  assert.deepEqual(ctx.state.tools.map((tool) => tool.name), TOOL_NAMES)
  assert.deepEqual(ctx.state.commands.map((command) => command.name), ['taste-gate', 'taste-lint'])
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
  assert.equal(ctx.state.disposers, 10)
})

test('the DSH adapter imports only declared peer dependencies', async () => {
  const source = await readFile(new URL('../lib/index.js', import.meta.url), 'utf8')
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
  const sources = await Promise.all(['index.js', 'plugin.js', 'tools.js', 'exec.js', 'provider.js', 'commands.js', 'config.js']
    .map((name) => readFile(new URL(`../lib/${name}`, import.meta.url), 'utf8')))
  const referenced = new Set()
  for (const source of sources) {
    for (const match of source.matchAll(/join\(ROOT,\s*'([^']+)'\)/g)) referenced.add(match[1])
  }
  assert.equal(referenced.size > 0, true)
  for (const path of referenced) {
    // package.json is always packed by npm regardless of `files`.
    if (path === 'package.json') continue
    assert.equal(pkg.files.includes(path), true, `${path} is read at runtime but not in package.json files`)
  }
})

test('the provider uses the harness working directory for run cwd', async () => {
  const ctx = fakeCtx()
  ctx.get = (name) => (name === 'workingDirectory' ? { ensure: async () => '/work/dir' } : undefined)
  activate(ctx, {}, { defineTool })
  const tool = ctx.state.tools.find((entry) => entry.name === 'taste_copy_lint')
  await tool.execute({ targets: ['a.html'] }, { agent: { session: { header: { cwd: '/header/dir' } } } })
  assert.equal(ctx.state.spawns.length, 1)
  assert.equal(ctx.state.spawns[0].cwd, '/work/dir')
})

test('without a working directory service the session header is the fallback', async () => {
  const ctx = fakeCtx()
  activate(ctx, {}, { defineTool })
  const tool = ctx.state.tools.find((entry) => entry.name === 'taste_copy_lint')
  await tool.execute({ targets: ['a.html'] }, { agent: { session: { header: { cwd: '/header/dir' } } } })
  assert.equal(ctx.state.spawns[0].cwd, '/header/dir')
})
