#!/usr/bin/env -S tsx
/**
 * Vendor the upstream taste-skill tree into this repository.
 *
 * `pnpm vendor` clones the pinned ref, copies each skill directory
 * byte-for-byte into `skills/`, and regenerates `skills/taste.manifest.json`
 * and `upstream.lock.json`. `pnpm vendor:check` compares without cloning the
 * tree (it still resolves the configured ref over the network).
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
import { extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { errorMessage } from '../lib/errors.js'
import { isTruthyFlag } from '../lib/frontmatter.js'
import { adaptSkillTree } from './adapt-upstream.js'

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

const byCodePoint = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

const isSafeSegment = (value: unknown): value is string =>
  typeof value === 'string' && value !== '' && value !== '.' && value !== '..'
  && !value.includes('/') && !value.includes('\\') && !value.includes('\0')

interface FileEntry {
  readonly path: string
  readonly bytes: number
  readonly hash: string
}

interface VendorSource {
  readonly id: string
  readonly repo: string
  readonly ref: string
  readonly skillsDir: string
  readonly primary: string
  readonly homepage?: string
  readonly license?: string
  /** Platform adaptation key applied to copied skill trees for DSH. */
  readonly adapt?: string
  /** Files or directory names removed from copied skill trees (host-only assets). */
  readonly exclude?: readonly string[]
  readonly extras?: readonly VendorExtra[]
}

interface VendorExtra {
  readonly from: string
  readonly to: string
  readonly files?: readonly string[]
}

interface BuiltExtra {
  readonly from: string
  readonly to: string
  readonly source: string
  readonly files: number
  readonly bytes: number
  readonly treeHash: string
}

interface VendorConfig {
  readonly schemaVersion?: number
  readonly sources: readonly VendorSource[]
  readonly skip?: Readonly<Record<string, string>>
}

interface Frontmatter {
  readonly data: Record<string, string>
  readonly bodyStart: number
}

interface SkippedSkill {
  readonly dir: string
  readonly name?: string
  readonly reason: string
}

interface BuiltSkill {
  readonly dir: string
  readonly name: string
  readonly description: string
  readonly whenToUse: string | null
  readonly modelInvocable: boolean
  readonly userInvocable: boolean
  readonly bodyStart: number
  readonly primary: boolean
  readonly files: number
  readonly bytes: number
  readonly treeHash: string
  readonly references: readonly string[]
  readonly scripts: readonly string[]
  readonly subskills: readonly string[]
  readonly tools: readonly string[]
}

interface BuildEntriesResult {
  readonly skills: BuiltSkill[]
  readonly skipped: SkippedSkill[]
}

interface DriftOptions {
  readonly skillsDir?: string
  readonly manifestPath?: string
  readonly lockPath?: string
  readonly liveDirs?: readonly string[]
  readonly repoRoot?: string
}

interface LockSource {
  readonly id: string
  readonly repo?: string
  readonly ref?: string
  readonly commit?: string
}

interface LockFile {
  readonly schemaVersion?: number
  readonly sources?: readonly LockSource[]
  readonly upstreamDirs?: readonly string[]
  readonly skipped?: readonly SkippedSkill[]
  readonly skills?: ReadonlyArray<{
    readonly dir: string
    readonly name?: string
    readonly files?: number
    readonly treeHash?: string
  }>
  readonly extras?: ReadonlyArray<{
    readonly from?: string
    readonly to: string
    readonly source?: string
    readonly files?: number
    readonly bytes?: number
    readonly treeHash?: string
  }>
}

interface ManifestFile {
  readonly skills?: ReadonlyArray<{
    readonly dir: string
    readonly name?: string
    readonly files?: number
    readonly treeHash?: string
  }>
  readonly extras?: ReadonlyArray<{
    readonly to: string
    readonly files?: number
    readonly bytes?: number
    readonly treeHash?: string
  }>
}

/**
 * Every file under `root`, as `{ path, bytes, hash }` with `/`-separated
 * relative paths sorted by code point.
 */
