import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkDrift, walkFiles, treeHashOf } from '../scripts/vendor.mjs'

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'taste-drift-'))
  const skillsDir = join(root, 'skills')
  await mkdir(join(skillsDir, 'taste-skill'), { recursive: true })
  await writeFile(join(skillsDir, 'taste-skill', 'SKILL.md'), '---\nname: x\ndescription: d\n---\nbody\n')
  const files = await walkFiles(join(skillsDir, 'taste-skill'))
  const hash = treeHashOf(files)
  const manifest = { schemaVersion: 1, skills: [{ dir: 'taste-skill', name: 'x', treeHash: hash, primary: true }] }
  const lock = {
    schemaVersion: 1,
    sources: [{ id: 's', repo: 'r', ref: 'main', commit: 'a'.repeat(40) }],
    upstreamDirs: ['taste-skill'],
    skipped: [],
    skills: [{ dir: 'taste-skill', name: 'x', files: files.length, treeHash: hash }],
  }
  const manifestPath = join(skillsDir, 'taste.manifest.json')
  const lockPath = join(root, 'upstream.lock.json')
  await writeFile(manifestPath, JSON.stringify(manifest))
  await writeFile(lockPath, JSON.stringify(lock))
  return { root, skillsDir, manifestPath, lockPath, lock }
}

test('clean tree reports no drift', async () => {
  const f = await fixture()
  assert.deepEqual(await checkDrift({ ...f, liveDirs: ['taste-skill'] }), [])
  await rm(f.root, { recursive: true, force: true })
})

test('a hand edit is drift', async () => {
  const f = await fixture()
  await writeFile(join(f.skillsDir, 'taste-skill', 'SKILL.md'), '---\nname: x\ndescription: d\n---\nEDITED\n')
  const drift = await checkDrift({ ...f, liveDirs: ['taste-skill'] })
  assert.equal(drift.length, 1)
  assert.match(drift[0], /taste-skill.*treeHash/)
  await rm(f.root, { recursive: true, force: true })
})

test('missing manifest and unexpected directory are drift', async () => {
  const f = await fixture()
  await rm(f.manifestPath)
  const drift = await checkDrift({ ...f, liveDirs: ['taste-skill'] })
  assert.equal(drift.some((line) => /manifest/.test(line)), true)
  await rm(f.root, { recursive: true, force: true })

  const g = await fixture()
  const extra = await checkDrift({ ...g, liveDirs: ['taste-skill', 'stranger'] })
  assert.equal(extra.some((line) => /stranger/.test(line)), true)
  await rm(g.root, { recursive: true, force: true })
})
