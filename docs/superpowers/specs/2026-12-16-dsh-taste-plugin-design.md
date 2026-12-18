# DSH Taste — design

**Status:** historical design for the 2.5.1 port; kept as a record. The current
2.6 implementation uses TypeScript, pnpm and the expanded tool surface described
in the [README](../../../README.md).
**Date:** 2026-12-16
**Revision:** 3 — records the extension model (2026-12-17): DSH Taste is not only a port
**Repo:** `D:\DevSpace\dsh-taste`
**Upstream:** [Leonxlnx/taste-skill](https://github.com/Leonxlnx/taste-skill) (MIT). The copy under `refers/taste-skill` states version 2.5.1; the pinned commit is what actually identifies the vendored content.
**Reference port:** `refers/dsh-taste` v0.3.5 (architecture model; its script wiring is known-broken, see Constraints)

## Intent

Ship **DSH Taste** as a native DeepSeek Harness plugin: the home for this
project's design capability, of which the upstream `taste-skill` port is the
first shipped part. First-party features and skills live in `features/` beside
the vendored tree, so the plugin grows past a pure port without ever touching
upstream's bytes.

Upstream is a plain agent-skill repository: to use it you clone it, symlink it into a
host's skill directory, and hope the host substitutes the skill directory into 41
`<skill>` placeholders. This plugin removes all of that:

1. **The skill travels with the package.** A skill provider registers inside the DSH
   process and serves `design-taste-frontend` (exposed as `dsh-taste`) from the
   installed package directory — no clone, no symlink, no fixed path.
2. **The scripts become tools.** Upstream's ten `scripts/*.mjs` entry points are
   reachable as agent tools instead of hand-written `node <skill>/scripts/x.mjs`
   command lines.
3. **It re-packages itself from upstream.** A pinned vendor pipeline plus a daily
   GitHub Action detects upstream drift, re-vendors, bumps the patch version, and
   opens a PR.

The audience is a DSH user who wants pages built to the upstream standard: the tool
surface exists so the agent can run upstream's own checkers against its own output
instead of asserting quality in prose.

## Goals

- The skill is discoverable and loadable from the installed package, with its
  `references/`, `library/`, `scripts/`, and `assets/` readable at their real paths.
- Every upstream script is runnable through a tool, with no shell layer.
- First-party features and skills have a home the vendoring pipeline never
  reads, writes or hashes, so adding one cannot destabilise the port.
- The vendored tree is byte-identical to upstream, so drift detection is exact.
- Windows and Linux produce the same vendored bytes and the same `treeHash`.
- Zero third-party runtime dependencies: Node built-ins and DSH packages only.
- The plugin works on a machine with no upstream clone present.

## Non-goals

- Porting the moved skills (`gpt-taste`, `minimalist-ui`, `high-end-visual-design`,
  `industrial-brutalist-ui`, `stitch-design-taste`, `*-v1`, `*-v2-experimental`).
  Upstream moved them to `Leonxlnx/taste-skill-classics`; they are out of scope.
- Porting the image-generation skills (`brandkit`, `image-to-code`, `imagegen-*`),
  which live in `Leonxlnx/imagegen-skills`.
- A Claude-Code / Codex hook bridge. `gate.mjs --hook` is not called in v1 (see
  *Deferred: turn-end gate*).
- Shipping or running upstream's own test suite (`tests/*.mjs`, which needs the
  `yaml` npm package that upstream's repo does not declare).
- A Web UI panel, a marketplace listing, or a client-side component.

## Anti-goals

- **Editing upstream content on disk.** The vendored tree is a byte-for-byte copy. If
  we rewrite `<skill>` or strip `hooks:` on disk, `treeHash` stops matching upstream
  and every future sync becomes a manual merge. All adaptation happens at serve time.
- **Typing every script subcommand as a tool parameter.** Upstream has ten scripts and
  ~40 subcommands; a fully-typed surface would silently rot behind upstream. A typed
  surface for the hot path plus one validated generic runner is the ceiling.
- **Treating a non-zero exit as a tool failure.** Upstream's checkers exit 1 to mean
  "findings", 2 to mean "uncheckable". Reporting that as an execution error teaches the
  model the wrong thing.
- **Requiring the user to install Node, Chrome, or ffmpeg through us.** The plugin
  detects and reports what is missing; it does not install anything.

## Constraints (verified)

- Installed DSH is **0.3.0-rc.2** (`refers/research/esrc/dsh/package.json`); runtime
  Node requirement is `^24.22.3 || >=26.13.1`.
- DSH plugin surface (`refers/research/esrc`): `apply(ctx, config)` plus optional
  `name`, `inject`, `Config`; `ctx.skills.registerProvider(factory)`,
  `ctx.tools.register(defineTool({...}))`, `ctx.commands.register({...})`,
  `ctx.subprocess.spawn(spec)`, `ctx.on(event, listener)`, `ctx.effect(fn)`.
- `ctx.subprocess` is a fully-explicit seam: every stdio disposition, the `cwd`,
  `graceMs`, and the abort signal are on the spec; `argv` is never shell-interpreted.
  Collected streams are read with `handle.collected.stdout.readFrom(offset)` after
  `handle.done` settles.
- Skill record shape: `name` must match `^[a-z0-9]+(?:-[a-z0-9]+)*$`; `description` is
  required and non-empty; `invocation.modelInvocable` / `userInvocable` are required
  booleans; `provider` must equal the provider's `name`; `rank` is per-layer.
- Upstream ships **no `package.json`**, so it cannot be consumed as an npm dependency.
- Upstream's scripts resolve `ROOT` as `dirname(import.meta.url)/..` and read `assets/`,
  `library/`, `scripts/` as siblings, so the vendored layout must be preserved exactly.
- Upstream's `SKILL.md` frontmatter contains a Claude-Code `hooks:` block (a POSIX `sh`
  Stop hook with `${CLAUDE_SKILL_DIR}` / `${CLAUDE_PLUGIN_ROOT}` and hardcoded install
  paths) that DSH cannot use.
