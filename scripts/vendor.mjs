#!/usr/bin/env node
/**
 * Vendor the upstream taste-skill tree into this repository.
 *
 * `node scripts/vendor.mjs` clones the pinned ref, copies each skill directory
 * byte-for-byte into `skills/`, and regenerates `skills/taste.manifest.json`
 * and `upstream.lock.json`. `--check` compares without cloning (Task 3).
 *
 * Reproducibility rules, all of which exist because Windows and Linux must
 * agree on the same treeHash:
 *   - the ref is resolved to a commit with `git ls-remote` before cloning;
 *   - the clone disables every line-ending conversion, and the copied tree is
 *     rejected if it contains a CR byte in any text file;
 *   - directory walking and hashing sort by code point, never by locale.
 */

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const SKILLS_DIR = join(ROOT, 'skills')
const CONFIG_PATH = join(ROOT, 'upstream.config.json')
const MANIFEST_PATH = join(SKILLS_DIR, 'taste.manifest.json')
const LOCK_PATH = join(ROOT, 'upstream.lock.json')
const TMP_DIR = join(ROOT, '.vendor-tmp')

const TEXT_EXTENSIONS = new Set([
  '.md', '.markdown', '.json', '.yml', '.yaml', '.js', '.mjs', '.cjs',
  '.ts', '.tsx', '.css', '.html', '.htm', '.txt', '.sh',
])

const byCodePoint = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

/**
 * Every file under `root`, as `{ path, bytes, hash }` with `/`-separated
 * relative paths sorted by code point.
 *
 * @param {string} root
 * @returns {Promise<{ path: string, bytes: number, hash: string }[]>}
 */
export async function walkFiles(root) {
  const out = []
  const visit = async (dir, prefix) => {
    const entries = await readdir(dir, { withFileTypes: true })
    const names = entries.map((entry) => entry.name).sort(byCodePoint)
    for (const name of names) {
      const entry = entries.find((candidate) => candidate.name === name)
      const full = join(dir, name)
      const rel = prefix === '' ? name : `${prefix}/${name}`
      if (entry.isDirectory()) {
        await visit(full, rel)
      } else if (entry.isFile()) {
        const content = await readFile(full)
        out.push({ path: rel, bytes: content.byteLength, hash: hash16(content) })
      }
    }
  }
  await visit(root, '')
  return out.sort((a, b) => byCodePoint(a.path, b.path))
}

const hash16 = (buffer) => createHash('sha256').update(buffer).digest('hex').slice(0, 16)

/**
 * Order-independent digest of a whole tree.
 *
 * @param {{ path: string, hash: string }[]} files
 * @returns {string} sha256 hex
 */
export function treeHashOf(files) {
  const lines = [...files].sort((a, b) => byCodePoint(a.path, b.path)).map((f) => `${f.path}:${f.hash}`)
  return createHash('sha256').update(lines.join('\n')).digest('hex')
}

/**
 * Reject any CR byte in a text file under `root` — a CRLF checkout would make
 * the vendored bytes differ from upstream's.
 *
 * @param {string} root
 */
export async function assertNoCrlf(root) {
  for (const file of await walkFiles(root)) {
    const extension = file.path.slice(file.path.lastIndexOf('.'))
    if (!TEXT_EXTENSIONS.has(extension)) continue
    const content = await readFile(join(root, ...file.path.split('/')))
    const index = content.indexOf(13)
    if (index !== -1) {
      throw new Error(`dsh-taste: vendored file contains CR at byte ${index}: ${file.path}`)
    }
  }
}

const stripQuotes = (value) => {
  if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
    return value.slice(1, -1)
  }
  return value
}

const isBlockMarker = (value) => value === '' || /^[>|][+-]?$/.test(value)

/**
 * Parse the frontmatter block of a markdown document.
 *
 * Deliberately smaller than a YAML implementation: this pipeline only needs
 * the flat scalars DSH consumes, and a YAML dependency would be the only
 * third-party runtime dependency the plugin has.
 *
 * @param {string} raw
 * @returns {{ data: Record<string, string>, bodyStart: number }}
 */
