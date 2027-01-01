import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkDrift, walkFiles, treeHashOf } from '../scripts/vendor.js'

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'taste-drift-'))
  const skillsDir = join(root, 'skills')
  await mkdir(join(skillsDir, 'taste-skill'), { recursive: true })
  await writeFile(join(skillsDir, 'taste-skill', 'SKILL.md'), '---\nname: x\ndescription: d\n---\nbody\n')
  const files = await walkFiles(join(skillsDir, 'taste-skill'))
  const hash = treeHashOf(files)
  const manifest = {
    schemaVersion: 1,
    skills: [{ dir: 'taste-skill', name: 'x', treeHash: hash, primary: true }],
    extras: [] as Array<Record<string, unknown>>,
  }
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
  return { root, skillsDir, manifestPath, lockPath, manifest, lock }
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

test('edited or missing vendored extras are drift', async () => {
  const f = await fixture()
  const toolsDir = join(f.root, 'tools')
  await mkdir(toolsDir, { recursive: true })
  await writeFile(join(toolsDir, 'lineup.mjs'), '// vendored\n')
  const toolsFiles = await walkFiles(toolsDir)
  const extra = {
    from: 'tools',
    to: 'tools',
    source: 'taste-skill',
    files: 1,
    bytes: toolsFiles[0]!.bytes,
    treeHash: treeHashOf(toolsFiles),
  }
  ;(f.lock as Record<string, unknown>).extras = [extra]
  await writeFile(f.lockPath, JSON.stringify(f.lock))
  f.manifest.extras = [extra]
  await writeFile(f.manifestPath, JSON.stringify(f.manifest))
  assert.deepEqual(await checkDrift({ ...f, liveDirs: ['taste-skill'], repoRoot: f.root }), [])

  await writeFile(join(toolsDir, 'lineup.mjs'), '// hand edit\n')
  const edited = await checkDrift({ ...f, liveDirs: ['taste-skill'], repoRoot: f.root })
  assert.equal(edited.some((line) => /tools.*treeHash/.test(line)), true)

  await rm(toolsDir, { recursive: true, force: true })
  const missing = await checkDrift({ ...f, liveDirs: ['taste-skill'], repoRoot: f.root })
  assert.equal(missing.some((line) => /tools.*missing/.test(line)), true)
  await rm(f.root, { recursive: true, force: true })
})

test('manifest and lock extras must agree with each other', async () => {
  const f = await fixture()
  const toolsDir = join(f.root, 'tools')
  await mkdir(toolsDir, { recursive: true })
  await writeFile(join(toolsDir, 'lineup.mjs'), '// vendored\n')
  const files = await walkFiles(toolsDir)
  const extra = {
    from: 'tools',
    to: 'tools',
    source: 'taste-skill',
    files: files.length,
    bytes: files.reduce((total, file) => total + file.bytes, 0),
    treeHash: treeHashOf(files),
  }
  const driftFor = async (manifestExtras: unknown[], lockExtras: unknown[]) => {
    f.manifest.extras = manifestExtras as Array<Record<string, unknown>>
    ;(f.lock as Record<string, unknown>).extras = lockExtras
    await writeFile(f.manifestPath, JSON.stringify(f.manifest))
    await writeFile(f.lockPath, JSON.stringify(f.lock))
    return checkDrift({ ...f, liveDirs: ['taste-skill'], repoRoot: f.root })
  }

  assert.deepEqual(await driftFor([extra], [extra]), [])
  assert.equal((await driftFor([extra], [])).some((line) => /absent from upstream\.lock\.json/.test(line)), true)
  assert.equal((await driftFor([], [extra])).some((line) => /absent from the manifest/.test(line)), true)
  assert.equal(
    (await driftFor([{ ...extra, treeHash: 'b'.repeat(64) }], [extra])).some((line) => /manifest treeHash/.test(line)),
    true,
  )
  assert.equal(
    (await driftFor([{ ...extra, files: 2 }], [extra])).some((line) => /manifest records 2 files/.test(line)),
    true,
  )
  assert.equal(
    (await driftFor([{ ...extra, bytes: 1 }], [extra])).some((line) => /manifest records 1 bytes/.test(line)),
    true,
  )
  await rm(f.root, { recursive: true, force: true })
})

test('an unsafe extra destination in the lock is reported as drift, not followed', async () => {
  const f = await fixture()
  ;(f.lock as Record<string, unknown>).extras = [{ to: 'lib', files: 0, treeHash: 'a'.repeat(64) }]
  f.manifest.extras = [{ to: 'lib', files: 0, bytes: 0, treeHash: 'a'.repeat(64) }]
  await writeFile(f.manifestPath, JSON.stringify(f.manifest))
  await writeFile(f.lockPath, JSON.stringify(f.lock))
  const drift = await checkDrift({ ...f, liveDirs: ['taste-skill'], repoRoot: f.root })
  assert.equal(drift.some((line) => /lib.*tools\/ or examples\//.test(line)), true)
  await rm(f.root, { recursive: true, force: true })
})

test('manifest and lock skill entries must agree with each other', async () => {
  const f = await fixture()
  const driftFor = async (patchManifest: (m: any) => void, patchLock: (l: any) => void) => {
    const manifest = JSON.parse(JSON.stringify(f.manifest))
    const lock = JSON.parse(JSON.stringify(f.lock))
    patchManifest(manifest)
    patchLock(lock)
    await writeFile(f.manifestPath, JSON.stringify(manifest))
    await writeFile(f.lockPath, JSON.stringify(lock))
    return checkDrift({ ...f, liveDirs: ['taste-skill'] })
  }

  assert.equal((await driftFor(() => {}, (lock) => { lock.skills[0].treeHash = 'b'.repeat(64) }))
    .some((line) => /manifest treeHash does not match upstream\.lock\.json/.test(line)), true)
  assert.equal((await driftFor((manifest) => { manifest.skills[0].name = 'y' }, () => {}))
    .some((line) => /manifest name y does not match upstream\.lock\.json x/.test(line)), true)
  assert.equal((await driftFor((manifest) => { manifest.skills[0].files = 2 }, () => {}))
    .some((line) => /manifest records 2 files, the lock records 1/.test(line)), true)
  assert.equal((await driftFor(() => {}, (lock) => { lock.skills = [] }))
    .some((line) => /taste-skill: recorded in the manifest but absent from upstream\.lock\.json/.test(line)), true)
  await rm(f.root, { recursive: true, force: true })
})

test('unsafe manifest directories and malformed lock collections are reported as drift', async () => {
  const f = await fixture()
  f.manifest.skills[0]!.dir = '../outside'
  await writeFile(f.manifestPath, JSON.stringify(f.manifest))
  const unsafe = await checkDrift({ ...f, liveDirs: ['taste-skill'] })
  assert.equal(unsafe.some((line) => /unsafe skill directory/.test(line)), true)
  await rm(f.root, { recursive: true, force: true })

  const g = await fixture()
  ;(g.lock as Record<string, unknown>).skills = {}
  ;(g.lock as Record<string, unknown>).extras = {}
  await writeFile(g.lockPath, JSON.stringify(g.lock))
  const malformed = await checkDrift({ ...g, liveDirs: ['taste-skill'] })
  assert.equal(malformed.some((line) => /skills is not an array/.test(line)), true)
  assert.equal(malformed.some((line) => /extras is not an array/.test(line)), true)
  await rm(g.root, { recursive: true, force: true })
})
