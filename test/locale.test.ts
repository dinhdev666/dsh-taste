import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

/**
 * The languages DSH 0.3.0-rc.2 ships locale files for, plus Vietnamese.
 * Plugin Manager resolves `meta.title` / `meta.description` through the
 * language chain (`vi-VN` -> `vi` -> `en`), so a missing file falls back to
 * English rather than failing; this test is what keeps the set complete.
 */
const DSH_LANGUAGES = ['de', 'en', 'es', 'fr', 'ja', 'pt', 'ru', 'zh']
const EXTRA_LANGUAGES = ['vi']
const ALL_LANGUAGES = [...DSH_LANGUAGES, ...EXTRA_LANGUAGES]

const LOCALE_DIR = fileURLToPath(new URL('../locale/', import.meta.url))
const readLocale = async (language: string) => JSON.parse(await readFile(join(LOCALE_DIR, `${language}.json`), 'utf8'))

test('every DSH language has a locale file, plus Vietnamese', async () => {
  const files = (await readdir(LOCALE_DIR)).sort()
  assert.deepEqual(files, ALL_LANGUAGES.map((language) => `${language}.json`).sort())
})

test('each locale carries display metadata with the same keys as English', async () => {
  const english = await readLocale('en')
  assert.deepEqual(Object.keys(english.meta).sort(), ['description', 'title'])
  for (const language of ALL_LANGUAGES) {
    const locale = await readLocale(language)
    assert.deepEqual(Object.keys(locale.meta).sort(), Object.keys(english.meta).sort(), language)
    assert.equal(typeof locale.meta.title, 'string', language)
    // The display name is the same in every language; only the description is
    // translated.
    assert.equal(locale.meta.title, 'DSH Taste', language)
    assert.equal(typeof locale.meta.description, 'string', language)
    assert.equal(locale.meta.description.trim().length > 40, true, language)
  }
})

test('the manifest exports and ships the locale files', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(pkg.exports['./locale/*.json'], './locale/*.json')
  assert.equal(pkg.files.includes('locale/*.json'), true)
})

test('locale files are LF, end with a newline, and name no detail document', async () => {
  for (const language of ALL_LANGUAGES) {
    const raw = await readFile(join(LOCALE_DIR, `${language}.json`), 'utf8')
    assert.equal(raw.includes('\r'), false, language)
    assert.equal(raw.endsWith('\n'), true, language)
    // Declared only when a real docs/DETAIL.md ships; a missing named file is
    // an error in the bundle page, not a README fallback.
    assert.equal(Object.hasOwn(JSON.parse(raw).meta, 'detail'), false, language)
  }
})
