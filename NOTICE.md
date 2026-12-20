# NOTICE

## Third-party content

Everything under `skills/taste-skill/`, `skills/taste-copywriting/`,
`tools/`, and `examples/v2.6/` is a byte-for-byte copy of corresponding
upstream files from the
[`Leonxlnx/taste-skill`](https://github.com/Leonxlnx/taste-skill) agent-skill
repository, copyright Leonxlnx, licensed MIT. The exact revision is the commit recorded in
`upstream.lock.json`; the upstream license text is copied to
`skills/UPSTREAM-LICENSE.txt` on every re-vendor.

`skills/` is **generated** by `scripts/vendor.ts` and must never be hand-edited:

- `skills/taste-skill/` — the vendored design skill (`SKILL.md`,
  `references/`, `subskills/`, `library/`, `scripts/`, `tools/`, `assets/`);
- `skills/taste-copywriting/` — the independent copywriting skill;
- `skills/taste.manifest.json` — generated runtime data source: frontmatter,
  file inventory, per-directory `treeHash`;
- `skills/UPSTREAM-LICENSE.txt` — upstream MIT license;
- `upstream.lock.json` — the pinned commit plus per-directory hashes, used by
  `pnpm vendor:check` and by CI to detect drift.

The vendor pipeline also generates two portable extras outside `skills/`; both
are locked with file counts and tree hashes and must never be hand-edited:

- `tools/` — upstream's `lineup.mjs`, `lineup-screens.mjs`, `lineup.html`, and
  the offline `replay.html` motion-review viewer;
- `examples/v2.6/` — the Ink Club and Orbit working demos, launch captures,
  trial captures and their upstream README files.

Upstream's `tools/pack.mjs`, `install.sh`, and marketplace manifests for other
hosts are not vendored because they package or install for Claude Code, Codex or
Pi rather than DeepSeek Harness.

Anything a consumer needs beyond upstream's own text — resolving the `<skill>`
directory token, the native DSH routing preamble, the file index, and stripping
the Claude-Code hook block — is applied at serve time in `lib/provider.ts`, so
the vendored bytes stay identical to upstream.

## First-party content

Everything outside the generated trees (`skills/`, `tools/`, `examples/v2.6/`)
— `lib/`, `dist/`, `features/`, `locale/`, `scripts/`, `test/`, `icon.svg`, and
the documentation — is this project's own work under the MIT license below.
Upstream's skills are capabilities of DSH Taste; `features/` is where this
project's own capabilities live, and the vendoring pipeline never reads it.

## This project

MIT, see [LICENSE](LICENSE). Copyright (c) 2026 Phạm Văn Định.