- Upstream's `SKILL.md` and `references/*.md` use the literal token `<skill>` (41
  occurrences) for the skill directory. DSH has no such variable.
- The reference port's four script tools target `scripts/draw.mjs`, `lint.mjs`,
  `inspect.mjs`, and `assets.mjs`, none of which exist in the commit it pins, so they
  fail with ENOENT. Its architecture is copied; its script inventory is not.
- Upstream needs a Chrome/Edge/Chromium binary for the browser scripts (auto-detected,
  `CHROME_PATH` override) and optional `ffmpeg` for WebP output. Browser scripts open
  localhost ports in the 5200–5799 range, write state into `.taste-skill/` under the
  working directory, and reach the network (jsdelivr, Wikimedia, Google Fonts).
- This machine's git has `core.autocrlf=true`, so a root `.gitattributes` is required:
  without it a Windows checkout rewrites the vendored tree, `treeHash` stops matching,
  and the vendor-integrity test fails. Upstream's own index stores `skills/taste-skill`
  as LF (983 `i/lf`, 151 `i/-text` binaries, zero CRLF), so declaring `skills/** -text`
  freezes exactly those bytes. The reference port ships the same file for the same
  reason.

## Approaches considered

**A. Vendored byte-identical tree + generated manifest + pinned vendor pipeline
(chosen).** Copy upstream's `skills/taste-skill/` into `skills/` with `vendor.mjs`,
record the pinned commit and per-directory `treeHash` in `upstream.lock.json`, parse
frontmatter once at vendor time into `skills/taste.manifest.json`, and serve from the
manifest at runtime. Adaptation (the `<skill>` token, the Claude hook block) happens at
serve time so the disk copy stays identical. Costs ~36 MB in the repository and a real
vendoring script. Buys exact drift detection, reproducible bytes across platforms, no
runtime YAML parsing, and self-updating.

