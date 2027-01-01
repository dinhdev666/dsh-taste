import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { walkFiles, treeHashOf, assertNoCrlf, parseFrontmatter, copyTree, extraDestinationParts } from '../scripts/vendor.js'

test('treeHash ignores walk order and is stable', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'taste-hash-'))
  await mkdir(join(dir, 'b'), { recursive: true })
  await writeFile(join(dir, 'b', 'x.md'), 'x\n')
  await writeFile(join(dir, 'a.md'), 'a\n')
  const files = await walkFiles(dir)
  assert.deepEqual(files.map((f) => f.path), ['a.md', 'b/x.md'])
  const reversed = [...files].reverse()
  assert.equal(treeHashOf(files), treeHashOf(reversed))
  assert.match(treeHashOf(files), /^[0-9a-f]{64}$/)
  await rm(dir, { recursive: true, force: true })
})

test('CRLF is rejected', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'taste-crlf-'))
  await writeFile(join(dir, 'a.md'), 'a\r\nb\r\n')
  await assert.rejects(() => assertNoCrlf(dir), /CR/)
  await rm(dir, { recursive: true, force: true })
})

test('assertNoCrlf allows CR bytes in binary files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'taste-binary-'))
  await mkdir(join(dir, 'assets'), { recursive: true })
  await writeFile(join(dir, 'assets', 'image.png'), Buffer.from([0x89, 0x50, 0x0d, 0x0a, 0x1a, 0x0a]))
  await assert.doesNotReject(() => assertNoCrlf(dir))
  await rm(dir, { recursive: true, force: true })
})

test('frontmatter parser handles plain, quoted and folded values', () => {
  const raw = '---\nname: design-taste-frontend\ndescription: >-\n  line one\n  line two\ndisable-model-invocation: true\n---\nBODY\n'
  const { data, bodyStart } = parseFrontmatter(raw)
  assert.equal(data.name, 'design-taste-frontend')
  assert.equal(data.description, 'line one line two')
  assert.equal(data['disable-model-invocation'], 'true')
  assert.equal(raw.slice(bodyStart), 'BODY\n')
})

test('copyTree copies bytes intact and assertNoCrlf rejects the copied CRLF tree', async () => {
  const src = await mkdtemp(join(tmpdir(), 'taste-src-'))
  const dst = await mkdtemp(join(tmpdir(), 'taste-dst-'))
  await writeFile(join(src, 'a.md'), 'line\r\n')
  await copyTree(src, join(dst, 'out'))
  assert.equal(await readFile(join(dst, 'out', 'a.md'), 'utf8'), 'line\r\n')
  await assert.rejects(() => assertNoCrlf(join(dst, 'out')), /CR/)
  await rm(src, { recursive: true, force: true })
  await rm(dst, { recursive: true, force: true })
})

test('extra destinations are limited to tools and examples', () => {
  assert.deepEqual(extraDestinationParts('tools'), ['tools'])
  assert.deepEqual(extraDestinationParts('examples/v2.6'), ['examples', 'v2.6'])
  for (const unsafe of ['lib', 'scripts', 'test', 'skills/taste-skill', 'tools/../lib', '.github', '/tmp/tools', 'tools//x']) {
    assert.throws(() => extraDestinationParts(unsafe), /dsh-taste:/, unsafe)
  }
})

test('the generated manifest matches the vendored tree on disk', async () => {
  const skillsDir = fileURLToPath(new URL('../skills/', import.meta.url))
  const manifest = JSON.parse(await readFile(join(skillsDir, 'taste.manifest.json'), 'utf8'))
  const lock = JSON.parse(await readFile(fileURLToPath(new URL('../upstream.lock.json', import.meta.url)), 'utf8'))
  const skill = manifest.skills.find((s: { dir: string }) => s.dir === 'taste-skill')
  assert.ok(skill)
  assert.equal(manifest.skills.length, 10)
  assert.equal(skill.dir, 'taste-skill')
  assert.equal(skill.name, 'design-taste-frontend')
  assert.equal(skill.bodyStart > 0, true)
  assert.equal(skill.references.length >= 20, true)
  assert.equal(skill.scripts.length >= 50, true)
  assert.equal(skill.subskills.length >= 10, true)
  assert.equal(skill.tools.length >= 10, true)
  const copywriting = manifest.skills.find((s: { dir: string }) => s.dir === 'taste-copywriting')
  assert.equal(copywriting.name, 'taste-copywriting')
  assert.equal(copywriting.files, 1)
  const uiux = manifest.skills.find((s: { dir: string }) => s.dir === 'ui-ux-pro-max')
  assert.ok(uiux)
  assert.equal(uiux.source, 'ui-ux-pro-max-skill')
  assert.equal(uiux.scripts.includes('scripts/search.py'), true)
  assert.equal(uiux.references.includes('references/pro-rules.md'), true)
  const unslop = manifest.skills.find((s: { dir: string }) => s.dir === 'unslop')
  assert.ok(unslop)
  assert.equal(unslop.source, 'unslop')
  assert.equal(unslop.scripts.includes('scripts/snapshot.mjs'), true)
  assert.equal(unslop.scripts.includes('scripts/story.mjs'), true)
  const files = await walkFiles(join(skillsDir, skill.dir))
  assert.equal(treeHashOf(files), skill.treeHash)
  const locked = lock.skills.find((s: { dir: string }) => s.dir === skill.dir)
  assert.ok(locked)
  assert.equal(locked.treeHash, skill.treeHash)
  assert.deepEqual(lock.sources.map((source: { id: string }) => source.id), [
    'taste-skill', 'ui-ux-pro-max-skill', 'unslop',
  ])
  for (const source of lock.sources) assert.match(source.commit, /^[0-9a-f]{40}$/)
})

test('the manifest records the package version', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  const manifest = JSON.parse(await readFile(new URL('../skills/taste.manifest.json', import.meta.url), 'utf8'))
  assert.equal(manifest.pluginVersion, pkg.version)
})

test('portable upstream extras are vendored and locked', async () => {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const manifest = JSON.parse(await readFile(join(root, 'skills/taste.manifest.json'), 'utf8'))
  const lock = JSON.parse(await readFile(join(root, 'upstream.lock.json'), 'utf8'))
  assert.deepEqual(manifest.extras.map((extra: { to: string }) => extra.to), ['tools', 'examples/v2.6', 'examples/unslop'])
  assert.deepEqual(lock.extras.map((extra: { to: string }) => extra.to), ['tools', 'examples/v2.6', 'examples/unslop'])

  const tools = await walkFiles(join(root, 'tools'))
  assert.deepEqual(tools.map((file) => file.path), [
    'lineup-screens.mjs',
    'lineup.html',
    'lineup.mjs',
    'replay.html',
  ])
  for (const extra of lock.extras as Array<{ to: string; files: number; treeHash: string; source: string }>) {
    const files = await walkFiles(join(root, extra.to))
    assert.equal(files.length, extra.files)
    assert.equal(treeHashOf(files), extra.treeHash)
    assert.equal(extra.source, extra.to === 'examples/unslop' ? 'unslop' : 'taste-skill')
    const recorded = manifest.extras.find((entry: { to: string }) => entry.to === extra.to)
    assert.equal(recorded.treeHash, extra.treeHash)
  }
  assert.equal(await stat(join(root, 'tools/pack.mjs')).catch(() => null), null)
  for (const page of ['ink-club', 'orbit']) {
    assert.equal((await stat(join(root, 'examples/v2.6', page, 'index.html'))).isFile(), true)
  }
})
