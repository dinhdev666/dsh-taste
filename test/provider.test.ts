import test from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdtemp, mkdir, writeFile, rm, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveConfig } from '../lib/config.js'
import { createSkillProvider, frontmatterModelInvocable, stripFrontmatter, PROVIDER_NAME } from '../lib/provider.js'

const RAW = [
  '---',
  'name: design-taste-frontend',
  'description: >-',
  '  anti-slop frontend skill',
  'disable-model-invocation: false',
  'hooks:',
  '  Stop:',
  '    - hooks: []',
  '---',
  'Run `node <skill>/scripts/gate.mjs`.',
  '',
].join('\n')

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'taste-provider-'))
  const skillDir = join(dir, 'taste-skill')
  await mkdir(join(skillDir, 'references'), { recursive: true })
  await mkdir(join(skillDir, 'scripts'), { recursive: true })
  await writeFile(join(skillDir, 'SKILL.md'), RAW)
  await writeFile(join(skillDir, 'references', 'copy.md'), '# Copy\nSee `<skill>/scripts/gate.mjs`.\n')
  await writeFile(join(skillDir, 'scripts', 'gate.mjs'), '// noop\n')
  const manifest = {
    schemaVersion: 1,
    skills: [{
      dir: 'taste-skill',
      name: 'design-taste-frontend',
      description: 'anti-slop frontend skill',
      whenToUse: null,
      modelInvocable: true,
      userInvocable: true,
      bodyStart: RAW.indexOf('Run `'),
      primary: true,
      files: 3,
      bytes: RAW.length,
      treeHash: 'a'.repeat(64),
      references: ['references/copy.md'],
      scripts: ['scripts/gate.mjs'],
      subskills: [],
      tools: [],
    }],
  }
  await writeFile(join(dir, 'taste.manifest.json'), JSON.stringify(manifest))
  return { dir, skillDir, manifest }
}

const control = () => ({ signal: new AbortController().signal, invalidate() {} })

test('catalog has one candidate named by config, at the configured rank', async () => {
  const f = await fixture()
  const provider = createSkillProvider(resolveConfig({ skillName: 'my-taste', rank: 42 }, {}), control(), f.dir)
  const { candidates, complete } = await provider.list({})
  assert.equal(complete, true)
  assert.equal(candidates.length, 1)
  const candidate = candidates[0]!
  assert.equal(candidate.name, 'my-taste')
  assert.equal(candidate.rank, 42)
  assert.equal(candidate.provider, PROVIDER_NAME)
  assert.deepEqual(candidate.resourceBase, { kind: 'directory', path: f.skillDir })
  await rm(f.dir, { recursive: true, force: true })
})

test('get() strips frontmatter, defines the skill directory, and lists files', async () => {
  const f = await fixture()
  const provider = createSkillProvider(resolveConfig({}, {}), control(), f.dir)
  const candidate = (await provider.list({})).candidates[0]!
  const skill = await provider.get(candidate, {})
  assert.ok(skill)
  assert.equal(skill.name, candidate.name)
  assert.match(skill.content, /^> \*\*DSH Taste adapter\.\*\*/)
  assert.equal(skill.content.includes('name: design-taste-frontend'), false)
  assert.equal(skill.content.includes('hooks:'), false)
  assert.equal(skill.content.includes('<skill>'), false)
  assert.equal(skill.content.includes(join(f.skillDir, 'scripts', 'gate.mjs').replaceAll('\\', '/')), true)
  assert.match(skill.content, /references\/copy\.md/)
  assert.match(skill.content, /`gate\.mjs` → `taste_gate`/)
  assert.match(skill.content, /`style\.mjs` → `taste_style`/)
  assert.match(skill.content, /`taste_run` for every other script/)
  assert.match(skill.content, /does not run the upstream Claude Code Stop hook/)
  assert.match(skill.content, /raw files under[\s\S]*`references\/`, `subskills\/` and `assets\/`/)
  assert.equal(skill.content.includes(`node "${f.skillDir.replaceAll('\\', '/')}/scripts/perf.mjs"`), true)
  await rm(f.dir, { recursive: true, force: true })
})

