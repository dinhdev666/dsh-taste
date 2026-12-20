/**
 * Serve the vendored taste-skill tree through the DSH skill registry.
 *
 * The vendored tree is byte-identical to upstream, so everything upstream
 * cannot say for itself is added here, at serve time:
 *   - this module replaces the literal `<skill>` token with the real directory
 *     (DSH supplies the base directory but no such token variable);
 *   - a preamble routes the workflow through DSH's native tools and defines the
 *     directory for the whole skill, including raw reference and subskill files
 *     read straight from disk, where no substitution can happen;
 *   - a file index saves the model from guessing reference, subskill, tool and
 *     script names.
 *
 * Every vendored skill is registered, not only the primary design skill. The
 * primary keeps its configurable `dsh-taste` name; `taste-copywriting` gets its
 * own configurable name and can be invoked independently.
 *
 * The Claude-Code `hooks:` block needs no handling: it lives in the frontmatter,
 * which the skill body never includes.
 */

import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  SkillCandidate,
  SkillDefinition,
  SkillLookupOptions,
  SkillSummary,
} from '@deepseek-ai/dsh-skill'
import type { PluginConfig } from './config.js'
import { frontmatterBoolean } from './frontmatter.js'
import { SKILLS_DIR } from './paths.js'

export const PROVIDER_NAME = 'taste-provider'

interface ManifestSource {
  readonly id: string
  readonly repo: string
  readonly ref: string
  readonly commit: string
  readonly homepage?: string | null
  readonly license?: string | null
}

interface ManifestSkill {
  readonly dir: string
  readonly name: string
  readonly description: string
  readonly whenToUse?: string | null
  readonly modelInvocable?: boolean
  readonly userInvocable?: boolean
  readonly bodyStart: number
  readonly primary?: boolean
  readonly files: number
  readonly bytes: number
  readonly treeHash: string
  readonly references?: readonly string[]
  readonly scripts?: readonly string[]
  readonly subskills?: readonly string[]
  readonly tools?: readonly string[]
  readonly source?: string
}

export interface Manifest {
  readonly schemaVersion: number
  readonly pluginVersion: string
  readonly generatedAt?: string
  readonly sources?: readonly ManifestSource[]
  readonly skipped?: readonly unknown[]
  readonly skills: readonly ManifestSkill[]
  readonly extras?: ReadonlyArray<{
    readonly from: string
    readonly to: string
    readonly source: string
    readonly files: number
    readonly bytes: number
    readonly treeHash: string
  }>
}

/** The subset of the registry lifecycle control this provider uses. */
interface ProviderControl {
  readonly signal?: AbortSignal
  readonly invalidate?: () => void
}

/** Concrete provider shape returned here; assignable to DSH's `SkillProvider`. */
interface TasteSkillProvider {
  readonly name: string
  list(options?: SkillLookupOptions): Promise<{ readonly candidates: SkillCandidate[]; readonly complete: boolean }>
  get(candidate: SkillCandidate, options?: SkillLookupOptions): Promise<SkillDefinition | undefined>
}

interface ManifestCacheEntry {
  readonly digest: string
  readonly manifest: Manifest
}

const manifestCache = new Map<string, ManifestCacheEntry>()

const aborted = (signal: AbortSignal | undefined): boolean => signal?.aborted === true

const throwIfAborted = (...signals: Array<AbortSignal | undefined>): void => {
  for (const signal of signals) {
    if (aborted(signal)) throw signal?.reason ?? new Error('dsh-taste: aborted')
  }
}

const isSafeSegment = (value: unknown): value is string =>
  typeof value === 'string' && value !== '' && value !== '.' && value !== '..'
  && !value.includes('/') && !value.includes('\\') && !value.includes('\0')

const isSafeResourcePath = (value: unknown): value is string => {
  if (typeof value !== 'string' || value === '' || value.includes('\\') || value.includes('\0')) return false
  if (value.startsWith('/') || /^[A-Za-z]:/.test(value)) return false
  return value.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..')
}

const isManifestPathList = (value: unknown): value is readonly string[] =>
  value === undefined || (Array.isArray(value) && value.every(isSafeResourcePath))

const isOptionalCounter = (value: unknown): boolean =>
  value === undefined || (typeof value === 'number' && Number.isFinite(value) && value >= 0)

