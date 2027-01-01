import test from 'node:test'
import assert from 'node:assert/strict'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  resolveConfig,
  DEFAULT_COPYWRITING_SKILL_NAME,
  DEFAULT_RANK,
  DEFAULT_SKILL_NAME,
} from '../lib/config.js'

test('defaults', () => {
  const cfg = resolveConfig(undefined, {})
  assert.equal(cfg.skillName, DEFAULT_SKILL_NAME)
  assert.equal(cfg.copywritingSkillName, DEFAULT_COPYWRITING_SKILL_NAME)
  assert.equal(cfg.rank, DEFAULT_RANK)
  assert.equal(cfg.timeoutMs, 300000)
  assert.equal(cfg.graceMs, 10000)
  assert.equal(cfg.listScripts, false)
  assert.equal(cfg.chromePath, undefined)
  assert.equal(cfg.pythonPath, process.platform === 'win32' ? 'python' : 'python3')
  assert.equal(cfg.stateDir.endsWith('dsh-taste'), true)
})

test('stateDir precedence: config, DSH_TASTE_STATE, DSH_HOME', () => {
  assert.equal(resolveConfig({ stateDir: '/state/c' }, { DSH_HOME: '/home/dsh' }).stateDir, '/state/c')
  assert.equal(resolveConfig({}, { DSH_TASTE_STATE: '/state/e', DSH_HOME: '/home/dsh' }).stateDir, '/state/e')
  assert.equal(resolveConfig({}, { DSH_HOME: '/home/dsh' }).stateDir, join('/home/dsh', 'dsh-taste'))
})

test('path settings expand a leading tilde and resolve relative values', () => {
  const cfg = resolveConfig({ stateDir: '~/taste-state', nodePath: '~/bin/node', chromePath: 'browsers/chrome' }, {})
  assert.equal(cfg.stateDir, join(homedir(), 'taste-state'))
  assert.equal(cfg.nodePath, join(homedir(), 'bin', 'node'))
  assert.equal(cfg.chromePath, resolve('browsers/chrome'))
  assert.equal(resolveConfig({}, { DSH_HOME: '~/dsh-home' }).stateDir, join(homedir(), 'dsh-home', 'dsh-taste'))
  assert.equal(resolveConfig({}, { DSH_TASTE_STATE: 'relative-state' }).stateDir, resolve('relative-state'))
  assert.equal(resolveConfig({}, { DSH_TASTE_NODE: '~/tools/node' }).nodePath, join(homedir(), 'tools', 'node'))
})

test('the two served skill names must be distinct kebab-case', () => {
  assert.throws(() => resolveConfig({ skillName: 'same', copywritingSkillName: 'same' }, {}), /differ/)
  assert.throws(() => resolveConfig({ copywritingSkillName: 'Bad_Name' }, {}), /copywritingSkillName/)
  assert.throws(() => resolveConfig({ stateDir: '  ' }, {}), /stateDir/)
})

test('nodePath precedence: config, DSH_TASTE_NODE, DSH_NODE_EXECUTABLE, execPath', () => {
  const env = { DSH_TASTE_NODE: '/a', DSH_NODE_EXECUTABLE: '/b' }
  assert.equal(resolveConfig({ nodePath: '/c' }, env).nodePath, '/c')
  assert.equal(resolveConfig({}, env).nodePath, '/a')
  assert.equal(resolveConfig({}, { DSH_NODE_EXECUTABLE: '/b' }).nodePath, '/b')
  assert.equal(resolveConfig({}, {}).nodePath, process.execPath)
  assert.equal(resolveConfig({ nodePath: 'node' }, {}).nodePath, 'node')
  assert.equal(resolveConfig({}, { DSH_TASTE_NODE: 'node22' }).nodePath, 'node22')
  assert.equal(resolveConfig({}, { DSH_NODE_EXECUTABLE: 'node' }).nodePath, 'node')
})

test('pythonPath precedence: config, DSH_TASTE_PYTHON, DSH_PYTHON_EXECUTABLE, platform default', () => {
  const env = { DSH_TASTE_PYTHON: '/a/python', DSH_PYTHON_EXECUTABLE: '/b/python' }
  assert.equal(resolveConfig({ pythonPath: '/c/python' }, env).pythonPath, '/c/python')
  assert.equal(resolveConfig({}, env).pythonPath, '/a/python')
  assert.equal(resolveConfig({}, { DSH_PYTHON_EXECUTABLE: '/b/python' }).pythonPath, '/b/python')
  assert.equal(resolveConfig({}, {}).pythonPath, process.platform === 'win32' ? 'python' : 'python3')
  assert.equal(resolveConfig({ pythonPath: '~/venv/bin/python' }, {}).pythonPath, join(homedir(), 'venv', 'bin', 'python'))
  assert.equal(resolveConfig({}, { DSH_TASTE_PYTHON: 'python3.12' }).pythonPath, 'python3.12')
})

test('invalid values throw with a dsh-taste prefix', () => {
  const bad: Array<[unknown, RegExp]> = [
    [{ skillName: 'Bad_Name' }, /skillName/],
    [{ skillName: 'a'.repeat(65) }, /skillName/],
    [{ rank: 0 }, /rank/],
    [{ rank: 1.5 }, /rank/],
    [{ timeoutMs: 9999 }, /timeoutMs/],
    [{ graceMs: 999 }, /graceMs/],
    [{ nodePath: '   ' }, /nodePath/],
    [{ chromePath: '' }, /chromePath/],
    [{ listScripts: 'yes' }, /listScripts/],
  ]
  for (const [raw, pattern] of bad) {
    assert.throws(() => resolveConfig(raw, {}), (error) => {
      const message = (error as Error).message
      assert.match(message, /^dsh-taste: /)
      assert.match(message, pattern)
      return true
    })
  }
  assert.throws(() => resolveConfig([], {}), /must be an object/)
})