**B. Do not vendor; point at an external clone.** A few hundred KB instead of 36 MB, but
`dsh plugin add github:...` fetches repository sources only, so a submodule is not
fetched; and even with a submodule, the scripts still need real sibling `assets/` and
`library/` directories. The user would have to clone upstream to a path we configure. It
breaks "install it and it runs", which is the whole point, so it is rejected.

**C. Rewrite `SKILL.md` into a DSH-native document.** Cleaner to read: `<skill>` gone,
hooks gone, upstream script paths replaced by tool names. But every upstream edit to
`SKILL.md` becomes a hand-merge, `treeHash` becomes meaningless for that file, and the
automatic sync the user asked for stops working. Rejected.

## Decision

Approach A. Within A, the tool surface is a typed hot path plus one generic runner
rather than one tool per script, because upstream's scripts have mode-style CLIs
(`start` 4 modes, `effects` 7, `moments` 6, `icons` 6, `photos` 5, `gate` 4) that would
otherwise need ~40 typed parameters and would drift on every upstream release.

## Extension model

DSH Taste is not only a port. Three trees, three owners:

| Tree | Owner | Rule |
| --- | --- | --- |
| `skills/` | upstream, through `scripts/vendor.mjs` | Generated. Never hand-edited. `treeHash` is verified byte-for-byte against upstream; `--check` reports any divergence as drift and the next sync rewrites the whole directory. |
| `features/` | this project | First-party features and skills, one directory each, with their own tests. The vendor pipeline never reads, writes or hashes it. |
| `lib/` | this project | The plugin surface that exposes either tree: provider, tools, commands, runner, config. |

Why the split: a first-party file placed in `skills/` fails CI immediately and is
deleted by the next re-vendor, so the two kinds of content cannot share a
directory. Anything this project writes belongs in `features/` and is wired from
`lib/`.

A first-party feature, when it lands, must:

- live entirely under `features/<name>/` and be imported by `lib/` — never from
  `skills/`;
- keep its own `node --test` coverage, offline by default;
- be described in `README.md` and, when user-visible, in every `locale/*.json`;
- be added to `package.json`'s `files` list, because npm packs only what that
  list names;
- never take the vendored skill's name (`cfg.skillName`, `dsh-taste` by default)
  in the skill catalog.

The provider serves the vendored skill only today. Registering first-party
skills is a future change to `lib/provider.js`; the split above is what keeps
that change small and non-destructive.

## Design

### Repository layout

```
dsh-taste/
  AGENTS.md                     # project instructions (English only)
  CONTRIBUTING.md               # commit message standard
  README.md                     # install, tools, config, upstream sync
  LICENSE                       # MIT, this project
  NOTICE.md                     # third-party content: upstream MIT + provenance
  package.json
  cordis.patch.yml              # bundle patch: inserts the plugin row
  .gitattributes                # forces LF in the repo; skills/** is never converted
  .gitignore
  .github/workflows/ci.yml              # tests on linux + windows
  .github/workflows/upstream-sync.yml   # daily drift check -> PR
  lib/
    index.js       # apply(), inject, wiring, dispose
    config.js      # resolveConfig(): validate + defaults
    provider.js    # skill provider: list(), get(), serve-time adaptation
    tools.js       # defineTool definitions + shared script runner
    commands.js    # /taste-gate, /taste-lint
    exec.js        # subprocess runner over ctx.subprocess
  features/                     # first-party features and skills (hand-written)
    README.md                   # the contract a feature must meet
  scripts/vendor.mjs            # the vendoring pipeline (--check mode)
  upstream.config.json          # upstream source declaration
  upstream.lock.json            # generated: pinned commit + treeHashes
  skills/                       # GENERATED — never hand-edited
    taste-skill/                # byte-identical upstream skill tree
    taste.manifest.json         # generated runtime data source
    UPSTREAM-LICENSE.txt        # upstream LICENSE, copied at vendor time
  docs/superpowers/specs/       # this design and later plans
  test/plugin.test.mjs          # node --test
```

`refers/` stays ignored by Git; the vendored copy under `skills/` is what ships.

### package.json and bundle

