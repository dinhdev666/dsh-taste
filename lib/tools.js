/**
 * The agent-facing tools.
 *
 * Upstream ships ten scripts with mode-style CLIs; typing all of them would be
 * ~40 parameters that rot on every upstream release. So the hot path of the
 * skill's own workflow is typed, and `taste_run` is the validated escape hatch
 * for everything else.
 *
 * Every tool is serialized (`isConcurrencySafe: false`): the browser scripts
 * allocate ports 5200-5799 and write state into `.taste-skill/`.
 */

import { readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SKILLS_DIR, resolveScriptPath } from './exec.js'
import { readManifest, skillDirectory } from './provider.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

export const TOOL_NAMES = [
  'taste_status',
  'taste_start',
  'taste_copy_lint',
  'taste_consistency',
  'taste_gate',
  'taste_shoot',
  'taste_run',
]

const OUTPUT_SCHEMA = { type: 'object', additionalProperties: true }

/** States whose exit code is a conclusion about the page, not a failure. */
const FINDINGS_STATES = new Set(['FINDINGS', 'FAIL', 'OPEN', 'SETUP'])

const STRING = (description) => ({ type: 'string', description })
const BOOLEAN = (description) => ({ type: 'boolean', description })
const NUMBER = (description) => ({ type: 'number', description })

/**
 * Turn present parameters into argv fragments, in the caller's key order.
 * Booleans emit their flag only when true; anything else emits `--flag value`.
 *
 * @param {Record<string, unknown>} params
 * @param {Record<string, { flag: string, value?: string }>} spec
 * @returns {string[]}
 */
