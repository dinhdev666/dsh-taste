/**
 * Serve the vendored taste-skill through the DSH skill registry.
 *
 * The vendored tree is byte-identical to upstream, so everything upstream
 * cannot say for itself is added here, at serve time:
 *   - this module replaces the literal `<skill>` token with the real directory
 *     (upstream's hosts substitute an environment variable; DSH has none);
 *   - a preamble defines that directory for the whole skill, including the
 *     `references/*.md` files the model reads straight from disk, where no
 *     substitution can happen;
 *   - a file index saves the model from guessing reference and script names.
 *
 * The Claude-Code `hooks:` block needs no handling: it lives in the frontmatter,
 * which the skill body never includes.
 */

import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const PROVIDER_NAME = 'taste-provider'
export const SKILLS_DIR = fileURLToPath(new URL('../skills/', import.meta.url))
export const MANIFEST_PATH = join(SKILLS_DIR, 'taste.manifest.json')

const TRUTHY = new Set(['true', '1', 'yes', 'on'])
const manifestCache = new Map()

const aborted = (signal) => signal?.aborted === true

const throwIfAborted = (...signals) => {
  for (const signal of signals) {
    if (aborted(signal)) throw signal.reason ?? new Error('dsh-taste: aborted')
  }
}

/**
 * Read and validate the generated manifest.
 *
 * @param {string} [skillsDir]
 * @returns {Promise<object>}
 */
export async function readManifest(skillsDir = SKILLS_DIR) {
  const path = join(skillsDir, 'taste.manifest.json')
  let raw
  try {
    raw = await readFile(path, 'utf8')
  } catch (error) {
    throw new Error(`dsh-taste: skills/taste.manifest.json is missing or unreadable (${error.code ?? error.message})`)
  }
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    throw new Error(`dsh-taste: skills/taste.manifest.json is not valid JSON: ${error.message}`)
  }
  if (!Array.isArray(parsed?.skills) || parsed.skills.length === 0) {
    throw new Error('dsh-taste: skills/taste.manifest.json has no skills array')
  }
  return parsed
}

const loadManifest = async (skillsDir) => {
  const path = join(skillsDir, 'taste.manifest.json')
  const info = await stat(path)
  const key = `${info.mtimeMs}:${info.size}`
  const cached = manifestCache.get(path)
  if (cached !== undefined && cached.key === key) return cached.manifest
  const manifest = await readManifest(skillsDir)
  manifestCache.set(path, { key, manifest })
  return manifest
}

const primaryOf = (manifest) => manifest.skills.find((skill) => skill.primary === true) ?? manifest.skills[0]

/**
 * The absolute directory of the primary vendored skill — the base every
 * script path is relative to. Falls back to the upstream directory name when
 * the manifest cannot be read, so the failure surfaces from the script spawn
 * with a path the user can act on.
 *
 * @param {string} [skillsDir] - the vendor root (`skills/`)
 * @returns {Promise<string>}
 */
export async function skillDirectory(skillsDir = SKILLS_DIR) {
  try {
    return join(skillsDir, primaryOf(await readManifest(skillsDir)).dir)
  } catch {
    return join(skillsDir, 'taste-skill')
  }
}

/**
 * The skill body without its frontmatter. `bodyStart` is the offset the vendor
 * pipeline recorded, so no frontmatter regex runs at request time.
 *
 * @param {string} raw
 * @param {number} bodyStart
 * @returns {string}
 */
export function stripFrontmatter(raw, bodyStart) {
  const offset = Number.isInteger(bodyStart) && bodyStart >= 0 ? bodyStart : 0
  return raw.slice(offset).replace(/^\r?\n/, '')
}

/**
 * Live read of `disable-model-invocation`, so a host that rewrites the field
 * takes effect without a reinstall. `undefined` means the field is absent.
 *
 * @param {string} raw
 * @returns {boolean | undefined}
 */
export function frontmatterModelInvocable(raw) {
  const match = /^disable-model-invocation:[ \t]*(\S+)[ \t]*$/m.exec(raw)
  if (match === null) return undefined
  return !TRUTHY.has(match[1].toLowerCase())
}

/**
 * Absolute paths of the files the model may want to read.
 *
 * @param {{ references?: string[], scripts?: string[] }} skill
 * @param {string} skillDir
 * @returns {{ references: string[], scripts: string[] }}
 */
