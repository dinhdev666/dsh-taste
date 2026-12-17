import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveConfig, DEFAULT_RANK, DEFAULT_SKILL_NAME } from '../lib/config.js'

test('defaults', () => {
  const cfg = resolveConfig(undefined, {})
  assert.equal(cfg.skillName, DEFAULT_SKILL_NAME)
  assert.equal(cfg.rank, DEFAULT_RANK)
  assert.equal(cfg.timeoutMs, 300000)
  assert.equal(cfg.graceMs, 10000)
  assert.equal(cfg.listScripts, false)
  assert.equal(cfg.chromePath, undefined)
})

test('nodePath precedence: config, DSH_TASTE_NODE, DSH_NODE_EXECUTABLE, execPath', () => {
  const env = { DSH_TASTE_NODE: '/a', DSH_NODE_EXECUTABLE: '/b' }
  assert.equal(resolveConfig({ nodePath: '/c' }, env).nodePath, '/c')
  assert.equal(resolveConfig({}, env).nodePath, '/a')
  assert.equal(resolveConfig({}, { DSH_NODE_EXECUTABLE: '/b' }).nodePath, '/b')
  assert.equal(resolveConfig({}, {}).nodePath, process.execPath)
})

test('invalid values throw with a dsh-taste prefix', () => {
  const bad = [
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
      assert.match(error.message, /^dsh-taste: /)
      assert.match(error.message, pattern)
      return true
    })
  }
  assert.throws(() => resolveConfig([], {}), /must be an object/)
})
