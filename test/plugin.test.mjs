import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { activate } from '../lib/plugin.js'
import { TOOL_NAMES } from '../lib/tools.js'

const defineTool = (options) => options

function fakeCtx() {
  const state = { providers: [], tools: [], commands: [], disposers: 0, events: [] }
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
    subprocess: { spawn: () => { throw new Error('not used in this test') } },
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
