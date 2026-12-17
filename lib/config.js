/**
 * Plugin configuration: validation with defaults, resolved once at activation.
 *
 * A bad value throws instead of being clamped. The plugin is loaded by the
 * harness at startup, so an early loud failure beats a silently different
 * timeout or rank discovered an hour later.
 */

export const DEFAULT_SKILL_NAME = 'dsh-taste'
export const DEFAULT_RANK = 380
export const DEFAULT_TIMEOUT_MS = 300000
export const DEFAULT_GRACE_MS = 10000

const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const MAX_SKILL_NAME = 64

const fail = (message) => {
  throw new Error(`dsh-taste: ${message}`)
}

const optionalString = (value, field) => {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') fail(`${field} must be a string`)
  const trimmed = value.trim()
  if (trimmed === '') fail(`${field} must be a non-empty string`)
  return trimmed
}

const optionalInteger = (value, field, min, max) => {
  if (value === undefined || value === null) return undefined
  if (!Number.isInteger(value)) fail(`${field} must be an integer`)
  if (value < min || value > max) fail(`${field} must be between ${min} and ${max}`)
  return value
}

/**
 * Resolve the plugin configuration.
 *
 * @param {unknown} raw - the `config` object from the cordis patch row.
 * @param {Record<string, string | undefined>} [env] - environment used for the
 *   interpreter fallbacks; injected so tests do not depend on the process.
 * @returns {{
 *   skillName: string, rank: number, timeoutMs: number, graceMs: number,
 *   nodePath: string, chromePath: string | undefined, listScripts: boolean,
 * }}
 */
export function resolveConfig(raw, env = process.env) {
  if (raw !== undefined && raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) {
    fail('config must be an object')
  }
  const input = raw ?? {}

  const skillName = input.skillName ?? DEFAULT_SKILL_NAME
  if (typeof skillName !== 'string') fail('skillName must be a string')
  if (!SKILL_NAME_PATTERN.test(skillName) || skillName.length > MAX_SKILL_NAME) {
    fail(`skillName must match ${SKILL_NAME_PATTERN} and be at most ${MAX_SKILL_NAME} characters`)
  }

  let listScripts = false
  if (input.listScripts !== undefined && input.listScripts !== null) {
    if (typeof input.listScripts !== 'boolean') fail('listScripts must be a boolean')
    listScripts = input.listScripts
  }

  const configuredNode = optionalString(input.nodePath, 'nodePath')
  const configuredChrome = optionalString(input.chromePath, 'chromePath')
  const envNode = optionalString(env?.DSH_TASTE_NODE, 'DSH_TASTE_NODE')
  const hostNode = optionalString(env?.DSH_NODE_EXECUTABLE, 'DSH_NODE_EXECUTABLE')

  return {
    skillName,
    rank: optionalInteger(input.rank, 'rank', 1, 10000) ?? DEFAULT_RANK,
    timeoutMs: optionalInteger(input.timeoutMs, 'timeoutMs', 10000, 3600000) ?? DEFAULT_TIMEOUT_MS,
    graceMs: optionalInteger(input.graceMs, 'graceMs', 1000, 120000) ?? DEFAULT_GRACE_MS,
    nodePath: configuredNode ?? envNode ?? hostNode ?? process.execPath,
    chromePath: configuredChrome,
    listScripts,
  }
}
