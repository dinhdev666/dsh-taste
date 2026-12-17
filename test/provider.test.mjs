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
  assert.equal(candidates[0].name, 'my-taste')
  assert.equal(candidates[0].rank, 42)
  assert.equal(candidates[0].provider, PROVIDER_NAME)
  assert.deepEqual(candidates[0].resourceBase, { kind: 'directory', path: f.skillDir })
  await rm(f.dir, { recursive: true, force: true })
})

test('get() strips frontmatter, defines the skill directory, and lists files', async () => {
  const f = await fixture()
  const provider = createSkillProvider(resolveConfig({}, {}), control(), f.dir)
  const [candidate] = (await provider.list({})).candidates
  const skill = await provider.get(candidate, {})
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
  const [candidate] = (await provider.list({})).candidates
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
  assert.equal(candidates[0].invocation.modelInvocable, false)
  await rm(f.dir, { recursive: true, force: true })
})

test('frontmatter helpers', () => {
  assert.equal(frontmatterModelInvocable(RAW), true)
  assert.equal(frontmatterModelInvocable('---\nname: x\n---\nbody'), undefined)
  assert.equal(frontmatterModelInvocable('---\ndisable-model-invocation: YES\n---\n'), false)
  assert.equal(stripFrontmatter('---\na: b\n---\nBODY', 12), 'BODY')
})
