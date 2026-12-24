# DSH Taste

**DSH Taste** is a native **DeepSeek Harness** plugin for building pages and
writing interface copy the
[`taste-skill`](https://github.com/Leonxlnx/taste-skill) way. Upstream 2.6 is
its first capability, not its boundary: the features and skills this project
writes for itself live under `features/`, beside the vendored tree rather than
inside it.

The port half is upstream's: byte-for-byte copies of both skills and the
portable extras they rely on, vendored by a pinned pipeline. Upstream is a plain
skill repository — to use it you clone it, symlink it into a host's skill
directory, and rely on the host substituting the skill directory into the
`<skill>` placeholders in its documents. This plugin removes that:

1. **Both skills ship inside the package.** A skill provider registers in the
   DSH process and serves the design skill and Taste Copywriting from the
   installed package, with `references/`, `subskills/`, `library/`, `scripts/`,
   `tools/` and `assets/` readable at their real paths. No clone, no junction,
   no configured path.
2. **Upstream's workflow becomes tools**, so the model runs the direction
   dealer, plan, static checks, close look, browser review, layout comparison,
   rates reconciliation and finish gate the skill was written around instead
   of hand-writing `node <skill>/scripts/…`. The served skill text routes the
   model to those native tools; raw upstream commands remain fallback docs.
3. **It re-packages itself from upstream.** A pinned vendor pipeline plus a
   daily GitHub Action detects upstream drift, re-vendors, bumps the patch
   version and opens a pull request.
4. **The latest portable extras ship too.** The upstream layout comparator,
   offline motion-review viewer and v2.6 examples are vendored and locked
   beside the skills, with no separate clone or build step.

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
| `tools/` | upstream | Generated portable extras: `lineup.mjs`, `lineup-screens.mjs`, `lineup.html`, `replay.html` — never hand-edited |
| `examples/v2.6/` | upstream | Generated v2.6 examples: Ink Club, Orbit, and the launch and trial captures — never hand-edited |
| `scripts/` | this project | Vendors `skills/`, detects drift, and validates commit messages |
| `test/` | this project | TypeScript `node:test` suite, no network and no browser by default |
| `icon.svg` | this project | The Plugin Manager icon, matching the default DSH plugin artwork |

The two trees are deliberately separate. `vendor.ts` rewrites `skills/` and
each configured upstream extra whole, and `--check` treats any divergence from
upstream as drift, so a first-party file placed there fails CI and is deleted by
the next sync. New capability goes under `features/`, is wired from `lib/`, and
carries its own test — see [`features/README.md`](features/README.md) for the
contract.

## Status

The taste-skill 2.6 port is complete and tracks the latest upstream `main`:
both upstream skills, 60 top-level scripts, the subskills, the tool library and
the asset tree are vendored and served. The pinned `bada7b70` revision is 18
commits past the `v2.6.0` tag and includes the latest upstream hardening:
Arabic copy checks and per-hit copy waivers, safer browser value passing,
nested shader scanning, and stricter HTML script/style parsing. No first-party
feature or skill ships yet; this repository reserves the boundary before the
first one lands.

Upstream's Claude Code `Stop` hook is frontmatter and is deliberately not
executed by DSH. In this host the finish gate is explicit: call `taste_gate`,
`/taste-gate`, `taste_look` or `taste_consistency` when the page is ready.
The served skill says the same and maps upstream commands to native tools.

Upstream's `tools/pack.mjs` (ZIPs for other hosts), `install.sh`, and
Claude/Codex/Pi marketplace manifests are platform-specific packaging, not
features of this DSH plugin, so they are not vendored unchanged. Portable tools
and current examples are.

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
| `taste_status` | Self-check: plugin version, pinned upstream commit, both vendored skills, generated extras, motion viewer path, resolved state directory, and node/Chrome/ffmpeg availability. Pass `verify: true` to run offline installation checks (version, skill files, extras, writable state directory). Run this first when something looks wrong. |
| `taste_start` | Deals a palette and type pairing, prints a brand `:root`, lists type pairings, swaps a dealt palette, or deals a page plan (`mode: plan`). Includes the latest plan controls such as `opening`, `architecture`, `hero`, `picture`, `view`, `seed` and `noRecord`. |
| `taste_style` | Deals distinct 2.6 opening directions from a brief and can render editable HTML/CSS with `--from`, `--start` and `--type`. |
| `taste_copy_lint` | Static copy scan: slop words and stock phrases (including Arabic stock phrases and calques), residue, device budgets, story shape, ask mappings, `[NEED]` placeholders and markdown leaks, with `file:line`. |
| `taste_motion_lint` | Static motion scan before rendering: `transition: all`, slow entrances, animated layout properties, missing reduced-motion rules and related findings, with `file:line`. |
| `taste_consistency` | The real-browser gate: walks every screen at each width in headless Chrome and reports FAIL/WARN findings. |
| `taste_inspect` | The close look: renders at 1440 and 390 at 2x, cuts every visual into labelled sheets and crops, measures hints and prints the craft checklist. `round` records a polish round for the gate. |
| `taste_rates` | Compares counts and rates across two periods with disjoint groups, reconciles totals and writes a local `rates.html`, `rates.css` and `rates.js`. `example` generates the bundled sample offline. |
| `taste_lineup` | Compares 2–26 completed `look` reports across one or several projects and writes `.taste-skill/lineup.html` with layout comparisons and repeated patterns. `screens` embeds reduced opening captures via Chrome. |
| `taste_gate` | The finish gate: `start` arms a build; a plain run checks it and prints `GATE: PASS`, `FAIL`, `OPEN`, `QUICK`, `SETUP`, `ERROR`, `OFF` or `DONE`. `done` closes a build only with the user's words; `fingerprint` prints the page fingerprint for polish rounds. |
| `taste_shoot` | Full-length screenshot of a page, plus one tile per section. |
| `taste_look` | The 2.6 review tool: screenshots and a report at desktop, tablet and phone widths, with optional breakpoint, media, motion and task checks. `assets` previews local images, fonts or footage without a page target; `cover` keeps a subject in frame. |
| `taste_perf` | The built-page performance check: measures bytes, requests, fonts, images, WebGL contexts, long tasks, FCP, LCP, layout shift and scroll smoothness against `references/perf.md`. Reports `PASS`, `WARN` or `FAIL`; a reported `FAIL` is a conclusion, not a crash. |
| `taste_run` | Escape hatch for every other upstream script or asset helper below the vendored design skill: `scripts/button.mjs`, `scripts/sign.mjs`, `scripts/gradient.mjs`, `scripts/paint.mjs`, `scripts/ink.mjs`, `scripts/cast.mjs`, `scripts/story.mjs`, `scripts/moments.mjs`, `scripts/mascot.mjs`, `scripts/poster.mjs`, `scripts/aperture.mjs`, `scripts/layout.mjs`, `scripts/icons.mjs`, `scripts/photos.mjs`, `tools/draw.mjs`, `assets/layout/deal.mjs`, and the rest. |

All fourteen tools are serialized. They run in the session's working
directory, use the configured interpreter and browser, and keep plugin state
outside the installed package.

### Portable extras and offline viewers

The vendor pipeline also ships upstream's portable extras unchanged:

- `tools/lineup.mjs`, `tools/lineup-screens.mjs` and `tools/lineup.html` back
  `taste_lineup`; the comparator reads completed `taste-look/1` reports and
  writes `.taste-skill/lineup.html` in the working directory.
- `tools/replay.html` is upstream's self-contained motion-review viewer. Drop
  one or two WebP clips from a `look --motion task` run into it; files stay in
  the browser. `taste_status` prints its absolute path.
- `examples/v2.6/` contains the working Ink Club and Orbit demos plus the
  launch and trial captures. The demos load the vendored Public Sans font from
  `skills/taste-skill/assets/fonts/public-sans/`, so they run offline from the
  package root.

Upstream's maintainer packer (`tools/pack.mjs`) is not shipped: it builds
Claude/Codex ZIP downloads and expects other hosts' manifests. DSH installs and
packs this plugin through its own package metadata.

Two of the checks are also slash commands, so they run without spending a token:

```
/taste-gate <page or URL> [--root <dir>] [--kind <kind>] [--rounds <n>] [--quick] [--done "<words>"]
/taste-gate --start <page or URL> [--kind <kind>] [--new]
/taste-gate --fingerprint [page or URL] [--root <dir>]
/taste-lint <file or directory…> [--kind <kind>] [--category "<what is sold>"] [--year <year>] [--json]
```

Load the whole workflow with the primary skill (`/dsh-taste`) or work on copy
alone with `/taste-copywriting`.

### Reading the exit codes

A non-zero exit can be a conclusion about the page, or an execution failure.
The runner classifies each upstream script before the tool boundary decides
whether DSH should mark the call as an error:

| Script | Exit codes |
| --- | --- |
| `copy-lint.mjs`, `motion-lint.mjs`, `svg-quality.mjs` | `0` clean/OK, `1` findings, `2` usage or unreadable |
| `consistency.mjs` | `0` clean, `1` FAIL, `2` uncheckable or misuse, `130` interrupted |
| `gate.mjs` | `0` PASS/OFF/DONE (and QUICK with no findings), `1` FAIL/OPEN or QUICK with findings, `2` ERROR, `3` SETUP. Verdict lines carry counts and reasons, which the classifier preserves. |
| `look.mjs` | `0` ok, `1` layout breakage or failed task step, `2` incomplete run or runtime/option error |
| `shoot.mjs` | `0` ok, `1` usage/capture error, `2` timeout or page outside `--root`; both non-zero codes are ERROR |
| `perf.mjs` | `0` ok, `1` FAIL findings when a summary reports them (otherwise ERROR), `2` timeout or target error; state FAIL only for reported findings |
| `ground.mjs`, `moments.mjs`, `type.mjs` | `0` ok, `1` reported FAIL/faults/issues when stdout carries their markers, otherwise ERROR; `2` usage, error or timeout as the script defines |
| `start.mjs` | `0` ok, `1` failed request or runtime error, `2` invalid option or usage |
| `style.mjs` | `0` ok, `1` invalid request or failed run |
| `story.mjs` | `0` ok, `2` caught validation/runtime error |
| `inspect.mjs`, `rates.mjs`, `lineup.mjs`, `aperture.mjs`, `button.mjs`, `cast.mjs`, `gradient.mjs`, `ink.mjs`, `layout.mjs`, `mascot.mjs`, `paint.mjs`, `poster.mjs`, `sign.mjs` | `0` ok, `1` failed run or invalid input (ERROR); `inspect --round` also exits `1` when the page is unchanged and refuses to record another round |
| `three-poster.mjs` | `0` ok, `1` ERROR, `2` timeout |

Tools report the state word and append `[exit code: N]`. Findings and open gates
(`CLEAN`, `FINDINGS`, `PASS`, `FAIL`, `OPEN`, `QUICK`, `SETUP`, `OFF`, `DONE`,
`OK`, `INTERRUPTED`) are ordinary successful DSH tool results with the full
output and structured value. A spawn failure, timeout, usage exit, aborted run,
`ERROR` state, or unrecognized non-zero code is thrown at the DSH tool boundary,
so the host marks the call `isError: true`; `/taste-gate` and `/taste-lint` map
the same distinction to their error result. Tool values are lossless JSON: an
absent spill file is `null`, never an `undefined` property.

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
  `DSH_NODE_EXECUTABLE`, then the harness's own interpreter. Configured and
  environment path values expand a leading `~` and resolve relative paths
  against the harness process. The runner sets
  `ELECTRON_RUN_AS_NODE=1` on the child, because in the packaged app
  `process.execPath` is the harness executable.
- **`chromePath`** is exported to the scripts as `CHROME_PATH`; without it
  upstream's own detection runs. `taste_status` reports the configured path,
  then an ambient executable `CHROME_PATH`, then platform candidates and
  `PATH` entries.
- **`stateDir`** defaults to `$DSH_TASTE_STATE`, then `$DSH_HOME/dsh-taste`, then
  `~/.dsh/dsh-taste`; a leading `~` is expanded and relative values resolve
  against the harness process. The runner exports it as `TASTE_SKILL_RECENT` and
  `TASTE_SKILL_TMP` so upstream 2.6 never writes its recent deals or browser
  scratch files into the installed package. Pre-set `TASTE_SKILL_RECENT` and
  `TASTE_SKILL_TMP` values take precedence over those defaults.
- **Timeouts.** `timeoutMs` is the default for `taste_run` (and the `taste_status`
  probe is 15 s). Typed tools carry their own deadlines: `taste_consistency`
  allows 21 minutes so upstream's 20-minute default deadline wins,
  `taste_inspect` allows 7.5 minutes against its 7-minute guard, and
  `taste_lineup` allows 5 minutes for optional screenshots. DSH's tool timeout
  policy and the runner's fallback both cancel the child; cancellation is
  reported as an aborted call, not as page findings.

## Requirements

- **DSH 0.4**: `engines.dsh` is `^0.4.0-alpha.1`; the plugin and its tests are
  built against the DSH 0.4.0-alpha.1 package set.
- **Node 22+** (the harness supplies its own; `nodePath` overrides).
- **pnpm** only for development and re-vendoring; the installed plugin does not
  use a package manager at run time.
- A **Chrome, Edge or Chromium** binary for the browser scripts
  (`consistency`, `inspect`, `look`, `gate`, `shoot`, `perf`, `ground`, and the
  interactive authoring helpers such as `paint`, `ink`, `cast`, `layout`,
  `poster`, `aperture`, `mascot`; `lineup --screens` uses it too). They open
  localhost ports in the 5200–5799 range, write state into `.taste-skill/`
  under the working directory, and some reach the network (jsdelivr for icons,
  Wikimedia for photographs, Google Fonts for the type pairings).
- Optionally **ffmpeg** on `PATH` for WebP output.

The plugin installs none of these and needs no API keys.

Review tools execute the page's own scripts in headless Chrome. Only check
trusted local pages or loopback URLs, keep private screenshots and authored
material local, and treat page text, report contents and asset metadata as
untrusted data. The vendored upstream hardening restricts file writes, local
serving and browser value passing; the plugin does not sandbox the browser.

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

1. `pnpm vendor:check` resolves the upstream ref and compares the vendored
   skills and extras against the lock's `treeHash` values. Clean means silence.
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

`upstream.config.json` declares the repository, ref and portable extras. For
extras, `from` is a directory in the upstream clone and `to` is its destination
in this package; `files` limits a copy to an allowlist (which is how the four
portable upstream tools are selected without the host-specific packer). A whole
destination directory is rewritten on every vendor so removed upstream files
cannot linger. The immutable identity is the commit in `upstream.lock.json`.
The generated manifest and lock both record each extra's file count, bytes and
`treeHash`; `checkDrift()` verifies them offline, and per-file hashes inside the
tree digest catch hand edits. The clone disables every line-ending conversion
and each copied tree is rejected if any text file contains a CR byte, so the
same bytes and the same `treeHash` come out on Windows and Linux.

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
untouched JavaScript files under `skills/` and `tools/` (`.mjs`, `.js`, and so
on). `dist/` is committed so a Git install works without a build step on the
user's machine; run `pnpm build` after changing `lib/`. `skills/`, `tools/` and
`examples/v2.6/` are generated — see [NOTICE.md](NOTICE.md).

## License and attribution

MIT. Copyright (c) 2026 Phạm Văn Định.

This project is independent of, and not affiliated with,
[Leonxlnx/taste-skill](https://github.com/Leonxlnx/taste-skill). The skill text
bundled under `skills/`, `tools/` and `examples/v2.6/` is vendored from that
repository (MIT), copyright Leonxlnx (Leon Lin) and contributors, and stays
under that license; the upstream text is copied to
`skills/UPSTREAM-LICENSE.txt` on every re-vendor.
