/**
 * The slash commands that bypass the model entirely.
 *
 * Upstream's workflow runs these checks over and over, and their output is
 * self-explanatory, so a user can type them and read the conclusion without
 * spending a token. Everything else stays a tool.
 *
 * `exitCode` 1 (findings) and 3 (gate SETUP) are conclusions, not failures;
 * only a usage exit, a spawn failure, a deadline or a throw is an error.
 */

import type { CommandDefinition, CommandInvocation } from '@deepseek-ai/dsh-commands'
import { errorMessage } from './errors.js'
import { SPECS } from './tool-specs.js'
import type { ToolSpec } from './tool-specs.js'

const GATE_HINT = '<page or URL> [--start <page or URL>] [--root <dir>] [--kind <kind>] [--rounds <n>] [--quick] [--done "<words>"] [--fingerprint]'
const LINT_HINT = '<file or directory…> [--kind <kind>] [--category "<what is sold>"] [--year <year>] [--json]'
const STATUS_HINT = '[--verify]'

interface CommandTool {
  readonly name: string
  execute(args: Record<string, unknown>, exec: { signal?: AbortSignal; agent?: unknown }): Promise<any>
  readonly output: {
    render(args: unknown, value: any): ReadonlyArray<unknown>
  }
}

interface CommandDeps {
  readonly tools: readonly CommandTool[]
}

interface ParsedBuild {
  readonly args?: Record<string, unknown>
  readonly error?: string
}

/**
 * Split raw command input. Only double quotes group; backslashes are literal,
 * so a Windows path survives.
 */
export function splitArgs(raw: unknown): string[] {
  const tokens: string[] = []
  let current = ''
  let quoted = false
  let started = false
  const push = (): void => {
    if (started) tokens.push(current)
    current = ''
    started = false
  }
  const text = String(raw ?? '')
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index] as string
    if (character === '"') {
      quoted = !quoted
      started = true
      continue
    }
    if (!quoted && /\s/.test(character)) {
      push()
      continue
    }
    current += character
    started = true
  }
  push()
  return tokens
}

/**
 * Read flags out of a token list. An unknown `--flag` and the value that
 * follows it are passed through untouched.
 */
export function parseFlags(
  tokens: string[],
  booleanFlags: readonly string[],
  valueFlags: readonly string[],
): { flags: Record<string, string | true>; rest: string[] } {
  const flags: Record<string, string | true> = {}
  const rest: string[] = []
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index] as string
    if (token === '--') {
      rest.push(...tokens.slice(index + 1))
      break
    }
    if (!token.startsWith('--')) {
      rest.push(token)
      continue
    }
    const equals = token.indexOf('=')
    const name = equals === -1 ? token.slice(2) : token.slice(2, equals)
    const inline = equals === -1 ? undefined : token.slice(equals + 1)
    if (booleanFlags.includes(name)) {
      if (inline !== undefined) throw new Error(`--${name} does not take a value`)
      flags[name] = true
      continue
    }
    if (valueFlags.includes(name)) {
      if (inline !== undefined) {
        flags[name] = inline
        continue
      }
      const next = tokens[index + 1]
      if (next === undefined || next.startsWith('--')) {
        throw new Error(`${token} needs a value`)
      }
      flags[name] = next
      index += 1
      continue
    }
    rest.push(token)
    const next = tokens[index + 1]
    if (next !== undefined && !next.startsWith('--')) {
      rest.push(next)
      index += 1
    }
  }
  return { flags, rest }
}

/**
 * A command result is an error only when the script could not reach a
 * conclusion.
 */
export function resultKind(
  result: { readonly ok?: boolean; readonly [key: string]: unknown } | undefined,
): 'success' | 'error' {
  return result?.ok === true ? 'success' : 'error'
}

const renderText = (tool: CommandTool, args: unknown, value: unknown): string => tool.output.render(args, value)
  .map((block) => (typeof block === 'object' && block !== null && 'text' in block
    ? String((block as { text?: unknown }).text ?? '')
    : ''))
  .join('\n')

const flagsOf = (spec: ToolSpec): { booleans: string[]; values: string[] } => {
  const booleans: string[] = []
  const values: string[] = []
  for (const field of Object.values(spec.fields)) {
    if (field.flag === undefined) continue
    const name = field.flag.slice(2)
    if (field.value === undefined) booleans.push(name)
    else values.push(name)
  }
  return { booleans, values }
}

const handlerFor = (tool: CommandTool, build: (raw: string) => ParsedBuild) =>
  async (invocation: CommandInvocation): Promise<{ kind: 'success'; text: string } | { kind: 'error'; text: string }> => {
    try {
      const { args, error } = build(String(invocation?.rawInput ?? ''))
      if (error !== undefined) return { kind: 'error', text: error }
      const value = await tool.execute(args ?? {}, { signal: invocation.signal, agent: invocation.agent })
      return { kind: resultKind(value), text: renderText(tool, args ?? {}, value) }
    } catch (error) {
      return { kind: 'error', text: errorMessage(error) }
    }
  }

/**
 * Build the command definitions.
 */
export function buildCommands({ tools }: CommandDeps): CommandDefinition[] {
  const byName = new Map(tools.map((tool) => [tool.name, tool]))
  const gate = byName.get('taste_gate')
  const lint = byName.get('taste_copy_lint')
  const status = byName.get('taste_status')
  if (gate === undefined || lint === undefined || status === undefined) {
    throw new Error('dsh-taste: the gate, lint and status tools must exist before the commands')
  }
  const gateFlags = flagsOf(SPECS.taste_gate!)
  const lintFlags = flagsOf(SPECS.taste_copy_lint!)

  return [
    {
      name: 'taste-gate',
      description: 'Arm a build or run the finish gate on a page and print its conclusion: PASS, FAIL, OPEN, SETUP, ERROR, OFF, DONE or QUICK.',
      input: { hint: GATE_HINT },
      handler: handlerFor(gate, (raw) => {
        const { flags, rest } = parseFlags(splitArgs(raw), gateFlags.booleans, gateFlags.values)
        const target = rest[0]
        // `gate.mjs --done "<words>"` closes a build, and `--start <page>`
        // arms one; both are valid calls with no positional page.
        if (target === undefined && flags.done === undefined && flags.start === undefined && flags.fingerprint === undefined) {
          return { error: `Usage: /taste-gate ${GATE_HINT}` }
        }
        return { args: { ...(target === undefined ? {} : { target }), ...flags, args: rest.slice(1) } }
      }),
    },
    {
      name: 'taste-lint',
      description: 'Static copy scan before rendering: slop words, residue, device budgets and [NEED] placeholders, with file:line.',
      input: { hint: LINT_HINT },
      handler: handlerFor(lint, (raw) => {
        const { flags, rest } = parseFlags(splitArgs(raw), lintFlags.booleans, lintFlags.values)
        if (rest.length === 0) return { error: `Usage: /taste-lint ${LINT_HINT}` }
        return { args: { targets: rest, ...flags } }
      }),
    },
    {
      name: 'taste-status',
      description: 'Report plugin version, pinned upstream commits, vendored skills and interpreter/browser availability; --verify runs offline installation checks.',
      input: { hint: STATUS_HINT },
      handler: handlerFor(status, (raw) => {
        const { flags, rest } = parseFlags(splitArgs(raw), ['verify'], [])
        if (rest.length > 0) return { error: `Usage: /taste-status ${STATUS_HINT}` }
        return { args: flags.verify === true ? { verify: true } : {} }
      }),
    },
  ]
}
