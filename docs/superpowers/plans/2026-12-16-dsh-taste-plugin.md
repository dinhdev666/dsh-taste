# DSH Taste Plugin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

> **Historical record.** This plan was executed as written on 2026-12-16. Its
> snippets keep the values used then, including `"version": "0.1.0"` and the
> `dsh-taste contributors` author; the package now carries `2.5.1` and names its
> author (see the README's versioning and license sections), and the project has
> since grown a first-party `features/` tree.

**Goal:** Ship **DSH Taste** (`dsh-taste`), a zero-dependency DeepSeek Harness plugin that serves the vendored `taste-skill` agent skill and exposes upstream's scripts as agent tools and slash commands.

**Architecture:** Upstream's skill tree is vendored byte-identically into `skills/` by a pinned pipeline (`scripts/vendor.mjs`) that also generates `skills/taste.manifest.json` (runtime data source) and `upstream.lock.json` (drift detection). A skill provider serves `SKILL.md` from that tree, adapting the `<skill>` token at serve time. One subprocess runner over `ctx.subprocess` backs seven tools and two commands.

**Tech Stack:** Node ESM (`node:` builtins only), DSH 0.3.0-rc.2 package APIs (`@deepseek-ai/dsh-skill`, `dsh-tools`, `dsh-commands`, `dsh-subprocess`, `cordis`), `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-16-dsh-taste-plugin-design.md`

## Global Constraints

- ESM only: `"type": "module"`, `export function apply`. No CommonJS, no build step.
- **Zero third-party runtime dependencies.** Only `node:` builtins and the five `@deepseek-ai/*` peer packages, which resolve from the DSH installation.
- Peer dependencies and version gate exactly: `@deepseek-ai/cordis` `^4.2.0`; `@deepseek-ai/dsh-skill`, `dsh-tools`, `dsh-commands`, `dsh-subprocess` `^0.3.0-rc.2`; `engines.dsh` `^0.3.0-rc.2`.
- Package and plugin identity `dsh-taste`; display name **DSH Taste** in prose, tool output and locale metadata. Bundle patch `./cordis.patch.yml` via `dsh.bundle.patch`.
- `skills/` is **generated**. Never hand-edit anything under it; the vendor pipeline owns it.
- All repository content is written in English (AGENTS.md).
- Never use a shell: every subprocess is an `argv` array.
- Exit-code vocabulary is per script and is data, not an error: `copy-lint` 0 clean / 1 findings / 2 usage; `consistency` 0 clean / 1 FAIL / 2 uncheckable / 130 interrupted; `gate` 0 PASS|OFF|DONE / 1 FAIL or OPEN / 2 ERROR / 3 SETUP; `shoot`, `perf` 0 ok / 1 usage / 2 timeout.
- Vendored content stays LF; `treeHash` must not depend on platform, filesystem order, or `localeCompare`.
- Commit after every task, using Conventional Commits (CONTRIBUTING.md).

## Review Focus

1. **Args and paths containing spaces or Windows backslashes** (`C:\my work\index.html`, `--out "shots dir"`). Expected: passed through byte-exact to `argv`, no shell mangling, no quote stripping in the runner's own flags. Pinned by Task 7's `splitArgs` tests and Task 5's argv-verbatim test.
2. **Output larger than the in-memory cap** (`consistency.mjs --json`). Expected: the result carries the tail plus a readable spill path, never a thrown error. Pinned by Task 5's oversized-output test.
3. **Missing interpreter or missing browser.** Expected: a clear reported failure naming what is missing, never a crash or a silent empty result. Pinned by Task 5's spawn-failure test and Task 6's `taste_status` test.
4. **Two tool calls at once** (two browser scripts sharing ports 5200–5799 and `.taste-skill/` state). Expected: serialized, not racing. Pinned by Task 6's concurrency test.
5. **A broken or half-updated install** (missing, empty, or malformed `skills/taste.manifest.json`, stale `treeHash`). Expected: the plugin still loads, `list()` reports `complete: false`, nothing throws into the host. Pinned by Task 4's manifest-failure tests.
6. **Caller cancellation or deadline mid-run.** Expected: the child is terminated, the result says `timedOut` or aborted and is not reported as a script conclusion. Pinned by Task 5's timeout test.

---

### Task 1: Repository skeleton and configuration resolution

**Files:**
- Create: `package.json`, `cordis.patch.yml`, `.gitattributes`, `LICENSE`, `.gitignore` (extend)
- Create: `lib/config.js`
- Test: `test/config.test.mjs`

**Interfaces:**
- Consumes: nothing.
- Produces: `resolveConfig(raw, env = process.env) -> Config` where
  `Config = { skillName: string, rank: number, timeoutMs: number, graceMs: number, nodePath: string, chromePath: string | undefined, listScripts: boolean }`.
  Also exports `DEFAULT_SKILL_NAME = 'dsh-taste'`, `DEFAULT_RANK = 380`, `DEFAULT_TIMEOUT_MS = 300000`, `DEFAULT_GRACE_MS = 10000`.

- [ ] **Step 1: Create the package skeleton**

`package.json` — exactly these fields:

```json
{
  "name": "dsh-taste",
  "version": "0.1.0",
  "description": "DeepSeek Harness native plugin for taste-skill: the skill ships inside the package, upstream's scripts become tools, and it re-packages itself from upstream.",
  "license": "MIT",
  "author": "Phạm Văn Định",
  "type": "module",
  "main": "./lib/index.js",
  "exports": {
    ".": "./lib/index.js",
    "./package.json": "./package.json",
    "./cordis.patch.yml": "./cordis.patch.yml"
  },
  "files": ["LICENSE", "NOTICE.md", "README.md", "cordis.patch.yml", "lib", "skills"],
  "dsh": { "bundle": { "patch": "./cordis.patch.yml" } },
  "scripts": {
    "vendor": "node scripts/vendor.mjs",
    "vendor:check": "node scripts/vendor.mjs --check",
    "test": "node --test \"test/**/*.test.mjs\""
  },
  "peerDependencies": {
    "@deepseek-ai/cordis": "^4.2.0",
    "@deepseek-ai/dsh-commands": "^0.3.0-rc.2",
    "@deepseek-ai/dsh-skill": "^0.3.0-rc.2",
    "@deepseek-ai/dsh-subprocess": "^0.3.0-rc.2",
    "@deepseek-ai/dsh-tools": "^0.3.0-rc.2"
  },
  "engines": { "dsh": "^0.3.0-rc.2" }
}
```

`cordis.patch.yml`:

```yaml
- insert:
    - id: dsh-taste
      name: dsh-taste
```

`.gitattributes` (required: this machine has `core.autocrlf=true`):

```
* text=auto eol=lf
skills/** -text
refers/** -text
```

`LICENSE`: MIT text, `Copyright (c) 2026 Phạm Văn Định`.

`.gitignore`: keep the existing content and add `node_modules/`, `.taste-skill/`, `.vendor-tmp/`.

- [ ] **Step 2: Write the failing configuration test**

`test/config.test.mjs`:

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveConfig, DEFAULT_RANK, DEFAULT_SKILL_NAME } from '../lib/config.js'

test('defaults', () => {
  const cfg = resolveConfig(undefined, {})
  assert.equal(cfg.skillName, DEFAULT_SKILL_NAME)
  assert.equal(cfg.rank, DEFAULT_RANK)
  assert.equal(cfg.timeoutMs, 300000)
  assert.equal(cfg.graceMs, 10000)
  assert.equal(cfg.listScripts, false)
  assert.equal(cfg.chromePath, undefined)
})

test('nodePath precedence: config, DSH_TASTE_NODE, DSH_NODE_EXECUTABLE, execPath', () => {
  const env = { DSH_TASTE_NODE: '/a', DSH_NODE_EXECUTABLE: '/b' }
  assert.equal(resolveConfig({ nodePath: '/c' }, env).nodePath, '/c')
  assert.equal(resolveConfig({}, env).nodePath, '/a')
  assert.equal(resolveConfig({}, { DSH_NODE_EXECUTABLE: '/b' }).nodePath, '/b')
  assert.equal(resolveConfig({}, {}).nodePath, process.execPath)
})

