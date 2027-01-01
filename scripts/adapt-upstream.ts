/**
 * DSH adaptation step for vendored upstream skills.
 *
 * Upstream trees target Claude Code, Codex or Antigravity. The plugin keeps the
 * upstream capability and wording, but rewrites the platform-dependent pieces
 * at vendor time so the shipped text points at DSH tools, DSH config locations
 * and the configured interpreter instead of another host's runtime.
 *
 * Taste-skill needs no rewrite: its adapter already runs at serve time.
 */

import { readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'

const TEXT_EXTENSIONS = new Set(['.md', '.py', '.cjs', '.mjs', '.js', '.txt'])

const byCodePoint = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** Remove configured path segments or exact relative files from one skill tree. */
async function removeExcluded(root: string, excluded: readonly string[]): Promise<void> {
  if (excluded.length === 0) return
  const visit = async (dir: string, prefix: string): Promise<void> => {
    const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) => byCodePoint(a.name, b.name))
    for (const entry of entries) {
      const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`
      const full = join(dir, entry.name)
      const hit = excluded.some((item) => item === rel || (!item.includes('/') && item === entry.name))
      if (hit) {
        await rm(full, { recursive: true, force: true })
        continue
      }
      if (entry.isDirectory()) await visit(full, rel)
    }
  }
  await visit(root, '')
}

const UIUX_SEARCH_BLOCK_OLD = [
  '## Running the search tool',
  '',
  'Run these examples from the directory containing this SKILL.md. To keep your shell in the project, replace `scripts/search.py` with its quoted absolute path inside the installed skill. When saving results with `--persist` or `--output-dir`, pass the absolute project output directory.',
  '',
  '```bash',
  'python scripts/search.py "<query>" --domain <domain>',
  '```',
  '',
  'If `python` is not found, try `python3`, then `py -3`. Requires Python 3.x, no external dependencies (see README for install instructions if Python is missing).',
].join('\n')

const UIUX_SEARCH_BLOCK_NEW = [
  '## Running the search tool in DeepSeek Harness',
  '',
  'Prefer the native `taste_uiux_search` tool for these queries: pass the query as `query` and each upstream flag as the matching tool field. It runs `scripts/search.py` with DSH Taste\'s configured Python interpreter, keeps the session working directory as the project root, and reports search errors separately from results. When saving files with `--persist` or `--preview`, pass the absolute project directory as `outputDir`.',
  '',
  'You can also run any helper in this skill with `taste_run` (`skill: "ui-ux-pro-max"`, `script: "scripts/search.py"`, `args: [...]`). The flag examples below document the CLI that the native tool wraps; raw Python commands are fallback documentation only and bypass the plugin\'s interpreter settings. In raw files, `<skill-dir>` means this skill\'s absolute directory.',
  '',
  '```bash',
  'python3 "<skill-dir>/scripts/search.py" "<query>" --domain <domain>',
  '```',
  '',
  'DSH Taste resolves the right Python executable (`python3` on macOS/Linux, `python` on Windows by default) and needs Python 3.x with no external dependencies for search.',
].join('\n')

function adaptUiux(_rel: string, text: string): string {
  let out = text
  // Platform tool names and host paths.
  out = out.replaceAll('AskUserQuestion', 'ask_user_question')
  out = out.replaceAll(
    "(Claude Code reports it as the skill's base directory when the skill loads)",
    "(DSH supplies this skill's base directory when it loads)",
  )
  out = out.replaceAll('.claude/skills/', 'the installed DSH skills tree/')
  out = out.replaceAll('~/.claude/skills/', 'the DSH skills directory')
  out = out.replaceAll('~/.claude/', 'the DSH config directory')
  out = out.replaceAll('Path.home() / ".claude" / "skills" / ".env"', 'Path.home() / ".dsh" / "skills" / ".env"')
  out = out.replaceAll('Path.home() / ".claude" / ".env"', 'Path.home() / ".dsh" / ".env"')
  out = out.replaceAll('Format results for Claude consumption', 'Format results for model consumption')
  out = out.replaceAll('/brand:update', '/brand')
  out = out.replaceAll('/slides:create', '/slides')
  out = out.replaceAll('../<skill>/scripts/<file>', '../<sibling-skill>/scripts/<file>')
  if (out.includes(UIUX_SEARCH_BLOCK_OLD)) out = out.replace(UIUX_SEARCH_BLOCK_OLD, UIUX_SEARCH_BLOCK_NEW)
  if (extname(_rel) === '.md') {
    // Anchor every documented script invocation at this skill's directory so
    // the examples work from the project working directory DSH keeps.
    out = out.replace(
      /\b(python3?|node)\s+((?:\.\.\/[A-Za-z0-9_-]+\/)?scripts\/[A-Za-z0-9_./-]+\.(?:py|cjs|js|mjs))/g,
      (_match, runtime: string, script: string) => `${runtime} "<skill-dir>/${script}"`,
    )
  }
  return out
}

function adaptUnslop(_rel: string, text: string): string {
  let out = text
  out = out.replaceAll(
    'Save the page with `node <skill folder>/scripts/snapshot.mjs <url> unslop/original.html` and work on a copy of that file.',
    'Save the page with the native `taste_unslop_snapshot` tool by passing `url` and `out` (for example `out: "unslop/original.html"`), then work on a copy of that file.',
  )
  out = out.replaceAll('node <skill folder>/scripts/snapshot.mjs', 'taste_unslop_snapshot')
  out = out.replaceAll(
    '`node <skill folder>/scripts/story.mjs unslop-story/story.html unslop-story.mp4`, square by default, `--wide` for 16:9. It needs Playwright and ffmpeg, so if either is missing, tell the user the one command that installs it. To watch it live first, run it with `--play` instead of the output path, and it loops in a browser window until closed.',
    'the native `taste_unslop_story` tool (`input: "unslop-story/story.html"`, `out: "unslop-story.mp4"`), square by default (set `wide: true` for 16:9). It needs Playwright and ffmpeg; when either is missing, the tool reports the missing prerequisite and the install command. To watch it live first, pass `play: true` instead of `out`; it loops in a browser window until closed.',
  )
  out = out.replaceAll('node <skill folder>/scripts/story.mjs', 'taste_unslop_story')
  out = out.replaceAll(
    'If you have a tool for asking the user questions, ask through it, otherwise ask in plain text and stop.',
    "Ask through DSH's `ask_user_question` tool, or ask in plain text and stop.",
  )
  out = out.replaceAll(
    'In your project, run `npm install -D playwright` followed by `npx playwright install chromium`.',
    'In your project, install it with `pnpm add -D playwright` then `pnpm exec playwright install chromium` (or use your package manager\'s equivalent).',
  )
  out = out.replaceAll(
    'Install it to render the video, for example `brew install ffmpeg`.',
    'Install it with your OS package manager and make it available on PATH.',
  )
  return out
}

/**
 * Rewrite one text file for a source. Exported for direct tests.
 */
export function adaptText(sourceId: string, rel: string, text: string): string {
  if (sourceId === 'ui-ux-pro-max-skill') return adaptUiux(rel, text)
  if (sourceId === 'unslop') return adaptUnslop(rel, text)
  return text
}

async function rewriteTree(root: string, sourceId: string): Promise<void> {
  const visit = async (dir: string, prefix: string): Promise<void> => {
    const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) => byCodePoint(a.name, b.name))
    for (const entry of entries) {
      const full = join(dir, entry.name)
      const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`
      if (entry.isDirectory()) {
        await visit(full, rel)
        continue
      }
      if (!entry.isFile() || !TEXT_EXTENSIONS.has(extname(entry.name))) continue
      const before = await readFile(full, 'utf8')
      const after = adaptText(sourceId, rel, before)
      if (after !== before) await writeFile(full, after)
    }
  }
  await visit(root, '')
}

/**
 * Adapt one copied skill directory for DSH.
 */
export async function adaptSkillTree(sourceId: string, root: string, exclude: readonly string[] = []): Promise<void> {
  await removeExcluded(root, exclude)
  if (sourceId === 'ui-ux-pro-max-skill' || sourceId === 'unslop') {
    await rewriteTree(root, sourceId)
  }
}
