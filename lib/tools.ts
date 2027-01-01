/**
 * The agent-facing tools.
 *
 * Upstream 2.6 ships sixty top-level scripts with mode-style CLIs;
 * typing all of them would rot on every release. The hot path of the design
 * workflow is typed here — including the new `style.mjs` direction dealer,
 * `start.mjs plan` deals, `look.mjs` browser review and `perf.mjs` performance
 * checks — and `taste_run` is the validated escape hatch for every other
 * script, tool and asset helper.
 *
 * Every tool is serialized (`isConcurrencySafe: false`): the browser scripts
 * allocate localhost ports and write state into `.taste-skill/`.
 */

import { constants } from 'node:fs'
import { access, mkdir, readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { errorMessage } from './errors.js'
import { resolveScriptPath } from './exec.js'
import type { Runner, RunResult } from './exec.js'
import { ROOT, SKILLS_DIR } from './paths.js'
import { readManifest, servedName, skillDirectory, skillDirectoryByName } from './provider.js'
import type { Manifest } from './provider.js'
import type { PluginConfig } from './config.js'
import { SPECS } from './tool-specs.js'
import type { FlagSpec, ToolSpec } from './tool-specs.js'

export const TOOL_NAMES = [
  'taste_status',
  'taste_start',
  'taste_style',
  'taste_copy_lint',
  'taste_motion_lint',
  'taste_consistency',
  'taste_inspect',
  'taste_rates',
  'taste_lineup',
  'taste_gate',
  'taste_shoot',
  'taste_look',
  'taste_perf',
  'taste_uiux_search',
  'taste_unslop_snapshot',
  'taste_unslop_story',
  'taste_run',
] as const

interface TextBlock {
  readonly type: 'text'
  readonly text: string
}

type ToolArgs = Record<string, any>

export interface ToolExecContext {
  readonly signal?: AbortSignal
  readonly agent?: {
    readonly session?: {
      readonly header?: { readonly cwd?: string }
    }
  }
}

interface ToolDeps {
  readonly defineTool: DefineTool
  readonly skillDir?: string
  readonly resolveCwd?: (exec: ToolExecContext | undefined) => Promise<string> | string
}

/** Loose adapter type for `defineTool`; static specs are validated by DSH. */
interface ToolOptions {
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
  const runtime = typeof value.script === 'string' && value.script.endsWith('.py') ? 'python' : 'node'
  return `${runtime} ${args.map((arg) => (arg.includes(' ') ? `"${arg}"` : arg)).join(' ')}`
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

/**
 * DSH records a returned value as a successful tool result. Only a thrown
 * error becomes isError: true, so execution failures (spawn, timeout, usage,
 * aborted, ERROR) throw the same report the model would have read. Findings
 * and open gates keep ok: true and remain ordinary conclusions.
 */
const conclude = (name: string, value: RunResult): RunResult => {
  if (!value.ok) throw new Error(report(name, value)[0]?.text ?? `DSH Taste ${name} — ${value.state}`)
  return value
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
  const flagSpec: Record<string, FlagSpec> = {}
  for (const [key, field] of Object.entries(spec.fields)) {
    if (field.flag !== undefined) {
      flagSpec[key] = {
        flag: field.flag,
        ...(field.value === undefined ? {} : { value: field.value }),
        ...(field.repeat === undefined ? {} : { repeat: field.repeat }),
      }
    }
  }
  const leadingKeys = new Set(spec.leadingFlags ?? [])
  const leading = flagify(args, Object.fromEntries(
    Object.entries(flagSpec).filter(([key]) => leadingKeys.has(key)),
  ))
  const positional = (spec.positional ?? []).flatMap((key) => {
    const value = args[key]
    if (value === undefined || value === null) return []
    return Array.isArray(value) ? value.map(String) : [String(value)]
  })
  const rest = flagify(args, Object.fromEntries(
    Object.entries(flagSpec).filter(([key]) => !leadingKeys.has(key)),
  ))
  return [...leading, ...positional, ...rest, ...((args.args ?? []).map(String))]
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
    execute: async (args: ToolArgs, exec: ToolExecContext) => conclude(name, await runner.run({
      script: spec.script,
      args: argsOf(spec, args ?? {}),
      cwd: await cwdOf(deps, exec),
      ...(exec?.signal ? { signal: exec.signal } : {}),
      timeoutMs: spec.timeoutMs,
      ...(spec.scope === undefined ? {} : { scope: spec.scope }),
      ...(spec.skill === undefined ? {} : { skill: spec.skill }),
    })),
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

const executableFile = async (path: string | undefined | null): Promise<boolean> => {
  if (!(await fileExists(path))) return false
  if (process.platform === 'win32') return true
  try {
    await access(path as string, constants.X_OK)
    return true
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
  if (cfg.chromePath !== undefined) return (await executableFile(cfg.chromePath)) ? cfg.chromePath : null
  const ambient = process.env.CHROME_PATH?.trim()
  if (ambient !== undefined && ambient !== '' && await executableFile(ambient)) return ambient
  for (const candidate of CHROME_CANDIDATES()) {
    if (await executableFile(candidate)) return candidate
  }
  for (const name of ['google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge']) {
    const found = await detectOnPath(name)
    if (found !== null) return found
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
      if (await executableFile(candidate)) return candidate
    }
  }
  return null
}

interface StatusSkill {
  readonly name: string
  readonly upstreamName: string
  readonly source: string
  readonly dir: string
  readonly primary: boolean
  readonly files: number
  readonly bytes: number
  readonly references: number
  readonly scripts: number
}

interface StatusOk {
  readonly ok: true
  readonly pluginVersion: string
  readonly commit: string | null
  readonly skillName: string
  readonly skillDir: string
  readonly skills: readonly StatusSkill[]
  readonly nodePath: string
  readonly nodePathIsSelf: boolean
  readonly nodeExists: boolean
  readonly pythonPath: string
  readonly pythonExists: boolean
  readonly sources: ReadonlyArray<{ readonly id: string; readonly commit: string | null }>
  readonly stateDir: string
  readonly chromePath: string | null
  readonly ffmpegPath: string | null
  readonly replayPath: string
  readonly extras: ReadonlyArray<{
    readonly to: string
    readonly files: number
    readonly bytes: number
    readonly path: string
  }>
  readonly listScripts: boolean
  readonly scripts: readonly string[]
  readonly references: readonly string[]
  readonly counts: {
    readonly files: number
    readonly bytes: number
    readonly references: number
    readonly scripts: number
  }
  readonly diagnostics: StatusDiagnostics | null
}

interface StatusCheck {
  readonly id: string
  readonly ok: boolean
  readonly detail: string
}

interface StatusDiagnostics {
  readonly ok: boolean
  readonly checks: readonly StatusCheck[]
}

const statusRender = (value: StatusOk): TextBlock[] => {
  const lines = [
    `DSH Taste ${value.pluginVersion}`,
    `upstream commit: ${value.commit}`,
    ...(value.sources.length > 1
      ? ['upstream sources:', ...value.sources.map((source) => `  ${source.id}: ${source.commit ?? 'unknown'}`)]
      : []),
    'skills:',
    ...value.skills.map((skill) => {
      const label = skill.name === skill.upstreamName ? skill.name : `${skill.name} (upstream ${skill.upstreamName})`
      return `  ${label} at ${skill.dir} — ${skill.files} files (${skill.bytes} bytes), ${skill.references} references, ${skill.scripts} scripts`
    }),
    `node: ${value.nodePath}${value.nodePathIsSelf ? ' (this process)' : ''}${value.nodeExists ? '' : ' — not found'}`,
    `python: ${value.pythonPath}${value.pythonExists ? '' : ' — not found'}`,
    `state: ${value.stateDir}`,
    `chrome: ${value.chromePath ?? 'not found'} (scripts also honour CHROME_PATH)`,
    `ffmpeg: ${value.ffmpegPath ?? 'not found'}`,
    ...(value.extras.length === 0
      ? []
      : [
        'upstream extras:',
        ...value.extras.map((extra) => `  ${extra.to} at ${extra.path} — ${extra.files} files (${extra.bytes} bytes)`),
      ]),
    `motion review viewer: ${value.replayPath}`,
  ]
  if (value.diagnostics !== null) {
    lines.push(
      'verification:',
      ...value.diagnostics.checks.map((check) => `  [${check.ok ? 'ok' : 'fail'}] ${check.id} — ${check.detail}`),
      `  ${value.diagnostics.ok ? 'ready' : 'not ready'}`,
    )
  }
  if (value.listScripts === true) lines.push(`script inventory: ${value.scripts.join(', ')}`)
  return [{ type: 'text', text: lines.join('\n') }]
}

const verifyInstallation = async (
  cfg: PluginConfig,
  pkg: { version: string },
  manifest: Manifest,
): Promise<StatusDiagnostics> => {
  const checks: StatusCheck[] = []
  checks.push({
    id: 'version',
    ok: manifest.pluginVersion === pkg.version,
    detail: `package ${pkg.version}, manifest ${manifest.pluginVersion}`,
  })
  for (const skill of manifest.skills) {
    const skillFile = join(SKILLS_DIR, skill.dir, 'SKILL.md')
    let ok = false
    try {
      ok = (await stat(skillFile)).isFile()
    } catch {
      ok = false
    }
    checks.push({ id: `skill:${skill.dir}`, ok, detail: ok ? 'SKILL.md present' : `missing ${skillFile}` })
  }
  for (const extra of manifest.extras ?? []) {
    const extraDir = join(ROOT, ...extra.to.split('/'))
    let ok = false
    try {
      ok = (await stat(extraDir)).isDirectory()
    } catch {
      ok = false
    }
    checks.push({ id: `extra:${extra.to}`, ok, detail: ok ? 'directory present' : `missing ${extraDir}` })
  }
  const pythonExists = await programExists(cfg.pythonPath)
  checks.push({
    id: 'python',
    ok: pythonExists,
    detail: pythonExists ? cfg.pythonPath : `not found: ${cfg.pythonPath}`,
  })
  try {
    await mkdir(cfg.stateDir, { recursive: true })
    await access(cfg.stateDir, constants.W_OK)
    checks.push({ id: 'state-dir', ok: true, detail: `${cfg.stateDir} is writable` })
  } catch (error) {
    checks.push({ id: 'state-dir', ok: false, detail: `${cfg.stateDir}: ${errorMessage(error)}` })
  }
  return { ok: checks.every((check) => check.ok), checks }
}

const programExists = async (program: string): Promise<boolean> => {
  if (program.includes('/') || program.includes('\\') || /^[A-Za-z]:/.test(program)) {
    return executableFile(program)
  }
  return (await detectOnPath(program)) !== null
}

const statusTool = (cfg: PluginConfig, deps: ToolDeps): ToolDefinition => deps.defineTool({
  name: 'taste_status',
  description: 'Report the plugin version, every pinned upstream commit, every vendored skill (taste-skill, ui-ux-pro-max-skill and unslop), and whether node, Python, Chrome and ffmpeg are available. Run this first when something looks wrong.',
  parameters: {
    verify: { type: 'boolean', description: 'Run offline installation checks: package/manifest version, skill files, vendored extras and a writable state directory.' },
  },
  output: { schema: OUTPUT_SCHEMA, render: (_args, value: StatusOk) => statusRender(value) },
  isConcurrencySafe: () => false,
  timeoutMs: 15000,
  execute: async (args: { verify?: boolean } = {}, exec?: ToolExecContext): Promise<StatusOk> => {
    const throwIfAborted = (): void => {
      if (exec?.signal?.aborted) {
        throw exec.signal.reason ?? new Error('DSH Taste taste_status — ABORTED')
      }
    }
    throwIfAborted()
    const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8')) as { version: string }
    const manifest: Manifest = await readManifest()
    const lock = JSON.parse(await readFile(join(ROOT, 'upstream.lock.json'), 'utf8')) as {
      sources?: Array<{ id?: string; commit?: string }>
    }
    const sourceCommits = (lock.sources ?? []).map((source) => ({
      id: source.id ?? 'unknown',
      commit: source.commit ?? null,
    }))
    const primary = manifest.skills.find((entry) => entry.dir === 'taste-skill')
      ?? manifest.skills.find((entry) => entry.primary === true) ?? manifest.skills[0]!
    const skillDir = join(SKILLS_DIR, primary.dir)
    const scripts = (primary.scripts ?? []).map((path) => basename(path))
    const references = primary.references ?? []
    throwIfAborted()
    return {
      ok: true,
      pluginVersion: pkg.version,
      commit: (lock.sources ?? []).find((source) => source.id === 'taste-skill')?.commit
        ?? lock.sources?.[0]?.commit ?? null,
      skillName: cfg.skillName,
      skillDir,
      skills: [...manifest.skills].sort(
        (a, b) => {
          const group = (skill: typeof a): number =>
            skill.dir === 'taste-skill' ? 0 : skill.dir === 'taste-copywriting' ? 1 : 2
          return group(a) - group(b) || (a.dir < b.dir ? -1 : a.dir > b.dir ? 1 : 0)
        },
      ).map((skill) => ({
        name: servedName(cfg, skill),
        upstreamName: skill.name,
        source: skill.source ?? 'taste-skill',
        dir: join(SKILLS_DIR, skill.dir),
        primary: skill.dir === 'taste-skill',
        files: skill.files,
        bytes: skill.bytes,
        references: (skill.references ?? []).length,
        scripts: (skill.scripts ?? []).length,
      })),
      nodePath: cfg.nodePath,
      nodePathIsSelf: cfg.nodePath === process.execPath,
      nodeExists: await programExists(cfg.nodePath),
      pythonPath: cfg.pythonPath,
      pythonExists: await programExists(cfg.pythonPath),
      sources: sourceCommits,
      stateDir: cfg.stateDir,
      chromePath: await detectChrome(cfg),
      ffmpegPath: await detectOnPath('ffmpeg'),
      replayPath: join(ROOT, 'tools', 'replay.html'),
      extras: (manifest.extras ?? []).map((extra) => ({
        to: extra.to,
        files: extra.files,
        bytes: extra.bytes,
        path: join(ROOT, ...extra.to.split('/')),
      })),
      listScripts: cfg.listScripts,
      scripts,
      references,
      counts: {
        files: primary.files,
        bytes: primary.bytes,
        references: references.length,
        scripts: scripts.length,
      },
      diagnostics: args?.verify === true ? await verifyInstallation(cfg, pkg, manifest) : null,
    }
  },
})

const runTool = (cfg: PluginConfig, runner: Runner, deps: ToolDeps): ToolDefinition => deps.defineTool({
  name: 'taste_run',
  description: 'Run any script from a vendored skill with explicit arguments — the escape hatch for icons, photos, moments, effects, button/sign/story/gradient/paint helpers, ui-ux-pro-max Python helpers and unslop scripts. Defaults to the primary taste-skill tree; set skill to run another vendored skill.',
  parameters: {
    script: { type: 'string', required: true, description: 'Path relative to the selected skill directory, for example scripts/perf.mjs, scripts/search.py, tools/draw.mjs or assets/layout/deal.mjs.' },
    skill: { type: 'string', description: 'Vendored skill directory name, for example ui-ux-pro-max, design-system, brand or unslop; omit for the primary taste-skill tree.' },
    args: { type: 'array', items: { type: 'string' }, required: true, description: 'Arguments passed to the script verbatim.' },
  },
  output: { schema: OUTPUT_SCHEMA, render: (_args, value: RunResult) => report('taste_run', value) },
  isConcurrencySafe: () => false,
  timeoutMs: cfg.timeoutMs,
  execute: async (args: ToolArgs, exec: ToolExecContext) => {
    const skill = typeof args.skill === 'string' && args.skill.trim() !== '' ? args.skill.trim() : undefined
    try {
      const base = skill === undefined
        ? deps.skillDir ?? await skillDirectory(SKILLS_DIR)
        : await skillDirectoryByName(skill)
      resolveScriptPath(base, args.script)
    } catch (error) {
      throw new Error(errorMessage(error))
    }
    return conclude('taste_run', await runner.run({
      script: args.script,
      args: (args.args ?? []).map(String),
      cwd: await cwdOf(deps, exec),
      ...(exec?.signal ? { signal: exec.signal } : {}),
      timeoutMs: cfg.timeoutMs,
      ...(skill === undefined ? {} : { skill }),
    }))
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
    scriptTool(runner, deps, 'taste_motion_lint', SPECS.taste_motion_lint!),
    scriptTool(runner, deps, 'taste_consistency', SPECS.taste_consistency!),
    scriptTool(runner, deps, 'taste_inspect', SPECS.taste_inspect!),
    scriptTool(runner, deps, 'taste_rates', SPECS.taste_rates!),
    scriptTool(runner, deps, 'taste_lineup', SPECS.taste_lineup!),
    scriptTool(runner, deps, 'taste_gate', SPECS.taste_gate!),
    scriptTool(runner, deps, 'taste_shoot', SPECS.taste_shoot!),
    scriptTool(runner, deps, 'taste_look', SPECS.taste_look!),
    scriptTool(runner, deps, 'taste_perf', SPECS.taste_perf!),
    scriptTool(runner, deps, 'taste_uiux_search', SPECS.taste_uiux_search!),
    scriptTool(runner, deps, 'taste_unslop_snapshot', SPECS.taste_unslop_snapshot!),
    scriptTool(runner, deps, 'taste_unslop_story', SPECS.taste_unslop_story!),
    runTool(cfg, runner, deps),
  ]
}
