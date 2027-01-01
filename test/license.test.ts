import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

/**
 * Guards, not red-green tests: these lock facts that were already written, so a
 * later edit cannot quietly drop the author or the upstream attribution.
 */

const AUTHOR = 'Phạm Văn Định'

const read = (name: string) => readFile(new URL(`../${name}`, import.meta.url), 'utf8')

test('the license and the package name the author', async () => {
  const [license, pkg] = await Promise.all([read('LICENSE'), read('package.json')])
  assert.match(license, new RegExp(`Copyright \\(c\\) 2026 ${AUTHOR}`))
  assert.equal(JSON.parse(pkg).author, AUTHOR)
})

test('the notice and the readme attribute the vendored skill to upstream', async () => {
  const [notice, readme] = await Promise.all([read('NOTICE.md'), read('README.md')])
  assert.match(notice, /Leonxlnx\/taste-skill/)
  assert.match(notice, /skills\/UPSTREAM-LICENSE\.txt/)
  assert.match(readme, /not affiliated with/)
  assert.match(readme, /Leonxlnx \(Leon Lin\) and contributors/)
  assert.match(readme, /skills\/UPSTREAM-LICENSE\.txt/)
})

test('the notice, readme and licenses cover every upstream source', async () => {
  const [notice, readme, uiux, unslop, taste] = await Promise.all([
    read('NOTICE.md'),
    read('README.md'),
    read('skills/licenses/ui-ux-pro-max-skill-LICENSE.txt'),
    read('skills/licenses/unslop-LICENSE.txt'),
    read('skills/licenses/taste-skill-LICENSE.txt'),
  ])
  for (const name of ['nextlevelbuilder/ui-ux-pro-max-skill', 'heydamir/unslop']) {
    assert.equal(notice.includes(name), true, name)
    assert.equal(readme.includes(name), true, name)
  }
  assert.match(notice, /CC BY 4\.0/)
  assert.match(readme, /Damir Sokolovsky/)
  assert.match(uiux, /MIT License/)
  assert.match(unslop, /Creative Commons Attribution 4\.0 International/)
  assert.match(taste, /MIT License/)
})
