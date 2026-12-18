import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, stat } from 'node:fs/promises'

const ICON = new URL('../icon.svg', import.meta.url)

test('the package exports and ships a 36x36 plugin icon', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(pkg.exports['./icon'], './icon.svg')
  assert.equal(pkg.files.includes('icon.svg'), true)

  const info = await stat(ICON)
  assert.equal(info.isFile(), true)
  assert.equal(info.size < 256 * 1024, true)

  const svg = await readFile(ICON, 'utf8')
  assert.match(svg, /^<svg[^>]*width="36"[^>]*height="36"[^>]*viewBox="0 0 36 36"/)
  assert.match(svg, /<linearGradient id="dsh-taste-eye"/)
  assert.match(svg, /stroke="url\(#dsh-taste-eye\)"/)
  assert.match(svg, /fill="url\(#dsh-taste-eye\)"/)
  assert.equal(svg.includes('<text'), false)
  assert.equal(svg.includes('<style'), false)
  assert.equal(svg.includes('<script'), false)
  assert.equal(svg.includes('<foreignObject'), false)
  assert.equal(/href\s*=\s*["']https?:/.test(svg), false)
})

test('the icon is original and carries no third-party attribution', async () => {
  const svg = await readFile(ICON, 'utf8')
  assert.match(svg, /aria-label="DSH Taste"/)
  assert.equal(/lucide|fontawesome|material icons|cc by/i.test(svg), false)
})
