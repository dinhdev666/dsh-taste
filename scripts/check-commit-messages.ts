#!/usr/bin/env -S tsx
/**
 * Check commit messages against the standard in CONTRIBUTING.md.
 *
 *   pnpm check:commits --range <base>..<head>
 *   pnpm check:commits --rev <rev>
 *
 * Errors fail the run; body-wrap warnings are printed and ignored. Every commit
 * counts, including merge commits and the messages the forge generates: those
 * are rewritten by the merge, not excused by it.
 *
 * This is a script rather than a marketplace action on purpose: the project has
 * no runtime dependencies, and the rules are ours, so the check lives next to
 * the standard it enforces and is covered by `pnpm test`.
 */

import { execFileSync } from 'node:child_process'

/** The type list in CONTRIBUTING.md; keep the two in step. */
export const TYPES = ['feat', 'fix', 'docs', 'style', 'refactor', 'perf', 'test', 'build', 'ci', 'chore', 'revert'] as const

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

interface Validation {
  readonly errors: string[]
  readonly warnings: string[]
}

/**
 * Validate one commit message.
 *
 * @param message - the full commit message
 */
export function validateMessage(message: unknown): Validation {
  const lines = String(message ?? '').replace(/\r\n/g, '\n').split('\n')
  const header = (lines[0] ?? '').trim()
  if (header === '') return { errors: ['commit message is empty'], warnings: [] }

  const errors: string[] = []
  const warnings: string[] = []
  const match = HEADER.exec(header)
  if (match === null) {
    errors.push(`commit header format must be "<type>(<scope>): <subject>", with a type from CONTRIBUTING.md; got "${header}"`)
    return { errors, warnings }
  }

  const { type, scope, bang, subject } = match.groups as {
    type: string
    scope: string | undefined
    bang: string | undefined
    subject: string
  }
  if (!(TYPES as readonly string[]).includes(type)) errors.push(`unknown type "${type}"; allowed: ${TYPES.join(', ')}`)
  if (scope !== undefined && !SCOPE.test(scope)) {
    errors.push(`scope "${scope}" must be lowercase letters, digits, dot, dash or underscore`)
  }
  if (subject.endsWith('.')) errors.push('subject must not end with a period')
  if (subject.length > SUBJECT_LIMIT) {
    errors.push(`subject is ${subject.length} characters; the limit is ${SUBJECT_LIMIT}`)
  }
  const firstWord = subject.split(/\s+/)[0]!.toLowerCase().replace(/[^a-z]/g, '')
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
  return { errors, warnings }
}

export type GitRunner = (args: string[]) => string
const git: GitRunner = (args) => execFileSync('git', args, { encoding: 'utf8' })

const ZERO_SHA = /^0{40}$/

interface RangeRefs {
  readonly before?: string | undefined
  readonly head: string
}

/**
 * Pick the revision range a push or pull request should check.
 *
 * The forge tells us the previous tip, but it is not always usable: a new
 * branch reports forty zeros, and after a force-push the old tip no longer
 * exists in the checkout (`git rev-list` then fails outright). So fall back to
 * `origin/main` for a new branch, and to the whole pushed history when
 * `origin/main` already contains it.
 *
 * @param run - git runner, injected for tests
 * @returns a revision range or single revision for `git rev-list`
 */
export function resolveRange({ before, head }: RangeRefs, run: GitRunner = git): string {
  const known = (rev: string | undefined): rev is string => {
    if (typeof rev !== 'string' || rev === '' || ZERO_SHA.test(rev)) return false
    try {
      run(['cat-file', '-e', `${rev}^{commit}`])
      return true
    } catch {
      return false
    }
  }
  if (known(before)) return `${before}..${head}`

  let originMain: string | null = null
  try {
    originMain = run(['rev-parse', '--verify', '--quiet', 'origin/main'])
  } catch {
    originMain = null
  }
  if (originMain !== null && originMain !== '') {
    try {
      // Succeeds when `head` is already contained in origin/main, which is the
      // rewritten-history case: nothing is new, so check everything pushed.
      run(['merge-base', '--is-ancestor', head, originMain])
      return head
    } catch {
      return `${originMain}..${head}`
    }
  }
  return head
}

const revList = (args: readonly string[]): string[] =>
  git(['rev-list', ...args]).split('\n').filter((sha) => sha !== '')
const messageOf = (sha: string): string => git(['log', '-1', '--format=%B', sha])

/**
 * Check every commit in a revision range.
 *
 * @param revArgs - arguments for `git rev-list`
 * @returns process exit code
 */
function checkRange(revArgs: readonly string[]): number {
  let shas: string[]
  try {
    shas = revList(revArgs)
  } catch (error) {
    console.error(`cannot read the commit range: ${(error as Error).message.split('\n')[0]}`)
    return 2
  }

  let failed = 0
  for (const sha of shas) {
    const message = messageOf(sha)
    const header = (message.split('\n')[0] ?? '').trim()
    const { errors, warnings } = validateMessage(message)
    for (const warning of warnings) console.error(`${sha.slice(0, 7)}: warning: ${warning}`)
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
 */
function main(argv: readonly string[] = process.argv.slice(2)): number {
  const beforeAt = argv.indexOf('--before')
  const headAt = argv.indexOf('--head')
  if (beforeAt !== -1 || headAt !== -1) {
    let before: string | undefined
    if (beforeAt !== -1) {
      const value = argv[beforeAt + 1]
      if (value === undefined || value.startsWith('--')) {
        console.error('--before needs a value, such as a commit SHA')
        return 2
      }
      before = value
    }
    let head = 'HEAD'
    if (headAt !== -1) {
      const value = argv[headAt + 1]
      if (value === undefined || value.startsWith('--')) {
        console.error('--head needs a value, such as HEAD')
        return 2
      }
      head = value
    }
    return checkRange([resolveRange({ before, head })])
  }
  const rangeAt = argv.indexOf('--range')
  const revAt = argv.indexOf('--rev')
  if (rangeAt !== -1) {
    const range = argv[rangeAt + 1]
    if (range === undefined || range.startsWith('--')) {
      console.error('--range needs a value, such as origin/main..HEAD')
      return 2
    }
    return checkRange([range])
  }
  if (revAt !== -1) {
    const rev = argv[revAt + 1]
    if (rev === undefined || rev.startsWith('--')) {
      console.error('--rev needs a value, such as HEAD')
      return 2
    }
    return checkRange(['-1', rev])
  }
  return checkRange(['-1', 'HEAD'])
}

const invokedDirectly = process.argv[1] !== undefined
  && /check-commit-messages\.(?:mjs|ts)$/.test(process.argv[1])
if (invokedDirectly) process.exitCode = main()