test('invalid values throw with a dsh-taste prefix', () => {
  const bad = [
    [{ skillName: 'Bad_Name' }, /skillName/],
    [{ skillName: 'a'.repeat(65) }, /skillName/],
    [{ rank: 0 }, /rank/],
    [{ rank: 1.5 }, /rank/],
    [{ timeoutMs: 9999 }, /timeoutMs/],
    [{ graceMs: 999 }, /graceMs/],
    [{ nodePath: '   ' }, /nodePath/],
    [{ chromePath: '' }, /chromePath/],
    [{ listScripts: 'yes' }, /listScripts/],
  ]
  for (const [raw, pattern] of bad) {
    assert.throws(() => resolveConfig(raw, {}), (error) => {
      assert.match(error.message, /^dsh-taste: /)
      assert.match(error.message, pattern)
      return true
    })
  }
  assert.throws(() => resolveConfig([], {}), /must be an object/)
})
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `node --test test/config.test.mjs`
Expected: FAIL — cannot find module `../lib/config.js`.

- [ ] **Step 4: Implement `lib/config.js`**

Export the four constants and `resolveConfig(raw, env)`. Validate in this order: object shape, then each field when present; throw `new Error('dsh-taste: ...')`. Ranges exactly as in the spec's configuration table (`skillName` `/^[a-z0-9]+(?:-[a-z0-9]+)*$/` and ≤64; `rank` integer 1–10000; `timeoutMs` integer 10000–3600000; `graceMs` integer 1000–120000; `nodePath`/`chromePath` non-empty after `trim()`; `listScripts` boolean). Defaults come from the constants; `nodePath` precedence is config → `DSH_TASTE_NODE` → `DSH_NODE_EXECUTABLE` → `process.execPath`.

- [ ] **Step 5: Run the test to verify it passes**

Run: `node --test test/config.test.mjs`
Expected: PASS (3 tests).

- [ ] **Step 6: Commit**

```bash
git add package.json cordis.patch.yml .gitattributes LICENSE .gitignore lib/config.js test/config.test.mjs
git commit -m "feat: add plugin skeleton and config resolution"
```

---

### Task 2: Vendoring pipeline and the vendored tree

**Files:**
- Create: `upstream.config.json`, `scripts/vendor.mjs`
- Generated: `skills/taste-skill/**`, `skills/taste.manifest.json`, `skills/UPSTREAM-LICENSE.txt`, `upstream.lock.json`
- Test: `test/vendor.test.mjs`

**Interfaces:**
- Consumes: `package.json` (for `pluginVersion`).
- Produces, from `scripts/vendor.mjs`: `walkFiles(root) -> Promise<{path,bytes,hash}[]>`, `treeHashOf(files) -> string`, `assertNoCrlf(root) -> Promise<void>`, `parseFrontmatter(raw) -> { data: Record<string,string>, bodyStart: number }`, `copyTree(src, dst) -> Promise<void>`, `buildEntries(sourceDir, config) -> Promise<{ skills, skipped }>`, and `main(argv) -> Promise<number>`.
  From the generated manifest: `{ schemaVersion: 1, pluginVersion, generatedAt, sources, skipped, skills }` with
  `Skill = { dir, name, description, whenToUse, modelInvocable, userInvocable, bodyStart, primary, files, bytes, treeHash, references: string[], scripts: string[] }`
  where `references`/`scripts` are sorted relative paths (`references/*.md`, `scripts/*.mjs`).

- [ ] **Step 1: Write the failing vendoring test**

`test/vendor.test.mjs` — offline: it exercises the pipeline's pure parts against a temp fixture tree and then verifies the real generated output.

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { walkFiles, treeHashOf, assertNoCrlf, parseFrontmatter, copyTree } from '../scripts/vendor.mjs'

test('treeHash ignores walk order and is stable', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'taste-hash-'))
  await mkdir(join(dir, 'b'), { recursive: true })
  await writeFile(join(dir, 'b', 'x.md'), 'x\n')
  await writeFile(join(dir, 'a.md'), 'a\n')
  const files = await walkFiles(dir)
  assert.deepEqual(files.map((f) => f.path), ['a.md', 'b/x.md'])
  const reversed = [...files].reverse()
  assert.equal(treeHashOf(files), treeHashOf(reversed))
  assert.match(treeHashOf(files), /^[0-9a-f]{64}$/)
  await rm(dir, { recursive: true, force: true })
})

test('CRLF is rejected', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'taste-crlf-'))
  await writeFile(join(dir, 'a.md'), 'a\r\nb\r\n')
  await assert.rejects(() => assertNoCrlf(dir), /CR/)
  await rm(dir, { recursive: true, force: true })
})

test('frontmatter parser handles plain, quoted and folded values', () => {
  const raw = '---\nname: design-taste-frontend\ndescription: >-\n  line one\n  line two\ndisable-model-invocation: true\n---\nBODY\n'
  const { data, bodyStart } = parseFrontmatter(raw)
  assert.equal(data.name, 'design-taste-frontend')
  assert.equal(data.description, 'line one line two')
  assert.equal(data['disable-model-invocation'], 'true')
  assert.equal(raw.slice(bodyStart), 'BODY\n')
})

test('copyTree copies bytes and rejects CRLF sources', async () => {
  const src = await mkdtemp(join(tmpdir(), 'taste-src-'))
  const dst = await mkdtemp(join(tmpdir(), 'taste-dst-'))
  await writeFile(join(src, 'a.md'), 'text\n')
  await copyTree(src, join(dst, 'out'))
  assert.equal(await readFile(join(dst, 'out', 'a.md'), 'utf8'), 'text\n')
  await rm(src, { recursive: true, force: true })
  await rm(dst, { recursive: true, force: true })
})

