import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveConfig } from '../lib/config.js'
import { createRunner } from '../lib/exec.js'
import { buildTools } from '../lib/tools.js'
import { seamSpawn } from './helpers/subprocess.js'

const defineTool = (options: any) => options

async function projectTools() {
  const cwd = await mkdtemp(join(tmpdir(), 'dsh-taste-extras-'))
  const cfg = resolveConfig({ stateDir: join(cwd, 'state') }, {})
  const runner = createRunner(cfg, seamSpawn)
  const built: any[] = buildTools(cfg, runner, { defineTool, resolveCwd: async () => cwd })
  return { cwd, tools: Object.fromEntries(built.map((tool) => [tool.name, tool])) as Record<string, any> }
}

test('native taste_lineup runs the vendored upstream comparator', async () => {
  const { cwd, tools } = await projectTools()
  try {
    const shape = { heading: [3, 5, 64, 12], media: [12, 24, 80, 60], action: [3, 86, 20, 6] }
    await writeFile(join(cwd, 'a.json'), JSON.stringify({
      format: 'taste-look/1',
      views: [{ width: 1440, height: 900, shape }],
    }))
    await writeFile(join(cwd, 'b.json'), JSON.stringify({
      format: 'taste-look/1',
      views: [{ width: 1440, height: 900, shape: { ...shape, heading: [57, 26, 34, 21], media: [35, 13, 35, 72] } }],
    }))
    const result = await tools.taste_lineup.execute({ reports: ['a.json', 'b.json'] }, {})
    assert.equal(result.state, 'OK')
    assert.equal(result.exitCode, 0)
    assert.match(result.stdout, /2 reports, 1 comparable pairs/)
    const html = await readFile(join(cwd, '.taste-skill', 'lineup.html'), 'utf8')
    assert.match(html, /default-src 'none'/)
    assert.match(html, /Compare layouts/)
    assert.equal(html.includes('a.json'), false)
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
})

test('native taste_rates produces its offline example files', async () => {
  const { cwd, tools } = await projectTools()
  try {
    const result = await tools.taste_rates.execute({ example: true, json: true }, {})
    assert.equal(result.state, 'OK')
    assert.equal(result.exitCode, 0, result.stderr)
    for (const name of ['index.html', 'rates.html', 'rates.css', 'rates.js']) {
      const file = await readFile(join(cwd, '.taste-skill', 'rates', name), 'utf8')
      assert.equal(file.length > 0, true)
    }
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
})

test('native taste_motion_lint reports findings as a conclusion, not a crash', async () => {
  const { cwd, tools } = await projectTools()
  try {
    await writeFile(join(cwd, 'bad.html'), '<style>.x{transition:all .2s}</style><main>Hello</main>\n')
    const result = await tools.taste_motion_lint.execute({ targets: ['bad.html'], json: true }, {})
    assert.equal(result.ok, true)
    assert.equal(result.state, 'FINDINGS')
    assert.equal(result.exitCode, 1)
    const report = JSON.parse(result.stdout)
    assert.equal(report.files[0].findings.some((finding: any) => finding.id === 'motion-transition-all'), true)
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
})

test('native taste_perf reaches the upstream script and reports help as OK', async () => {
  const { cwd, tools } = await projectTools()
  try {
    const result = await tools.taste_perf.execute({ target: '--help' }, {})
    assert.equal(result.state, 'OK')
    assert.equal(result.ok, true)
    assert.equal(result.exitCode, 0)
    assert.match(result.stdout, /performance check for a built page/)
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
})

test('a non-conclusion exit from a native tool rejects with its report', async () => {
  const { cwd, tools } = await projectTools()
  try {
    await assert.rejects(
      () => tools.taste_motion_lint.execute({ targets: ['missing.html'] }, {}),
      /DSH Taste taste_motion_lint — USAGE[\s\S]*\[exit code: 2\]/,
    )
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
})