const isManifestSkill = (value: unknown): value is ManifestSkill => {
  if (typeof value !== 'object' || value === null) return false
  const entry = value as Partial<ManifestSkill>
  return isSafeSegment(entry.dir) && typeof entry.name === 'string'
    && typeof entry.description === 'string' && typeof entry.treeHash === 'string'
    && typeof entry.bodyStart === 'number' && Number.isInteger(entry.bodyStart) && entry.bodyStart >= 0
    && isOptionalCounter(entry.files) && isOptionalCounter(entry.bytes)
    && isManifestPathList(entry.references) && isManifestPathList(entry.scripts)
    && isManifestPathList(entry.subskills) && isManifestPathList(entry.tools)
}

const manifestText = async (skillsDir: string): Promise<string> => {
  const path = join(skillsDir, 'taste.manifest.json')
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? (error as Error).message
    throw new Error(`dsh-taste: skills/taste.manifest.json is missing or unreadable (${code})`)
  }
}

const parseManifest = (raw: string): Manifest => {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    throw new Error(`dsh-taste: skills/taste.manifest.json is not valid JSON: ${(error as Error).message}`)
  }
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('dsh-taste: skills/taste.manifest.json is not an object')
  }
  const manifest = parsed as Partial<Manifest>
  if (!Array.isArray(manifest.skills) || manifest.skills.length === 0) {
    throw new Error('dsh-taste: skills/taste.manifest.json has no skills array')
  }
  const skills = manifest.skills.filter(isManifestSkill)
  if (skills.length !== manifest.skills.length) {
    throw new Error('dsh-taste: skills/taste.manifest.json has a malformed skill entry')
  }
  return { ...manifest, skills } as Manifest
}

/**
 * Read and validate the generated manifest.
 */
export async function readManifest(skillsDir: string = SKILLS_DIR): Promise<Manifest> {
  return parseManifest(await manifestText(skillsDir))
}

const loadManifest = async (skillsDir: string): Promise<Manifest> => {
  const path = join(skillsDir, 'taste.manifest.json')
  const raw = await manifestText(skillsDir)
  const digest = createHash('sha256').update(raw).digest('hex')
  const cached = manifestCache.get(path)
  if (cached !== undefined && cached.digest === digest) return cached.manifest
  const manifest = parseManifest(raw)
  manifestCache.set(path, { digest, manifest })
  return manifest
}

const tryLoadManifest = async (skillsDir: string): Promise<Manifest | undefined> => {
  try {
    return await loadManifest(skillsDir)
  } catch {
    return undefined
  }
}

const primaryOf = (manifest: Manifest): ManifestSkill =>
  manifest.skills.find((skill) => skill.primary === true) ?? manifest.skills[0] as ManifestSkill

/**
 * The absolute directory of the primary vendored skill — the base every script
 * path is relative to. Falls back to the upstream directory name when the
 * manifest cannot be read, so the failure surfaces from the script spawn with a
 * path the user can act on.
 *
 * @param skillsDir - the vendor root (`skills/`)
 */
export async function skillDirectory(skillsDir: string = SKILLS_DIR): Promise<string> {
  try {
    return join(skillsDir, primaryOf(await readManifest(skillsDir)).dir)
  } catch {
    return join(skillsDir, 'taste-skill')
  }
}

/**
 * The name a skill is exposed under. The primary design skill keeps the
 * plugin's configurable alias; the copywriting skill has its own alias; any
 * future vendored skill keeps its upstream frontmatter name.
 */
export function servedName(cfg: Pick<PluginConfig, 'skillName' | 'copywritingSkillName'>, skill: ManifestSkill): string {
  if (skill.primary === true) return cfg.skillName
  if (skill.dir === 'taste-copywriting') return cfg.copywritingSkillName
  return skill.name
}

/**
 * The skill body without its frontmatter. `bodyStart` is the offset the vendor
 * pipeline recorded, so no frontmatter regex runs at request time.
 */
export function stripFrontmatter(raw: string, bodyStart: number): string {
  const offset = Number.isInteger(bodyStart) && bodyStart >= 0 ? bodyStart : 0
  return raw.slice(offset).replace(/^\r?\n/, '')
}

