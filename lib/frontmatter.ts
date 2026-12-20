const TRUTHY_FLAGS = new Set(['true', '1', 'yes', 'on'])
const FALSEY_FLAGS = new Set(['false', '0', 'no', 'off'])

/**
 * Interpret a frontmatter boolean scalar. Upstream accepts the YAML-style
 * truthy spellings `true`, `1`, `yes` and `on`, case-insensitively.
 */
const unquote = (value: string): string => {
  const trimmed = value.trim()
  if (trimmed.length >= 2 && ((trimmed.startsWith('"') && trimmed.endsWith('"'))
    || (trimmed.startsWith("'") && trimmed.endsWith("'")))) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

export const isTruthyFlag = (value: string): boolean => TRUTHY_FLAGS.has(unquote(value).toLowerCase())

/**
 * Read a boolean scalar from the YAML frontmatter block only. A line in the
 * body that looks like frontmatter (for example a fenced example) is ignored.
 * Both YAML boolean spellings and their quoted forms are accepted; an absent
 * or unrecognized value returns undefined so the caller can keep its default.
 */
export function frontmatterBoolean(raw: string, key: string): boolean | undefined {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw)
  if (match === null) return undefined
  const lines = (match[1] as string).split(/\r?\n/)
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const line = new RegExp(`^${escaped}:[ \\t]*(.*?)[ \\t]*$`).exec(lines.find((entry) => entry.startsWith(`${key}:`)) ?? '')
  if (line === null) return undefined
  const value = unquote(line[1] as string).toLowerCase()
  if (TRUTHY_FLAGS.has(value)) return true
  if (FALSEY_FLAGS.has(value)) return false
  return undefined
}