export function flagify(params, spec) {
  const argv = []
  for (const [key, value] of Object.entries(params ?? {})) {
    const entry = spec[key]
    if (entry === undefined || value === undefined || value === null) continue
    if (entry.value === undefined) {
      if (value === true) argv.push(entry.flag)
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
const cwdOf = async (deps, exec) => {
  if (typeof deps.resolveCwd === 'function') return deps.resolveCwd(exec)
  return exec?.agent?.session?.header?.cwd ?? process.cwd()
}

const commandLine = (value) => {
  const args = value.argv ?? []
  return `node ${args.map((arg) => (arg.includes(' ') ? `"${arg}"` : arg)).join(' ')}`
}

const exitLine = (value) => {
  const parts = []
  if (value.state === 'ABORTED') parts.push('[aborted]')
  else if (typeof value.exitCode === 'number') parts.push(`[exit code: ${value.exitCode}]`)
  else if (value.timedOut === true) parts.push('[timed out]')
  else if (value.spawnFailed === true) parts.push('[the script could not be run]')
  if (FINDINGS_STATES.has(value.state)) {
    parts.push(`Exit code ${value.exitCode} means findings or an open gate, not an execution failure.`)
  }
  return parts.join(' ')
}

const report = (name, value) => {
  const lines = [`dsh-taste ${name} — ${value.state}`]
  if (value.stdout) lines.push('', value.stdout.trimEnd())
  if (value.stderr) lines.push('', '[stderr]', value.stderr.trimEnd())
  if (value.truncated === true) {
    lines.push('', `[output truncated; the full stream is at ${value.spillPath ?? 'the provider spill file'}]`)
  }
  lines.push('', commandLine(value), exitLine(value))
  return [{ type: 'text', text: lines.join('\n') }]
}

const spawnFailure = (script, message) => ({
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
const SPECS = {
  taste_start: {
    script: 'scripts/start.mjs',
    timeoutMs: 120000,
    description: 'Deal a palette and type pairing, print a brand :root, or list the type pairings for a page kind.',
    positional: ['mode'],
    fields: {
      mode: { type: 'string', enum: ['deal', 'css', 'brand', 'types'], required: true, description: 'start.mjs subcommand.' },
      page: { type: 'string', flag: '--page', value: 'string', description: 'Page kind: software, gaming, tech, product, service or place.' },
      trade: { type: 'string', flag: '--trade', value: 'string', description: 'What the business sells.' },
      palette: { type: 'string', flag: '--palette', value: 'string', description: 'Palette id from the deal output.' },
      type: { type: 'string', flag: '--type', value: 'string', description: 'Type pairing id from the deal output.' },
      bg: { type: 'string', flag: '--bg', value: 'string' },
      ink: { type: 'string', flag: '--ink', value: 'string' },
      accent: { type: 'string', flag: '--accent', value: 'string' },
      surface: { type: 'string', flag: '--surface', value: 'string' },
      muted: { type: 'string', flag: '--muted', value: 'string' },
      radius: { type: 'string', flag: '--radius', value: 'string', description: 'sharp, soft or round.' },
      mono: { type: 'boolean', flag: '--mono' },
      dark: { type: 'boolean', flag: '--dark' },
      light: { type: 'boolean', flag: '--light' },
      axis: { type: 'string', flag: '--axis', value: 'string' },
      typesOnly: { type: 'boolean', flag: '--types-only' },
      noRecent: { type: 'boolean', flag: '--no-recent' },
      history: { type: 'string', flag: '--history', value: 'string' },
      force: { type: 'boolean', flag: '--force' },
      args: { type: 'array', items: { type: 'string' }, description: 'Extra arguments, appended verbatim.' },
    },
  },
  taste_copy_lint: {
    script: 'scripts/copy-lint.mjs',
    timeoutMs: 180000,
    description: 'Static copy linter: slop words, residue, device budgets, [NEED] placeholders and markdown leaks, with file:line.',
    positional: ['targets'],
    fields: {
      targets: { type: 'array', items: { type: 'string' }, required: true, description: 'Pages, folders or text files to scan.' },
      kind: { type: 'string', flag: '--kind', value: 'string', description: 'Page kind, when the linter should judge budget by kind.' },
      year: { type: 'string', flag: '--year', value: 'string' },
      json: { type: 'boolean', flag: '--json' },
      args: { type: 'array', items: { type: 'string' }, description: 'Extra arguments, appended verbatim.' },
    },
  },
  taste_consistency: {
    script: 'scripts/consistency.mjs',
    timeoutMs: 600000,
    description: 'The real-browser gate: walks every screen at each width in headless Chrome and reports FAIL/WARN findings.',
    positional: ['target'],
    fields: {
      target: { type: 'string', required: true, description: 'Page path or URL to open.' },
      widths: { type: 'string', flag: '--widths', value: 'string', description: 'Comma-separated widths; default 1440,1024,820,768,390.' },
      rhythmWidths: { type: 'string', flag: '--rhythm-widths', value: 'string' },
      profile: { type: 'string', flag: '--profile', value: 'string', description: 'Chrome profile directory (required by upstream).' },
      page: { type: 'string', flag: '--page', value: 'string' },
      category: { type: 'string', flag: '--category', value: 'string' },
      audience: { type: 'string', flag: '--audience', value: 'string' },
      place: { type: 'string', flag: '--place', value: 'string' },
      products: { type: 'string', flag: '--products', value: 'string' },
      primary: { type: 'string', flag: '--primary', value: 'string' },
      knownBrand: { type: 'boolean', flag: '--known-brand' },
      quick: { type: 'boolean', flag: '--quick' },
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
    description: 'The finish gate: runs the consistency, layout and copy checks and prints GATE: PASS, OPEN, SETUP, ERROR, OFF or DONE.',
    positional: ['target'],
    fields: {
      target: { type: 'string', description: 'Page, URL or build root to check; omit when only --done is sent.' },
      root: { type: 'string', flag: '--root', value: 'string' },
      kind: { type: 'string', flag: '--kind', value: 'string' },
      category: { type: 'string', flag: '--category', value: 'string' },
      primary: { type: 'string', flag: '--primary', value: 'string' },
      rounds: { type: 'number', flag: '--rounds', value: 'number', description: 'Gate rounds, default 3.' },
      new: { type: 'boolean', flag: '--new' },
      done: { type: 'string', flag: '--done', value: 'string', description: 'The user\'s own words for the finished page.' },
      quick: { type: 'boolean', flag: '--quick' },
      profile: { type: 'string', flag: '--profile', value: 'string' },
      json: { type: 'boolean', flag: '--json' },
      args: { type: 'array', items: { type: 'string' }, description: 'Extra arguments, appended verbatim.' },
    },
  },
  taste_shoot: {
    script: 'scripts/shoot.mjs',
    timeoutMs: 300000,
    description: 'Screenshot a page full-length, and one tile per section, through headless Chrome.',
    fields: {
      url: { type: 'string', required: true, flag: '--url', value: 'string', description: 'Page path or URL to shoot.' },
      out: { type: 'string', required: true, flag: '--out', value: 'string', description: 'Output PNG path.' },
      width: { type: 'number', flag: '--w', value: 'number' },
      height: { type: 'number', flag: '--h', value: 'number' },
      profile: { type: 'string', flag: '--profile', value: 'string' },
      dark: { type: 'boolean', flag: '--dark' },
      reduced: { type: 'boolean', flag: '--reduced' },
      wait: { type: 'number', flag: '--wait', value: 'number' },
      port: { type: 'number', flag: '--port', value: 'number' },
      root: { type: 'string', flag: '--root', value: 'string' },
      tiles: { type: 'boolean', flag: '--tiles' },
      noTiles: { type: 'boolean', flag: '--no-tiles' },
      args: { type: 'array', items: { type: 'string' }, description: 'Extra arguments, appended verbatim.' },
    },
  },
}

const parametersOf = (spec) => {
  const parameters = {}
  for (const [key, field] of Object.entries(spec.fields)) {
    const { flag, value, ...rest } = field
    parameters[key] = rest
  }
  return parameters
}

const argsOf = (spec, args) => {
  const positional = (spec.positional ?? []).flatMap((key) => {
    const value = args[key]
    if (value === undefined || value === null) return []
    return Array.isArray(value) ? value.map(String) : [String(value)]
  })
  const flagSpec = {}
  for (const [key, field] of Object.entries(spec.fields)) {
    if (field.flag !== undefined) flagSpec[key] = { flag: field.flag, value: field.value }
  }
  return [...positional, ...flagify(args, flagSpec), ...((args.args ?? []).map(String))]
}

const scriptTool = (cfg, runner, deps, name, spec) => deps.defineTool({
  name,
  description: spec.description,
  parameters: parametersOf(spec),
  output: { schema: OUTPUT_SCHEMA, render: (_args, value) => report(name, value) },
  isConcurrencySafe: () => false,
  timeoutMs: spec.timeoutMs,
  execute: async (args, exec) => runner.run({
    script: spec.script,
    args: argsOf(spec, args ?? {}),
    cwd: await cwdOf(deps, exec),
    signal: exec?.signal,
    timeoutMs: spec.timeoutMs,
  }),
})

const fileExists = async (path) => {
  if (path === undefined || path === null || path === '') return false
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

const CHROME_CANDIDATES = () => {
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

const detectChrome = async (cfg) => {
  if (cfg.chromePath !== undefined) return (await fileExists(cfg.chromePath)) ? cfg.chromePath : null
  for (const candidate of CHROME_CANDIDATES()) {
    if (await fileExists(candidate)) return candidate
  }
  return null
}

const detectOnPath = async (name) => {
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

const statusRender = (value) => {
  if (value.ok !== true) {
    return [{ type: 'text', text: `dsh-taste status — FAILED\n${value.detail}` }]
  }
  const lines = [
    `dsh-taste ${value.pluginVersion}`,
    `skill: ${value.skillName} at ${value.skillDir}`,
    `node: ${value.nodePath}${value.nodePathIsSelf ? ' (this process)' : ''}${value.nodeExists ? '' : ' — not found'}`,
    `chrome: ${value.chromePath ?? 'not found'} (scripts also honour CHROME_PATH)`,
    `ffmpeg: ${value.ffmpegPath ?? 'not found'}`,
    `upstream commit: ${value.commit}`,
    `files: ${value.counts.files} (${value.counts.bytes} bytes), references: ${value.counts.references}, scripts: ${value.counts.scripts}`,
  ]
  if (value.listScripts === true) lines.push(`script inventory: ${value.scripts.join(', ')}`)
  return [{ type: 'text', text: lines.join('\n') }]
}

const statusTool = (cfg, deps) => deps.defineTool({
  name: 'taste_status',
  description: 'Report the plugin version, the pinned upstream commit, the vendored skill, and whether node, Chrome and ffmpeg are available. Run this first when something looks wrong.',
  parameters: {},
  output: { schema: OUTPUT_SCHEMA, render: (_args, value) => statusRender(value) },
  isConcurrencySafe: () => false,
  timeoutMs: 15000,
  execute: async () => {
    try {
      const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'))
      const manifest = await readManifest()
      const lock = JSON.parse(await readFile(join(ROOT, 'upstream.lock.json'), 'utf8'))
      const skill = manifest.skills.find((entry) => entry.primary === true) ?? manifest.skills[0]
      return {
        ok: true,
        pluginVersion: pkg.version,
        commit: lock.sources?.[0]?.commit ?? null,
        skillName: cfg.skillName,
        skillDir: join(SKILLS_DIR, skill.dir),
        nodePath: cfg.nodePath,
        nodePathIsSelf: cfg.nodePath === process.execPath,
        nodeExists: await fileExists(cfg.nodePath),
        chromePath: await detectChrome(cfg),
        ffmpegPath: await detectOnPath('ffmpeg'),
        listScripts: cfg.listScripts,
        scripts: (skill.scripts ?? []).map((path) => basename(path)),
        references: skill.references ?? [],
        counts: {
          files: skill.files,
          bytes: skill.bytes,
          references: (skill.references ?? []).length,
          scripts: (skill.scripts ?? []).length,
        },
      }
    } catch (error) {
      return { ok: false, detail: error instanceof Error ? error.message : String(error) }
    }
  },
})

const runTool = (cfg, runner, deps) => deps.defineTool({
  name: 'taste_run',
  description: 'Run any script from the vendored skill with explicit arguments — the escape hatch for perf, icons, photos, moments, effects and the scripts under assets/.',
  parameters: {
    script: { type: 'string', required: true, description: 'Path relative to the skill directory, for example scripts/perf.mjs or assets/layout/deal.mjs.' },
    args: { type: 'array', items: { type: 'string' }, required: true, description: 'Arguments passed to the script verbatim.' },
  },
  output: { schema: OUTPUT_SCHEMA, render: (_args, value) => report('taste_run', value) },
  isConcurrencySafe: () => false,
  timeoutMs: cfg.timeoutMs,
  execute: async (args, exec) => {
    try {
      resolveScriptPath(deps.skillDir ?? await skillDirectory(SKILLS_DIR), args.script)
    } catch (error) {
      return spawnFailure(args.script, error.message)
    }
    return runner.run({
      script: args.script,
      args: (args.args ?? []).map(String),
      cwd: await cwdOf(deps, exec),
      signal: exec?.signal,
      timeoutMs: cfg.timeoutMs,
    })
  },
})

/**
 * Build every tool definition.
 *
 * @param {object} cfg - resolved plugin config
 * @param {{ run: Function }} runner
 * @param {{ defineTool: Function, skillDir?: string }} deps
 * @returns {object[]}
 */
export function buildTools(cfg, runner, deps) {
  return [
    statusTool(cfg, deps),
    scriptTool(cfg, runner, deps, 'taste_start', SPECS.taste_start),
    scriptTool(cfg, runner, deps, 'taste_copy_lint', SPECS.taste_copy_lint),
    scriptTool(cfg, runner, deps, 'taste_consistency', SPECS.taste_consistency),
    scriptTool(cfg, runner, deps, 'taste_gate', SPECS.taste_gate),
    scriptTool(cfg, runner, deps, 'taste_shoot', SPECS.taste_shoot),
    runTool(cfg, runner, deps),
  ]
}