```json
{
  "name": "dsh-taste",
  "version": "2.5.1",
  "type": "module",
  "main": "./lib/index.js",
  "exports": {
    ".": "./lib/index.js",
    "./package.json": "./package.json",
    "./cordis.patch.yml": "./cordis.patch.yml"
  },
  "files": ["LICENSE", "NOTICE.md", "README.md", "cordis.patch.yml", "lib", "skills"],
  "dsh": { "bundle": { "patch": "./cordis.patch.yml" } },
  "engines": { "dsh": "^0.3.0-rc.2" },
  "scripts": {
    "vendor": "node scripts/vendor.mjs",
    "vendor:check": "node scripts/vendor.mjs --check",
    "test": "node --test test/*.test.mjs"
  }
}
```

Peer dependencies on `@deepseek-ai/cordis`, `@deepseek-ai/dsh-skill`,
`@deepseek-ai/dsh-tools`, `@deepseek-ai/dsh-commands`, and `@deepseek-ai/dsh-subprocess`
at the running version's range. They resolve from the DSH installation and are never
bundled. `engines.dsh` is the compatibility gate.

`cordis.patch.yml`:

```yaml
- insert:
    - id: dsh-taste
      name: dsh-taste
```

### Vendoring pipeline — `scripts/vendor.mjs`

`node scripts/vendor.mjs` writes; `node scripts/vendor.mjs --check` verifies and exits 1
on drift.

1. Read `upstream.config.json` and the previous `upstream.lock.json`.
2. Resolve the ref: `git ls-remote https://github.com/<repo>.git <ref>`, require a
   40-hex sha. In `--check` mode stop here (no clone) and compare against the lock.
3. Clone pinned and shallow, with line-ending conversion disabled:
   `git -c core.autocrlf=false -c core.eol=lf -c core.safecrlf=false clone --depth 1
   --branch <ref> <url> <tmp>`, then assert `git rev-parse HEAD === commit`.
4. Walk `skillsDir` (`skills/`) for immediate subdirectories, sorted by code point.
5. For each: require a `SKILL.md` with frontmatter `name`; skip and record entries named
   in `skip`. Replace `skills/<dir>` with the upstream copy, then run the CRLF assertion
   over the whole copied tree (`.md .json .yml .yaml .js .mjs .cjs .ts .tsx .css .html
   .htm .txt .sh`), failing on any `\r` byte.
6. Hash every file: `sha256` hex, first 16 chars, over `{ path, bytes, hash }` with
   `/`-separated relative paths, sorted by code point (never `localeCompare`). The
   directory `treeHash` is `sha256` of the sorted `path:hash` lines joined by `\n`.
7. Parse `SKILL.md` frontmatter with a small local parser (no YAML dependency) that
   handles `>`/`>-`/`>+`/`|`/`|-`/`|+` blocks, and record `bodyStart` (byte offset where
   the body begins) so the runtime can strip frontmatter without regex guesswork.
8. Copy upstream's root `LICENSE` to `skills/UPSTREAM-LICENSE.txt`.
9. Write `skills/taste.manifest.json` and `upstream.lock.json` (2-space JSON, trailing
   newline).
10. Remove the temp clone.

`--check` compares: the manifest exists; every recorded skill directory still exists and
its recomputed `treeHash` matches (this catches hand edits); every directory in
`upstream.lock.json`'s `upstreamDirs` is either present in the manifest or listed in
`skip`, and nothing extra is present. Any mismatch prints a drift list and exits 1.

`upstream.config.json` declares: `schemaVersion`, `sources[]` (`id`, `repo`, `ref`,
`skillsDir`, `primary`, `homepage`, `license`), and `skip`.

**Manifest schema** (`skills/taste.manifest.json`):

```
{ schemaVersion, pluginVersion, generatedAt, sources: [{ id, repo, ref, commit, homepage, license }],
  skipped: [{ dir, name?, reason }], skills: [Skill] }
Skill = { dir, name, description, whenToUse|null, modelInvocable, userInvocable,
          bodyStart, files, bytes, treeHash, primary }
```