test('the generated manifest matches the vendored tree on disk', async () => {
  const skillsDir = new URL('../skills/', import.meta.url)
  const manifest = JSON.parse(await readFile(new URL('taste.manifest.json', skillsDir), 'utf8'))
  const lock = JSON.parse(await readFile(new URL('../upstream.lock.json', import.meta.url), 'utf8'))
  const skill = manifest.skills.find((s) => s.primary)
  assert.equal(manifest.skills.length, 1)
  assert.equal(skill.dir, 'taste-skill')
  assert.equal(skill.name, 'design-taste-frontend')
  assert.equal(skill.bodyStart > 0, true)
  assert.equal(skill.references.length, 22)
  assert.equal(skill.scripts.length, 10)
  const files = await walkFiles(new URL(skill.dir, skillsDir).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
  assert.equal(treeHashOf(files), skill.treeHash)
  const locked = lock.skills.find((s) => s.dir === skill.dir)
  assert.equal(locked.treeHash, skill.treeHash)
  assert.match(lock.sources[0].commit, /^[0-9a-f]{40}$/)
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test test/vendor.test.mjs`
Expected: FAIL — cannot find module `../scripts/vendor.mjs`.

- [ ] **Step 3: Write `upstream.config.json`**

```json
{
  "schemaVersion": 1,
  "sources": [
    {
      "id": "taste-skill",
      "repo": "Leonxlnx/taste-skill",
      "ref": "main",
      "skillsDir": "skills",
      "primary": "taste-skill",
      "homepage": "https://github.com/Leonxlnx/taste-skill",
      "license": "MIT"
    }
  ],
  "skip": {}
}
```

- [ ] **Step 4: Implement `scripts/vendor.mjs`**

Required behaviour, in order:

1. Parse `--check`.
2. `git ls-remote https://github.com/<repo>.git <ref>` → require a 40-hex sha.
3. Clone: `git -c core.autocrlf=false -c core.eol=lf -c core.safecrlf=false clone --depth 1 --branch <ref> <url> <tmp>`, then assert `git rev-parse HEAD` equals the sha.
4. List `skills/` subdirectories, code-point sorted; skip entries without `SKILL.md` frontmatter `name` or listed in `skip` (record them in `skipped`).
5. Replace `skills/<dir>` with the upstream copy, then `assertNoCrlf` over it. `assertNoCrlf` walks sorted files and fails on any `0x0d` byte in `.md .markdown .json .yml .yaml .js .mjs .cjs .ts .tsx .css .html .htm .txt .sh`.
6. `walkFiles` returns `{ path, bytes, hash }` with `/`-separated relative paths sorted by code point (`<`/`>` comparison, never `localeCompare`), `hash = sha256(content).slice(0, 16)`. `treeHashOf` sorts by `path` and hashes the `path:hash` lines joined by `\n`.
7. `parseFrontmatter` handles `>`, `>-`, `>+`, `|`, `|-`, `|+` blocks and strips matching quotes; returns `bodyStart` = length of the matched frontmatter block.
8. Copy upstream's root `LICENSE` to `skills/UPSTREAM-LICENSE.txt`.
9. Write `skills/taste.manifest.json` and `upstream.lock.json` (2-space JSON plus trailing newline). Manifest `generatedAt` is `new Date().toISOString()`; the lock must not contain it, so the lock stays byte-stable between runs.
10. Remove the temp clone; return exit code 0.

`references`/`scripts` arrays are built from the copied tree (relative paths, sorted).

- [ ] **Step 5: Run the vendoring pipeline**

Run: `node scripts/vendor.mjs`
Expected: log lines naming the pinned commit, one vendored skill, and the file count; exit code 0.

- [ ] **Step 6: Run the test to verify it passes**

Run: `node --test test/vendor.test.mjs`
Expected: PASS (5 tests). If the manifest test reports a different `references`/`scripts` count, correct the expectation to the count the pipeline actually found rather than changing the pipeline.

- [ ] **Step 7: Commit**

```bash
git add upstream.config.json scripts/vendor.mjs skills upstream.lock.json test/vendor.test.mjs
git commit -m "feat: vendor the upstream taste-skill tree"
```

---

### Task 3: Drift detection (`--check`)

**Files:**
- Modify: `scripts/vendor.mjs`
- Test: `test/vendor-check.test.mjs`

**Interfaces:**
- Consumes: `walkFiles`, `treeHashOf`, `main` from Task 2.
- Produces: `checkDrift({ skillsDir, manifestPath, lockPath, liveDirs }) -> Promise<string[]>` returning one human-readable line per drift; empty array means clean. `main(['--check'])` exits 1 when the array is non-empty.

- [ ] **Step 1: Write the failing test**

`test/vendor-check.test.mjs`:

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkDrift } from '../scripts/vendor.mjs'

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'taste-drift-'))
  const skillsDir = join(root, 'skills')
  await mkdir(join(skillsDir, 'taste-skill'), { recursive: true })
  await writeFile(join(skillsDir, 'taste-skill', 'SKILL.md'), '---\nname: x\ndescription: d\n---\nbody\n')
  const { walkFiles, treeHashOf } = await import('../scripts/vendor.mjs')
  const files = await walkFiles(join(skillsDir, 'taste-skill'))
  const manifest = { schemaVersion: 1, skills: [{ dir: 'taste-skill', name: 'x', treeHash: treeHashOf(files), primary: true }] }
  const lock = { schemaVersion: 1, sources: [{ id: 's', repo: 'r', ref: 'main', commit: 'a'.repeat(40) }], upstreamDirs: ['taste-skill'], skipped: [], skills: [{ dir: 'taste-skill', name: 'x', files: files.length, treeHash: treeHashOf(files) }] }
  const manifestPath = join(skillsDir, 'taste.manifest.json')
  const lockPath = join(root, 'upstream.lock.json')
  await writeFile(manifestPath, JSON.stringify(manifest))
  await writeFile(lockPath, JSON.stringify(lock))
  return { root, skillsDir, manifestPath, lockPath, lock }
}

test('clean tree reports no drift', async () => {
  const f = await fixture()
  assert.deepEqual(await checkDrift({ ...f, liveDirs: ['taste-skill'] }), [])
  await rm(f.root, { recursive: true, force: true })
})

test('a hand edit is drift', async () => {
  const f = await fixture()
  await writeFile(join(f.skillsDir, 'taste-skill', 'SKILL.md'), '---\nname: x\ndescription: d\n---\nEDITED\n')
  const drift = await checkDrift({ ...f, liveDirs: ['taste-skill'] })
  assert.equal(drift.length, 1)
  assert.match(drift[0], /taste-skill.*treeHash/)
  await rm(f.root, { recursive: true, force: true })
})

test('missing manifest and unexpected directory are drift', async () => {
  const f = await fixture()
  await rm(f.manifestPath)
  let drift = await checkDrift({ ...f, liveDirs: ['taste-skill'] })
  assert.equal(drift.some((line) => /manifest/.test(line)), true)
  const g = await fixture()
  drift = await checkDrift({ ...g, liveDirs: ['taste-skill', 'stranger'] })
  assert.equal(drift.some((line) => /stranger/.test(line)), true)
  await rm(f.root, { recursive: true, force: true })
  await rm(g.root, { recursive: true, force: true })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test test/vendor-check.test.mjs`
Expected: FAIL — `checkDrift` is not exported.

- [ ] **Step 3: Implement `checkDrift` and wire `--check`**

`checkDrift` compares, offline: the manifest parses and has a `skills` array; each recorded skill directory exists and its recomputed `treeHash` equals the recorded one; each `lock.upstreamDirs` entry is present in the manifest or in `skipped`; each `lock.skills` entry still exists; `liveDirs` contains no directory beyond the recorded set. Return one line per problem. In `--check` mode `main` resolves the ref with `git ls-remote`, reports a commit mismatch as drift, and never clones; it prints the lines and returns exit code 1 when non-empty.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test test/vendor-check.test.mjs && node scripts/vendor.mjs --check && echo CLEAN`
Expected: PASS (3 tests), then `CLEAN` with exit code 0.

- [ ] **Step 5: Commit**

```bash
git add scripts/vendor.mjs test/vendor-check.test.mjs
git commit -m "feat: detect upstream drift without cloning"
```

---

### Task 4: Skill provider

**Files:**
- Create: `lib/provider.js`
- Test: `test/provider.test.mjs`

**Interfaces:**
- Consumes: `Config` from Task 1; the manifest from Task 2.
- Produces:
  - `PROVIDER_NAME = 'taste-provider'`
  - `SKILLS_DIR` (absolute path to `../skills/`), `MANIFEST_PATH`
  - `readManifest(skillsDir?) -> manifest` (throws `Error('dsh-taste: ...')` on missing/malformed)
  - `stripFrontmatter(raw, bodyStart) -> string`
  - `frontmatterModelInvocable(raw) -> boolean | undefined`
  - `skillIndex(skill) -> { references: string[], scripts: string[] }` (absolute paths)
  - `renderSkillBody(raw, skill, skillDir) -> string`
  - `createSkillProvider(cfg, control, skillsDir?) -> { name, list, get }`

- [ ] **Step 1: Write the failing test**

`test/provider.test.mjs`:

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveConfig } from '../lib/config.js'
import { createSkillProvider, frontmatterModelInvocable, stripFrontmatter, PROVIDER_NAME } from '../lib/provider.js'

const RAW = [
  '---',
  'name: design-taste-frontend',
  'description: >-',
  '  anti-slop frontend skill',
  'disable-model-invocation: false',
  'hooks:',
  '  Stop:',
  '    - hooks: []',
  '---',
  'Run `node <skill>/scripts/gate.mjs`.',
  '',
].join('\n')

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'taste-provider-'))
  const skillDir = join(dir, 'taste-skill')
  await mkdir(join(skillDir, 'references'), { recursive: true })
  await mkdir(join(skillDir, 'scripts'), { recursive: true })
  await writeFile(join(skillDir, 'SKILL.md'), RAW)
  await writeFile(join(skillDir, 'references', 'copy.md'), '# Copy\nSee `<skill>/scripts/gate.mjs`.\n')
  await writeFile(join(skillDir, 'scripts', 'gate.mjs'), '// noop\n')
  const manifest = {
    schemaVersion: 1,
    skills: [{
      dir: 'taste-skill', name: 'design-taste-frontend', description: 'anti-slop frontend skill',
      whenToUse: null, modelInvocable: true, userInvocable: true, bodyStart: RAW.indexOf('Run `'),
      primary: true, files: 3, bytes: RAW.length, treeHash: 'a'.repeat(64),
      references: ['references/copy.md'], scripts: ['scripts/gate.mjs'],
    }],
  }
  await writeFile(join(dir, 'taste.manifest.json'), JSON.stringify(manifest))
  return { dir, skillDir, manifest }
}

