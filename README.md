# DSH Taste

**DSH Taste** is a native **DeepSeek Harness** plugin for building pages and
writing interface copy the
[`taste-skill`](https://github.com/Leonxlnx/taste-skill) way. Upstream 2.6 is
its first capability, not its boundary: the features and skills this project
writes for itself live under `features/`, beside the vendored tree rather than
inside it.

The port half is upstream's: a byte-for-byte copy of both skills, vendored by a
pinned pipeline. Upstream is a plain skill repository — to use it you clone it,
symlink it into a host's skill directory, and rely on the host substituting the
skill directory into the `<skill>` placeholders in its documents. This plugin
removes that:

1. **Both skills ship inside the package.** A skill provider registers in the
   DSH process and serves the design skill and Taste Copywriting from the
   installed package, with `references/`, `subskills/`, `library/`, `scripts/`,
   `tools/` and `assets/` readable at their real paths. No clone, no junction,
   no configured path.
2. **Upstream's workflow becomes tools**, so the model runs the direction
   dealer, plan, copy checks, browser review and finish gate the skill was
   written around instead of hand-writing `node <skill>/scripts/…`.
3. **It re-packages itself from upstream.** A pinned vendor pipeline plus a
   daily GitHub Action detects upstream drift, re-vendors, bumps the patch
   version and opens a pull request.

Zero third-party runtime dependencies: Node built-ins and the packages the
harness already installs, nothing else. TypeScript and pnpm are development
and build tools; the packed plugin runs plain JavaScript from `dist/`.

## Project layout

| Path | Owner | What it is |
| --- | --- | --- |
| `lib/` | this project | TypeScript source of the plugin surface: wiring, skill provider, script runner, tools, commands, config |
| `dist/` | this project | Build output loaded by DSH (`main` and `exports["."]` point here) |
| `features/` | this project | First-party features and skills, one directory each |
| `locale/` | this project | Plugin Manager display metadata, one file per language |
| `skills/` | upstream | Generated vendored tree — never hand-edited |
| `scripts/` | this project | Vendors `skills/`, detects drift, and validates commit messages |
| `test/` | this project | TypeScript `node:test` suite, no network and no browser by default |
| `icon.svg` | this project | The Plugin Manager icon, matching the default DSH plugin artwork |

The two trees are deliberately separate. `vendor.ts` rewrites `skills/` whole
and `--check` treats any divergence from upstream as drift, so a first-party
file placed there fails CI and is deleted by the next sync. New capability goes
under `features/`, is wired from `lib/`, and carries its own test — see
[`features/README.md`](features/README.md) for the contract.

## Status

The taste-skill 2.6 port is complete: both upstream skills, 60 top-level
scripts, the subskills, the tool library and the asset tree are vendored and
served. No first-party feature or skill ships yet; this repository reserves the
boundary before the first one lands.

Upstream's Claude Code `Stop` hook is frontmatter and is deliberately not
executed by DSH. In this host the finish gate is explicit: call `taste_gate`,
`/taste-gate`, `taste_look` or `taste_consistency` when the page is ready.

## Install

```bash
dsh plugin --profile <profile> add github:<owner>/dsh-taste
```

Then restart DSH. The plugin is loaded when the host starts; there is no hot
reload. Afterwards `taste_status` reports the packed version and the pinned
upstream commit.

### Updating (the part that trips people up)

pnpm pins a git dependency to the commit it resolved, in the profile's
`pnpm-lock.yaml`. So:

- **a new plugin version does not arrive on its own** — after the sync PR is
  merged, an existing install still points at the old commit;
- reinstalling from the plugin panel may not move that pin either;

To actually move it:

```bash
cd ~/.dsh/profiles/<profile>
pnpm update dsh-taste --lockfile-only   # re-resolve, lockfile only
pnpm install --frozen-lockfile          # materialise the new resolution
```

then restart DSH. Never copy files into `node_modules/dsh-taste` to "update":
it works until the next reinstall, which lays the directory back down from the
lockfile and loses the change.

## Tools

| Tool | What it does |
| --- | --- |
| `taste_status` | Self-check: plugin version, pinned upstream commit, both vendored skills, and node/Chrome/ffmpeg availability. Run this first when something looks wrong. |
| `taste_start` | Deals a palette and type pairing, prints a brand `:root`, lists type pairings, swaps a dealt palette, or deals a page plan (`mode: plan`). |
| `taste_style` | Deals distinct 2.6 opening directions from a brief and can render editable HTML/CSS with `--from`, `--start` and `--type`. |
| `taste_copy_lint` | Static copy scan: slop words, residue, device budgets, story shape, ask mappings, `[NEED]` placeholders and markdown leaks, with `file:line`. |
| `taste_consistency` | The real-browser gate: walks every screen at each width in headless Chrome and reports FAIL/WARN findings. |
| `taste_gate` | The finish gate: `start` arms a build; a plain run checks it and prints `GATE: PASS`, `OPEN`, `SETUP`, `ERROR`, `OFF` or `DONE`. `done` closes a build only with the user's words. |
| `taste_shoot` | Full-length screenshot of a page, plus one tile per section. |
| `taste_look` | The 2.6 review tool: screenshots and a report at desktop, tablet and phone widths, with optional breakpoint, media, motion and task checks. |
| `taste_run` | Escape hatch: any script below the vendored design skill (`scripts/perf.mjs`, `scripts/icons.mjs`, `tools/draw.mjs`, `assets/layout/deal.mjs`, …). |

Two of the checks are also slash commands, so they run without spending a token:

```
/taste-gate <page or URL> [--root <dir>] [--kind <kind>] [--rounds <n>] [--quick] [--done "<words>"] [--json]
/taste-gate --start <page or URL> [--kind <kind>] [--new]
/taste-lint <file or directory…> [--kind <kind>] [--category "<what is sold>"] [--year <year>] [--json]
```

Load the whole workflow with the primary skill (`/dsh-taste`) or work on copy
alone with `/taste-copywriting`.

### Reading the exit codes

A non-zero exit is a conclusion, not a failure, and the vocabulary differs per
script:

| Script | Exit codes |
| --- | --- |
| `copy-lint.mjs` | `0` clean, `1` findings, `2` usage or unreadable |
| `consistency.mjs` | `0` clean, `1` FAIL, `2` uncheckable or misuse, `130` interrupted |
| `gate.mjs` | `0` PASS/OFF/DONE, `1` FAIL or OPEN, `2` ERROR, `3` SETUP |
| `shoot.mjs`, `perf.mjs` | `0` ok, `1` usage error or missing file, `2` timeout |
| `start.mjs` | `0` ok, `1` or `2` invalid request or missing option |
| `style.mjs` | `0` ok, `1` invalid request or failed run, `2` usage |
| `look.mjs` | `0` ok, `1` layout breakage or failed task step, `2` incomplete run |

Tools report the state word and append `[exit code: N]`; only a spawn failure, a
timeout, an `ERROR` state, an aborted run, a usage exit or an unrecognized code
is treated as an error.

## Configuration

Override the bundle row in the profile's `cordis.patch.yml`:

```yaml
- id: dsh-taste
  name: dsh-taste
  config:
    # skillName: dsh-taste       # name the design skill is exposed under, and its /command
    # copywritingSkillName: taste-copywriting  # name of the independent copy skill
    # rank: 380                  # skill priority; lower wins
    # timeoutMs: 300000          # default deadline for a script run (10000-3600000)
    # graceMs: 10000             # subprocess termination grace (1000-120000)
    # nodePath: C:\Program Files\nodejs\node.exe
    # chromePath: C:\Program Files\Google\Chrome\Application\chrome.exe
    # stateDir: ~/.dsh/dsh-taste # writable state for recent deals and browser scratch
    # listScripts: false         # taste_status also prints the script inventory
```

- **`rank` 380** beats a user-level skill (400/500) but loses to a project-level
  one (100/200/300), so a project copy still overrides the plugin.
- **`copywritingSkillName`** defaults to `taste-copywriting`; both aliases must
  be distinct kebab-case names. Every other vendored skill keeps its upstream
  frontmatter name.
- **`nodePath`** resolves from the config value, then `DSH_TASTE_NODE`, then
  `DSH_NODE_EXECUTABLE`, then the harness's own interpreter. The runner sets
  `ELECTRON_RUN_AS_NODE=1` on the child, because in the packaged app
  `process.execPath` is the harness executable.
- **`chromePath`** is exported to the scripts as `CHROME_PATH`; without it
  upstream's own detection runs.
- **`stateDir`** defaults to `$DSH_TASTE_STATE`, then `$DSH_HOME/dsh-taste`, then
  `~/.dsh/dsh-taste`. The runner exports it as `TASTE_SKILL_RECENT` and
  `TASTE_SKILL_TMP` so upstream 2.6 never writes its recent deals or browser
  scratch files into the installed package. Pre-set `TASTE_SKILL_RECENT` and
  `TASTE_SKILL_TMP` values take precedence over those defaults.

## Requirements

- **Node 22+** (the harness supplies its own; `nodePath` overrides).
- **pnpm** only for development and re-vendoring; the installed plugin does not
  use a package manager at run time.
- A **Chrome, Edge or Chromium** binary for the browser scripts
  (`consistency`, `gate`, `shoot`, `perf`). They open localhost ports in the
  5200–5799 range, write state into `.taste-skill/` under the working directory,
  and reach the network (jsdelivr for icons, Wikimedia for photographs, Google
  Fonts for the type pairings).
- Optionally **ffmpeg** on `PATH` for WebP output.

The plugin installs none of these and needs no API keys.

## Languages

`locale/*.json` carries the Plugin Manager title and description. It ships the
eight languages DSH itself provides — `de`, `en`, `es`, `fr`, `ja`, `pt`, `ru`,
`zh` — plus `vi`. Plugin Manager resolves a language through its prefix chain
(`vi-VN` → `vi` → `en`), so a language without a file falls back to English
rather than failing.

When the plugin gains a user-visible capability, update every file: `pnpm test`
asserts that each locale carries the same `meta` keys as `locale/en.json`, that
every DSH language is present, and that no file declares a `meta.detail`
document that does not ship.

## Upstream sync

[`.github/workflows/upstream-sync.yml`](.github/workflows/upstream-sync.yml) runs
daily and on demand:

1. `pnpm vendor:check` resolves the upstream ref and compares the
   vendored tree's `treeHash` with the lock. Clean means silence.
2. On drift it bumps the patch version, re-vendors, pushes
   `chore/upstream-sync` and opens a pull request naming the new upstream commit.
   Nothing auto-merges.

Locally:

```bash
pnpm vendor          # re-vendor
pnpm vendor:check    # compare only; exit 1 on drift
```

### Versioning

The package version names the upstream release the plugin vendors: `2.6.0` is the
`taste-skill 2.6` tree in `skills/`. The daily sync bumps the patch, so a
re-vendor stays ordered above the release it refreshed; a new upstream minor is
set deliberately by hand. `pnpm test` asserts the generated manifest's
`pluginVersion` equals `package.json`, so bumping one without re-vendoring fails
the suite instead of shipping a manifest that disagrees with the package.

`upstream.config.json` declares the repository and ref; the immutable identity is
the commit in `upstream.lock.json`. The clone disables every line-ending
conversion and the copied tree is rejected if any text file contains a CR byte,
so the same bytes and the same `treeHash` come out on Windows and Linux.

## Development

```bash
pnpm install                     # installs TypeScript, tsx and @types/node only
pnpm build                       # tsc: lib/**/*.ts -> dist/**/*.js
pnpm typecheck                   # strict type check of lib, scripts and tests
pnpm test                        # builds, then runs the offline TypeScript suite
TASTE_BROWSER_TESTS=1 pnpm test  # adds the headless-Chrome test (slow, needs Chrome)
pnpm vendor:check                # vendored tree vs lock (needs network)
pnpm check:commits --range main..HEAD   # commit standard
```

All first-party source lives in TypeScript: `lib/`, `scripts/` and `test/`.
The only JavaScript the project ships is compiled `dist/` plus upstream's
untouched JavaScript files under `skills/` (`.mjs`, `.js`, and so on). `dist/`
is committed so a Git install works without a build step on the user's machine;
run `pnpm build` after changing `lib/`. `skills/` is generated — see
[NOTICE.md](NOTICE.md).

## License and attribution

MIT. Copyright (c) 2026 Phạm Văn Định.

This project is independent of, and not affiliated with,
[Leonxlnx/taste-skill](https://github.com/Leonxlnx/taste-skill). The skill text
bundled under `skills/` is vendored from that repository (MIT), copyright
Leonxlnx (Leon Lin) and contributors, and stays under that license; the upstream
text is copied to `skills/UPSTREAM-LICENSE.txt` on every re-vendor.