**Lock schema** (`upstream.lock.json`):

```
{ schemaVersion, sources: [{ id, repo, ref, commit }], upstreamDirs: string[],
  skipped: [{ dir, name?, reason }], skills: [{ dir, name, files, treeHash }] }
```

`upstream.config.json` declares `ref: "main"` — a moving branch, so `--check` can detect
drift at all. The immutable identity is the commit recorded in `upstream.lock.json`, and
the vendored bytes match that commit exactly. Version strings are never hardcoded:
`README.md` and `NOTICE.md` name the pinned commit, and `taste_status` reports the commit
together with the version upstream states in its own frontmatter.

**Versioning.** The package version names the upstream release being vendored — `2.5.1`
is the `tasteskill 2.5.1` tree in `skills/`. `pluginVersion` is copied from
`package.json` at vendor time, and a test asserts the generated manifest still agrees
with the package, so a version bump without a re-vendor fails the suite instead of
shipping a manifest that contradicts the package.

### Serving the skill — `lib/provider.js`

`createSkillProvider(cfg, control)` returns `{ name: 'taste-provider', list, get }`.

- The provider reads the manifest once, cached by `mtimeMs`, and never parses YAML at
  runtime.
- `list(options)` returns `{ candidates, complete }`. Candidate fields: `name`
  (`cfg.skillName`), `description` from the manifest, `whenToUse` when present,
  `invocation: { modelInvocable, userInvocable }`, `source: 'bundled'`,
  `provider: 'taste-provider'`, `path` (absolute `SKILL.md`), `resourceBase:
  { kind: 'directory', path: <abs skill dir> }`, `rank: cfg.rank`, and an opaque
  `locator: { dir, treeHash }`. A missing or malformed manifest yields
  `{ candidates: [], complete: false }` rather than throwing, so a broken package never
  takes the skill registry down. Both `control.signal` and `options.signal` are honored.
- `get(candidate, options)` returns the skill or `undefined`. It rejects a candidate
  whose `locator.treeHash` no longer matches the loaded manifest, reads `SKILL.md`,
  strips the frontmatter using `bodyStart`, applies serve-time adaptation, and returns a
  definition whose `name` equals the candidate `name`.
- `modelInvocable` is re-read live from `SKILL.md` on every `list()`/`get()` (a regex
  over the frontmatter, no YAML parse), with the manifest value as the default. Nothing
  in DSH 0.3.0-rc.2 writes `disable-model-invocation` — no skill-explorer panel ships
  with it — so this is defensive rather than wired: one small read, and correct the
  moment a host does support the toggle. The vendored file lives inside the installed
  package, so a reinstall overwrites it either way.
- Read failures are swallowed for the invocation field only; a failure to read the body
  makes `get()` return `undefined`.

**Serve-time adaptation** (the only place upstream text changes):

1. Replace every `<skill>` in the served body with the absolute skill directory, written
   with forward slashes so it is valid inside the doc's quoted command lines on both
   Windows and POSIX.
2. Prepend a short preamble that (a) defines `<skill>` for the whole skill, including
   the `references/*.md` files the model reads directly from disk where no substitution
   can happen, and (b) lists the absolute path of the skill directory so the model can
   resolve relative reads.
3. Append an index of the skill's own files (`references/*.md`, `scripts/*.mjs`) with
   absolute paths, so the model does not have to guess names.
4. The Claude `hooks:` block is already removed by frontmatter stripping; nothing else
   about the body is altered.

### Configuration — `lib/config.js`