test('a stale treeHash or unknown name yields undefined', async () => {
  const f = await fixture()
  const provider = createSkillProvider(resolveConfig({}, {}), control(), f.dir)
  const candidate = (await provider.list({})).candidates[0]!
  assert.equal(await provider.get({ ...candidate, name: 'nope' }, {}), undefined)
  assert.equal(await provider.get({ ...candidate, locator: { dir: 'taste-skill', treeHash: 'b'.repeat(64) } }, {}), undefined)
  await rm(f.dir, { recursive: true, force: true })
})

test('a broken manifest never throws out of list()', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'taste-broken-'))
  const provider = createSkillProvider(resolveConfig({}, {}), control(), dir)
  assert.deepEqual(await provider.list({}), { candidates: [], complete: false })
  await writeFile(join(dir, 'taste.manifest.json'), '{not json')
  assert.deepEqual(await provider.list({}), { candidates: [], complete: false })
  await rm(dir, { recursive: true, force: true })
})

test('the served preamble quotes a skill directory containing spaces', async () => {
  const f = await fixture()
  const root = join(f.dir, 'skills with spaces')
  await mkdir(root, { recursive: true })
  await cp(join(f.dir, 'taste.manifest.json'), join(root, 'taste.manifest.json'))
  await cp(f.skillDir, join(root, 'taste-skill'), { recursive: true })
  const provider = createSkillProvider(resolveConfig({}, {}), control(), root)
  const candidate = (await provider.list({})).candidates[0]!
  const skill = await provider.get(candidate, {})
  assert.ok(skill)
  const directory = join(root, 'taste-skill').replaceAll('\\', '/')
  assert.equal(skill.content.includes(`node "${directory}/scripts/perf.mjs"`), true)
  assert.equal(skill.content.includes(`\`${directory}\``), true)
  await rm(f.dir, { recursive: true, force: true })
})

test('modelInvocable follows the live file', async () => {
  const f = await fixture()
  const provider = createSkillProvider(resolveConfig({}, {}), control(), f.dir)
  await writeFile(join(f.skillDir, 'SKILL.md'), RAW.replace('disable-model-invocation: false', 'disable-model-invocation: true'))
  const { candidates } = await provider.list({})
  assert.equal(candidates[0]!.invocation.modelInvocable, false)
  await rm(f.dir, { recursive: true, force: true })
})

test('invocation flags read canonical YAML frontmatter only', async () => {
  const f = await fixture()
  const provider = createSkillProvider(resolveConfig({}, {}), control(), f.dir)
  const bodyDecoy = `${RAW}\n\`\`\`yaml\ndisable-model-invocation: true\nuser-invocable: false\n\`\`\`\n`
  await writeFile(join(f.skillDir, 'SKILL.md'), bodyDecoy)
  let candidate = (await provider.list({})).candidates[0]!
  assert.equal(candidate.invocation.modelInvocable, true)
  assert.equal(candidate.invocation.userInvocable, true)

  const canonical = '---\r\nname: design-taste-frontend\r\ndescription: x\r\ndisable-model-invocation: "YES"\r\nuser-invocable: \'off\'\r\n---\r\nBody\r\n'
  await writeFile(join(f.skillDir, 'SKILL.md'), canonical)
  candidate = (await provider.list({})).candidates[0]!
  assert.equal(candidate.invocation.modelInvocable, false)
  assert.equal(candidate.invocation.userInvocable, false)
  const served = await provider.get(candidate, {})
  assert.equal(served?.invocation.modelInvocable, false)
  assert.equal(served?.invocation.userInvocable, false)

  await writeFile(join(f.skillDir, 'SKILL.md'), RAW.replace('disable-model-invocation: false', 'disable-model-invocation: 0\nuser-invocable: "1"'))
  candidate = (await provider.list({})).candidates[0]!
  assert.equal(candidate.invocation.modelInvocable, true)
  assert.equal(candidate.invocation.userInvocable, true)
  await rm(f.dir, { recursive: true, force: true })
})

