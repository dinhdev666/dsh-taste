import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn as nodeSpawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { resolveConfig } from '../lib/config.js'
import { createRunner } from '../lib/exec.js'

const seamSpawn = (spec) => {
  const child = nodeSpawn(spec.argv[0], spec.argv.slice(1), {
    cwd: spec.cwd,
    env: { ...process.env, ...spec.env },
    signal: spec.signal,
  })
  const collect = (stream, cap) => {
    let text = ''
    let truncated = false
    stream.on('data', (chunk) => {
      text += chunk
      if (text.length > cap) {
        text = text.slice(-cap)
        truncated = true
      }
    })
    return { readFrom: () => ({ text, nextOffset: text.length, lossy: truncated }) }
  }
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  return {
    collected: {
      stdout: collect(child.stdout, spec.stdio.stdout.maxBytes),
      stderr: collect(child.stderr, spec.stdio.stderr.maxBytes),
    },
    done: new Promise((resolve, reject) => {
      child.on('error', (error) => {
        if (error.name === 'AbortError') return
        reject(error)
      })
      child.on('close', (exitCode, signal) => resolve({ exitCode, signal }))
    }),
    terminate: () => child.kill(),
  }
}

const cwd = fileURLToPath(new URL('..', import.meta.url))
const runner = () => createRunner(resolveConfig({}, {}), seamSpawn)
const fixture = (name) => fileURLToPath(new URL(`fixtures/${name}`, import.meta.url))
const failCount = (stdout) => (JSON.parse(stdout).files ?? [])
  .flatMap((file) => file.findings ?? [])
  .filter((finding) => finding.sev === 'FAIL')
  .length

test('start.mjs lists type pairings for a page kind', async () => {
  const result = await runner().run({ script: 'scripts/start.mjs', args: ['types', '--page', 'software'], cwd })
  assert.equal(result.exitCode, 0, result.stderr)
  assert.match(result.stdout, /Geist/)
})

test('copy-lint clears the clean page and fails the salted one', async () => {
  const clean = await runner().run({ script: 'scripts/copy-lint.mjs', args: [fixture('clean.html'), '--json'], cwd })
  const salted = await runner().run({ script: 'scripts/copy-lint.mjs', args: [fixture('findings.html'), '--json'], cwd })
  assert.equal(clean.exitCode, 0, clean.stdout)
  assert.equal(clean.state, 'CLEAN')
  assert.equal(salted.exitCode, 1, salted.stdout)
  assert.equal(salted.state, 'FINDINGS')
  assert.equal(failCount(clean.stdout), 0)
  assert.ok(failCount(salted.stdout) > 0, salted.stdout)
})

test('a browser check runs only when opted in', { skip: process.env.TASTE_BROWSER_TESTS !== '1' }, async () => {
  const result = await runner().run({
    script: 'scripts/consistency.mjs',
    args: [fixture('clean.html'), '--quick', '--profile', `${cwd}/.taste-skill/smoke-profile`],
    cwd,
    timeoutMs: 600000,
  })
  assert.equal([0, 1, 2].includes(result.exitCode), true, result.stderr)
})