`resolveConfig(config)` validates eagerly at activation and throws on a bad value (never
silently clamps). All fields optional:

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `skillName` | string | `dsh-taste` | Exposed skill/command name. `/^[a-z0-9]+(?:-[a-z0-9]+)*$/`, ≤64. |
| `rank` | integer 1–10000 | `380` | Wins over user-level skills (400/500), loses to project-level (100/200/300). |
| `timeoutMs` | integer 10000–3600000 | `300000` | Default deadline; the generic runner uses it. |
| `graceMs` | integer 1000–120000 | `10000` | Passed to the subprocess seam's `graceMs`. |
| `nodePath` | string | `DSH_NODE_EXECUTABLE ?? process.execPath` | Interpreter for the scripts; env override `DSH_TASTE_NODE` wins last. |
| `chromePath` | string | unset | Exported as `CHROME_PATH` to spawned scripts when set. |
| `listScripts` | boolean | `false` | When true, `taste_status` also prints the script inventory. |

Per-tool deadlines (declared `timeoutMs` on the tool definition, passed through to the
runner): `taste_status` 15 s, `taste_start` 120 s, `taste_copy_lint` 180 s,
`taste_shoot` 300 s, `taste_consistency` 600 s, `taste_gate` 600 s, `taste_run`
`cfg.timeoutMs`.

### Script execution — `lib/exec.js`

One runner, used by every tool and command:

- The interpreter is `cfg.nodePath`, defaulting to `DSH_NODE_EXECUTABLE ?? process.execPath`.
  In the packaged app `process.execPath` is the Harness executable, which behaves as Node
  only because `ELECTRON_RUN_AS_NODE=1` is inherited. The runner sets that variable
  explicitly on the child instead of relying on inheritance, and `taste_status` proves
  the interpreter by running it with `--version`.
- `argv = [cfg.nodePath, <abs script path>, ...positional, ...flags]` — never a shell,
  never string interpolation. The script path is always resolved inside the vendored
  skill directory; a path escaping it is rejected before spawn.
- `cwd` is the calling session's working directory (the builder verifies the exact
  accessor against the installed 0.3.0-rc.2 API; `ctx.workingDirectory` is the fallback
  when the session header is unavailable).
- `stdio`: `stdin: 'ignore'`; `stdout` collect with an 8 MiB in-memory cap and a 64 MiB
  spill file; `stderr` collect with a 2 MiB cap and a 16 MiB spill file. Upstream's
  `consistency.mjs` emits large JSON, so truncation must degrade to a spill path rather
  than fail the call.
- Deadline: `AbortSignal.any([exec.signal, AbortSignal.timeout(deadline)])`, recorded
  so the result can distinguish "timed out" from "cancelled by the caller".
- After `done` settles, both readers are read from offset 0. The canonical returned value
  is `{ ok, state, exitCode, signal, timedOut, argv, stdout, stderr, truncated,
  spillPath }`, where `argv` omits the interpreter and `state` is the per-script
  interpretation below.
- `env`: the parent environment plus `CHROME_PATH` when configured, plus
  `TASTE_SKILL_*` passthrough.

### Tools — `lib/tools.js`

Shared behaviour: every tool declares `output.schema` and a `render` that returns text
blocks. A non-zero exit is **not** an error — it is data in the canonical value. The
renderer appends the DSH-conventional `[exit code: N]` marker last, preceded by the
script's own state word, because upstream's scripts do not share one exit vocabulary:

| Script | Exit codes |
| --- | --- |
| `copy-lint.mjs` | `0` clean, `1` findings, `2` usage or unreadable |
| `consistency.mjs` | `0` clean, `1` FAIL, `2` uncheckable or misuse, `130` interrupted |
| `gate.mjs` | `0` PASS/OFF/DONE, `1` FAIL or OPEN, `2` ERROR, `3` SETUP |
| `shoot.mjs`, `perf.mjs` | `0` ok, `1` usage error or missing file, `2` timeout |
| `start.mjs`, `photos.mjs`, `icons.mjs`, `moments.mjs`, `effects.mjs` | `0` ok, non-zero invalid ask |

`state` is derived from the script plus the exit code — `PASS`, `FAIL`, `OPEN`, `SETUP`,
`FINDINGS`, `CLEAN`, `USAGE`, `ERROR`, `TIMED_OUT` — and it is what the renderer words
and what the commands branch on. Only a spawn failure, a missing script, a timeout, or an
unrecognized non-zero code is an execution error.

