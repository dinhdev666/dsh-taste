import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { adaptSkillTree, adaptText } from '../scripts/adapt-upstream.js'
import { walkFiles } from '../scripts/vendor.js'

const ROOT = fileURLToPath(new URL('../', import.meta.url))

test('ui-ux adaptation maps platform prompts and anchors script paths', () => {
  const input = [
    'Use AskUserQuestion. (Claude Code reports it as the skill\'s base directory when the skill loads)',
    'python scripts/search.py "clinic" --domain ux',
    'python ../design-system/scripts/search-slides.py "pitch"',
    'node scripts/inject-brand-context.cjs',
    '/brand:update and /slides:create',
  ].join('\n')
  const output = adaptText('ui-ux-pro-max-skill', 'SKILL.md', input)
  assert.equal(output.includes('AskUserQuestion'), false)
  assert.equal(output.includes('Claude Code'), false)
  assert.match(output, /ask_user_question/)
  assert.match(output, /"<skill-dir>\/scripts\/search\.py"/)
  assert.match(output, /"<skill-dir>\/\.\.\/design-system\/scripts\/search-slides\.py"/)
  assert.match(output, /"<skill-dir>\/scripts\/inject-brand-context\.cjs"/)
  assert.equal(output.includes('/brand:update'), false)
  assert.equal(output.includes('/slides:create'), false)
})

test('unslop adaptation points at the native snapshot and story tools', () => {
  const input = [
    'Run `node <skill folder>/scripts/snapshot.mjs <url> unslop/original.html` and work on a copy.',
    'If you have a tool for asking the user questions, ask through it, otherwise ask in plain text and stop.',
    '`node <skill folder>/scripts/story.mjs unslop-story/story.html unslop-story.mp4`, square by default, `--wide` for 16:9. It needs Playwright and ffmpeg, so if either is missing, tell the user the one command that installs it. To watch it live first, run it with `--play` instead of the output path, and it loops in a browser window until closed.',
  ].join('\n')
  const output = adaptText('unslop', 'SKILL.md', input)
  assert.match(output, /taste_unslop_snapshot/)
  assert.match(output, /taste_unslop_story/)
  assert.match(output, /ask_user_question/)
  assert.equal(output.includes('<skill folder>'), false)
})

test('adaptSkillTree excludes host-only files and keeps binary-safe text untouched', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'taste-adapt-'))
  try {
    await mkdir(join(dir, 'scripts', 'tests'), { recursive: true })
    await mkdir(join(dir, 'agents'), { recursive: true })
    await writeFile(join(dir, 'SKILL.md'), 'Use AskUserQuestion.\n')
    await writeFile(join(dir, 'scripts', 'search.py'), 'x = 1\n')
    await writeFile(join(dir, 'scripts', 'tests', 'test_x.py'), 'def test(): pass\n')
    await writeFile(join(dir, 'agents', 'openai.yaml'), 'name: x\n')
    await adaptSkillTree('ui-ux-pro-max-skill', dir, ['tests', 'agents/openai.yaml'])
    const files = (await walkFiles(dir)).map((entry) => entry.path)
    assert.deepEqual(files, ['SKILL.md', 'scripts/search.py'])
    assert.equal(await readFile(join(dir, 'SKILL.md'), 'utf8'), 'Use ask_user_question.\n')
    assert.equal(await stat(join(dir, 'agents', 'openai.yaml')).catch(() => null), null)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('vendored ui-ux and unslop trees carry no foreign-host instructions', async () => {
  const dirs = [
    'ui-ux-pro-max', 'ui-styling', 'design', 'design-system', 'brand', 'slides', 'banner-design', 'unslop',
  ]
  const forbidden = /AskUserQuestion|Claude Code|Codex|Antigravity|~\/\.claude|\.claude\/skills|skill folder/
  for (const dir of dirs) {
    for (const entry of await walkFiles(join(ROOT, 'skills', dir))) {
      if (!/\.(?:md|py|cjs|mjs|js|txt|json)$/.test(entry.path)) continue
      const text = await readFile(join(ROOT, 'skills', dir, entry.path), 'utf8')
      assert.equal(forbidden.test(text), false, `${dir}/${entry.path}`)
    }
  }
  const uiux = await readFile(join(ROOT, 'skills/ui-ux-pro-max/SKILL.md'), 'utf8')
  assert.match(uiux, /taste_uiux_search/)
  assert.match(uiux, /skill-dir/)
  const unslop = await readFile(join(ROOT, 'skills/unslop/SKILL.md'), 'utf8')
  assert.match(unslop, /taste_unslop_snapshot/)
  assert.match(unslop, /taste_unslop_story/)
})

test('every upstream license ships beside the vendored skills', async () => {
  for (const source of ['taste-skill', 'ui-ux-pro-max-skill', 'unslop']) {
    const license = await readFile(join(ROOT, 'skills/licenses', `${source}-LICENSE.txt`), 'utf8')
    assert.equal(license.length > 100, true, source)
  }
  assert.match(await readFile(join(ROOT, 'skills/licenses/unslop-LICENSE.txt'), 'utf8'), /Creative Commons/)
  assert.match(await readFile(join(ROOT, 'skills/licenses/ui-ux-pro-max-skill-LICENSE.txt'), 'utf8'), /MIT License/)
})