/**
 * Live read of `disable-model-invocation`, so a host that rewrites the field
 * takes effect without a reinstall. `undefined` means the field is absent.
 */
export function frontmatterModelInvocable(raw: string): boolean | undefined {
  const value = frontmatterBoolean(raw, 'disable-model-invocation')
  return value === undefined ? undefined : !value
}

/**
 * Live read of `user-invocable`. When absent, undefined keeps the manifest
 * default, matching the model-invocation policy.
 */
export function frontmatterUserInvocable(raw: string): boolean | undefined {
  return frontmatterBoolean(raw, 'user-invocable')
}

/** Absolute paths and service files the model may want to read or run. */
interface SkillIndex {
  readonly references: string[]
  readonly scripts: string[]
  readonly subskills: string[]
  readonly tools: string[]
}

/**
 * Absolute paths of the files the model may want to read.
 */
function skillIndex(skill: ManifestSkill, skillDir: string): SkillIndex {
  const absolute = (paths: readonly string[] | undefined): string[] =>
    (paths ?? []).map((path) => join(skillDir, ...path.split('/')).replaceAll('\\', '/'))
  return {
    references: absolute(skill.references),
    scripts: absolute(skill.scripts),
    subskills: absolute(skill.subskills),
    tools: absolute(skill.tools),
  }
}

const indexSection = (skill: ManifestSkill, skillDir: string): string => {
  const { references, scripts, subskills, tools } = skillIndex(skill, skillDir)
  const lines: string[] = ['## Files in this skill', '']
  const section = (title: string, paths: readonly string[]): void => {
    if (paths.length === 0) return
    lines.push(`${title}:`, ...paths.map((path) => `- \`${path}\``), '')
  }
  section('References', references)
  section('Subskills', subskills)
  section('Tools', tools)
  section('Scripts', scripts)
  return lines.length > 2 ? lines.join('\n') : ''
}

/**
 * Compose the served body: preamble, vendored text with the directory token
 * resolved, then the file index.
 *
 * @param raw - the on-disk SKILL.md
 * @param skill - the manifest entry
 * @param skillDir - absolute skill directory
 */
function renderSkillBody(raw: string, skill: ManifestSkill, skillDir: string): string {
  const directory = skillDir.replaceAll('\\', '/')
  const stripped = stripFrontmatter(raw, skill.bodyStart)
  const body = stripped.replaceAll('<skill>', directory)
  const index = indexSection(skill, skillDir)
  const needsPreamble = stripped.includes('<skill>') || (skill.references?.length ?? 0) > 0
  const preamble = needsPreamble
    ? [
      '> **DSH Taste adapter.** This skill runs inside DeepSeek Harness. Prefer the native `taste_*` tools',
      '> whenever the upstream workflow below or a reference file shows a raw `node ...` command:',
      '> `style.mjs` → `taste_style`; `start.mjs` (every mode) → `taste_start`; `look.mjs` → `taste_look`;',
      '> `copy-lint.mjs` → `taste_copy_lint` (or `/taste-lint`); `motion-lint.mjs` → `taste_motion_lint`;',
      '> `consistency.mjs` → `taste_consistency`; `inspect.mjs` → `taste_inspect`; `gate.mjs` → `taste_gate`',
      '> (or `/taste-gate`); `shoot.mjs` → `taste_shoot`; `rates.mjs` → `taste_rates`; `lineup.mjs` →',
      '> `taste_lineup`; `perf.mjs` → `taste_perf`. Use `taste_run` for every other script or asset helper',
      '> under the skill directory.',
      '> The native tools use DSH Taste\'s configured interpreter and browser, keep recent deals and',
      '> scratch files outside the installed package, and report findings separately from execution errors.',
      '> The raw commands are upstream fallback documentation and bypass those DSH settings.',
      '>',
      '> DSH does not run the upstream Claude Code Stop hook. Arm a build with `taste_gate` or',
      '> `/taste-gate`, then run the finish gate explicitly before claiming the page is finished.',
      '>',
      '> **Skill directory.** DSH supplies the base directory above. The placeholder token (angle brackets',
      '> around "skill") is replaced in this body and may still appear verbatim in raw files under',
      `> \`references/\`, \`subskills/\` and \`assets/\`; it means \`${directory}\`. Quote that absolute path in`,
      `> shell examples, for example \`node "${directory}/scripts/perf.mjs"\`. Forward slashes are valid on`,
      '> Windows and POSIX alike.',
      '',
    ].join('\n')
    : ''
  return [preamble, body.trimEnd(), index].filter((part) => part !== '').join('\n\n') + '\n'
}