export function skillIndex(skill, skillDir) {
  const absolute = (paths) => (paths ?? []).map((path) => join(skillDir, ...path.split('/')).replaceAll('\\', '/'))
  return { references: absolute(skill.references), scripts: absolute(skill.scripts) }
}

const indexSection = (skill, skillDir) => {
  const { references, scripts } = skillIndex(skill, skillDir)
  const lines = ['## Files in this skill', '']
  if (references.length > 0) {
    lines.push('References:', ...references.map((path) => `- \`${path}\``), '')
  }
  if (scripts.length > 0) {
    lines.push('Scripts:', ...scripts.map((path) => `- \`${path}\``), '')
  }
  return lines.join('\n')
}

/**
 * Compose the served body: preamble, vendored text with the directory token
 * resolved, then the file index.
 *
 * @param {string} raw - the on-disk SKILL.md
 * @param {object} skill - the manifest entry
 * @param {string} skillDir
 * @returns {string}
 */
export function renderSkillBody(raw, skill, skillDir) {
  const directory = skillDir.replaceAll('\\', '/')
  const preamble = [
    '> **Skill directory.** This skill ships inside the plugin package. The placeholder token',
    `> (angle brackets around "skill") that appears below and in every file under \`references/\` means`,
    `> \`${directory}\` — forward slashes, valid on Windows and POSIX alike. Run the scripts with that`,
    `> absolute path, for example \`node ${directory}/scripts/gate.mjs\`.`,
    '',
  ].join('\n')
  const body = stripFrontmatter(raw, skill.bodyStart).replaceAll('<skill>', directory)
  return `${preamble}\n${body.trimEnd()}\n\n${indexSection(skill, skillDir)}`
}

const summaryOf = (skill, skillDir, cfg, modelInvocable) => ({
  name: cfg.skillName,
  description: skill.description,
  ...(skill.whenToUse ? { whenToUse: skill.whenToUse } : {}),
  invocation: {
    modelInvocable,
    userInvocable: skill.userInvocable !== false,
  },
  source: 'bundled',
  provider: PROVIDER_NAME,
  path: join(skillDir, 'SKILL.md'),
  resourceBase: { kind: 'directory', path: skillDir },
})

/**
 * Build the provider the registry calls.
 *
 * `list()` never throws for a broken package: a missing or malformed manifest
 * reports `complete: false` with an empty catalog, which keeps the rest of the
 * skill registry usable.
 *
 * @param {object} cfg - resolved plugin config
 * @param {{ signal?: AbortSignal, invalidate?: () => void }} control
 * @param {string} [skillsDir]
 * @returns {{ name: string, list: Function, get: Function }}
 */
export function createSkillProvider(cfg, control, skillsDir = SKILLS_DIR) {
  return {
    name: PROVIDER_NAME,

    async list(options = {}) {
      throwIfAborted(control?.signal, options.signal)
      let manifest
      try {
        manifest = await loadManifest(skillsDir)
      } catch {
        return { candidates: [], complete: false }
      }
      const skill = primaryOf(manifest)
      const skillDir = join(skillsDir, skill.dir)
      let modelInvocable = skill.modelInvocable !== false
      try {
        const raw = await readFile(join(skillDir, 'SKILL.md'), 'utf8')
        modelInvocable = frontmatterModelInvocable(raw) ?? modelInvocable
      } catch {
        // The manifest default stands when the file cannot be read; get() will
        // report the skill as unloadable instead.
      }
      return {
        complete: true,
        candidates: [{
          ...summaryOf(skill, skillDir, cfg, modelInvocable),
          rank: cfg.rank,
          locator: { dir: skill.dir, treeHash: skill.treeHash },
        }],
      }
    },

    async get(candidate, options = {}) {
      throwIfAborted(control?.signal, options?.signal)
      if (candidate?.name !== cfg.skillName) return undefined
      let manifest
      try {
        manifest = await loadManifest(skillsDir)
      } catch {
        return undefined
      }
      const skill = primaryOf(manifest)
      if (candidate.locator?.dir !== skill.dir || candidate.locator?.treeHash !== skill.treeHash) return undefined
      const skillDir = join(skillsDir, skill.dir)
      let raw
      try {
        raw = await readFile(join(skillDir, 'SKILL.md'), 'utf8')
      } catch {
        return undefined
      }
      const modelInvocable = frontmatterModelInvocable(raw) ?? skill.modelInvocable !== false
      return {
        ...summaryOf(skill, skillDir, cfg, modelInvocable),
        content: renderSkillBody(raw, skill, skillDir),
      }
    },
  }
}
