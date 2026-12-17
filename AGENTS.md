# AGENTS.md

## Project

**DSH Taste** (`dsh-taste`) — a DeepSeek Harness (DSH) plugin workspace.

## Language Policy

**This project uses English only.**

- All source code, comments, documentation, commit messages, issue text,
  pull request descriptions, and code review comments MUST be written in
  English.
- Do not add translated copies of the same content in other languages.
- Non-English content is only acceptable when it is user data or a test
  fixture that intentionally contains it.
- `locale/*.json` is the one sanctioned exception: those files exist to
  translate the bundle's Plugin Manager metadata into every language DSH
  supports, so translated text there is the deliverable, not a copy.

## Repository Layout

| Path        | Purpose                                            |
| ----------- | -------------------------------------------------- |
| `refers/`   | Local reference material. Ignored by Git.          |
| `lib/`      | Plugin surface: wiring, provider, runner, tools, commands, config. |
| `features/` | First-party features and skills. One directory per feature. |
| `locale/`   | Plugin Manager display metadata, one file per language. |
| `skills/`   | Generated vendored upstream tree. Never hand-edited. |
| `AGENTS.md` | Instructions for AI agents working in this repo.   |

## Conventions

- Commit messages follow the specification in [CONTRIBUTING.md](CONTRIBUTING.md).
- Keep `refers/` untracked; never commit its contents.
- `skills/` is written by `scripts/vendor.mjs` only. Never hand-edit it: a
  divergence fails `node scripts/vendor.mjs --check` and is overwritten by the
  next re-vendor.
- New capability goes under `features/` and is wired from `lib/`; see
  [`features/README.md`](features/README.md) for the contract.
- Prefer small, focused changes with a single purpose per commit.
