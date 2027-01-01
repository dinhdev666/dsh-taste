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

const isSafeExtraPath = (value: unknown): value is string =>
  typeof value === 'string'
  && value.split('/').every(isSafeSegment)
  && (value === 'tools' || value.startsWith('tools/')
    || value === 'examples' || value.startsWith('examples/'))

const isManifestExtra = (value: unknown): boolean => {
  if (typeof value !== 'object' || value === null) return false
  const entry = value as Record<string, unknown>
  return isSafeExtraPath(entry.to)
    && (entry.from === undefined || typeof entry.from === 'string')
    && (entry.source === undefined || typeof entry.source === 'string')
    && isOptionalCounter(entry.files) && isOptionalCounter(entry.bytes)
    && (entry.treeHash === undefined || typeof entry.treeHash === 'string')
}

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
  if (manifest.extras !== undefined) {
    if (!Array.isArray(manifest.extras)) {
      throw new Error('dsh-taste: skills/taste.manifest.json extras is not an array')
    }
    if (!manifest.extras.every(isManifestExtra)) {
      throw new Error('dsh-taste: skills/taste.manifest.json has a malformed extra entry')
    }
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

/** The one design skill that keeps the configurable `dsh-taste` alias. */
const isTastePrimary = (skill: ManifestSkill): boolean =>
  skill.dir === 'taste-skill' || (skill.source === undefined && skill.primary === true)

const primaryOf = (manifest: Manifest): ManifestSkill =>
  manifest.skills.find(isTastePrimary)
  ?? manifest.skills.find((skill) => skill.primary === true)
  ?? manifest.skills[0] as ManifestSkill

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
    return join(skillsDir, primaryOf(await loadManifest(skillsDir)).dir)
  } catch {
    return join(skillsDir, 'taste-skill')
  }
}

/**
 * Resolve one vendored skill directory by its manifest dir name. Used by the
 * runner when a tool or `taste_run` targets a non-primary skill.
 */
export async function skillDirectoryByName(name: string, skillsDir: string = SKILLS_DIR): Promise<string> {
  if (!isSafeSegment(name)) throw new Error(`dsh-taste: invalid skill directory: ${String(name)}`)
  const manifest = await loadManifest(skillsDir)
  const skill = manifest.skills.find((entry) => entry.dir === name)
  if (skill === undefined) throw new Error(`dsh-taste: unknown skill directory: ${name}`)
  return join(skillsDir, skill.dir)
}

/**
 * The name a skill is exposed under. The primary design skill keeps the
 * plugin's configurable alias; the copywriting skill has its own alias; any
 * future vendored skill keeps its upstream frontmatter name.
 */
export function servedName(cfg: Pick<PluginConfig, 'skillName' | 'copywritingSkillName'>, skill: ManifestSkill): string {
  if (isTastePrimary(skill)) return cfg.skillName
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
  const source = skill.source ?? 'taste-skill'
  const body = (source === 'taste-skill' ? stripped.replaceAll('<skill>', directory) : stripped)
    .replaceAll('<skill-dir>', directory)
  const index = indexSection(skill, skillDir)
  const needsPreamble = source !== 'taste-skill'
    || stripped.includes('<skill>') || (skill.references?.length ?? 0) > 0
  const uiuxPreamble = [
    '> **DSH Taste adapter (ui-ux-pro-max).** This skill runs inside DeepSeek Harness. Prefer the native',
    '> `taste_uiux_search` tool for every `scripts/search.py` query below: pass the query as `query` and',
    '> map the upstream flags to the matching tool fields (`domain`, `stack`, `designSystem`, `projectName`,',
    '> `persist`, `outputDir`, `page`, `tokens`, `format`, `variance`, `motion`, `density`, `preview`). It runs',
    '> with the plugin\'s configured Python interpreter and keeps the session working directory as the',
    `> project root. Use \`taste_run\` with \`skill: "${skill.dir}"\` (or the helper\'s own skill directory) for`,
    '> other Python/Node helpers; a sibling helper such as `../design-system/scripts/search-slides.py` runs',
    '> through `taste_run` with `skill: "design-system"` and its sibling-relative path.',
    '>',
    '> Ask the user through DSH\'s `ask_user_question` tool. Upstream slash examples map to DSH skill',
    '> commands (`/brand`, `/slides`, `/design`, and so on). Image-generation helpers require optional',
    '> Python packages and API keys in the environment or `~/.dsh/.env`; do not install packages or call',
    '> paid APIs without the user\'s permission. Raw commands remain fallback documentation.',
    '>',
    `> **Skill directory.** \`${directory}\`. In raw files under \`references/\`, \`scripts/\`, \`data/\` and`,
    `> \`assets/\`, the skill-directory placeholder token (angle brackets around "skill-dir") means`,
    `> \`${directory}\`. Sibling paths such as`,
    `> \`../<sibling-skill>/scripts/...\` resolve beside it under the package\'s \`skills/\` directory.`,
    '> Forward slashes are valid on Windows and POSIX alike.',
    '',
  ].join('\n')
  const unslopPreamble = [
    '> **DSH Taste adapter (unslop).** This skill runs inside DeepSeek Harness. Prefer the native',
    '> `taste_unslop_snapshot` tool (`url`, `out`, optional `label`, `dark`/`light`, `width`, `height`) over',
    '> raw `snapshot.mjs` commands, and `taste_unslop_story` (`input`, optional `out`, `wide`, `play`) over raw',
    '> `story.mjs` commands. Any other helper under this skill runs through `taste_run` with',
    '> `skill: "unslop"`. The native tools use the plugin\'s configured interpreter and browser and keep the',
    '> session working directory as the project root.',
    '>',
    '> Ask the user through DSH\'s `ask_user_question` tool. Generate images only with an image tool the',
    '> user has connected (for example an MCP image server) and ask before any paid generation. Snapshot',
    '> rendering needs Playwright in the target project; story videos also need ffmpeg on PATH. When either',
    '> is missing, report the prerequisite and install command instead of installing software yourself.',
    '>',
    `> **Skill directory.** \`${directory}\`. The skill-directory placeholder token (angle brackets around`,
    `> "skill-dir") and the legacy single-word token in upstream examples both mean \`${directory}\`.`,
    '> Forward slashes are valid on Windows and POSIX alike.',
    '',
  ].join('\n')
  const preamble = needsPreamble
    ? source === 'ui-ux-pro-max-skill' ? uiuxPreamble
    : source === 'unslop' ? unslopPreamble
    : [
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
      const groupOf = (skill: ManifestSkill): number =>
        isTastePrimary(skill) ? 0 : skill.dir === 'taste-copywriting' ? 1 : 2
      const ordered = [...manifest.skills].sort((a, b) =>
        groupOf(a) - groupOf(b) || (a.dir < b.dir ? -1 : a.dir > b.dir ? 1 : 0))
      const invocations = await Promise.all(ordered.map((skill) =>
        readInvocation(join(skillsDir, skill.dir), skill)))
      let secondary = 0
      const candidates: SkillCandidate[] = ordered.map((skill, index) => {
        const skillDir = join(skillsDir, skill.dir)
        const rank = isTastePrimary(skill) ? cfg.rank : cfg.rank + (secondary += 1)
        return {
          ...summaryOf(skill, skillDir, cfg, invocations[index]!),
          rank,
          locator: { dir: skill.dir, treeHash: skill.treeHash },
        }
      })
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
