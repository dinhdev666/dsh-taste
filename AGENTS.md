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
| `locale/`   | Plugin Manager display metadata, one file per language. |
| `AGENTS.md` | Instructions for AI agents working in this repo.   |

## Conventions

- Commit messages follow the specification in [CONTRIBUTING.md](CONTRIBUTING.md).
- Keep `refers/` untracked; never commit its contents.
- Prefer small, focused changes with a single purpose per commit.