| Tool | Script | Parameters |
| --- | --- | --- |
| `taste_status` | — | none. Reports plugin version, upstream commit, skill directory, skill file counts, detected Chrome and ffmpeg, node path, manifest health. |
| `taste_start` | `scripts/start.mjs` | `mode` (required: `deal`\|`css`\|`brand`\|`types`), `page`, `trade`, `palette`, `type`, `bg`, `ink`, `accent`, `surface`, `muted`, `radius`, `mono`, `dark`, `light`, `axis`, `typesOnly`, `noRecent`, `history`, `force`, `args[].` |
| `taste_copy_lint` | `scripts/copy-lint.mjs` | `targets` (required, ≥1), `kind`, `year`, `json`, `args[].` |
| `taste_consistency` | `scripts/consistency.mjs` | `target` (required), `widths`, `rhythmWidths`, `profile`, `page`, `category`, `audience`, `place`, `products`, `primary`, `knownBrand`, `quick`, `out`, `root`, `port`, `json`, `noSweep`, `noSlow`, `noReduced`, `noHidden`, `noGl`, `noVisuals`, `noAddress`, `noRhythm`, `noRhythmExpand`, `noMotionHooks`, `noTiles`, `args[].` |
| `taste_gate` | `scripts/gate.mjs` | `target`, `root`, `kind`, `category`, `primary`, `rounds`, `new`, `done`, `quick`, `profile`, `json`, `args[].` |
| `taste_shoot` | `scripts/shoot.mjs` | `url` (required), `out` (required), `width`, `height`, `profile`, `dark`, `reduced`, `wait`, `port`, `root`, `tiles`, `noTiles`, `args[].` |
| `taste_run` | any `.mjs` under the skill | `script` (required, relative path under the skill directory, e.g. `scripts/perf.mjs`, `assets/layout/deal.mjs`), `args[]` (required, passed verbatim after the script). Validated: the resolved real path must be inside the vendored skill directory, the file must exist and end in `.mjs`. |

`taste_run` is the deliberate escape hatch covering `perf.mjs`, `icons.mjs`,
`photos.mjs`, `moments.mjs`, `effects.mjs`, and the maintenance scripts under
`assets/` (`layout/deal.mjs`, `layout/check.mjs`). Typed tools never take precedence
over it: when upstream changes a flag, `taste_run` still works, and the typed tools are
fixed forward in a normal release.

Every tool sets `isConcurrencySafe` to false: the browser scripts allocate ports in
shared ranges and write state into the same `.taste-skill/` directory.

### Commands — `lib/commands.js`

Two argument-free-of-model commands, because they are the checks run repeatedly and
their output is self-explanatory:

- `/taste-gate [args…]` → `taste_gate`, with flags parsed into the same parameter shape.
- `/taste-lint <path…> [--kind <kind>] [--json]` → `taste_copy_lint`.

Flags are parsed locally: `--flag`, `--flag=value`, and `--key value`; only double
quotes group an argument; backslashes are preserved (Windows paths). An unrecognized
flag and its value are passed through verbatim. A command renders `kind: 'error'` only
for a usage exit (`2` on `copy-lint`/`consistency`), a spawn failure, a timeout, or a
throw. Every conclusion a script can reach is `kind: 'success'` — including `gate.mjs`
exit 1 (FAIL or OPEN) and exit 3 (SETUP) — because those are the answers that were asked
for. Missing required arguments render the usage hint as `kind: 'error'`.

The skill itself is user-invocable, so `/dsh-taste` loads it without a tool round trip.

### Deferred: turn-end gate

DSH has a serial `agent/turn-stopping` extension point and `agent.steer()`, so the
equivalent of Claude Code's Stop hook is reachable. It is deliberately **out of v1
scope**. Upstream's hook mode spends rounds against `.taste-skill/gate.json` with
`stop_hook_active` and IDLE guards, and a naive listener that ran `gate.mjs` on every
turn end would burn those rounds and then report `OPEN` for a build the model never
touched. Doing it properly means calling upstream's hook protocol and reproducing its
invariants — a feature of its own. Until then `taste_gate` and `/taste-gate` are the
only paths.

