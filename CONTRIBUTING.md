# Contributing

## Language

All contributions MUST be written in English: code, comments, documentation,
commit messages, and review discussion. See [AGENTS.md](AGENTS.md).

## Commit Message Standard

This project follows the [Conventional Commits](https://www.conventionalcommits.org/)
specification.

### Format

```
<type>(<scope>): <subject>

<body>

<footer>
```

- `type` — required, lowercase, from the list below.
- `scope` — optional, lowercase, names the affected area (e.g. `parser`, `api`).
- `subject` — required, imperative mood, no trailing period, max 72 characters.
- `body` — optional, wrapped at 72 characters, explains **what** and **why**,
  not how.
- `footer` — optional, holds `BREAKING CHANGE:` notes and issue references.

### Types

| Type       | Use for                                                  |
| ---------- | -------------------------------------------------------- |
| `feat`     | A new feature                                            |
| `fix`      | A bug fix                                                |
| `docs`     | Documentation only                                       |
| `style`    | Formatting, whitespace, no behavior change               |
| `refactor` | Code change that neither fixes a bug nor adds a feature   |
| `perf`     | Performance improvement                                  |
| `test`     | Adding or fixing tests                                   |
| `build`    | Build system or dependency changes                       |
| `ci`       | CI configuration and scripts                             |
| `chore`    | Other changes that do not modify source or tests         |
| `revert`   | Reverts a previous commit                                |

### Rules

1. Write the subject in the imperative mood: `add retry logic`, not
   `added retry logic` or `adds retry logic`.
2. Use the body to state the motivation and the resulting behavior, not a
   walkthrough of the diff.
3. Mark incompatible changes with a `BREAKING CHANGE:` footer.
4. One logical change per commit. Do not mix unrelated changes.
5. Reference issues in the footer, e.g. `Refs: #42` or `Closes: #42`.

### Examples

```
feat(auth): add token refresh on 401 responses
```

```
fix(parser): handle empty input without throwing

The parser dereferenced a null token when the input was empty.
Return an empty node list instead.

Closes: #17
```

```
refactor!: drop support for the v1 config format

BREAKING CHANGE: `config.json` must use the v2 schema; `legacyKey` was removed.
```

### Enforcement

[`.github/workflows/commit-messages.yml`](.github/workflows/commit-messages.yml)
checks every commit in a push or pull request against this standard with
`scripts/check-commit-messages.mjs`. Run the same check locally before pushing:

```bash
node scripts/check-commit-messages.mjs --range main..HEAD   # the whole branch
node scripts/check-commit-messages.mjs --rev HEAD           # just the tip
```

It fails on a bad type, an uppercase scope, a trailing period, a subject longer
than 72 characters, a non-imperative subject, or a `!` without a
`BREAKING CHANGE:` footer. Body lines longer than 72 characters are warnings.

Every commit counts, merge commits included: the forge's
`Merge pull request #n from …` and `Revert "…"` messages are rejected, so write
them properly. Merge with a conventional subject and keep the forge's line in
the body, which preserves the pull request link:

```bash
gh pr merge <n> --merge \
  --subject "feat: ship DSH Taste 2.5.1" \
  --body "Merge pull request #<n> from <owner>/<branch>"
```

## Where work goes

- `lib/` — the plugin surface: wiring, the skill provider, the script runner,
  tools, commands, configuration.
- `features/` — first-party features and skills, one directory each. DSH Taste is
  not only a port of upstream; this is where it grows. See
  [`features/README.md`](features/README.md).
- `skills/` — generated from upstream by `scripts/vendor.mjs`. Do not edit it by
  hand; a divergence fails `node scripts/vendor.mjs --check`.
- `locale/` — display metadata. Update every file when a change is user-visible.

Run `npm test` before opening a pull request; the suite is offline and
dependency-free by default, and `TASTE_BROWSER_TESTS=1 npm test` adds the
headless-browser check.

## Workflow

1. Create a branch from `main`.
2. Make focused commits that follow the standard above.
3. Ensure the change is verified before opening a pull request.
4. Keep `refers/` untracked.