test('every vendored skill is served, with its own configurable name', async () => {
  const f = await fixture()
  const copyDir = join(f.dir, 'taste-copywriting')
  await mkdir(copyDir, { recursive: true })
  const copyRaw = '---\nname: taste-copywriting\ndescription: copy skill\n---\nWrite plainly.\n'
  await writeFile(join(copyDir, 'SKILL.md'), copyRaw)
  f.manifest.skills.push({
    dir: 'taste-copywriting',
    name: 'taste-copywriting',
    description: 'copy skill',
    whenToUse: null,
    modelInvocable: true,
    userInvocable: true,
    bodyStart: copyRaw.indexOf('Write'),
    primary: false,
    files: 1,
    bytes: copyRaw.length,
    treeHash: 'c'.repeat(64),
    references: [],
    scripts: [],
    subskills: [],
    tools: [],
  })
  await writeFile(join(f.dir, 'taste.manifest.json'), JSON.stringify(f.manifest))

  const provider = createSkillProvider(
    resolveConfig({ skillName: 'my-taste', copywritingSkillName: 'my-copy' }, {}),
    control(),
    f.dir,
  )
  const { candidates } = await provider.list({})
  assert.deepEqual(candidates.map((entry) => entry.name), ['my-taste', 'my-copy'])
  assert.deepEqual(candidates.map((entry) => entry.rank), [380, 381])

  const copy = await provider.get(candidates[1]!, {})
  assert.ok(copy)
  assert.equal(copy.content, 'Write plainly.\n')
  await rm(f.dir, { recursive: true, force: true })
})