### Tests — `test/plugin.test.mjs`

`node --test`, no test framework, no third-party imports.

- A fake `ctx` exposing `skills.registerProvider`, `tools.register`,
  `commands.register`, `subprocess.spawn` (a shim over `node:child_process` that returns
  the seam's handle shape), `on`, and `logger`, with each `register` returning a
  disposer.
- Registration: one provider, seven tools, two commands; `inject` names resolve.
- Catalog: exactly one candidate, named by `cfg.skillName`, at `cfg.rank`, with
  `resourceBase` pointing at the vendored directory.
- `get()`: frontmatter stripped (no `name:` line, no `hooks:` block), every `<skill>`
  replaced, preamble and file index present, `name` unchanged.
- Live toggle: rewriting `disable-model-invocation` in a scratch copy flips
  `modelInvocable` without restarting.
- Unknown candidate returns `undefined`; a candidate whose `treeHash` is stale returns
  `undefined`.
- Config validation: every invalid value throws; every default is asserted.
- Command parsing: quoted Windows path, `--flag=value`, missing value error, unknown
  flag passthrough.
- Exit-code convention: a script exiting 1 produces a success result whose text carries
  the findings explanation and the `[exit code: 1]` marker.
- Real-script smoke tests, offline: `start.mjs types --page software`, and
  `copy-lint.mjs` against an authored fixture page (one clean, one with planted
  findings). Only these are offline. Browser-dependent scripts (`consistency`, `gate`,
  `shoot`, `perf`) are gated on `TASTE_BROWSER_TESTS=1` **and** a detected Chrome-family
  binary: GitHub runners do have Chrome, and those scripts reach the network, with
  `gate.mjs` alone budgeting 570 s, so they never run in the default test pass.
- Vendor integrity: recompute every `treeHash` from `skills/` and compare with
  `upstream.lock.json` (offline, no network).

### CI

- `ci.yml` — on push and PR: `npm test` (no browser, no network) on `ubuntu-latest` and
  `windows-latest`, Node pinned to the DSH-supported line, plus
  `node scripts/vendor.mjs --check` on Linux only (it needs network for `ls-remote`).
- `ci-browser.yml` — separate, nightly and manual: `TASTE_BROWSER_TESTS=1 npm test` on
  `ubuntu-latest` with a generous timeout, so browser flakiness never blocks the main
  signal.
- `upstream-sync.yml` — daily and manual: run `vendor.mjs --check`; on drift, re-vendor,
  bump the patch version in `package.json`, commit to a branch, and open a PR whose body
  names the new upstream commit and the changed directories. No auto-merge.

### Documentation and licensing

- `README.md` (English): what the plugin is, install, the update trap (pnpm pins git
  dependencies to the resolved commit; update with `pnpm update <name> --lockfile-only`
  then `pnpm install --frozen-lockfile`, never by copying files into `node_modules`),
  the tool table, the exit-code vocabulary, configuration, requirements (Node 22+,
  Chrome-family browser, optional ffmpeg), and how upstream sync works.
- `NOTICE.md`: upstream provenance, the vendored paths, the upstream MIT license text
  location, and the statement that `skills/` is generated and must not be hand-edited.
- `LICENSE`: MIT for this project.

## What is left to the builder

- The exact session working-directory accessor in 0.3.0-rc.2 (`session.header.cwd` vs
  `ctx.workingDirectory`) — verify against the installed package source, not memory.
- Confirm the parameter-schema key spelling accepted by `defineTool` for the installed
  version, and whether `output.schema` may be `{ type: 'object', additionalProperties:
  true }`.
- Exact peer-dependency ranges for the five `@deepseek-ai/*` packages at 0.3.0-rc.2.
- The spill caps and per-tool deadlines above are starting points; tune after measuring
  a real `consistency.mjs --json` run.
- The precise wording of the preamble, file index, and exit-code explanation.
- Fixture pages for the linter and browser smoke tests.