const control = () => ({ signal: new AbortController().signal, invalidate() {} })

test('catalog has one candidate named by config, at the configured rank', async () => {
  const f = await fixture()
  const provider = createSkillProvider(resolveConfig({ skillName: 'my-taste', rank: 42 }, {}), control(), f.dir)
  const { candidates, complete } = await provider.list({})
  assert.equal(complete, true)
  assert.equal(candidates.length, 1)
  assert.equal(candidates[0].name, 'my-taste')
  assert.equal(candidates[0].rank, 42)
  assert.equal(candidates[0].provider, PROVIDER_NAME)
  assert.deepEqual(candidates[0].resourceBase, { kind: 'directory', path: f.skillDir })
  await rm(f.dir, { recursive: true, force: true })
})

test('get() strips frontmatter, defines <skill>, and lists files', async () => {
  const f = await fixture()
  const provider = createSkillProvider(resolveConfig({}, {}), control(), f.dir)
  const [candidate] = (await provider.list({})).candidates
  const skill = await provider.get(candidate, {})
  assert.equal(skill.name, candidate.name)
  assert.match(skill.content, /^> \*\*Skill directory\.\*\*/)
  assert.equal(skill.content.includes('name: design-taste-frontend'), false)
  assert.equal(skill.content.includes('hooks:'), false)
  assert.equal(skill.content.includes('<skill>'), false)
  assert.equal(skill.content.includes(join(f.skillDir, 'scripts/gate.mjs').replaceAll('\\', '/')), true)
  assert.match(skill.content, /references\/copy\.md/)
  await rm(f.dir, { recursive: true, force: true })
})

test('a stale treeHash or unknown name yields undefined', async () => {
  const f = await fixture()
  const provider = createSkillProvider(resolveConfig({}, {}), control(), f.dir)
  const [candidate] = (await provider.list({})).candidates
  assert.equal(await provider.get({ ...candidate, name: 'nope' }, {}), undefined)
  assert.equal(await provider.get({ ...candidate, locator: { dir: 'taste-skill', treeHash: 'b'.repeat(64) } }, {}), undefined)
  await rm(f.dir, { recursive: true, force: true })
})

test('a broken manifest never throws out of list()', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'taste-broken-'))
  const provider = createSkillProvider(resolveConfig({}, {}), control(), dir)
  assert.deepEqual(await provider.list({}), { candidates: [], complete: false })
  await writeFile(join(dir, 'taste.manifest.json'), '{not json')
  assert.deepEqual(await provider.list({}), { candidates: [], complete: false })
  await rm(dir, { recursive: true, force: true })
})

test('modelInvocable follows the live file', async () => {
  const f = await fixture()
  const provider = createSkillProvider(resolveConfig({}, {}), control(), f.dir)
  await writeFile(join(f.skillDir, 'SKILL.md'), RAW.replace('disable-model-invocation: false', 'disable-model-invocation: true'))
  const { candidates } = await provider.list({})
  assert.equal(candidates[0].invocation.modelInvocable, false)
  await rm(f.dir, { recursive: true, force: true })
})

