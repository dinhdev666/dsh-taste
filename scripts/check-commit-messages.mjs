#!/usr/bin/env node
/**
 * Check commit messages against the standard in CONTRIBUTING.md.
 *
 *   node scripts/check-commit-messages.mjs --range <base>..<head>
 *   node scripts/check-commit-messages.mjs --rev <rev>
 *
 * Errors fail the run; body-wrap warnings are printed and ignored. Merge
 * commits are skipped (they are the host's text, not ours), and so are the
 * `Revert "…"` messages the forge generates.
 *
 * This is a script rather than a marketplace action on purpose: the project has
 * no runtime or CI dependencies, and the rules are ours, so the check lives
 * next to the standard it enforces and is covered by `npm test`.
 */

import { execFileSync } from 'node:child_process'

/** The type list in CONTRIBUTING.md; keep the two in step. */
export const TYPES = ['feat', 'fix', 'docs', 'style', 'refactor', 'perf', 'test', 'build', 'ci', 'chore', 'revert']

const HEADER = /^(?<type>[a-z]+)(?:\((?<scope>[^()]*)\))?(?<bang>!)?: (?<subject>.+)$/
const SCOPE = /^[a-z0-9][a-z0-9._-]*$/
const SUBJECT_LIMIT = 72
const BODY_LIMIT = 72

/**
 * First words that are not the imperative mood CONTRIBUTING.md asks for.
 * Explicit rather than a suffix guess, because "docs", "css" and "less" are
 * legitimate subjects that a rule like /(ed|s)$/ would reject.
 */
const NON_IMPERATIVE = new Set([
  'added', 'adds', 'adding', 'fixed', 'fixes', 'fixing', 'updated', 'updates', 'updating',
  'removed', 'removes', 'removing', 'changed', 'changes', 'changing', 'created', 'creates', 'creating',
  'implemented', 'implements', 'implementing', 'improved', 'improves', 'improving',
  'refactored', 'refactors', 'refactoring', 'bumped', 'bumps', 'bumping',
  'deleted', 'deletes', 'deleting', 'moved', 'moves', 'moving', 'renamed', 'renames', 'renaming',
  'introduced', 'introduces', 'introducing', 'reverted', 'reverts', 'reverting',
])

/**
 * Validate one commit message.
 *
 * @param {string} message - the full commit message
 * @returns {{ errors: string[], warnings: string[], skipped: boolean }}
 */
export function validateMessage(message) {
  const lines = String(message ?? '').replace(/\r\n/g, '\n').split('\n')
  const header = (lines[0] ?? '').trim()
  if (header === '') return { errors: ['commit message is empty'], warnings: [], skipped: false }
  if (header.startsWith('Merge ') || header.startsWith('Revert "')) {
    return { errors: [], warnings: [], skipped: true }
  }

  const errors = []
  const warnings = []
  const match = HEADER.exec(header)
  if (match === null) {
    errors.push(`commit header format must be "<type>(<scope>): <subject>", with a type from CONTRIBUTING.md; got "${header}"`)
    return { errors, warnings, skipped: false }
  }

  const { type, scope, bang, subject } = match.groups
  if (!TYPES.includes(type)) errors.push(`unknown type "${type}"; allowed: ${TYPES.join(', ')}`)
  if (scope !== undefined && !SCOPE.test(scope)) {
    errors.push(`scope "${scope}" must be lowercase letters, digits, dot, dash or underscore`)
  }
  if (subject.endsWith('.')) errors.push('subject must not end with a period')
  if (subject.length > SUBJECT_LIMIT) {
    errors.push(`subject is ${subject.length} characters; the limit is ${SUBJECT_LIMIT}`)
  }
  const firstWord = subject.split(/\s+/)[0].toLowerCase().replace(/[^a-z]/g, '')
  if (NON_IMPERATIVE.has(firstWord)) {
    errors.push(`subject must be imperative mood, so not "${subject.split(/\s+/)[0]}"`)
  }

  const bodyLines = lines.slice(1)
  if (bang !== undefined && !/^BREAKING CHANGE:/m.test(bodyLines.join('\n'))) {
    errors.push('a "!" subject requires a "BREAKING CHANGE:" footer')
  }
  for (const line of bodyLines) {
    if (line.length > BODY_LIMIT) {
      warnings.push(`body line is ${line.length} characters; CONTRIBUTING.md wraps at ${BODY_LIMIT}`)
    }
  }
  return { errors, warnings, skipped: false }
}

const git = (args) => execFileSync('git', args, { encoding: 'utf8' })

const revList = (args) => git(['rev-list', '--no-merges', ...args]).split('\n').filter((sha) => sha !== '')
const messageOf = (sha) => git(['log', '-1', '--format=%B', sha])

/**
 * Check every commit in a revision range.
 *
 * @param {string[]} revArgs - arguments for `git rev-list`
 * @returns {number} process exit code
 */
export function checkRange(revArgs) {
  let shas
  try {
    shas = revList(revArgs)
  } catch (error) {
    console.error(`cannot read the commit range: ${error.message.split('\n')[0]}`)
    return 2
  }

  let failed = 0
  for (const sha of shas) {
    const message = messageOf(sha)
    const header = message.split('\n')[0].trim()
    const { errors, warnings, skipped } = validateMessage(message)
    for (const warning of warnings) console.error(`${sha.slice(0, 7)}: warning: ${warning}`)
    if (skipped) continue
    if (errors.length === 0) continue
    failed += 1
    console.error(`${sha.slice(0, 7)}: ${header}`)
    for (const error of errors) console.error(`  - ${error}`)
  }

  if (failed > 0) {
    console.error(`${failed} of ${shas.length} commit message(s) do not follow CONTRIBUTING.md`)
    return 1
  }
  console.log(`commit messages conform to CONTRIBUTING.md (${shas.length} commit(s))`)
  return 0
}

/**
 * CLI entry point.
 *
 * @param {string[]} argv
 * @returns {number} exit code
 */
export function main(argv = process.argv.slice(2)) {
  const rangeAt = argv.indexOf('--range')
  const revAt = argv.indexOf('--rev')
  if (rangeAt !== -1) {
    const range = argv[rangeAt + 1]
    if (range === undefined) {
      console.error('--range needs a value, such as origin/main..HEAD')
      return 2
    }
    return checkRange([range])
  }
  if (revAt !== -1) {
    const rev = argv[revAt + 1]
    if (rev === undefined) {
      console.error('--rev needs a value, such as HEAD')
      return 2
    }
    return checkRange(['-1', rev])
  }
  return checkRange(['-1', 'HEAD'])
}

const invokedDirectly = process.argv[1] !== undefined
  && process.argv[1].endsWith('check-commit-messages.mjs')
if (invokedDirectly) process.exitCode = main()
