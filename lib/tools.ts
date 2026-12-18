/**
 * The agent-facing tools.
 *
 * Upstream 2.6 ships more than sixty top-level scripts with mode-style CLIs;
 * typing all of them would rot on every release. The hot path of the design
 * workflow is typed here — including the new `style.mjs` direction dealer,
 * `start.mjs plan` deals and `look.mjs` browser review — and `taste_run` is the
 * validated escape hatch for every other script, tool and asset helper.
 *
 * Every tool is serialized (`isConcurrencySafe: false`): the browser scripts
 * allocate localhost ports and write state into `.taste-skill/`.
 */

import { readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { SKILLS_DIR, resolveScriptPath } from './exec.js'
import type { Runner, RunResult } from './exec.js'
import { readManifest, servedName, skillDirectory } from './provider.js'
import type { Manifest } from './provider.js'
import type { PluginConfig } from './config.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

export const TOOL_NAMES = [
  'taste_status',
  'taste_start',
  'taste_style',
  'taste_copy_lint',
  'taste_consistency',
  'taste_gate',
  'taste_shoot',
  'taste_look',
  'taste_run',
] as const

export type ToolName = typeof TOOL_NAMES[number]

export interface TextBlock {
  readonly type: 'text'
  readonly text: string
}

export type ToolArgs = Record<string, any>

export interface ToolExecContext {
  readonly signal?: AbortSignal
  readonly agent?: {
    readonly session?: {
      readonly header?: { readonly cwd?: string }
    }
  }
}

export interface ToolDeps {
  readonly defineTool: DefineTool
  readonly skillDir?: string
  readonly resolveCwd?: (exec: ToolExecContext | undefined) => Promise<string> | string
}

/** Loose adapter type for `defineTool`; static specs are validated by DSH. */
export interface ToolOptions {
  readonly name: string
  readonly description: string
  readonly parameters: Record<string, unknown>
  readonly output: {
    readonly schema: Record<string, unknown>
    readonly render: (args: unknown, value: any) => TextBlock[]
  }
  readonly isConcurrencySafe: () => boolean
  readonly timeoutMs: number
  readonly execute: (args: any, exec: any) => Promise<any>
}

export type DefineTool = (options: ToolOptions) => ToolDefinition

const OUTPUT_SCHEMA = { type: 'object', additionalProperties: true }

/** States whose exit code is a conclusion about the page, not a failure. */
const FINDINGS_STATES = new Set(['FINDINGS', 'FAIL', 'OPEN', 'SETUP'])

type FieldSpec = {
  readonly type: 'string' | 'number' | 'boolean' | 'array'
  readonly items?: { readonly type: 'string' }
  readonly enum?: readonly string[]
  readonly required?: true
  readonly description?: string
  readonly flag?: string
  readonly value?: 'string' | 'number'
  readonly repeat?: true
}

interface ToolSpec {
  readonly script: string
  readonly timeoutMs: number
  readonly description: string
  readonly positional?: readonly string[]
  readonly fields: Record<string, FieldSpec>
}

interface FlagSpec {
  readonly flag: string
  readonly value?: 'string' | 'number'
  readonly repeat?: true
}

/**
 * Turn present parameters into argv fragments, in the caller's key order.
 * Booleans emit their flag only when true; scalar values emit `--flag value`;
 * repeatable fields emit one `--flag value` pair per array entry.
 */
export function flagify(params: ToolArgs, spec: Record<string, FlagSpec>): string[] {
  const argv: string[] = []
  for (const [key, value] of Object.entries(params ?? {})) {
    const entry = spec[key]
    if (entry === undefined || value === undefined || value === null) continue
    if (entry.value === undefined) {
      if (value === true) argv.push(entry.flag)
      continue
    }
    if (entry.repeat === true) {
      for (const item of Array.isArray(value) ? value : [value]) argv.push(entry.flag, String(item))
      continue
    }
    argv.push(entry.flag, String(value))
  }
  return argv
}

/**
 * The directory a script runs in. The harness owns the session's directory
 * (`ctx.workingDirectory`), which is not the same thing as the session
 * header's original project cwd — entering a worktree moves the former only.
 */
const cwdOf = async (deps: ToolDeps, exec: ToolExecContext | undefined): Promise<string> => {
  if (typeof deps.resolveCwd === 'function') return await deps.resolveCwd(exec)
  return exec?.agent?.session?.header?.cwd ?? process.cwd()
}

const commandLine = (value: RunResult) => {
  const args = value.argv ?? []
  return `node ${args.map((arg) => (arg.includes(' ') ? `"${arg}"` : arg)).join(' ')}`
}

const exitLine = (value: RunResult) => {
  const parts: string[] = []
  if (value.state === 'ABORTED') parts.push('[aborted]')
  else if (typeof value.exitCode === 'number') parts.push(`[exit code: ${value.exitCode}]`)
  else if (value.timedOut === true) parts.push('[timed out]')
  else if (value.spawnFailed === true) parts.push('[the script could not be run]')
  if (FINDINGS_STATES.has(value.state)) {
    parts.push(`Exit code ${value.exitCode} means findings or an open gate, not an execution failure.`)
  }
  return parts.join(' ')
}

const report = (name: string, value: RunResult): TextBlock[] => {
  const lines = [`DSH Taste ${name} — ${value.state}`]
  if (value.stdout) lines.push('', value.stdout.trimEnd())
  if (value.stderr) lines.push('', '[stderr]', value.stderr.trimEnd())
  if (value.truncated === true) {
    lines.push('', `[output truncated; the full stream is at ${value.spillPath ?? 'the provider spill file'}]`)
  }
  lines.push('', commandLine(value), exitLine(value))
  return [{ type: 'text', text: lines.join('\n') }]
}

const spawnFailure = (script: string, message: string): RunResult => ({
  ok: false,
  state: 'SPAWN_FAILED',
  script,
  argv: [script],
  exitCode: null,
  signal: null,
  timedOut: false,
  spawnFailed: true,
  stdout: '',
  stderr: message,
  truncated: false,
  spillPath: undefined,
  durationMs: 0,
})

/**
 * Declarative specs: `fields` doubles as the parameter schema and as the flag
 * map. A field with a `flag` becomes a flag; a field named in `positional`
 * becomes a leading positional argument.
 */
const SPECS: Readonly<Record<string, ToolSpec>> = {
  taste_start: {
    script: 'scripts/start.mjs',
    timeoutMs: 120000,
    description: 'Deal a palette and type pairing, print a brand :root, list type pairings, swap a dealt palette, or deal the page plan (mode plan) for upstream taste-skill 2.6.',
    positional: ['mode'],
    fields: {
      mode: {
        type: 'string',
        enum: ['deal', 'plan', 'swap-palette', 'css', 'brand', 'types'],
        required: true,
        description: 'start.mjs subcommand: deal, plan, swap-palette, css, brand or types.',
      },
      page: { type: 'string', flag: '--page', value: 'string', description: 'Page kind: tech, software, gaming, product, service or place.' },
      trade: { type: 'string', flag: '--trade', value: 'string', description: 'What the business sells or makes; a trade name or a brief word.' },
      brief: { type: 'string', flag: '--brief', value: 'string', description: 'Client facts for plan; public English or German facts only.' },
      palette: { type: 'string', flag: '--palette', value: 'string', description: 'Palette id from library/palettes.json.' },
      type: { type: 'string', flag: '--type', value: 'string', description: 'Type pairing id for css, or page type for plan.' },
      bg: { type: 'string', flag: '--bg', value: 'string' },
      ink: { type: 'string', flag: '--ink', value: 'string' },
      accent: { type: 'string', flag: '--accent', value: 'string' },
      surface: { type: 'string', flag: '--surface', value: 'string' },
      muted: { type: 'string', flag: '--muted', value: 'string' },
      radius: { type: 'string', flag: '--radius', value: 'string', description: 'sharp, soft or round.' },
      why: { type: 'string', flag: '--why', value: 'string', description: 'Reason recorded with swap-palette.' },
      mono: { type: 'boolean', flag: '--mono' },
      dark: { type: 'boolean', flag: '--dark' },
      light: { type: 'boolean', flag: '--light' },
      axis: { type: 'boolean', flag: '--axis' },
      character: { type: 'boolean', flag: '--character' },
      serif: { type: 'boolean', flag: '--serif' },
      typesOnly: { type: 'boolean', flag: '--types-only' },
      noRecent: { type: 'boolean', flag: '--no-recent' },
      force: { type: 'boolean', flag: '--force' },
      history: { type: 'string', flag: '--history', value: 'string' },
      recent: { type: 'string', flag: '--recent', value: 'string' },
      sections: { type: 'number', flag: '--sections', value: 'number', description: 'Plan section count, including the hero and close.' },
      sectionPlan: { type: 'string', flag: '--section-plan', value: 'string', description: 'File naming each section of a plan.' },
      motion: { type: 'string', flag: '--motion', value: 'string', description: 'For plan: ask or a dealt motion choice.' },
      effect: { type: 'string', flag: '--effect', value: 'string', description: 'For plan: ask or a dealt effect choice.' },
      street: { type: 'string', flag: '--street', value: 'string' },
      long: { type: 'boolean', flag: '--long' },
      has: { type: 'string', flag: '--has', value: 'string', description: 'Comma list of supplied material: photo, ui, film, object, setting, logo, art.' },
      carry: { type: 'string', flag: '--carry', value: 'string', description: 'Comma list of what the copy notes hold: words, list, photos, steps, figures.' },
      action: { type: 'string', flag: '--action', value: 'string', description: 'booking, order, trial, visit, contact or link.' },
      booking: { type: 'string', flag: '--booking', value: 'string', description: 'stay, table or class.' },
      lastSection: { type: 'string', flag: '--last-section', value: 'string', description: 'For example form.' },
      tone: { type: 'string', flag: '--tone', value: 'string', description: 'warm, editorial, product, tech or playful.' },
      temper: { type: 'string', flag: '--temper', value: 'string', description: 'quiet, lively or loud.' },
      story: { type: 'string', flag: '--story', value: 'string' },
      hero: { type: 'string', flag: '--hero', value: 'string' },
      architecture: { type: 'string', flag: '--architecture', value: 'string' },
      redeal: { type: 'boolean', flag: '--redeal' },
      verbose: { type: 'boolean', flag: '--verbose' },
      args: { type: 'array', items: { type: 'string' }, description: 'Extra arguments, appended verbatim.' },
    },
  },
  taste_style: {
    script: 'scripts/style.mjs',
    timeoutMs: 300000,
    description: 'Deal distinct opening directions for a site, product, portfolio, place, software or dashboard brief with style.mjs. Returns about five fits; add --from, --start and --type to render editable HTML/CSS.',
    positional: ['kind', 'brief'],
    fields: {
      kind: {
        type: 'string',
        enum: ['site', 'product', 'portfolio', 'place', 'software', 'dashboard'],
        required: true,
        description: 'What to design: site, product, portfolio, place, software (marketing) or dashboard (tool).',
      },
      brief: { type: 'string', required: true, description: 'Public English or German facts: trade, distinctive facts and desired action. No private text or shell syntax.' },
      media: { type: 'string', enum: ['photo', 'work', 'film', 'ui', 'model', 'data', 'type'], flag: '--media', value: 'string', description: 'Supplied material kind.' },
      single: { type: 'boolean', flag: '--single', description: 'The brief has one subject.' },
      pool: { type: 'number', flag: '--pool', value: 'number', description: 'Show 2-100 eligible choices in brief order.' },
      invent: { type: 'boolean', flag: '--invent', description: 'Allow invention only for an open product, neutral software demo or requested graphic study.' },
      all: { type: 'boolean', flag: '--all', description: 'List all eligible styles.' },
      count: { type: 'number', flag: '--count', value: 'number', description: 'Number of alternatives, 1-8.' },
      at: { type: 'string', flag: '--at', value: 'string', description: 'Pin a full scene position, for example low-left.' },
      json: { type: 'boolean', flag: '--json' },
      from: { type: 'string', flag: '--from', value: 'string', description: 'Comma-separated style ids to repeat.' },
      start: { type: 'boolean', flag: '--start', description: 'Write opening.html and opening.css under .taste-skill/start/<id>/.' },
      story: { type: 'boolean', flag: '--story', description: 'Also deal a page story under .taste-skill/story/<id>/.' },
      gsap: { type: 'boolean', flag: '--gsap', description: 'Use existing GSAP globals in the story.' },
      type: { type: 'boolean', flag: '--type', description: 'With --start, include the chosen local Latin font and its license.' },
      display: { type: 'string', enum: ['same', 'wide', 'condensed', 'stacked', 'poster', 'rounded', 'contrast', 'geometric', 'serif'], flag: '--display', value: 'string', description: 'Display treatment for public pages.' },
      title: { type: 'string', flag: '--title', value: 'string', description: 'Heading to fit at 15 widths with --start, --type and Chrome/Edge.' },
      words: { type: 'string', flag: '--words', value: 'string', description: 'JSON labels file replacing --title.' },
      image: { type: 'array', items: { type: 'string' }, flag: '--image', value: 'string', repeat: true, description: 'Local still for photo or work; repeat up to 24 times.' },
      sheet: { type: 'boolean', flag: '--sheet', description: 'Compare fitted openings on one contact sheet.' },
      embed: { type: 'boolean', flag: '--embed', description: 'Embed up to four photos in a private proof.' },
      light: { type: 'string', flag: '--light', value: 'string', description: 'Comma-separated RRGGBB gradient or colored sheets for abstract openings without media.' },
      seed: { type: 'number', flag: '--seed', value: 'number', description: 'Seed 0-4294967295 to replay a draw.' },
      fresh: { type: 'boolean', flag: '--fresh', description: 'Skip recent style history.' },
      args: { type: 'array', items: { type: 'string' }, description: 'Extra arguments, appended verbatim.' },
    },
  },
  taste_copy_lint: {
    script: 'scripts/copy-lint.mjs',
    timeoutMs: 180000,
    description: 'Static copy linter: slop words, residue, device budgets, [NEED] placeholders and markdown leaks, with file:line.',
    positional: ['targets'],
    fields: {
      targets: { type: 'array', items: { type: 'string' }, required: true, description: 'Pages, folders, .md or .txt files to scan.' },
      kind: { type: 'string', flag: '--kind', value: 'string', description: 'Page kind: tech, software, gaming, product, place or service.' },
      category: { type: 'string', flag: '--category', value: 'string', description: 'What is sold, for the headline-by-category check.' },
      year: { type: 'string', flag: '--year', value: 'string' },
      json: { type: 'boolean', flag: '--json' },
      args: { type: 'array', items: { type: 'string' }, description: 'Extra arguments, appended verbatim.' },
    },
  },
  taste_consistency: {
    script: 'scripts/consistency.mjs',
    timeoutMs: 600000,
    description: 'The real-browser gate: walks every screen at each width in headless Chrome and reports FAIL/WARN layout, text, nav, button, motion, visual, copy and wiring findings.',
    positional: ['target'],
    fields: {
      target: { type: 'string', required: true, description: 'Page path or local URL to open.' },
      widths: { type: 'string', flag: '--widths', value: 'string', description: 'Comma-separated widths; default 1440,1024,820,768,390.' },
      rhythmWidths: { type: 'string', flag: '--rhythm-widths', value: 'string' },
      profile: { type: 'string', flag: '--profile', value: 'string', description: 'Chrome profile directory in the OS temp folder or project .taste-skill; upstream chooses one by default.' },
      page: { type: 'string', flag: '--page', value: 'string', description: 'Page kind: tech, gaming, software, product, place or service.' },
      type: { type: 'string', flag: '--type', value: 'string', description: 'Alias of --page for the page kind.' },
      category: { type: 'string', flag: '--category', value: 'string' },
      audience: { type: 'string', flag: '--audience', value: 'string' },
      place: { type: 'string', flag: '--place', value: 'string' },
      products: { type: 'string', flag: '--products', value: 'string' },
      primary: { type: 'string', flag: '--primary', value: 'string', description: 'The main action wording.' },
      knownBrand: { type: 'boolean', flag: '--known-brand' },
      techSubject: { type: 'boolean', flag: '--tech-subject', description: 'Treat a product page as technical.' },
      addressAllow: { type: 'string', flag: '--address-allow', value: 'string', description: 'Pipe-separated permitted address, phone or contact text.' },
      deadline: { type: 'number', flag: '--deadline', value: 'number', description: 'Whole check deadline in seconds.' },
      quick: { type: 'boolean', flag: '--quick' },
      stops: { type: 'boolean', flag: '--stops' },
      out: { type: 'string', flag: '--out', value: 'string' },
      root: { type: 'string', flag: '--root', value: 'string' },
      port: { type: 'number', flag: '--port', value: 'number' },
      json: { type: 'boolean', flag: '--json' },
      noSweep: { type: 'boolean', flag: '--no-sweep' },
      noSlow: { type: 'boolean', flag: '--no-slow' },
      noReduced: { type: 'boolean', flag: '--no-reduced' },
      noHidden: { type: 'boolean', flag: '--no-hidden' },
      noGl: { type: 'boolean', flag: '--no-gl-fallback' },
      noVisuals: { type: 'boolean', flag: '--no-visuals' },
      noAddress: { type: 'boolean', flag: '--no-address' },
      noRhythm: { type: 'boolean', flag: '--no-rhythm' },
      noRhythmExpand: { type: 'boolean', flag: '--no-rhythm-expand' },
      noMotionHooks: { type: 'boolean', flag: '--no-motion-hooks' },
      noTiles: { type: 'boolean', flag: '--no-tiles' },
      args: { type: 'array', items: { type: 'string' }, description: 'Extra arguments, appended verbatim.' },
    },
  },
  taste_gate: {
    script: 'scripts/gate.mjs',
    timeoutMs: 600000,
    description: 'The finish gate: with start it arms a build; with a target it runs the consistency, layout and copy checks and prints GATE: PASS, OPEN, SETUP, ERROR, OFF or DONE. Use done only when the user says the page is finished.',
    positional: ['target'],
    fields: {
      target: { type: 'string', description: 'Page, URL or build root to check; omit when only done is sent.' },
      start: { type: 'string', flag: '--start', value: 'string', description: 'Arm or retarget the build at this page or local URL, then finish with a plain gate run.' },
      root: { type: 'string', flag: '--root', value: 'string' },
      kind: { type: 'string', flag: '--kind', value: 'string' },
      category: { type: 'string', flag: '--category', value: 'string' },
      primary: { type: 'string', flag: '--primary', value: 'string' },
      rounds: { type: 'number', flag: '--rounds', value: 'number', description: 'Gate rounds for a new build, default 3.' },
      new: { type: 'boolean', flag: '--new', description: 'Start a new build even when one is open.' },
      done: { type: 'string', flag: '--done', value: 'string', description: 'The user\'s own words for the finished page, at least 12 characters.' },
      quick: { type: 'boolean', flag: '--quick' },
      profile: { type: 'string', flag: '--profile', value: 'string' },
      json: { type: 'boolean', flag: '--json' },
      args: { type: 'array', items: { type: 'string' }, description: 'Extra arguments, appended verbatim.' },
    },
  },
  taste_shoot: {
    script: 'scripts/shoot.mjs',
    timeoutMs: 300000,
    description: 'Screenshot a page full-length and capture per-section tiles through headless Chrome.',
    fields: {
      url: { type: 'string', required: true, flag: '--url', value: 'string', description: 'Page path or local URL to shoot.' },
      out: { type: 'string', required: true, flag: '--out', value: 'string', description: 'Output PNG path.' },
      width: { type: 'number', flag: '--w', value: 'number', description: 'Viewport width, default 1440.' },
      height: { type: 'number', flag: '--h', value: 'number', description: 'Viewport height.' },
      profile: { type: 'string', flag: '--profile', value: 'string' },
      dark: { type: 'boolean', flag: '--dark' },
      reduced: { type: 'boolean', flag: '--reduced' },
      wait: { type: 'number', flag: '--wait', value: 'number' },
      port: { type: 'number', flag: '--port', value: 'number' },
      root: { type: 'string', flag: '--root', value: 'string' },
      tiles: { type: 'string', flag: '--tiles', value: 'string', description: 'Directory for section tile JPGs; default tiles/ beside --out.' },
      noTiles: { type: 'boolean', flag: '--no-tiles' },
      args: { type: 'array', items: { type: 'string' }, description: 'Extra arguments, appended verbatim.' },
    },
  },
  taste_look: {
    script: 'scripts/look.mjs',
    timeoutMs: 420000,
    description: 'Review a trusted local build in headless Chrome at desktop, tablet and phone widths with look.mjs. Writes screenshots and report.json under .taste-skill/look/ and reports layout breakage; exit 1 is a finding, not a tool crash.',
    positional: ['target'],
    fields: {
      target: { type: 'string', required: true, description: 'Built HTML file or local loopback URL.' },
      kind: { type: 'string', enum: ['product', 'software', 'portfolio', 'place', 'site', 'dashboard'], flag: '--kind', value: 'string', description: 'Page kind, default site.' },
      full: { type: 'boolean', flag: '--full', description: 'Add strip, section checks and page.jpg.' },
      quick: { type: 'boolean', flag: '--quick', description: 'Only 1440 and 390 views.' },
      edges: { type: 'boolean', flag: '--edges', description: 'Check CSS breakpoints.' },
      strip: { type: 'boolean', flag: '--strip', description: 'Take scroll stills.' },
      at: { type: 'string', flag: '--at', value: 'string', description: 'One size, a preset width or WIDTHxHEIGHT.' },
      name: { type: 'string', flag: '--name', value: 'string', description: 'Folder name under .taste-skill/look/.' },
      root: { type: 'string', flag: '--root', value: 'string', description: 'Folder to serve instead of the page folder.' },
      wait: { type: 'number', flag: '--wait', value: 'number', description: 'Extra wait per view in milliseconds, 0-5000.' },
      against: { type: 'string', flag: '--against', value: 'string', description: 'Earlier report.json to compare layouts.' },
      cover: { type: 'string', flag: '--cover', value: 'string', description: 'With assets: image number and left,top,right,bottom crop percentages.' },
      motion: { type: 'string', flag: '--motion', value: 'string', description: 'Scroll range start:end up to three screens, or task for one task flow.' },
      task: { type: 'array', items: { type: 'string' }, flag: '--task', value: 'string', repeat: true, description: 'JSON steps file for a keyboard, pointer or scroll task flow; repeat up to three times.' },
      assets: { type: 'string', flag: '--assets', value: 'string', description: 'Folder of local media to inspect; optional name and cover only.' },
      json: { type: 'boolean', flag: '--json' },
      args: { type: 'array', items: { type: 'string' }, description: 'Extra arguments, appended verbatim.' },
    },
  },
}

const parametersOf = (spec: ToolSpec): Record<string, Record<string, unknown>> => {
  const parameters: Record<string, Record<string, unknown>> = {}
  for (const [key, field] of Object.entries(spec.fields)) {
    const { flag: _flag, value: _value, repeat: _repeat, ...rest } = field
    parameters[key] = rest
  }
  return parameters
}

const argsOf = (spec: ToolSpec, args: ToolArgs): string[] => {
  const positional = (spec.positional ?? []).flatMap((key) => {
    const value = args[key]
    if (value === undefined || value === null) return []
    return Array.isArray(value) ? value.map(String) : [String(value)]
  })
  const flagSpec: Record<string, FlagSpec> = {}
  for (const [key, field] of Object.entries(spec.fields)) {
    if (field.flag !== undefined) flagSpec[key] = { flag: field.flag, value: field.value, repeat: field.repeat }
  }
  return [...positional, ...flagify(args, flagSpec), ...((args.args ?? []).map(String))]
}

const validateSpec = (name: string, spec: ToolSpec): void => {
  const positional = new Set(spec.positional ?? [])
  for (const [key, field] of Object.entries(spec.fields)) {
    if (key === 'args' || positional.has(key)) continue
    if (field.flag === undefined) throw new Error(`dsh-taste: ${name}.${key} has no flag mapping`)
    if (field.value !== undefined && field.type === 'array' && field.repeat !== true) {
      throw new Error(`dsh-taste: ${name}.${key} is an array flag without repeat`)
    }
  }
}

const scriptTool = (runner: Runner, deps: ToolDeps, name: string, spec: ToolSpec): ToolDefinition => {
  validateSpec(name, spec)
  return deps.defineTool({
  name,
  description: spec.description,
  parameters: parametersOf(spec),
  output: { schema: OUTPUT_SCHEMA, render: (_args, value: RunResult) => report(name, value) },
  isConcurrencySafe: () => false,
  timeoutMs: spec.timeoutMs,
  execute: async (args: ToolArgs, exec: ToolExecContext) => runner.run({
    script: spec.script,
    args: argsOf(spec, args ?? {}),
    cwd: await cwdOf(deps, exec),
    ...(exec?.signal ? { signal: exec.signal } : {}),
    timeoutMs: spec.timeoutMs,
  }),
  })
}

const fileExists = async (path: string | undefined | null): Promise<boolean> => {
  if (path === undefined || path === null || path === '') return false
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

const CHROME_CANDIDATES = (): string[] => {
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA ?? ''
    return [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      local === '' ? '' : join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    ]
  }
  if (process.platform === 'darwin') {
    return [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ]
  }
  return ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge']
}

const detectChrome = async (cfg: PluginConfig): Promise<string | null> => {
  if (cfg.chromePath !== undefined) return (await fileExists(cfg.chromePath)) ? cfg.chromePath : null
  for (const candidate of CHROME_CANDIDATES()) {
    if (await fileExists(candidate)) return candidate
  }
  return null
}

const detectOnPath = async (name: string): Promise<string | null> => {
  const separator = process.platform === 'win32' ? ';' : ':'
  const suffixes = process.platform === 'win32' ? ['.exe', '.cmd', ''] : ['']
  for (const dir of (process.env.PATH ?? '').split(separator)) {
    if (dir === '') continue
    for (const suffix of suffixes) {
      const candidate = join(dir, name + suffix)
      if (await fileExists(candidate)) return candidate
    }
  }
  return null
}

export interface StatusSkill {
  readonly name: string
  readonly upstreamName: string
  readonly dir: string
  readonly primary: boolean
  readonly files: number
  readonly bytes: number
  readonly references: number
  readonly scripts: number
}

export interface StatusOk {
  readonly ok: true
  readonly pluginVersion: string
  readonly commit: string | null
  readonly skillName: string
  readonly skillDir: string
  readonly skills: readonly StatusSkill[]
  readonly nodePath: string
  readonly nodePathIsSelf: boolean
  readonly nodeExists: boolean
  readonly chromePath: string | null
  readonly ffmpegPath: string | null
  readonly listScripts: boolean
  readonly scripts: readonly string[]
  readonly references: readonly string[]
  readonly counts: {
    readonly files: number
    readonly bytes: number
    readonly references: number
    readonly scripts: number
  }
}

export interface StatusFail {
  readonly ok: false
  readonly detail: string
}

export type StatusValue = StatusOk | StatusFail

const statusRender = (value: StatusValue): TextBlock[] => {
  if (value.ok !== true) {
    return [{ type: 'text', text: `DSH Taste status — FAILED\n${value.detail}` }]
  }
  const lines = [
    `DSH Taste ${value.pluginVersion}`,
    `upstream commit: ${value.commit}`,
    'skills:',
    ...value.skills.map((skill) => {
      const label = skill.name === skill.upstreamName ? skill.name : `${skill.name} (upstream ${skill.upstreamName})`
      return `  ${label} at ${skill.dir} — ${skill.files} files (${skill.bytes} bytes), ${skill.references} references, ${skill.scripts} scripts`
    }),
    `node: ${value.nodePath}${value.nodePathIsSelf ? ' (this process)' : ''}${value.nodeExists ? '' : ' — not found'}`,
    `chrome: ${value.chromePath ?? 'not found'} (scripts also honour CHROME_PATH)`,
    `ffmpeg: ${value.ffmpegPath ?? 'not found'}`,
  ]
  if (value.listScripts === true) lines.push(`script inventory: ${value.scripts.join(', ')}`)
  return [{ type: 'text', text: lines.join('\n') }]
}

const statusTool = (cfg: PluginConfig, deps: ToolDeps): ToolDefinition => deps.defineTool({
  name: 'taste_status',
  description: 'Report the plugin version, the pinned upstream commit, every vendored skill (DSH Taste and Taste Copywriting), and whether node, Chrome and ffmpeg are available. Run this first when something looks wrong.',
  parameters: {},
  output: { schema: OUTPUT_SCHEMA, render: (_args, value: StatusValue) => statusRender(value) },
  isConcurrencySafe: () => false,
  timeoutMs: 15000,
  execute: async (): Promise<StatusValue> => {
    try {
      const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8')) as { version: string }
      const manifest: Manifest = await readManifest()
      const lock = JSON.parse(await readFile(join(ROOT, 'upstream.lock.json'), 'utf8')) as {
        sources?: Array<{ commit?: string }>
      }
      const primary = manifest.skills.find((entry) => entry.primary === true) ?? manifest.skills[0]!
      const skillDir = join(SKILLS_DIR, primary.dir)
      const scripts = (primary.scripts ?? []).map((path) => basename(path))
      const references = primary.references ?? []
      return {
        ok: true,
        pluginVersion: pkg.version,
        commit: lock.sources?.[0]?.commit ?? null,
        skillName: cfg.skillName,
        skillDir,
        skills: [...manifest.skills].sort(
          (a, b) => Number(b.primary === true) - Number(a.primary === true),
        ).map((skill) => ({
          name: servedName(cfg, skill),
          upstreamName: skill.name,
          dir: join(SKILLS_DIR, skill.dir),
          primary: skill.primary === true,
          files: skill.files,
          bytes: skill.bytes,
          references: (skill.references ?? []).length,
          scripts: (skill.scripts ?? []).length,
        })),
        nodePath: cfg.nodePath,
        nodePathIsSelf: cfg.nodePath === process.execPath,
        nodeExists: await fileExists(cfg.nodePath),
        chromePath: await detectChrome(cfg),
        ffmpegPath: await detectOnPath('ffmpeg'),
        listScripts: cfg.listScripts,
        scripts,
        references,
        counts: {
          files: primary.files,
          bytes: primary.bytes,
          references: references.length,
          scripts: scripts.length,
        },
      }
    } catch (error) {
      return { ok: false, detail: error instanceof Error ? error.message : String(error) }
    }
  },
})

const runTool = (cfg: PluginConfig, runner: Runner, deps: ToolDeps): ToolDefinition => deps.defineTool({
  name: 'taste_run',
  description: 'Run any script from the vendored design skill with explicit arguments — the escape hatch for perf, icons, photos, moments, effects, the new button/sign/story/gradient/paint tools and the scripts under scripts/, tools/ or assets/.',
  parameters: {
    script: { type: 'string', required: true, description: 'Path relative to the primary skill directory, for example scripts/perf.mjs, tools/draw.mjs or assets/layout/deal.mjs.' },
    args: { type: 'array', items: { type: 'string' }, required: true, description: 'Arguments passed to the script verbatim.' },
  },
  output: { schema: OUTPUT_SCHEMA, render: (_args, value: RunResult) => report('taste_run', value) },
  isConcurrencySafe: () => false,
  timeoutMs: cfg.timeoutMs,
  execute: async (args: ToolArgs, exec: ToolExecContext) => {
    try {
      resolveScriptPath(deps.skillDir ?? await skillDirectory(SKILLS_DIR), args.script)
    } catch (error) {
      return spawnFailure(String(args.script), (error as Error).message)
    }
    return runner.run({
      script: args.script,
      args: (args.args ?? []).map(String),
      cwd: await cwdOf(deps, exec),
      ...(exec?.signal ? { signal: exec.signal } : {}),
      timeoutMs: cfg.timeoutMs,
    })
  },
})

/**
 * Build every tool definition.
 */
export function buildTools(cfg: PluginConfig, runner: Runner, deps: ToolDeps): ToolDefinition[] {
  return [
    statusTool(cfg, deps),
    scriptTool(runner, deps, 'taste_start', SPECS.taste_start!),
    scriptTool(runner, deps, 'taste_style', SPECS.taste_style!),
    scriptTool(runner, deps, 'taste_copy_lint', SPECS.taste_copy_lint!),
    scriptTool(runner, deps, 'taste_consistency', SPECS.taste_consistency!),
    scriptTool(runner, deps, 'taste_gate', SPECS.taste_gate!),
    scriptTool(runner, deps, 'taste_shoot', SPECS.taste_shoot!),
    scriptTool(runner, deps, 'taste_look', SPECS.taste_look!),
    runTool(cfg, runner, deps),
  ]
}