export function parseFrontmatter(raw) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw)
  if (match === null) return { data: {}, bodyStart: 0 }
  const lines = match[1].split(/\r?\n/)
  const data = {}
  let index = 0
  while (index < lines.length) {
    const heading = /^([A-Za-z0-9_-]+):(?:[ \t]*(.*))?$/.exec(lines[index])
    if (heading === null) {
      index += 1
      continue
    }
    const key = heading[1]
    const value = heading[2] ?? ''
    if (!isBlockMarker(value)) {
      data[key] = stripQuotes(value.trim())
      index += 1
      continue
    }
    const block = []
    let scan = index + 1
    while (scan < lines.length && (lines[scan] === '' || /^[ \t]/.test(lines[scan]))) {
      block.push(lines[scan])
      scan += 1
    }
    if (value !== '') {
      const folded = value.startsWith('>')
      const keepTrailing = value.endsWith('+')
      const text = folded
        ? block.map((line) => line.trim()).join(' ').trim()
        : block.map((line) => (line.startsWith('  ') ? line.slice(2) : line)).join('\n')
      data[key] = keepTrailing ? `${text}\n` : text
    }
    index = scan
  }
  return { data, bodyStart: match[0].length }
}

/**
 * Copy a directory tree, bytes intact.
 *
 * @param {string} from
 * @param {string} to
 */
export async function copyTree(from, to) {
  await rm(to, { recursive: true, force: true })
  await mkdir(resolve(to, '..'), { recursive: true })
  await cp(from, to, { recursive: true, force: true })
}

const TRUTHY = new Set(['true', '1', 'yes', 'on'])

/**
 * Resolve the pinned commit for a source ref.
 *
 * @param {{ repo: string, ref: string }} source
 * @returns {string} 40-hex commit
 */
function resolveCommit(source) {
  const url = `https://github.com/${source.repo}.git`
  const output = execFileSync('git', ['ls-remote', url, source.ref], { encoding: 'utf8' })
  const first = output.split('\n').find((line) => line.trim() !== '')
  const commit = first?.split(/\s+/)[0] ?? ''
  if (!/^[0-9a-f]{40}$/.test(commit)) {
    throw new Error(`dsh-taste: cannot resolve ${source.repo}@${source.ref} to a commit`)
  }
  return commit
}

/**
 * Shallow-clone one source at its pinned commit into `.vendor-tmp`.
 *
 * @param {{ repo: string, ref: string }} source
 * @param {string} commit
 * @returns {string} the clone directory
 */
function cloneSource(source, commit) {
  const target = join(TMP_DIR, source.id)
  execFileSync('git', [
    '-c', 'core.autocrlf=false',
    '-c', 'core.eol=lf',
    '-c', 'core.safecrlf=false',
    'clone', '--depth', '1', '--branch', source.ref,
    `https://github.com/${source.repo}.git`, target,
  ], { stdio: 'pipe' })
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: target, encoding: 'utf8' }).trim()
  if (head !== commit) {
    throw new Error(`dsh-taste: cloned ${head} but ${source.ref} resolved to ${commit}`)
  }
  return target
}

const resourcePaths = (files, prefix) => files
  .map((file) => file.path)
  .filter((path) => path.startsWith(`${prefix}/`) && (prefix !== 'scripts' || path.endsWith('.mjs')))
  .sort(byCodePoint)

/**
 * Build the manifest + lock entries for the skill directories of one source.
 *
 * @param {string} sourceSkillsDir - the `skills/` directory inside the clone
 * @param {object} source - the `upstream.config.json` source entry
 * @param {Record<string, string>} skip
 * @returns {Promise<{ skills: object[], skipped: { dir: string, name?: string, reason: string }[] }>}
 */