test('the real vendored tree serves every skill and resolves tokens', async () => {
  const provider = createSkillProvider(resolveConfig({}, {}), control())
  const { candidates, complete } = await provider.list({})
  assert.equal(complete, true)
  assert.deepEqual(candidates.map((entry) => entry.name), [
    'dsh-taste', 'taste-copywriting', 'banner-design', 'brand', 'design', 'design-system',
    'slides', 'ui-styling', 'ui-ux-pro-max', 'unslop',
  ])
  assert.equal(candidates[0]!.rank, 380)
  assert.equal(candidates[1]!.rank, 381)
  assert.equal(new Set(candidates.map((entry) => entry.rank)).size, candidates.length)

  const design = await provider.get(candidates[0]!, {})
  assert.ok(design)
  assert.match(design.content, /^> \*\*DSH Taste adapter\.\*\*/)
  assert.equal(design.content.includes('<skill>'), false)
  assert.match(design.content, /## Files in this skill/)
  assert.match(design.content, /Subskills:/)
  assert.match(design.content, /tools\/draw\.mjs/)
  for (const name of [
    'taste_style', 'taste_start', 'taste_look', 'taste_copy_lint', 'taste_motion_lint',
    'taste_consistency', 'taste_inspect', 'taste_gate', 'taste_shoot', 'taste_rates',
    'taste_lineup', 'taste_perf', 'taste_run',
  ]) {
    assert.match(design.content, new RegExp(`\`${name}\``))
  }

  const copy = await provider.get(candidates[1]!, {})
  assert.ok(copy)
  assert.match(copy.content, /^# Taste Copywriting/)
  assert.equal(copy.invocation.modelInvocable, true)
  assert.equal(copy.invocation.userInvocable, true)

  const uiux = await provider.get(candidates.find((entry) => entry.name === 'ui-ux-pro-max')!, {})
  assert.ok(uiux)
  assert.match(uiux.content, /^> \*\*DSH Taste adapter \(ui-ux-pro-max\)\.\*\*/)
  assert.match(uiux.content, /`taste_uiux_search`/)
  assert.equal(uiux.content.includes(join(candidates.find((entry) => entry.name === 'ui-ux-pro-max')!.path!, '..').replaceAll('\\', '/')), true)
  assert.equal(uiux.content.includes('AskUserQuestion'), false)
  assert.equal(uiux.content.includes('<skill-dir>'), false)

  const unslop = await provider.get(candidates.find((entry) => entry.name === 'unslop')!, {})
  assert.ok(unslop)
  assert.match(unslop.content, /^> \*\*DSH Taste adapter \(unslop\)\.\*\*/)
  assert.match(unslop.content, /`taste_unslop_snapshot`/)
  assert.equal(unslop.content.includes('AskUserQuestion'), false)
  assert.equal(unslop.content.includes('<skill-dir>'), false)
  assert.equal(unslop.content.includes('<skill>'), false)
  assert.equal(unslop.content.includes(join(candidates.find((entry) => entry.name === 'unslop')!.path!, '..').replaceAll('\\', '/')), true)

  const brand = await provider.get(candidates.find((entry) => entry.name === 'brand')!, {})
  assert.ok(brand)
  assert.match(brand.content, /`taste_run` with `skill: "brand"`/)
  assert.equal(brand.content.includes('AskUserQuestion'), false)
})

test('frontmatter helpers', () => {
  assert.equal(frontmatterModelInvocable(RAW), true)
  assert.equal(frontmatterModelInvocable('---\nname: x\n---\nbody'), undefined)
  assert.equal(frontmatterModelInvocable('---\ndisable-model-invocation: YES\n---\n'), false)
  assert.equal(frontmatterModelInvocable('---\nname: x\n---\n---\ndisable-model-invocation: true\n---\n'), undefined)
  assert.equal(frontmatterModelInvocable('---\ndisable-model-invocation: "true"\n---\n'), false)
  assert.equal(stripFrontmatter('---\na: b\n---\nBODY', 12), 'BODY')
})

test('a same-size manifest rewrite with preserved mtime invalidates the cache', async () => {
  const f = await fixture()
  const manifestPath = join(f.dir, 'taste.manifest.json')
  const pinned = new Date(1700000000000)
  await utimes(manifestPath, pinned, pinned)
  const provider = createSkillProvider(resolveConfig({}, {}), control(), f.dir)
  const first = (await provider.list({})).candidates[0]!
  assert.match((await provider.get(first, {}))?.content ?? '', /references\/copy\.md/)

  f.manifest.skills[0]!.references = ['references/misc.md']
  await writeFile(manifestPath, JSON.stringify(f.manifest))
  await utimes(manifestPath, pinned, pinned)

  const second = (await provider.list({})).candidates[0]!
  const served = await provider.get(second, {})
  assert.match(served?.content ?? '', /references\/misc\.md/)
  assert.equal(served?.content.includes('references/copy.md'), false)
  await rm(f.dir, { recursive: true, force: true })
})

test('unsafe manifest paths make the manifest unusable', async () => {
  const f = await fixture()
  const manifestPath = join(f.dir, 'taste.manifest.json')
  const bad: Array<Record<string, unknown>> = [
    { dir: '../outside' },
    { dir: 'nested/dir' },
    { dir: '..' },
    { bodyStart: -1 },
    { references: ['../secret.md'] },
    { references: ['/etc/passwd'] },
    { scripts: ['scripts/../../evil.mjs'] },
    { tools: ['tools\\evil.mjs'] },
    { subskills: ['C:/evil/SKILL.md'] },
    { files: -1 },
  ]
  for (const patch of bad) {
    await writeFile(manifestPath, JSON.stringify({
      ...f.manifest,
      skills: [{ ...f.manifest.skills[0], ...patch }],
    }))
    const provider = createSkillProvider(resolveConfig({}, {}), control(), f.dir)
    assert.deepEqual(await provider.list({}), { candidates: [], complete: false }, JSON.stringify(patch))
  }
  await rm(f.dir, { recursive: true, force: true })
})

test('malformed manifest extras make the manifest unusable', async () => {
  const f = await fixture()
  const manifestPath = join(f.dir, 'taste.manifest.json')
  const bad: Array<Record<string, unknown>> = [
    { extras: 'tools' },
    { extras: [{}] },
    { extras: [{ to: '../outside' }] },
    { extras: [{ to: 'lib' }] },
    { extras: [{ to: 'tools', files: -1 }] },
    { extras: [{ to: 'tools', treeHash: 1 }] },
  ]
  for (const patch of bad) {
    await writeFile(manifestPath, JSON.stringify({ ...f.manifest, ...patch }))
    const provider = createSkillProvider(resolveConfig({}, {}), control(), f.dir)
    assert.deepEqual(await provider.list({}), { candidates: [], complete: false }, JSON.stringify(patch))
  }
  await writeFile(manifestPath, JSON.stringify({
    ...f.manifest,
    extras: [{ from: 'tools', to: 'tools', source: 'taste-skill', files: 1, bytes: 2, treeHash: 'a'.repeat(64) }],
  }))
  const provider = createSkillProvider(resolveConfig({}, {}), control(), f.dir)
  assert.equal((await provider.list({})).complete, true)
  await rm(f.dir, { recursive: true, force: true })
})
