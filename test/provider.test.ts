import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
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
  assert.match(skill.content, /^> \*\*Skill directory\.\*\*/)
  assert.equal(skill.content.includes('name: design-taste-frontend'), false)
  assert.equal(skill.content.includes('hooks:'), false)
  assert.equal(skill.content.includes('<skill>'), false)
  assert.equal(skill.content.includes(join(f.skillDir, 'scripts', 'gate.mjs').replaceAll('\\', '/')), true)
  assert.match(skill.content, /references\/copy\.md/)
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

test('modelInvocable follows the live file', async () => {
  const f = await fixture()
  const provider = createSkillProvider(resolveConfig({}, {}), control(), f.dir)
  await writeFile(join(f.skillDir, 'SKILL.md'), RAW.replace('disable-model-invocation: false', 'disable-model-invocation: true'))
  const { candidates } = await provider.list({})
  assert.equal(candidates[0]!.invocation.modelInvocable, false)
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

test('the real vendored tree serves both available skills and resolves tokens', async () => {
  const provider = createSkillProvider(resolveConfig({}, {}), control())
  const { candidates, complete } = await provider.list({})
  assert.equal(complete, true)
  assert.deepEqual(candidates.map((entry) => entry.name), ['dsh-taste', 'taste-copywriting'])

  const design = await provider.get(candidates[0]!, {})
  assert.ok(design)
  assert.match(design.content, /^> \*\*Skill directory\.\*\*/)
  assert.equal(design.content.includes('<skill>'), false)
  assert.match(design.content, /## Files in this skill/)
  assert.match(design.content, /Subskills:/)
  assert.match(design.content, /tools\/draw\.mjs/)

  const copy = await provider.get(candidates[1]!, {})
  assert.ok(copy)
  assert.match(copy.content, /^# Taste Copywriting/)
  assert.equal(copy.invocation.modelInvocable, true)
  assert.equal(copy.invocation.userInvocable, true)
})

test('frontmatter helpers', () => {
  assert.equal(frontmatterModelInvocable(RAW), true)
  assert.equal(frontmatterModelInvocable('---\nname: x\n---\nbody'), undefined)
  assert.equal(frontmatterModelInvocable('---\ndisable-model-invocation: YES\n---\n'), false)
  assert.equal(stripFrontmatter('---\na: b\n---\nBODY', 12), 'BODY')
})