const summaryOf = (
  skill: ManifestSkill,
  skillDir: string,
  cfg: PluginConfig,
  invocation: { readonly modelInvocable: boolean; readonly userInvocable: boolean },
): SkillSummary => ({
  name: servedName(cfg, skill),
  description: skill.description,
  ...(skill.whenToUse ? { whenToUse: skill.whenToUse } : {}),
  invocation: {
    modelInvocable: invocation.modelInvocable,
    userInvocable: invocation.userInvocable,
  },
  source: 'bundled',
  provider: PROVIDER_NAME,
  path: join(skillDir, 'SKILL.md'),
  resourceBase: { kind: 'directory', path: skillDir },
})

const readInvocation = async (
  skillDir: string,
  skill: ManifestSkill,
): Promise<{ readonly modelInvocable: boolean; readonly userInvocable: boolean }> => {
  try {
    const raw = await readFile(join(skillDir, 'SKILL.md'), 'utf8')
    return invocationOf(raw, skill)
  } catch {
    // The manifest default stands when the file cannot be read; get() reports
    // the skill as unloadable instead.
    return {
      modelInvocable: skill.modelInvocable !== false,
      userInvocable: skill.userInvocable !== false,
    }
  }
}

const invocationOf = (
  raw: string,
  skill: ManifestSkill,
): { readonly modelInvocable: boolean; readonly userInvocable: boolean } => ({
  modelInvocable: frontmatterModelInvocable(raw) ?? skill.modelInvocable !== false,
  userInvocable: frontmatterUserInvocable(raw) ?? skill.userInvocable !== false,
})

/**
 * Build the provider the registry calls.
 *
 * `list()` never throws for a broken package: a missing or malformed manifest
 * reports `complete: false` with an empty catalog, which keeps the rest of the
 * skill registry usable.
 */
export function createSkillProvider(
  cfg: PluginConfig,
  control?: ProviderControl,
  skillsDir: string = SKILLS_DIR,
): TasteSkillProvider {
  return {
    name: PROVIDER_NAME,

    async list(options: SkillLookupOptions = {}) {
      throwIfAborted(control?.signal, options.signal)
      const manifest = await tryLoadManifest(skillsDir)
      if (manifest === undefined) return { candidates: [], complete: false }
      const ordered = [...manifest.skills].sort(
        (a, b) => Number(b.primary === true) - Number(a.primary === true),
      )
      const candidates: SkillCandidate[] = []
      let secondary = 0
      for (const skill of ordered) {
        const skillDir = join(skillsDir, skill.dir)
        const invocation = await readInvocation(skillDir, skill)
        const rank = skill.primary === true ? cfg.rank : cfg.rank + (secondary += 1)
        candidates.push({
          ...summaryOf(skill, skillDir, cfg, invocation),
          rank,
          locator: { dir: skill.dir, treeHash: skill.treeHash },
        })
      }
      return { complete: true, candidates }
    },

    async get(candidate: SkillCandidate, options: SkillLookupOptions = {}) {
      throwIfAborted(control?.signal, options.signal)
      const manifest = await tryLoadManifest(skillsDir)
      if (manifest === undefined) return undefined
      const locator = candidate?.locator as { dir?: unknown; treeHash?: unknown } | undefined
      const skill = manifest.skills.find(
        (entry) => entry.dir === locator?.dir && entry.treeHash === locator.treeHash,
      )
      if (skill === undefined || candidate.name !== servedName(cfg, skill)) return undefined
      const skillDir = join(skillsDir, skill.dir)
      let raw: string
      try {
        raw = await readFile(join(skillDir, 'SKILL.md'), 'utf8')
      } catch {
        return undefined
      }
      const summary = summaryOf(
        skill,
        skillDir,
        cfg,
        invocationOf(raw, skill),
      )
      const definition: SkillDefinition = {
        ...summary,
        content: renderSkillBody(raw, skill, skillDir),
      }
      return definition
    },
  }
}
