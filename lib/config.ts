/**
 * Plugin configuration: validation with defaults, resolved once at activation.
 *
 * A bad value throws instead of being clamped. The plugin is loaded by the
 * harness at startup, so an early loud failure beats a silently different
 * timeout or rank discovered an hour later.
 */

import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'

export const DEFAULT_SKILL_NAME = 'dsh-taste'
export const DEFAULT_COPYWRITING_SKILL_NAME = 'taste-copywriting'
export const DEFAULT_RANK = 380
const DEFAULT_TIMEOUT_MS = 300000
const DEFAULT_GRACE_MS = 10000

const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const MAX_SKILL_NAME = 64

/** Validated plugin configuration used by every runtime module. */
export interface PluginConfig {
  readonly skillName: string
  readonly copywritingSkillName: string
  readonly rank: number
  readonly timeoutMs: number
  readonly graceMs: number
  readonly nodePath: string
  /** Python 3 interpreter for ui-ux-pro-max and design helpers. */
  readonly pythonPath: string
  readonly chromePath: string | undefined
  readonly listScripts: boolean
  /**
   * Writable plugin state. Upstream keeps its cross-project recent deals in a
   * `.taste-skill` folder inside the skill directory; the harness package must
   * not be modified at run time, so DSH Taste redirects that state here.
   */
  readonly stateDir: string
}

const fail = (message: string): never => {
  throw new Error(`dsh-taste: ${message}`)
}

const optionalString = (value: unknown, field: string): string | undefined => {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') fail(`${field} must be a string`)
  const trimmed = (value as string).trim()
  if (trimmed === '') fail(`${field} must be a non-empty string`)
  return trimmed
}

/**
 * Resolve a configured path the way a shell would expect it: a leading `~`
 * means the current home directory, and a relative path is anchored at the
 * harness process rather than at the child script's working directory.
 */
const expandPath = (value: string): string => {
  if (value === '~') return homedir()
  if (value.startsWith('~/') || value.startsWith('~\\')) return join(homedir(), value.slice(2))
  return isAbsolute(value) ? value : resolve(value)
}

/**
 * Interpreters can be configured as a path or as a bare executable name on
 * PATH. Only path-like values are expanded; a bare name stays a name so the
 * host resolves it through PATH.
 */
const expandProgram = (value: string): string => {
  const pathLike = value === '~' || value.startsWith('~/') || value.startsWith('~\\')
    || isAbsolute(value) || value.includes('/') || value.includes('\\') || /^[A-Za-z]:/.test(value)
  return pathLike ? expandPath(value) : value
}

const optionalPath = (value: unknown, field: string): string | undefined => {
  const text = optionalString(value, field)
  return text === undefined ? undefined : expandPath(text)
}

const optionalProgram = (value: unknown, field: string): string | undefined => {
  const text = optionalString(value, field)
  return text === undefined ? undefined : expandProgram(text)
}

const optionalInteger = (value: unknown, field: string, min: number, max: number): number | undefined => {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'number' || !Number.isInteger(value)) fail(`${field} must be an integer`)
  const integer = value as number
  if (integer < min || integer > max) fail(`${field} must be between ${min} and ${max}`)
  return integer
}

const skillName = (value: unknown, field: string, fallback: string): string => {
  const resolved: string = value === undefined || value === null
    ? fallback
    : typeof value === 'string'
      ? value
      : fail(`${field} must be a string`)
  if (!SKILL_NAME_PATTERN.test(resolved) || resolved.length > MAX_SKILL_NAME) {
    fail(`${field} must match ${SKILL_NAME_PATTERN} and be at most ${MAX_SKILL_NAME} characters`)
  }
  return resolved
}

/**
 * Resolve the plugin configuration.
 *
 * @param raw - the `config` object from the cordis patch row.
 * @param env - environment used for interpreter and state fallbacks; injected
 *   so tests do not depend on the process.
 */
export function resolveConfig(raw: unknown, env: Record<string, string | undefined> = process.env): PluginConfig {
  if (raw !== undefined && raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) {
    fail('config must be an object')
  }
  const input = (raw ?? {}) as Record<string, unknown>

  const primaryName = skillName(input.skillName, 'skillName', DEFAULT_SKILL_NAME)
  const secondaryName = skillName(
    input.copywritingSkillName,
    'copywritingSkillName',
    DEFAULT_COPYWRITING_SKILL_NAME,
  )
  if (primaryName === secondaryName) {
    fail('copywritingSkillName must differ from skillName')
  }

  let listScripts = false
  if (input.listScripts !== undefined && input.listScripts !== null) {
    if (typeof input.listScripts !== 'boolean') fail('listScripts must be a boolean')
    listScripts = input.listScripts as boolean
  }

  const configuredNode = optionalProgram(input.nodePath, 'nodePath')
  const configuredPython = optionalProgram(input.pythonPath, 'pythonPath')
  const configuredChrome = optionalPath(input.chromePath, 'chromePath')
  const envNode = optionalProgram(env?.DSH_TASTE_NODE, 'DSH_TASTE_NODE')
  const hostNode = optionalProgram(env?.DSH_NODE_EXECUTABLE, 'DSH_NODE_EXECUTABLE')
  const envPython = optionalProgram(env?.DSH_TASTE_PYTHON, 'DSH_TASTE_PYTHON')
  const hostPython = optionalProgram(env?.DSH_PYTHON_EXECUTABLE, 'DSH_PYTHON_EXECUTABLE')
  const configuredState = optionalPath(input.stateDir, 'stateDir')
  const envState = optionalPath(env?.DSH_TASTE_STATE, 'DSH_TASTE_STATE')
  const dshHome = optionalPath(env?.DSH_HOME, 'DSH_HOME') ?? join(homedir(), '.dsh')

  return {
    skillName: primaryName,
    copywritingSkillName: secondaryName,
    rank: optionalInteger(input.rank, 'rank', 1, 10000) ?? DEFAULT_RANK,
    timeoutMs: optionalInteger(input.timeoutMs, 'timeoutMs', 10000, 3600000) ?? DEFAULT_TIMEOUT_MS,
    graceMs: optionalInteger(input.graceMs, 'graceMs', 1000, 120000) ?? DEFAULT_GRACE_MS,
    nodePath: configuredNode ?? envNode ?? hostNode ?? process.execPath,
    pythonPath: configuredPython ?? envPython ?? hostPython ?? (process.platform === 'win32' ? 'python' : 'python3'),
    chromePath: configuredChrome,
    listScripts,
    stateDir: configuredState ?? envState ?? join(dshHome, 'dsh-taste'),
  }
}