export async function buildEntries(sourceSkillsDir, source, skip = {}) {
  const entries = (await readdir(sourceSkillsDir, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort(byCodePoint)
  const skills = []
  const skipped = []
  for (const dir of entries) {
    const from = join(sourceSkillsDir, dir)
    const skillFile = join(from, 'SKILL.md')
    let raw
    try {
      raw = await readFile(skillFile, 'utf8')
    } catch {
      skipped.push({ dir, reason: 'no SKILL.md' })
      continue
    }
    const { data, bodyStart } = parseFrontmatter(raw)
    if (data.name === undefined || data.name === '') {
      skipped.push({ dir, reason: 'no frontmatter name' })
      continue
    }
    if (Object.hasOwn(skip, dir)) {
      skipped.push({ dir, name: data.name, reason: skip[dir] })
      continue
    }
    const to = join(SKILLS_DIR, dir)
    await copyTree(from, to)
    await assertNoCrlf(to)
    const files = await walkFiles(to)
    skills.push({
      dir,
      name: data.name,
      description: data.description ?? '',
      whenToUse: data.whenToUse ?? data['when-to-use'] ?? null,
      modelInvocable: !TRUTHY.has((data['disable-model-invocation'] ?? 'false').toLowerCase()),
      userInvocable: (data['user-invocable'] ?? 'true').toLowerCase() !== 'false',
      bodyStart,
      primary: dir === source.primary,
      files: files.length,
      bytes: files.reduce((total, file) => total + file.bytes, 0),
      treeHash: treeHashOf(files),
      references: resourcePaths(files, 'references'),
      scripts: resourcePaths(files, 'scripts'),
    })
  }
  return { skills, skipped }
}

const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'))

/**
 * Compare what the manifest records with what is on disk and what upstream
 * records. Offline: no clone, no network.
 *
 * @param {{ skillsDir?: string, manifestPath?: string, lockPath?: string, liveDirs?: string[] }} [options]
 * @returns {Promise<string[]>} one line per drift, empty when clean
 */
export async function checkDrift(options = {}) {
  const skillsDir = options.skillsDir ?? SKILLS_DIR
  const manifestPath = options.manifestPath ?? MANIFEST_PATH
  const lockPath = options.lockPath ?? LOCK_PATH

  let manifest
  try {
    manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  } catch (error) {
    return [`skills/taste.manifest.json is missing or unreadable: ${error.message}`]
  }
  if (!Array.isArray(manifest.skills)) return ['skills/taste.manifest.json has no skills array']

  const drift = []
  const recorded = new Set()
  for (const skill of manifest.skills) {
    recorded.add(skill.dir)
    const dir = join(skillsDir, skill.dir)
    if ((await stat(dir).catch(() => null))?.isDirectory() !== true) {
      drift.push(`${skill.dir}: recorded in the manifest but missing on disk`)
      continue
    }
    const hash = treeHashOf(await walkFiles(dir))
    if (hash !== skill.treeHash) drift.push(`${skill.dir}: treeHash ${hash} does not match the manifest`)
  }

  let lock = null
  try {
    lock = JSON.parse(await readFile(lockPath, 'utf8'))
  } catch (error) {
    drift.push(`upstream.lock.json is missing or unreadable: ${error.message}`)
  }
  const skippedDirs = new Set((lock?.skipped ?? []).map((entry) => entry.dir))
  for (const dir of lock?.upstreamDirs ?? []) {
    if (!recorded.has(dir) && !skippedDirs.has(dir)) {
      drift.push(`${dir}: recorded upstream but absent from the manifest`)
    }
  }
  for (const skill of lock?.skills ?? []) {
    if (!recorded.has(skill.dir)) drift.push(`${skill.dir}: recorded in upstream.lock.json but absent from the manifest`)
  }

  const live = options.liveDirs
    ?? (await readdir(skillsDir, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name)
  for (const dir of live) {
    if (!recorded.has(dir)) drift.push(`${dir}: present in skills/ but not in the manifest`)
  }
  return drift
}

/**
 * `--check`: resolve the configured refs over the network and compare them and
 * the vendored tree against the lock without cloning anything.
 *
 * @returns {Promise<number>} exit code, 1 when there is drift
 */
async function runCheck() {
  const config = await readJson(CONFIG_PATH)
  const lock = await readJson(LOCK_PATH).catch(() => null)
  const drift = []
  for (const source of config.sources ?? []) {
    let commit
    try {
      commit = resolveCommit(source)
    } catch (error) {
      drift.push(`${source.id}: cannot resolve ${source.ref}: ${error.message}`)
      continue
    }
    const locked = (lock?.sources ?? []).find((entry) => entry.id === source.id)
    if (locked !== undefined && locked.commit !== commit) {
      drift.push(`${source.id}: upstream ${source.ref} is ${commit}, the lock records ${locked.commit}`)
    }
  }
  drift.push(...await checkDrift())
  for (const line of drift) console.error(`drift: ${line}`)
  console.log(drift.length === 0 ? 'no drift' : `${drift.length} drift(s) found`)
  return drift.length === 0 ? 0 : 1
}

/**
 * Run the pipeline.
 *
 * @param {string[]} argv
 * @returns {Promise<number>} process exit code
 */
export async function main(argv = process.argv.slice(2)) {
  if (argv.includes('--check')) {
    return runCheck()
  }
  const config = await readJson(CONFIG_PATH)
  const pkg = await readJson(join(ROOT, 'package.json'))
  const sources = []
  const skills = []
  const skipped = []
  const upstreamDirs = []

  await rm(TMP_DIR, { recursive: true, force: true })
  await mkdir(SKILLS_DIR, { recursive: true })

  try {
    for (const source of config.sources) {
      const commit = resolveCommit(source)
      const clone = cloneSource(source, commit)
      sources.push({
        id: source.id,
        repo: source.repo,
        ref: source.ref,
        commit,
        homepage: source.homepage ?? null,
        license: source.license ?? null,
      })
      const sourceSkillsDir = join(clone, source.skillsDir)
      const found = (await readdir(sourceSkillsDir, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort(byCodePoint)
      upstreamDirs.push(...found)
      const built = await buildEntries(sourceSkillsDir, source, config.skip ?? {})
      for (const skill of built.skills) skills.push({ ...skill, source: source.id })
      skipped.push(...built.skipped)

      const licenseFile = join(clone, 'LICENSE')
      if ((await stat(licenseFile).catch(() => null))?.isFile()) {
        await cp(licenseFile, join(SKILLS_DIR, 'UPSTREAM-LICENSE.txt'), { force: true })
      }
      console.log(`vendored ${source.id}@${commit.slice(0, 7)}: ${built.skills.length} skill(s), ${built.skills.reduce((n, s) => n + s.files, 0)} files`)
    }

    skills.sort((a, b) => byCodePoint(a.dir, b.dir))
    await writeFile(MANIFEST_PATH, `${JSON.stringify({
      schemaVersion: config.schemaVersion ?? 1,
      pluginVersion: pkg.version,
      generatedAt: new Date().toISOString(),
      sources: sources.map(({ id, repo, ref, commit, homepage, license }) => ({ id, repo, ref, commit, homepage, license })),
      skipped,
      skills,
    }, null, 2)}\n`)

    await rm(LOCK_PATH, { force: true })
    await writeFile(LOCK_PATH, `${JSON.stringify({
      schemaVersion: config.schemaVersion ?? 1,
      sources: sources.map(({ id, repo, ref, commit }) => ({ id, repo, ref, commit })),
      upstreamDirs: [...new Set(upstreamDirs)].sort(byCodePoint),
      skipped,
      skills: skills.map(({ dir, name, files, treeHash }) => ({ dir, name, files, treeHash })),
    }, null, 2)}\n`)
    return 0
  } finally {
    await rm(TMP_DIR, { recursive: true, force: true })
  }
}

const invokedDirectly = process.argv[1] !== undefined
  && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedDirectly) {
  main().then((code) => { process.exitCode = code }, (error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