export async function walkFiles(root: string): Promise<FileEntry[]> {
  const out: FileEntry[] = []
  const visit = async (dir: string, prefix: string): Promise<void> => {
    const entries = (await readdir(dir, { withFileTypes: true }))
      .sort((a, b) => byCodePoint(a.name, b.name))
    for (const entry of entries) {
      const { name } = entry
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

const hash16 = (buffer: Buffer): string => createHash('sha256').update(buffer).digest('hex').slice(0, 16)

/**
 * Order-independent digest of a whole tree.
 */
export function treeHashOf(files: ReadonlyArray<Pick<FileEntry, 'path' | 'hash'>>): string {
  const lines = [...files]
    .sort((a, b) => byCodePoint(a.path, b.path))
    .map((file) => `${file.path}:${file.hash}`)
  return createHash('sha256').update(lines.join('\n')).digest('hex')
}

/**
 * Reject any CR byte in a text file under `root` — a CRLF checkout would make
 * the vendored bytes differ from upstream's.
 */
export async function assertNoCrlf(root: string): Promise<void> {
  const visit = async (dir: string, prefix: string): Promise<void> => {
    const entries = (await readdir(dir, { withFileTypes: true }))
      .sort((a, b) => byCodePoint(a.name, b.name))
    for (const entry of entries) {
      const full = join(dir, entry.name)
      const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`
      if (entry.isDirectory()) {
        await visit(full, rel)
      } else if (entry.isFile() && TEXT_EXTENSIONS.has(extname(entry.name))) {
        const content = await readFile(full)
        const index = content.indexOf(13)
        if (index !== -1) {
          throw new Error(`dsh-taste: vendored file contains CR at byte ${index}: ${rel}`)
        }
      }
    }
  }
  await visit(root, '')
}

const stripQuotes = (value: string): string => {
  if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
    return value.slice(1, -1)
  }
  return value
}

const isBlockMarker = (value: string): boolean => value === '' || /^[>|][+-]?$/.test(value)

/**
 * Parse the frontmatter block of a markdown document.
 *
 * Deliberately smaller than a YAML implementation: this pipeline only needs
 * the flat scalars DSH consumes, and a YAML dependency would be the only
 * third-party runtime dependency the plugin has.
 */
export function parseFrontmatter(raw: string): Frontmatter {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw)
  if (match === null) return { data: {}, bodyStart: 0 }
  const lines = (match[1] as string).split(/\r?\n/)
  const data: Record<string, string> = {}
  let index = 0
  while (index < lines.length) {
    const heading = /^([A-Za-z0-9_-]+):(?:[ \t]*(.*))?$/.exec(lines[index] as string)
    if (heading === null) {
      index += 1
      continue
    }
    const key = heading[1] as string
    const value = heading[2] ?? ''
    if (!isBlockMarker(value)) {
      data[key] = stripQuotes(value.trim())
      index += 1
      continue
    }
    const block: string[] = []
    let scan = index + 1
    while (scan < lines.length && (lines[scan] === '' || /^[ \t]/.test(lines[scan] as string))) {
      block.push(lines[scan] as string)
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
 */
export async function copyTree(from: string, to: string): Promise<void> {
  await rm(to, { recursive: true, force: true })
  await mkdir(resolve(to, '..'), { recursive: true })
  await cp(from, to, { recursive: true, force: true })
}

/**
 * Split a repository-relative path from the vendor config. Paths use forward
 * slashes on every platform and may not climb out of their repository.
 */
function relativeParts(value: string, field: string): string[] {
  if (typeof value !== 'string' || value === '' || value.includes('\\')) {
    throw new Error(`dsh-taste: ${field} must be a non-empty repository-relative path with forward slashes`)
  }
  const parts = value.split('/')
  if (parts.some((part) => part === '' || part === '.' || part === '..')) {
    throw new Error(`dsh-taste: ${field} contains an unsafe path segment: ${value}`)
  }
  return parts
}

/**
 * Copy the portable upstream extras (tools and examples) that sit beside the
 * skills. The destination is rewritten whole, like a skill directory, so a
 * removed upstream file cannot survive in the package. Destinations under
 * `skills/` are refused: that tree belongs to the manifest-driven skills only.
 */
async function vendorExtras(
  clone: string,
  sourceId: string,
  extras: readonly VendorExtra[] = [],
): Promise<BuiltExtra[]> {
  const built: BuiltExtra[] = []
  for (const extra of extras) {
    const fromParts = relativeParts(extra.from, 'extras.from')
    const toParts = extraDestinationParts(extra.to)
    const from = join(clone, ...fromParts)
    const to = join(ROOT, ...toParts)
    await rm(to, { recursive: true, force: true })
    await mkdir(resolve(to, '..'), { recursive: true })
    if (extra.files === undefined) {
      await cp(from, to, { recursive: true, force: true })
    } else {
      await mkdir(to, { recursive: true })
      for (const file of extra.files) {
        const fileParts = relativeParts(file, 'extras.files')
        const target = join(to, ...fileParts)
        await mkdir(resolve(target, '..'), { recursive: true })
        await cp(join(from, ...fileParts), target, { force: true })
      }
    }
    await assertNoCrlf(to)
    const files = await walkFiles(to)
    built.push({
      from: extra.from,
      to: extra.to,
      source: sourceId,
      files: files.length,
      bytes: files.reduce((total, file) => total + file.bytes, 0),
      treeHash: treeHashOf(files),
    })
  }
  return built
}

/**
 * Destinations a vendored extra may own. Everything else is first-party
 * source and must never be replaced by an upstream copy.
 */
export function extraDestinationParts(value: string): string[] {
  const parts = relativeParts(value, 'extras.to')
  if (parts[0] !== 'tools' && parts[0] !== 'examples') {
    throw new Error(`dsh-taste: extras.to must be under tools/ or examples/: ${value}`)
  }
  return parts
}

/**
 * Resolve the pinned commit for a source ref.
 *
 * @returns 40-hex commit
 */
function resolveCommit(source: Pick<VendorSource, 'repo' | 'ref'>): string {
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
 * @returns the clone directory
 */
function cloneSource(source: Pick<VendorSource, 'repo' | 'ref' | 'id'>, commit: string): string {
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

const resourcePaths = (files: readonly FileEntry[], prefix: string): string[] => files
  .map((file) => file.path)
  // `scripts/lib/` holds upstream's internal helpers; the model runs the
  // top-level executables, and listing every helper would flood the skill
  // index for taste-skill. Newer upstreams keep Python and CommonJS entry
  // points in top-level or nested script folders, so those are listed too.
  .filter((path) => path.startsWith(`${prefix}/`) && (prefix !== 'scripts'
    || (/^scripts\/[^/]+\.(?:mjs|js|cjs|py)$/.test(path) || /^scripts\/.*\.(?:py|cjs)$/.test(path))))
  .sort(byCodePoint)

const skillDirectories = async (root: string): Promise<string[]> =>
  (await readdir(root, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort(byCodePoint)

/**
 * Build the manifest + lock entries for the skill directories of one source.
 *
 * Besides scripts and references, upstream 2.6 ships subskills and standalone
 * `tools/*.mjs` utilities; both are recorded so the served skill index names
 * real paths instead of making the model guess.
 */
async function buildEntries(
  sourceSkillsDir: string,
  source: VendorSource,
  skip: Readonly<Record<string, string>> = {},
  directories?: readonly string[],
): Promise<BuildEntriesResult> {
  const entries = directories ?? await skillDirectories(sourceSkillsDir)
  const skills: BuiltSkill[] = []
  const skipped: SkippedSkill[] = []
  for (const dir of entries) {
    const from = join(sourceSkillsDir, dir)
    const skillFile = join(from, 'SKILL.md')
    let raw: string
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
      skipped.push({ dir, name: data.name, reason: skip[dir] as string })
      continue
    }
    const to = join(SKILLS_DIR, dir)
    await copyTree(from, to)
    await adaptSkillTree(source.id, to, source.exclude ?? [])
    await assertNoCrlf(to)
    const files = await walkFiles(to)
    const allPaths = resourcePaths(files, 'scripts')
    const subskillPaths = resourcePaths(files, 'subskills')
      .filter((path) => /^subskills\/[^/]+\/SKILL\.md$/.test(path))
    const toolPaths = resourcePaths(files, 'tools')
      .filter((path) => /^tools\/[^/]+\.mjs$/.test(path))
    skills.push({
      dir,
      name: data.name,
      description: data.description ?? '',
      whenToUse: data.whenToUse ?? data['when-to-use'] ?? null,
      modelInvocable: !isTruthyFlag(data['disable-model-invocation'] ?? 'false'),
      userInvocable: (data['user-invocable'] ?? 'true').toLowerCase() !== 'false',
      bodyStart,
      primary: dir === source.primary,
      files: files.length,
      bytes: files.reduce((total, file) => total + file.bytes, 0),
      treeHash: treeHashOf(files),
      references: resourcePaths(files, 'references'),
      scripts: allPaths,
      subskills: subskillPaths,
      tools: toolPaths,
    })
  }
  return { skills, skipped }
}

const readJson = async <T>(path: string): Promise<T> => JSON.parse(await readFile(path, 'utf8')) as T

/**
 * Compare what the manifest records with what is on disk and what upstream
 * records. Offline: no clone, no network.
 *
 * @returns one line per drift, empty when clean
 */
export async function checkDrift(options: DriftOptions = {}): Promise<string[]> {
  const skillsDir = options.skillsDir ?? SKILLS_DIR
  const manifestPath = options.manifestPath ?? MANIFEST_PATH
  const lockPath = options.lockPath ?? LOCK_PATH

  let manifest: ManifestFile
  try {
    manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as ManifestFile
  } catch (error) {
    return [`skills/taste.manifest.json is missing or unreadable: ${(error as Error).message}`]
  }
  if (!Array.isArray(manifest.skills)) return ['skills/taste.manifest.json has no skills array']

  const drift: string[] = []
  const recorded = new Set<string>()
  for (const skill of manifest.skills) {
    if (!isSafeSegment(skill.dir)) {
      drift.push(`${String(skill.dir)}: unsafe skill directory in the manifest`)
      continue
    }
    recorded.add(skill.dir)
    const dir = join(skillsDir, skill.dir)
    if ((await stat(dir).catch(() => null))?.isDirectory() !== true) {
      drift.push(`${skill.dir}: recorded in the manifest but missing on disk`)
      continue
    }
    const hash = treeHashOf(await walkFiles(dir))
    if (hash !== skill.treeHash) drift.push(`${skill.dir}: treeHash ${hash} does not match the manifest`)
  }

  let lock: LockFile | null = null
  try {
    lock = JSON.parse(await readFile(lockPath, 'utf8')) as LockFile
  } catch (error) {
    drift.push(`upstream.lock.json is missing or unreadable: ${(error as Error).message}`)
  }
  if (lock !== null && lock.skills !== undefined && !Array.isArray(lock.skills)) {
    drift.push('upstream.lock.json skills is not an array')
  }
  if (lock !== null && lock.extras !== undefined && !Array.isArray(lock.extras)) {
    drift.push('upstream.lock.json extras is not an array')
  }
  const lockSkills = (Array.isArray(lock?.skills) ? lock.skills : [])
    .filter((entry): entry is NonNullable<typeof entry> =>
      typeof entry === 'object' && entry !== null && typeof (entry as { dir?: unknown }).dir === 'string')
  if (Array.isArray(lock?.skills) && lockSkills.length !== lock.skills.length) {
    drift.push('upstream.lock.json has a malformed skill entry')
  }
  const lockedSkills = new Map(lockSkills.map((entry) => [entry.dir, entry]))
  for (const skill of manifest.skills) {
    if (!isSafeSegment(skill.dir)) continue
    const lockedSkill = lockedSkills.get(skill.dir)
    if (lock !== null && lockedSkill === undefined) {
      drift.push(`${skill.dir}: recorded in the manifest but absent from upstream.lock.json`)
      continue
    }
    if (lockedSkill === undefined) continue
    if (lockedSkill.treeHash !== undefined && skill.treeHash !== lockedSkill.treeHash) {
      drift.push(`${skill.dir}: manifest treeHash does not match upstream.lock.json`)
    }
    if (lockedSkill.name !== undefined && skill.name !== undefined && skill.name !== lockedSkill.name) {
      drift.push(`${skill.dir}: manifest name ${String(skill.name)} does not match upstream.lock.json ${String(lockedSkill.name)}`)
    }
    if (lockedSkill.files !== undefined && skill.files !== undefined && skill.files !== lockedSkill.files) {
      drift.push(`${skill.dir}: manifest records ${String(skill.files)} files, the lock records ${lockedSkill.files}`)
    }
  }
  const skippedDirs = new Set((Array.isArray(lock?.skipped) ? lock.skipped : [])
    .filter((entry) => typeof entry === 'object' && entry !== null && typeof (entry as { dir?: unknown }).dir === 'string')
    .map((entry) => entry.dir))
  const lockUpstreamDirs = Array.isArray(lock?.upstreamDirs) ? lock.upstreamDirs : []
  for (const dir of lockUpstreamDirs) {
    if (!recorded.has(dir) && !skippedDirs.has(dir)) {
      drift.push(`${dir}: recorded upstream but absent from the manifest`)
    }
  }
  for (const skill of lockSkills) {
    if (!recorded.has(skill.dir)) drift.push(`${skill.dir}: recorded in upstream.lock.json but absent from the manifest`)
  }

  const manifestExtras = new Map(
    (Array.isArray(manifest.extras) ? manifest.extras : []).map((extra) => [extra.to, extra]),
  )
  if (manifest.extras !== undefined && !Array.isArray(manifest.extras)) {
    drift.push('skills/taste.manifest.json extras is not an array')
  }
  const lockExtrasList = (Array.isArray(lock?.extras) ? lock.extras : [])
    .filter((entry): entry is NonNullable<typeof entry> =>
      typeof entry === 'object' && entry !== null && typeof (entry as { to?: unknown }).to === 'string')
  if (Array.isArray(lock?.extras) && lockExtrasList.length !== lock.extras.length) {
    drift.push('upstream.lock.json has a malformed extras entry')
  }
  const lockExtras = new Map(lockExtrasList.map((extra) => [extra.to, extra]))
  for (const [to, recordedExtra] of manifestExtras) {
    const lockedExtra = lockExtras.get(to)
    if (lockedExtra === undefined) {
      if (lock !== null) drift.push(`${to}: recorded in the manifest but absent from upstream.lock.json`)
      continue
    }
    if (recordedExtra.treeHash !== lockedExtra.treeHash) {
      drift.push(`${to}: manifest treeHash does not match upstream.lock.json`)
    }
    if (lockedExtra.files !== undefined && recordedExtra.files !== lockedExtra.files) {
      drift.push(`${to}: manifest records ${String(recordedExtra.files)} files, the lock records ${lockedExtra.files}`)
    }
    if (lockedExtra.bytes !== undefined && recordedExtra.bytes !== lockedExtra.bytes) {
      drift.push(`${to}: manifest records ${String(recordedExtra.bytes)} bytes, the lock records ${lockedExtra.bytes}`)
    }
  }
  for (const to of lockExtras.keys()) {
    if (!manifestExtras.has(to)) drift.push(`${to}: recorded in upstream.lock.json but absent from the manifest`)
  }

  const repoRoot = options.repoRoot ?? ROOT
  for (const extra of lockExtrasList) {
    let target: string
    try {
      target = join(repoRoot, ...extraDestinationParts(extra.to))
    } catch (error) {
      drift.push(`${String(extra.to)}: ${(error as Error).message}`)
      continue
    }
    if ((await stat(target).catch(() => null))?.isDirectory() !== true) {
      drift.push(`${extra.to}: recorded in upstream.lock.json but missing on disk`)
      continue
    }
    const files = await walkFiles(target)
    const hash = treeHashOf(files)
    if (hash !== extra.treeHash) {
      drift.push(`${extra.to}: treeHash ${hash} does not match the manifest`)
    }
    if (extra.files !== undefined && extra.files !== files.length) {
      drift.push(`${extra.to}: has ${files.length} files, the manifest records ${extra.files}`)
    }
  }

  const live = options.liveDirs
    ?? (await readdir(skillsDir, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && entry.name !== 'licenses')
      .map((entry) => entry.name)
  for (const dir of live) {
    if (!recorded.has(dir)) drift.push(`${dir}: present in skills/ but not in the manifest`)
  }
  return drift
}

/**
 * `--check`: resolve the configured refs over the network and compare them and
 * the vendored tree against the lock without cloning anything.
 *
 * @returns exit code, 1 when there is drift
 */
async function runCheck(): Promise<number> {
  const config = await readJson<VendorConfig>(CONFIG_PATH)
  const lock = await readJson<LockFile>(LOCK_PATH).catch(() => null)
  const drift: string[] = []
  for (const source of config.sources ?? []) {
    let commit: string
    try {
      commit = resolveCommit(source)
    } catch (error) {
      drift.push(`${source.id}: cannot resolve ${source.ref}: ${(error as Error).message}`)
      continue
    }
    const locked = (lock?.sources ?? []).find((entry) => entry.id === source.id)
    if (locked === undefined) {
      if (lock !== null) drift.push(`${source.id}: missing from upstream.lock.json`)
    } else if (locked.commit !== commit) {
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
 * @returns process exit code
 */
async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  if (argv.includes('--check')) {
    return runCheck()
  }
  const config = await readJson<VendorConfig>(CONFIG_PATH)
  const pkg = await readJson<{ version: string }>(join(ROOT, 'package.json'))
  const sources: Array<Record<string, unknown>> = []
  const skills: Array<BuiltSkill & { source: string }> = []
  const extras: BuiltExtra[] = []
  const skipped: SkippedSkill[] = []
  const upstreamDirs: string[] = []

  await rm(TMP_DIR, { recursive: true, force: true })
  await mkdir(SKILLS_DIR, { recursive: true })
  await rm(join(SKILLS_DIR, 'licenses'), { recursive: true, force: true })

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
      const found = await skillDirectories(sourceSkillsDir)
      upstreamDirs.push(...found)
      const built = await buildEntries(sourceSkillsDir, source, config.skip ?? {}, found)
      for (const skill of built.skills) skills.push({ ...skill, source: source.id })
      skipped.push(...built.skipped)
      extras.push(...await vendorExtras(clone, source.id, source.extras))

      const licenseFile = join(clone, 'LICENSE')
      if ((await stat(licenseFile).catch(() => null))?.isFile()) {
        const licensesDir = join(SKILLS_DIR, 'licenses')
        await mkdir(licensesDir, { recursive: true })
        await cp(licenseFile, join(licensesDir, `${source.id}-LICENSE.txt`), { force: true })
        // Backwards-compatible copy of the primary source's license.
        if (sources.length === 1) {
          await cp(licenseFile, join(SKILLS_DIR, 'UPSTREAM-LICENSE.txt'), { force: true })
        }
      }
      console.log(`vendored ${source.id}@${commit.slice(0, 7)}: ${built.skills.length} skill(s), ${built.skills.reduce((n, skill) => n + skill.files, 0)} files`)
    }

    skills.sort((a, b) => byCodePoint(a.dir, b.dir))
    await writeFile(MANIFEST_PATH, `${JSON.stringify({
      schemaVersion: config.schemaVersion ?? 1,
      pluginVersion: pkg.version,
      generatedAt: new Date().toISOString(),
      sources: sources.map(({ id, repo, ref, commit, homepage, license }) => ({ id, repo, ref, commit, homepage, license })),
      skipped,
      skills,
      extras,
    }, null, 2)}\n`)

    await rm(LOCK_PATH, { force: true })
    await writeFile(LOCK_PATH, `${JSON.stringify({
      schemaVersion: config.schemaVersion ?? 1,
      sources: sources.map(({ id, repo, ref, commit }) => ({ id, repo, ref, commit })),
      upstreamDirs: [...new Set(upstreamDirs)].sort(byCodePoint),
      skipped,
      skills: skills.map(({ dir, name, files, treeHash }) => ({ dir, name, files, treeHash })),
      extras: extras.map(({ from, to, source, files, bytes, treeHash }) => ({ from, to, source, files, bytes, treeHash })),
    }, null, 2)}\n`)
    return 0
  } finally {
    await rm(TMP_DIR, { recursive: true, force: true })
  }
}

const invokedDirectly = process.argv[1] !== undefined
  && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedDirectly) {
  main().then((code) => { process.exitCode = code }, (error: unknown) => {
    console.error(errorMessage(error))
    process.exitCode = 1
  })
}
