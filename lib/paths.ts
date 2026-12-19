/**
 * Runtime locations shared by the plugin modules.
 *
 * Keeping these in one place prevents each consumer from computing its own
 * package-relative path, which is easy to get subtly wrong after a move or a
 * build-directory change.
 */

import { fileURLToPath } from 'node:url'

/** Package root, one level above `lib/` or compiled `dist/`. */
export const ROOT = fileURLToPath(new URL('..', import.meta.url))

/** Vendored upstream tree shipped with the package. */
export const SKILLS_DIR = fileURLToPath(new URL('../skills/', import.meta.url))
