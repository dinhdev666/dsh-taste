# NOTICE

## Third-party content

Everything under `skills/`, `tools/`, `examples/v2.6/` and
`examples/unslop/` is vendored from three upstream agent-skill repositories
and, for the two newer sources, adapted for DeepSeek Harness by
`scripts/adapt-upstream.ts`:

- [`Leonxlnx/taste-skill`](https://github.com/Leonxlnx/taste-skill) (MIT,
  copyright Leonxlnx and contributors) — `skills/taste-skill/` (the design
  skill: `SKILL.md`, `references/`, `subskills/`, `library/`, `scripts/`,
  `tools/`, `assets/`), `skills/taste-copywriting/`, `tools/` (the lineup
  comparator, line-up screens, lineup page and offline `replay.html`
  motion-review viewer), and `examples/v2.6/` (Ink Club and Orbit demos,
  launch and trial captures). The primary upstream license text is copied to
  `skills/UPSTREAM-LICENSE.txt` and `skills/licenses/taste-skill-LICENSE.txt`
  on every re-vendor.
- [`nextlevelbuilder/ui-ux-pro-max-skill`](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill)
  (MIT, copyright Next Level Builder) — seven skills under `skills/`:
  `ui-ux-pro-max`, `ui-styling`, `design-system`, `brand`, `design`,
  `slides` and `banner-design`. Their upstream test suites and cache files are
  excluded; platform-specific wording, prompt tool names, script paths and env
  lookup paths are adapted for DSH. License text is copied to
  `skills/licenses/ui-ux-pro-max-skill-LICENSE.txt`.
- [`heydamir/unslop`](https://github.com/heydamir/unslop) (CC BY 4.0,
  copyright Damir Sokolovsky, https://x.com/heydamir,
  https://heydamir.design/unslop) — `skills/unslop/` with its references,
  snapshot/story scripts and images, plus `examples/unslop/`. The Codex-only
  `agents/openai.yaml` metadata is excluded; native tool routing and script
  paths are adapted for DSH. Attribution remains in the skill text and the
  license is copied to `skills/licenses/unslop-LICENSE.txt`.

The exact revisions are the commits recorded in `upstream.lock.json`.
`skills/` is **generated** by `scripts/vendor.ts` and must never be
hand-edited:

- `skills/<skill>/` — the vendored upstream skills;
- `skills/taste.manifest.json` — generated runtime data source: frontmatter,
  source identity, file inventory, per-directory `treeHash`;
- `skills/UPSTREAM-LICENSE.txt` — the primary taste-skill license;
- `skills/licenses/` — one license text per vendored source;
- `upstream.lock.json` — the pinned commits plus per-directory hashes, used by
  `pnpm vendor:check` and CI to detect drift.

The vendor pipeline also generates portable extras outside `skills/`; all are
locked with file counts and tree hashes and must never be hand-edited:

- `tools/` — taste-skill's `lineup.mjs`, `lineup-screens.mjs`, `lineup.html`,
  and the offline `replay.html` motion-review viewer;
- `examples/v2.6/` — the Ink Club and Orbit working demos, launch captures,
  trial captures and their upstream README files;
- `examples/unslop/` — the unslop example dashboard, hero, store pages and
  their asset.

Upstream's `tools/pack.mjs`, `install.sh`, CLI installers, `.claude-plugin`
and `.codex-plugin` marketplace manifests are not vendored because they
package or install for Claude Code, Codex or Pi rather than DeepSeek Harness.

Anything a consumer needs beyond upstream's own text — resolving the
`<skill>`/`<skill-dir>` directory tokens, the native DSH routing preambles,
the file index and stripping the Claude-Code hook block — is applied at serve
time in `lib/provider.ts`. Platform adaptations that belong in the shipped
bytes (tool names, config paths, script locations, host-only exclusions) run in
`scripts/adapt-upstream.ts` before hashing.

## First-party content

Everything outside the generated trees (`skills/`, `tools/`, `examples/v2.6/`,
`examples/unslop/`) — `lib/`, `dist/`, `features/`, `locale/`, `scripts/`,
`test/`, `icon.svg`, and the documentation — is this project's own work under
the MIT license below. Upstream's skills are capabilities of DSH Taste;
`features/` is where this project's own capabilities live, and the vendoring
pipeline never reads it.

## This project

MIT, see [LICENSE](LICENSE). Copyright (c) 2026 Phạm Văn Định.