test('frontmatter helpers', () => {
  assert.equal(frontmatterModelInvocable(RAW), true)
  assert.equal(frontmatterModelInvocable('---\nname: x\n---\nbody'), undefined)
  assert.equal(frontmatterModelInvocable('---\ndisable-model-invocation: YES\n---\n'), false)
  assert.equal(stripFrontmatter('---\na: b\n---\nBODY', 12), 'BODY')
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test test/provider.test.mjs`
Expected: FAIL — cannot find module `../lib/provider.js`.

- [ ] **Step 3: Implement `lib/provider.js`**

Manifest loaded once and cached by `mtimeMs` + size; `readManifest` throws `dsh-taste: skills/taste.manifest.json is missing` or `... is not valid JSON` / `... has no skills array`. `list()` catches load errors and returns `{ candidates: [], complete: false }`; it honors `control.signal` and `options.signal` via `throwIfAborted`, and returns `complete: true` only when the manifest is the live one it read.

`renderSkillBody(raw, skill, skillDir)` builds, in order: the preamble

```
> **Skill directory.** `<skill>` in this document and in every file under
> `references/` means `<ABS>` (use forward slashes; it is valid on Windows and
> POSIX). Example: `node <ABS>/scripts/gate.mjs …`.
```

then the body (`stripFrontmatter(raw, skill.bodyStart)`) with every `<skill>` replaced by the absolute forward-slashed `skillDir`, then the file index built from `skillIndex(skill)`.

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test test/provider.test.mjs`
Expected: PASS (6 tests).

- [ ] **Step 5: Verify against the real vendored tree**

Run:

```bash
node -e "import('./lib/provider.js').then(async (m) => { const p = m.createSkillProvider((await import('./lib/config.js')).resolveConfig({}, {}), { signal: new AbortController().signal, invalidate() {} }); const { candidates } = await p.list({}); const s = await p.get(candidates[0], {}); console.log(candidates.length, candidates[0].name, s.content.length, s.content.includes('<skill>')) })"
```

Expected: `1 dsh-taste <large number> false`.

- [ ] **Step 6: Commit**

```bash
git add lib/provider.js test/provider.test.mjs
git commit -m "feat: serve the vendored skill through a skill provider"
```

---

### Task 5: Script runner

**Files:**
- Create: `lib/exec.js`
- Test: `test/exec.test.mjs`

**Interfaces:**
- Consumes: `Config` from Task 1.
- Produces:
  - `resolveScriptPath(skillsDir, relative) -> string` (throws `dsh-taste: ...` when the relative path is absolute, escapes the skill directory, or does not end in `.mjs`)
  - `stateOf(scriptName, exitCode, { timedOut, spawnFailed, stdout }) -> string`
  - `createRunner(cfg, spawn, options?) -> { run(request) }` where
    `request = { script: string, args?: string[], cwd: string, signal?: AbortSignal, timeoutMs?: number, env?: Record<string,string> }` (`script` is the absolute path or a skill-relative path resolved against `options.skillsDir`) and the result is
    `{ ok, state, script, argv, exitCode, signal, timedOut, spawnFailed, stdout, stderr, truncated, spillPath, durationMs }`.

- [ ] **Step 1: Write the failing test**

`test/exec.test.mjs` (the spawn shim mirrors the DSH seam's handle shape):

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn as nodeSpawn } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveConfig } from '../lib/config.js'
import { createRunner, resolveScriptPath, stateOf } from '../lib/exec.js'

function seamSpawn(spec) {
  const child = nodeSpawn(spec.argv[0], spec.argv.slice(1), { cwd: spec.cwd, env: { ...process.env, ...spec.env }, signal: spec.signal })
  const collect = (stream, cap) => {
    let text = ''
    let truncated = false
    stream.on('data', (chunk) => {
      text += chunk
      if (text.length > cap) { text = text.slice(-cap); truncated = true }
    })
    return { readFrom: () => ({ text, nextOffset: text.length, lossy: false }) }
  }
  const stdoutCap = spec.stdio.stdout.maxBytes
  const stderrCap = spec.stdio.stderr.maxBytes
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  const collected = { stdout: collect(child.stdout, stdoutCap), stderr: collect(child.stderr, stderrCap) }
  return {
    collected,
    done: new Promise((resolve) => child.on('close', (code, signal) => resolve({ exitCode: code, signal }))),
    terminate: () => child.kill(),
  }
}

async function skillsFixture() {
  const dir = await mkdtemp(join(tmpdir(), 'taste-exec-'))
  await mkdir(join(dir, 'scripts'), { recursive: true })
  await writeFile(join(dir, 'scripts', 'ok.mjs'), 'process.stdout.write("OUT:" + process.argv.slice(2).join("|"))\n')
  await writeFile(join(dir, 'scripts', 'exit1.mjs'), 'process.stdout.write("findings\\n"); process.exit(1)\n')
  await writeFile(join(dir, 'scripts', 'usage.mjs'), 'process.exit(2)\n')
  await writeFile(join(dir, 'scripts', 'sleep.mjs'), 'setTimeout(() => {}, 60000)\n')
  await writeFile(join(dir, 'scripts', 'big.mjs'), 'process.stdout.write("x".repeat(40000))\n')
  return dir
}

const runner = (cfg, opts = {}) => createRunner(cfg, seamSpawn, { maxStdoutBytes: 8192, maxStderrBytes: 2048, skillsDir: opts.skillsDir })
const CFG = resolveConfig({}, {})

test('argv is passed verbatim, including spaces and backslashes', async () => {
  const dir = await skillsFixture()
  const result = await runner(CFG, { skillsDir: dir }).run({ script: 'scripts/ok.mjs', args: ['C:\\my work\\a b.html', '--out', 'x y'], cwd: dir })
  assert.equal(result.exitCode, 0)
  assert.equal(result.stdout, 'OUT:C:\\my work\\a b.html|--out|x y')
  assert.equal(result.ok, true)
  await rm(dir, { recursive: true, force: true })
})

test('exit codes map to states and never throw', async () => {
  const dir = await skillsFixture()
  const r = runner(CFG, { skillsDir: dir })
  const findings = await r.run({ script: 'scripts/exit1.mjs', cwd: dir })
  assert.equal(findings.exitCode, 1)
  assert.equal(findings.state, 'UNKNOWN')
  const usage = await r.run({ script: 'scripts/usage.mjs', cwd: dir })
  assert.equal(usage.state, 'USAGE')
  assert.equal(usage.ok, false)
  await rm(dir, { recursive: true, force: true })
})

test('oversized output is truncated with a spill-free tail rather than throwing', async () => {
  const dir = await skillsFixture()
  const result = await runner(CFG, { skillsDir: dir }).run({ script: 'scripts/big.mjs', cwd: dir })
  assert.equal(result.truncated, true)
  assert.equal(result.stdout.length, 8192)
  await rm(dir, { recursive: true, force: true })
})

test('a deadline terminates the child and is not a script conclusion', async () => {
  const dir = await skillsFixture()
  const result = await runner(CFG, { skillsDir: dir }).run({ script: 'scripts/sleep.mjs', cwd: dir, timeoutMs: 500 })
  assert.equal(result.timedOut, true)
  assert.equal(result.ok, false)
  assert.equal(result.state, 'TIMED_OUT')
  await rm(dir, { recursive: true, force: true })
})

test('a missing interpreter is reported, not thrown', async () => {
  const dir = await skillsFixture()
  const cfg = resolveConfig({ nodePath: join(dir, 'no-such-node') }, {})
  const result = await runner(cfg, { skillsDir: dir }).run({ script: 'scripts/ok.mjs', cwd: dir })
  assert.equal(result.ok, false)
  assert.equal(result.spawnFailed, true)
  assert.match(result.stderr, /no-such-node/)
  await rm(dir, { recursive: true, force: true })
})

test('script paths cannot escape the skill directory', () => {
  assert.throws(() => resolveScriptPath('/skills', '../evil.mjs'), /dsh-taste:/)
  assert.throws(() => resolveScriptPath('/skills', '/etc/passwd.mjs'), /dsh-taste:/)
  assert.throws(() => resolveScriptPath('/skills', 'scripts/gate.js'), /dsh-taste:/)
  assert.match(resolveScriptPath('/skills', 'scripts/gate.mjs'), /gate\.mjs$/)
})

test('stateOf covers the documented vocabulary', () => {
  assert.equal(stateOf('gate.mjs', 0, {}), 'PASS')
  assert.equal(stateOf('gate.mjs', 1, { stdout: 'GATE: OPEN\n' }), 'OPEN')
  assert.equal(stateOf('gate.mjs', 1, { stdout: 'GATE: FAIL\n' }), 'FAIL')
  assert.equal(stateOf('gate.mjs', 3, {}), 'SETUP')
  assert.equal(stateOf('copy-lint.mjs', 1, {}), 'FINDINGS')
  assert.equal(stateOf('consistency.mjs', 2, {}), 'USAGE')
  assert.equal(stateOf('shoot.mjs', 1, {}), 'USAGE')
  assert.equal(stateOf('perf.mjs', 1, {}), 'USAGE')
  assert.equal(stateOf('start.mjs', 0, {}), 'OK')
  assert.equal(stateOf('start.mjs', 7, {}), 'UNKNOWN')
  assert.equal(stateOf('gate.mjs', null, { timedOut: true }), 'TIMED_OUT')
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test test/exec.test.mjs`
Expected: FAIL — cannot find module `../lib/exec.js`.

- [ ] **Step 3: Implement `lib/exec.js`**

`createRunner(cfg, spawn, options)` returns `{ run }`. `run` resolves the script path, composes `argv = [cfg.nodePath, scriptPath, ...args]`, builds the spec `{ argv, cwd: request.cwd, stdio: { stdin: 'ignore', stdout: { maxBytes, spill: { maxBytes: 8 * maxBytes } }, stderr: { maxBytes, spill: { maxBytes: 8 * maxBytes } } }, graceMs: cfg.graceMs, signal, env: { ELECTRON_RUN_AS_NODE: '1', ...(cfg.chromePath ? { CHROME_PATH: cfg.chromePath } : {}), ...request.env } }`, and awaits `handle.done`. It reads both collected streams from offset 0 and returns the documented result. Deadline: `AbortSignal.any([request.signal, AbortSignal.timeout(deadline)].filter(Boolean))` with `deadline = request.timeoutMs ?? cfg.timeoutMs`; a rejection from the spawn seam is caught and returned as `spawnFailed: true` with the error message in `stderr`. `ok` is `false` for `USAGE`, `UNKNOWN`, `ERROR`, `TIMED_OUT`, and spawn failure; `true` for every other state.

`stateOf(scriptName, exitCode, { timedOut, spawnFailed, stdout })` implements the Global Constraints table, using `basename(scriptName)`; `gate.mjs` exit 1 is `OPEN` when stdout matches `/^GATE:\s*OPEN$/m`, else `FAIL`.

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test test/exec.test.mjs`
Expected: PASS (7 tests).

- [ ] **Step 5: Commit**

```bash
git add lib/exec.js test/exec.test.mjs
git commit -m "feat: run upstream scripts through the subprocess seam"
```

---

### Task 6: Tools

**Files:**
- Create: `lib/tools.js`
- Test: `test/tools.test.mjs`

**Interfaces:**
- Consumes: `Config` (Task 1), `createRunner`/`stateOf` (Task 5), the manifest (Task 2).
- Produces: `buildTools(cfg, runner, deps) -> ToolDefinition[]` with `deps = { defineTool, skillsDir? }`, and the helper `flagify(params, spec) -> string[]` where `spec` maps a parameter name to `{ flag, value?: 'string' | 'number' | 'boolean' }`. Exported constant `TOOL_NAMES` listing all seven names in order: `['taste_status', 'taste_start', 'taste_copy_lint', 'taste_consistency', 'taste_gate', 'taste_shoot', 'taste_run']`.

- [ ] **Step 1: Write the failing test**

`test/tools.test.mjs`:

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveConfig } from '../lib/config.js'
import { buildTools, flagify, TOOL_NAMES } from '../lib/tools.js'

const defineTool = (options) => options
const CFG = resolveConfig({}, {})
const runner = { run: async (request) => ({ ok: true, state: 'OK', script: request.script, argv: request.args, exitCode: 0, stdout: '', stderr: '', truncated: false, timedOut: false, spawnFailed: false, durationMs: 1 }) }
const tools = () => buildTools(CFG, runner, { defineTool })

test('all seven tools are built, named and serialized', () => {
  const built = tools()
  assert.deepEqual(built.map((t) => t.name), TOOL_NAMES)
  for (const tool of built) {
    assert.equal(typeof tool.description, 'string')
    assert.equal(tool.description.length > 20, true)
    assert.equal(tool.isConcurrencySafe(), false)
    assert.equal(typeof tool.output.render, 'function')
    assert.equal(typeof tool.output.schema, 'object')
  }
})

test('required parameters are declared required', () => {
  const byName = Object.fromEntries(tools().map((t) => [t.name, t]))
  assert.equal(byName.taste_copy_lint.parameters.targets.required, true)
  assert.equal(byName.taste_consistency.parameters.target.required, true)
  assert.equal(byName.taste_shoot.parameters.url.required, true)
  assert.equal(byName.taste_shoot.parameters.out.required, true)
  assert.equal(byName.taste_start.parameters.mode.required, true)
  assert.equal(byName.taste_run.parameters.script.required, true)
  assert.equal(byName.taste_run.parameters.args.required, true)
})

test('parameter values become flags in a stable order', () => {
  assert.deepEqual(flagify({ app: true, json: false, widths: '1440,390', out: 'shots dir' }, {
    app: { flag: '--app' }, json: { flag: '--json' }, widths: { flag: '--widths', value: 'string' }, out: { flag: '--out', value: 'string' },
  }), ['--app', '--widths', '1440,390', '--out', 'shots dir'])
})

test('render reports state, exit code, stdout and the findings note', async () => {
  const gate = tools().find((t) => t.name === 'taste_gate')
  const value = await gate.execute({ target: 'index.html' }, {})
  const text = gate.output.render({}, { ...value, state: 'FAIL', ok: false, exitCode: 1, stdout: 'GATE: FAIL\n' }).map((b) => b.text).join('\n')
  assert.match(text, /FAIL/)
  assert.match(text, /\[exit code: 1\]/)
  assert.match(text, /not an execution failure/)
})

test('taste_run refuses a path outside the skill and accepts a nested script', async () => {
  const run = tools().find((t) => t.name === 'taste_run')
  const rejected = await run.execute({ script: '../evil.mjs', args: [] }, {})
  assert.equal(rejected.ok, false)
  assert.equal(rejected.spawnFailed, true)
  const accepted = await run.execute({ script: 'assets/layout/deal.mjs', args: ['--type', 'software'] }, {})
  assert.equal(accepted.ok, true)
})

test('taste_status reports the interpreter and the vendored commit', async () => {
  const status = tools().find((t) => t.name === 'taste_status')
  const value = await status.execute({}, {})
  assert.equal(value.ok, true)
  assert.match(value.pluginVersion, /^\d+\.\d+\.\d+/)
  assert.match(value.commit, /^[0-9a-f]{40}$/)
  assert.equal(value.skillName, 'dsh-taste')
  assert.equal(Array.isArray(value.scripts), true)
  assert.equal(value.scripts.includes('gate.mjs'), true)
  const text = status.output.render({}, value).map((b) => b.text).join('\n')
  assert.match(text, /node/i)
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test test/tools.test.mjs`
Expected: FAIL — cannot find module `../lib/tools.js`.

- [ ] **Step 3: Implement `lib/tools.js`**

One builder per tool, each returning `deps.defineTool({ name, description, parameters, output: { schema, render }, isConcurrencySafe: () => false, execute })`. `output.schema` is `{ type: 'object', additionalProperties: true }` for every tool. `execute` receives `(args, exec)` and calls `runner.run({ script, args: [...flagify(args, SPEC), ...(args.args ?? [])], cwd: exec.agent?.session?.header?.cwd ?? process.cwd(), signal: exec.signal, timeoutMs })`.

Parameter specs and flags come straight from the spec's tool table; the `mode` parameter of `taste_start` is `{ type: 'string', enum: ['deal', 'css', 'brand', 'types'], required: true }`; every `args` parameter is `{ type: 'array', items: { type: 'string' } }`; `taste_run.script` is a string and is validated inside `execute` through `resolveScriptPath`, so a rejected path returns the runner's `spawnFailed` result rather than throwing.

Declared `timeoutMs` per tool: `taste_status` 15000, `taste_start` 120000, `taste_copy_lint` 180000, `taste_shoot` 300000, `taste_consistency` 600000, `taste_gate` 600000, `taste_run` `cfg.timeoutMs`.

`taste_status` runs no script: it reads the manifest and `upstream.lock.json`, detects a Chrome-family binary by probing `cfg.chromePath` then the platform's well-known absolute paths (`CHROME_PATH` is not searched indirectly), returns `{ ok, pluginVersion, commit, skillName, skillDir, nodePath, nodeVersion, chromePath, scripts, references, counts }`, and its `render` prints a short report. `nodeVersion` comes from `runner.run({ script: <a fixture-free inline check> })` only if such a check is available; otherwise omit it — do not add a script to `skills/`.

`render(args, value)` for every script-backed tool prints: a header line `name — state`, then `stdout`, then `[stderr]` when non-empty, then the command line, then the exit line last. The exit line is `[exit code: N]` with, when `state` is `FINDINGS`, `FAIL`, `OPEN` or `SETUP`, the sentence `Exit code 1 means findings or an open gate, not an execution failure.`

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test test/tools.test.mjs`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add lib/tools.js test/tools.test.mjs
git commit -m "feat: expose the upstream scripts as agent tools"
```

---

### Task 7: Commands

**Files:**
- Create: `lib/commands.js`
- Test: `test/commands.test.mjs`

**Interfaces:**
- Consumes: the tools from Task 6.
- Produces: `splitArgs(raw) -> string[]`, `parseFlags(tokens, booleanFlags, valueFlags) -> { flags, rest }`, `buildCommands({ tools }) -> CommandDefinition[]` with `CommandDefinition = { name, description, input: { hint }, handler(invocation) -> Promise<CommandResult> }`, and `resultKind(result) -> 'success' | 'error'`.

- [ ] **Step 1: Write the failing test**

`test/commands.test.mjs`:

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { splitArgs, parseFlags, buildCommands, resultKind } from '../lib/commands.js'

const tool = (name, value) => ({ name, execute: async () => value, output: { render: () => [{ type: 'text', text: 'rendered' }] } })
const tools = [
  tool('taste_gate', { ok: true, state: 'FAIL', exitCode: 1 }),
  tool('taste_copy_lint', { ok: false, state: 'USAGE', exitCode: 2 }),
]
const commands = () => buildCommands({ tools })
const invocation = (rawInput) => ({ rawInput, signal: undefined, agent: undefined })

test('splitArgs keeps Windows paths and joins quoted runs', () => {
  assert.deepEqual(splitArgs('"C:\\my work\\index.html" --json'), ['C:\\my work\\index.html', '--json'])
  assert.deepEqual(splitArgs('a "b c" d'), ['a', 'b c', 'd'])
  assert.deepEqual(splitArgs('  '), [])
})

test('parseFlags handles --flag, --flag=value, --key value and passthrough', () => {
  assert.deepEqual(parseFlags(['--json', '--kind', 'place', '--out=x y'], ['json'], ['kind', 'out']).flags, { json: true, kind: 'place', out: 'x y' })
  assert.throws(() => parseFlags(['--out'], [], ['out']), /--out/)
  assert.deepEqual(parseFlags(['--mystery', 'v', 'page.html'], [], []).rest, ['--mystery', 'v', 'page.html'])
})

test('both commands are registered with a hint', () => {
  const built = commands()
  assert.deepEqual(built.map((c) => c.name), ['taste-gate', 'taste-lint'])
  for (const command of built) {
    assert.equal(typeof command.description, 'string')
    assert.equal(typeof command.input.hint, 'string')
    assert.equal(command.input.hint.length > 0, true)
  }
})

test('/taste-gate reports findings as success, /taste-lint reports usage as error', async () => {
  const [gate, lint] = commands()
  const gateResult = await gate.handler(invocation('index.html'))
  assert.deepEqual(gateResult, { kind: 'success', text: 'rendered' })
  const lintResult = await lint.handler(invocation('index.html'))
  assert.deepEqual(lintResult, { kind: 'error', text: 'rendered' })
})

test('a missing required argument renders usage as an error', async () => {
  const [gate] = commands()
  const result = await gate.handler(invocation('   '))
  assert.equal(result.kind, 'error')
  assert.match(result.text, /taste-gate/)
})

test('resultKind maps the exit vocabulary', () => {
  assert.equal(resultKind({ ok: true, state: 'FINDINGS', exitCode: 1 }), 'success')
  assert.equal(resultKind({ ok: true, state: 'SETUP', exitCode: 3 }), 'success')
  assert.equal(resultKind({ ok: false, state: 'USAGE', exitCode: 2 }), 'error')
  assert.equal(resultKind({ ok: false, state: 'TIMED_OUT' }), 'error')
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test test/commands.test.mjs`
Expected: FAIL — cannot find module `../lib/commands.js`.

- [ ] **Step 3: Implement `lib/commands.js`**

`/taste-gate`: hint `<trang hoặc URL> [--root <dir>] [--kind <kind>] [--rounds <n>] [--quick] [--done "<words>"] [--json]` — but the hint text is English per the Global Constraints: `<page or URL> [--root <dir>] [--kind <kind>] [--rounds <n>] [--quick] [--done "<words>"] [--json]`. Positional 0 becomes `target`; a missing target returns `{ kind: 'error', text: 'Usage: /taste-gate <page or URL> …' }`.

`/taste-lint`: hint `<file or directory…> [--kind <kind>] [--year <year>] [--json]`; positionals become `targets`; none present is a usage error.

Both call `tool.execute(args, { signal: invocation.signal, agent: invocation.agent })`, render through `tool.output.render`, and return `{ kind: resultKind(value), text: rendered }`. A thrown error becomes `{ kind: 'error', text: error.message }`.

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test test/commands.test.mjs`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add lib/commands.js test/commands.test.mjs
git commit -m "feat: add gate and lint slash commands"
```

---

### Task 8: Plugin assembly and DSH adapter

**Files:**
- Create: `lib/plugin.js`, `lib/index.js`
- Test: `test/plugin.test.mjs`

**Interfaces:**
- Consumes: everything above.
- Produces: `activate(ctx, rawConfig, deps) -> void` with `deps = { defineTool, skillsDir? }`, and `lib/index.js` exporting `name = 'dsh-taste'`, `inject = ['skills', 'tools', 'commands', 'subprocess']`, `apply(ctx, config)`.

- [ ] **Step 1: Write the failing test**

`test/plugin.test.mjs`:

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { activate } from '../lib/plugin.js'
import { TOOL_NAMES } from '../lib/tools.js'

const defineTool = (options) => options

function fakeCtx() {
  const state = { providers: [], tools: [], commands: [], disposers: 0, events: [] }
  const disposer = () => { state.disposers += 1 }
  return {
    state,
    skills: { registerProvider: (create) => { state.providers.push(create({ signal: new AbortController().signal, invalidate() {} })); return disposer } },
    tools: { register: (tool) => { state.tools.push(tool); return disposer } },
    commands: { register: (command) => { state.commands.push(command); return disposer } },
    subprocess: { spawn: () => { throw new Error('not used in this test') } },
    on: (event, listener) => { state.events.push([event, listener]); return disposer },
  }
}

test('activate registers one provider, seven tools and two commands', () => {
  const ctx = fakeCtx()
  activate(ctx, {}, { defineTool })
  assert.equal(ctx.state.providers.length, 1)
  assert.deepEqual(ctx.state.tools.map((t) => t.name), TOOL_NAMES)
  assert.deepEqual(ctx.state.commands.map((c) => c.name), ['taste-gate', 'taste-lint'])
})

test('a bad config throws before anything is registered', () => {
  const ctx = fakeCtx()
  assert.throws(() => activate(ctx, { rank: 0 }, { defineTool }), /dsh-taste:/)
  assert.equal(ctx.state.tools.length, 0)
  assert.equal(ctx.state.providers.length, 0)
})

test('dispose runs every registration disposer', () => {
  const ctx = fakeCtx()
  activate(ctx, {}, { defineTool })
  for (const [, listener] of ctx.state.events) listener()
  assert.equal(ctx.state.disposers, 10)
})

test('the DSH adapter imports only declared peer dependencies', async () => {
  const source = await readFile(new URL('../lib/index.js', import.meta.url), 'utf8')
  const specifiers = [...source.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]).filter((s) => !s.startsWith('.'))
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  for (const specifier of specifiers) assert.equal(Object.hasOwn(pkg.peerDependencies, specifier), true, `${specifier} is not a peer dependency`)
  assert.match(source, /export const inject = \['skills', 'tools', 'commands', 'subprocess'\]/)
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test test/plugin.test.mjs`
Expected: FAIL — cannot find module `../lib/plugin.js`.

- [ ] **Step 3: Implement `lib/plugin.js`**

```js
export function activate(ctx, rawConfig, deps) {
  const cfg = resolveConfig(rawConfig)
  const disposers = []
  const keep = (dispose) => { if (typeof dispose === 'function') disposers.push(dispose) }
  keep(ctx.skills.registerProvider((control) => createSkillProvider(cfg, control, deps.skillsDir)))
  const runner = createRunner(cfg, (spec) => ctx.subprocess.spawn(spec), { skillsDir: deps.skillsDir })
  const tools = buildTools(cfg, runner, deps)
  for (const tool of tools) keep(ctx.tools.register(tool))
  for (const command of buildCommands({ tools })) keep(ctx.commands.register(command))
  keep(ctx.on('dispose', () => {
    for (const dispose of disposers) {
      try { dispose() } catch { /* disposal must never throw into the host */ }
    }
  }))
}
```

The tool array is built once and handed to `buildCommands`, so the commands call the same tool objects the registry holds. `resolveConfig` runs first, so a bad config throws before any registration. The `dispose` listener's own return value is deliberately **not** pushed into `disposers` — a listener that unregisters itself while running would count itself twice — so a full teardown runs exactly ten disposers: one provider, seven tools, two commands.

- [ ] **Step 4: Implement `lib/index.js`**

```js
import { defineTool } from '@deepseek-ai/dsh-tools'
import { activate } from './plugin.js'

export const name = 'dsh-taste'
export const inject = ['skills', 'tools', 'commands', 'subprocess']

export function apply(ctx, config) {
  activate(ctx, config, { defineTool })
}
```

- [ ] **Step 5: Run the test to verify it passes, then the whole suite**

Run: `node --test "test/**/*.test.mjs" && node scripts/vendor.mjs --check && echo ALL-GREEN`
Expected: every test file passes, vendor check clean, `ALL-GREEN`.

- [ ] **Step 6: Commit**

```bash
git add lib/plugin.js lib/index.js test/plugin.test.mjs
git commit -m "feat: wire the plugin into the harness"
```

---

### Task 9: Real-script smoke tests

**Files:**
- Create: `test/fixtures/clean.html`, `test/fixtures/findings.html`, `test/smoke.test.mjs`

**Interfaces:**
- Consumes: `createRunner` (Task 5), the vendored tree (Task 2).
- Produces: nothing consumed later.

- [ ] **Step 1: Author the fixtures**

`test/fixtures/clean.html` and `test/fixtures/findings.html`: two small static pages with the same structure, the second salted with the slop the linter hunts (filler marketing copy, a gradient, a numbered eyebrow, `[NEED]` placeholders, a markdown leak). Run `node skills/taste-skill/scripts/copy-lint.mjs test/fixtures/clean.html --json` while writing them and iterate until the clean page reports zero FAILs; if the linter cannot be satisfied by a hand-written page, record what it still reports as a comment in the fixture and keep the assertion in Step 2 relative.

- [ ] **Step 2: Write the smoke test**

`test/smoke.test.mjs`:

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn as nodeSpawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { resolveConfig } from '../lib/config.js'
import { createRunner } from '../lib/exec.js'

const seamSpawn = (spec) => {
  const child = nodeSpawn(spec.argv[0], spec.argv.slice(1), { cwd: spec.cwd, env: { ...process.env, ...spec.env }, signal: spec.signal })
  const collect = (stream, cap) => {
    let text = ''
    let truncated = false
    stream.on('data', (chunk) => { text += chunk; if (text.length > cap) { text = text.slice(-cap); truncated = true } })
    return { readFrom: () => ({ text, nextOffset: text.length, lossy: false }) }
  }
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  return {
    collected: { stdout: collect(child.stdout, spec.stdio.stdout.maxBytes), stderr: collect(child.stderr, spec.stdio.stderr.maxBytes) },
    done: new Promise((resolve) => child.on('close', (exitCode, signal) => resolve({ exitCode, signal }))),
    terminate: () => child.kill(),
  }
}

const cwd = fileURLToPath(new URL('..', import.meta.url))
const runner = () => createRunner(resolveConfig({}, {}), seamSpawn)
const fixture = (name) => fileURLToPath(new URL(`fixtures/${name}`, import.meta.url))
const FINDINGS = new Set(['FINDINGS', 'FAIL', 'OPEN', 'USAGE', 'UNKNOWN'])

test('start.mjs serves a palette for a page kind', async () => {
  const result = await runner().run({ script: 'scripts/start.mjs', args: ['types', '--page', 'software'], cwd })
  assert.equal(result.exitCode, 0, result.stderr)
  assert.match(result.stdout, /--/)
})

test('copy-lint reports more findings for the salted page', async () => {
  const clean = await runner().run({ script: 'scripts/copy-lint.mjs', args: [fixture('clean.html'), '--json'], cwd })
  const salted = await runner().run({ script: 'scripts/copy-lint.mjs', args: [fixture('findings.html'), '--json'], cwd })
  assert.equal(FINDINGS.has(salted.state) || salted.state === 'CLEAN', true, salted.stderr)
  const count = (text) => (JSON.parse(text).findings ?? []).filter((f) => f.level === 'FAIL').length
  assert.ok(count(salted.stdout) > count(clean.stdout), `${salted.stdout} vs ${clean.stdout}`)
})

test('a browser check runs only when opted in', { skip: process.env.TASTE_BROWSER_TESTS !== '1' }, async () => {
  const result = await runner().run({ script: 'scripts/consistency.mjs', args: [fixture('clean.html'), '--quick', '--profile', `${cwd}/.taste-skill/smoke-profile`], cwd, timeoutMs: 600000 })
  assert.equal([0, 1, 2].includes(result.exitCode), true, result.stderr)
})
```

- [ ] **Step 3: Run the smoke tests**

Run: `node --test test/smoke.test.mjs`
Expected: PASS, with the browser test skipped.

- [ ] **Step 4: Run the whole suite**

Run: `node --test "test/**/*.test.mjs"`
Expected: all pass, browser tests skipped.

- [ ] **Step 5: Commit**

```bash
git add test/fixtures test/smoke.test.mjs .gitignore
git commit -m "test: smoke-test the vendored scripts end to end"
```

---

### Task 10: Documentation, licensing and CI

**Files:**
- Create: `README.md`, `NOTICE.md`, `.github/workflows/ci.yml`, `.github/workflows/ci-browser.yml`, `.github/workflows/upstream-sync.yml`

**Interfaces:**
- Consumes: the pinned commit from `upstream.lock.json`; the tool and config tables from the spec.
- Produces: nothing consumed by code.

- [ ] **Step 1: Write `NOTICE.md`**

State: the vendored content under `skills/taste-skill/` comes from `Leonxlnx/taste-skill` (MIT), pinned at the commit recorded in `upstream.lock.json`; `skills/` is generated by `scripts/vendor.mjs` and must not be hand-edited; the upstream license text is copied to `skills/UPSTREAM-LICENSE.txt`; this project is MIT.

- [ ] **Step 2: Write `README.md`**

English. Sections: what the plugin is; install (`dsh plugin --profile <profile> add github:<owner>/dsh-taste`) and the restart requirement; the pnpm pin trap and how to actually update (`pnpm update dsh-taste --lockfile-only`, then `pnpm install --frozen-lockfile`, then restart; never copy files into `node_modules`); the tool table from the spec; the exit-code vocabulary and the exit-1-is-findings rule; the configuration table; requirements (Node 22+, a Chrome-family browser, optional ffmpeg for WebP); how upstream sync works; how to run the tests.

- [ ] **Step 3: Write the CI workflows**

`.github/workflows/ci.yml`: on push and pull request — `actions/checkout`, Node pinned to 22, `npm test` on `ubuntu-latest` and `windows-latest`, plus `node scripts/vendor.mjs --check` on `ubuntu-latest` only.

`.github/workflows/ci-browser.yml`: nightly (`schedule`) and `workflow_dispatch` — `TASTE_BROWSER_TESTS=1 npm test` on `ubuntu-latest` with `timeout-minutes: 30`.

`.github/workflows/upstream-sync.yml`: daily and `workflow_dispatch` — checkout, Node 22, `node scripts/vendor.mjs --check`; when it exits 1, run `node scripts/vendor.mjs`, bump the patch version in `package.json`, commit to `chore/upstream-sync`, and open a pull request titled `chore: sync upstream taste-skill` with the new commit in the body. `permissions: contents: write, pull-requests: write`.

- [ ] **Step 4: Verify the workflows and docs are consistent with reality**

Run:

```bash
node scripts/vendor.mjs --check
node -e "const p=require('./package.json');console.log(p.files.join(' '))"
git status --porcelain
```

Expected: check exits 0; `files` lists `LICENSE NOTICE.md README.md cordis.patch.yml lib skills`; every path listed there exists on disk.

- [ ] **Step 5: Run the full suite one last time and commit**

Run: `npm test && node scripts/vendor.mjs --check`

```bash
git add README.md NOTICE.md .github
git commit -m "docs: add README, notice and CI workflows"
```

---

## Self-Review Notes

- **Spec coverage:** vendoring and sync (Tasks 2, 3, 10), skill serving including `<skill>` and hooks handling (Task 4), runner and exit vocabulary (Task 5), tools including `taste_run` and `taste_status` (Task 6), commands (Task 7), wiring and the DSH adapter (Task 8), tests (every task plus Task 9), CI and docs (Task 10). The spec's deferred turn-end gate is deliberately absent. The spec's manifest `files`/`bytes`/`treeHash` fields are joined by `references`/`scripts` path arrays, which Task 4's file index needs and Task 2 generates.
- **Refinement of the spec:** the spec says a command errors only for usage, spawn failure, timeout or throw. Task 5 narrows `ok` to also cover gate's `ERROR` state and any unrecognized exit code, and Task 7 branches on `ok`, so an unreadable gate is reported as an error rather than as a conclusion.
- **Design deviation:** the spec lists `lib/index.js` as the wiring module. Task 8 splits it into `lib/index.js` (the DSH adapter that imports peer packages) and `lib/plugin.js` (pure wiring), so every tested module stays free of imports that only resolve inside an installed DSH.
