# NOTICE

## Third-party content

Everything under `skills/taste-skill/` is a byte-for-byte copy of the
[`Leonxlnx/taste-skill`](https://github.com/Leonxlnx/taste-skill) agent skill,
copyright Leonxlnx, licensed MIT. The exact revision is the commit recorded in
`upstream.lock.json`; the upstream license text is copied to
`skills/UPSTREAM-LICENSE.txt` on every re-vendor.

`skills/` is **generated** by `scripts/vendor.mjs` and must never be hand-edited:

- `skills/taste-skill/` — the vendored skill (`SKILL.md`, `references/`,
  `library/`, `scripts/`, `assets/`);
- `skills/taste.manifest.json` — generated runtime data source: frontmatter,
  file inventory, per-directory `treeHash`;
- `skills/UPSTREAM-LICENSE.txt` — upstream MIT license;
- `upstream.lock.json` — the pinned commit plus per-directory hashes, used by
  `node scripts/vendor.mjs --check` and by CI to detect drift.

Anything a consumer needs beyond upstream's own text — resolving the `<skill>`
directory token, the file index, the Claude-Code hook block — is applied at
serve time in `lib/provider.js`, so the vendored bytes stay identical to
upstream.

## First-party content

Everything outside `skills/` — `lib/`, `features/`, `locale/`, `scripts/`,
`test/`, and the documentation — is this project's own work under the MIT
license below. Upstream's skill is one capability of DSH Taste; `features/` is
where this project's own capabilities will live, and the vendoring pipeline
never reads it.

## This project

MIT, see [LICENSE](LICENSE). Copyright (c) 2026 dsh-taste contributors.
