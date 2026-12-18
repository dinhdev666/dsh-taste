# NOTICE

## Third-party content

Everything under `skills/taste-skill/` and `skills/taste-copywriting/` is a
byte-for-byte copy of the
[`Leonxlnx/taste-skill`](https://github.com/Leonxlnx/taste-skill) agent skills,
copyright Leonxlnx, licensed MIT. The exact revision is the commit recorded in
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

Anything a consumer needs beyond upstream's own text — resolving the `<skill>`
directory token, the file index, the Claude-Code hook block — is applied at
serve time in `lib/provider.js`, so the vendored bytes stay identical to
upstream.

## First-party content

Everything outside `skills/` — `lib/`, `dist/`, `features/`, `locale/`,
`scripts/`, `test/`, `icon.svg`, and the documentation — is this project's own
work under the MIT license below. Upstream's skills are capabilities of DSH
Taste; `features/` is where this project's own capabilities live, and the
vendoring pipeline never reads it.

## This project

MIT, see [LICENSE](LICENSE). Copyright (c) 2026 Phạm Văn Định.
