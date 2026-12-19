const TRUTHY_FLAGS = new Set(['true', '1', 'yes', 'on'])

/**
 * Interpret a frontmatter boolean scalar. Upstream accepts the YAML-style
 * truthy spellings `true`, `1`, `yes` and `on`, case-insensitively.
 */
export const isTruthyFlag = (value: string): boolean => TRUTHY_FLAGS.has(value.toLowerCase())
