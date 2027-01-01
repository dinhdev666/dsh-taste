# features/

First-party features and skills for DSH Taste. Nothing here is vendored, and
`scripts/vendor.ts` never reads, writes or hashes this directory.

## Contract

A feature is added as `features/<name>/` and must:

- live entirely inside its own directory, with `lib/` importing it — never the
  other way round, and never from `skills/`;
- carry its own tests under `test/`, offline by default, so `pnpm test` covers it
  with no network and no browser;
- stay dependency-free unless a real need is argued for in the change;
- be documented in `README.md` and, when it changes what the user sees, in every
  `locale/*.json`;
- be added to the `files` list in `package.json` once it ships, because pnpm packs
  only what that list names;
- not take the vendored skill's name (`dsh-taste` by default).

`skills/` belongs to upstream. A file placed there fails
`pnpm vendor:check`, is deleted by the next re-vendor, and is not
ours to edit.

## Not implemented yet

No first-party feature or skill ships yet. This directory exists so the boundary
is decided before the first one lands: the provider serves the vendored upstream
skills from `skills/`, and teaching it to register first-party skills is an open
change in `lib/provider.ts`, not a finished behaviour.
