/**
 * Run one upstream script through the DSH subprocess seam.
 *
 * Everything here exists to keep two promises:
 *   - a non-zero exit is data, not a failure: upstream's checkers exit 1 to
 *     mean "findings" and 2 to mean "usage", and the model must read that as a
 *     conclusion rather than a crash;
 *   - a real failure (missing interpreter, missing script, deadline, caller
 *     cancellation) is reported as a value, never thrown at the tool layer.
 *
 * Upstream 2.6 also keeps cross-project recent deals and browser scratch files
 * inside the skill directory by default. A DSH plugin is installed package
 * content, so the runner redirects those paths into writable plugin state.
 */
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from 'node:path';
import { realpath } from 'node:fs/promises';
import { errorMessage } from './errors.js';
import { ROOT, SKILLS_DIR } from './paths.js';
import { skillDirectory, skillDirectoryByName } from './provider.js';
const DEFAULT_MAX_STDOUT_BYTES = 8 * 1024 * 1024;
const DEFAULT_MAX_STDERR_BYTES = 2 * 1024 * 1024;
const SPILL_FACTOR = 8;
/** Exit code → state, for scripts whose vocabulary the design pins. */
const EXIT_STATES = {
    'copy-lint.mjs': { 0: 'CLEAN', 1: 'FINDINGS', 2: 'USAGE' },
    'motion-lint.mjs': { 0: 'OK', 1: 'FINDINGS', 2: 'USAGE' },
    'svg-quality.mjs': { 0: 'OK', 1: 'FINDINGS', 2: 'USAGE' },
    'consistency.mjs': { 0: 'CLEAN', 1: 'FAIL', 2: 'USAGE', 130: 'INTERRUPTED' },
    // shoot exits 1 for usage or a failed capture and 2 for a timeout or a page
    // outside --root; neither is a conclusion about the page.
    'shoot.mjs': { 0: 'OK', 1: 'ERROR', 2: 'ERROR' },
    'start.mjs': { 0: 'OK', 1: 'ERROR', 2: 'USAGE' },
    // style.mjs exits 1 for invalid options or a failed run; that is not a
    // finding about a page, so it stays a tool error.
    'style.mjs': { 0: 'OK', 1: 'ERROR', 2: 'USAGE' },
    // look.mjs exits 1 when a layout breaks or a task step fails, which is a
    // conclusion about the page, and 2 when the check could not complete.
    'look.mjs': { 0: 'OK', 1: 'FAIL', 2: 'ERROR' },
    // The close look, the lineup comparator and the authoring helpers use exit
    // 1 for a failed run, not a finding about the page.
    'inspect.mjs': { 0: 'OK', 1: 'ERROR' },
    'lineup.mjs': { 0: 'OK', 1: 'ERROR' },
    'rates.mjs': { 0: 'OK', 1: 'ERROR' },
    'aperture.mjs': { 0: 'OK', 1: 'ERROR' },
    'button.mjs': { 0: 'OK', 1: 'ERROR' },
    'cast.mjs': { 0: 'OK', 1: 'ERROR' },
    'gradient.mjs': { 0: 'OK', 1: 'ERROR' },
    'ground.mjs': { 0: 'OK', 2: 'ERROR' },
    'icons.mjs': { 0: 'OK', 1: 'ERROR' },
    'ink.mjs': { 0: 'OK', 1: 'ERROR' },
    'layout.mjs': { 0: 'OK', 1: 'ERROR' },
    'mascot.mjs': { 0: 'OK', 1: 'ERROR' },
    'moments.mjs': { 0: 'OK', 2: 'TIMED_OUT' },
    'paint.mjs': { 0: 'OK', 1: 'ERROR' },
    'photos.mjs': { 0: 'OK', 1: 'ERROR' },
    'poster.mjs': { 0: 'OK', 1: 'ERROR' },
    'sign.mjs': { 0: 'OK', 1: 'ERROR' },
    'story.mjs': { 0: 'OK', 1: 'ERROR', 2: 'ERROR' },
    // ui-ux-pro-max search and unslop snapshot both use 1 for a failed run.
    'search.py': { 0: 'OK', 1: 'ERROR' },
    'snapshot.mjs': { 0: 'OK', 1: 'ERROR' },
    'three-poster.mjs': { 0: 'OK', 1: 'ERROR', 2: 'TIMED_OUT' },
    'effects.mjs': { 0: 'OK', 1: 'ERROR' },
    'architecture.mjs': { 0: 'OK', 1: 'ERROR', 2: 'USAGE' },
    'blocks-index.mjs': { 0: 'OK', 1: 'ERROR', 2: 'USAGE' },
    'idea-check.mjs': { 0: 'OK', 1: 'ERROR', 2: 'USAGE' },
    'library.mjs': { 0: 'OK', 1: 'ERROR', 2: 'USAGE' },
    'move-deal.mjs': { 0: 'OK', 1: 'ERROR', 2: 'USAGE' },
    'openings.mjs': { 0: 'OK', 1: 'ERROR', 2: 'USAGE' },
    'picture-idea.mjs': { 0: 'OK', 1: 'ERROR', 2: 'USAGE' },
    'scenes-index.mjs': { 0: 'OK', 1: 'ERROR', 2: 'USAGE' },
    'section-index.mjs': { 0: 'OK', 1: 'ERROR', 2: 'USAGE' },
    'story-motion.mjs': { 0: 'OK', 1: 'ERROR', 2: 'USAGE' },
    'studied-import.mjs': { 0: 'OK', 1: 'ERROR', 2: 'USAGE' },
};
/**
 * Exit codes that mean the same thing for every upstream script: 2 is the
 * shared usage/uncheckable code, 0 is success.
 */
const DEFAULT_EXIT_STATES = { 0: 'OK', 2: 'USAGE' };
/** States that are a conclusion about the page, not a failure to run. */
const CONCLUSION_STATES = new Set([
    'CLEAN', 'FINDINGS', 'PASS', 'FAIL', 'OPEN', 'SETUP', 'OFF', 'DONE', 'QUICK', 'OK', 'INTERRUPTED',
]);
// Upstream prints counts and explanations after the verdict word, for example
// "GATE: OPEN 2 (rounds used up)" or "GATE: OFF (no build active)".
const GATE_LINE = /^GATE:\s*(PASS|FAIL|OPEN|SETUP|ERROR|OFF|DONE|QUICK)\b/m;
const signalAborted = (signal) => signal?.aborted === true;
const stateForGate = (exitCode, stdout) => {
    const printed = GATE_LINE.exec(stdout ?? '')?.[1];
    if (printed !== undefined)
        return printed;
    if (exitCode === 1)
        return 'FAIL';
    return { 0: 'PASS', 2: 'ERROR', 3: 'SETUP' }[exitCode] ?? 'UNKNOWN';
};
/**
 * The state vocabulary for one script's exit code.
 */
export function stateOf(scriptName, exitCode, facts = {}) {
    if (facts.spawnFailed === true)
        return 'SPAWN_FAILED';
    if (facts.timedOut === true)
        return 'TIMED_OUT';
    if (exitCode === null || exitCode === undefined)
        return 'UNKNOWN';
    const name = basename(String(scriptName));
    if (name === 'gate.mjs')
        return stateForGate(exitCode, facts.stdout);
    // These tools use exit 1 for both findings and failed runs. Their stdout
    // distinguishes a reported finding from an operational failure on stderr.
    const stdout = facts.stdout ?? '';
    if (name === 'perf.mjs') {
        if (exitCode === 0)
            return 'OK';
        if (exitCode === 1 && /^SUMMARY .*-> FAIL\b/m.test(stdout))
            return 'FAIL';
        return 'ERROR';
    }
    if (name === 'ground.mjs' && exitCode === 1) {
        return /^FAIL\b/m.test(stdout) ? 'FAIL' : 'ERROR';
    }
    if (name === 'moments.mjs' && exitCode === 1) {
        return /\bFAULT\b/.test(stdout) ? 'FAIL' : 'ERROR';
    }
    if (name === 'type.mjs') {
        if (exitCode === 0)
            return 'OK';
        if (exitCode === 1 && /\bto fix\b/.test(stdout))
            return 'FINDINGS';
        return 'ERROR';
    }
    const mapped = EXIT_STATES[name]?.[exitCode];
    if (mapped !== undefined)
        return mapped;
    return DEFAULT_EXIT_STATES[exitCode] ?? 'UNKNOWN';
}
/**
 * Resolve a script argument inside the vendored skill directory.
 *
 * @returns absolute path
 */
export function resolveScriptPath(skillsDir, relative) {
    if (typeof relative !== 'string' || relative.trim() === '') {
        throw new Error('dsh-taste: script must be a non-empty string');
    }
    if (isAbsolute(relative)) {
        throw new Error(`dsh-taste: script must be relative to the skill directory, got ${relative}`);
    }
    if (!/\.(?:mjs|cjs|py)$/.test(relative)) {
        throw new Error(`dsh-taste: script must be a .mjs, .cjs or .py file, got ${relative}`);
    }
    const root = resolve(skillsDir);
    const target = resolve(root, relative);
    if (target !== root && !target.startsWith(root + sep)) {
        throw new Error(`dsh-taste: script escapes the skill directory: ${relative}`);
    }
    return target;
}
/**
 * Resolve a script path and then canonicalise it, so a symlink inside the
 * vendored tree cannot redirect execution outside that tree.
 *
 * @returns the canonical absolute path of an existing script
 */
export async function resolveRealScriptPath(baseDir, relative) {
    const lexical = resolveScriptPath(baseDir, relative);
    const root = await realpath(resolve(baseDir));
    const target = await realpath(lexical);
    const inside = process.platform === 'win32'
        ? target.toLowerCase().startsWith(root.toLowerCase() + sep)
        : target.startsWith(root + sep);
    if (target !== root && !inside) {
        throw new Error(`dsh-taste: script escapes the skill directory: ${String(relative)}`);
    }
    return target;
}
const readCollected = (reader) => {
    if (reader === undefined)
        return { text: '', lossy: false, spillPath: null };
    const read = reader.readFrom(0);
    return { text: read.text ?? '', lossy: read.lossy === true, spillPath: read.spillPath ?? null };
};
/**
 * Environment that keeps upstream 2.6 state out of the installed package.
 */
function stateEnvironment(cfg) {
    const ambientRecent = process.env.TASTE_SKILL_RECENT?.trim();
    const ambientTmp = process.env.TASTE_SKILL_TMP?.trim();
    return {
        TASTE_SKILL_RECENT: ambientRecent !== undefined && ambientRecent !== ''
            ? ambientRecent
            : join(cfg.stateDir, 'recent.json'),
        TASTE_SKILL_TMP: ambientTmp !== undefined && ambientTmp !== ''
            ? ambientTmp
            : join(cfg.stateDir, 'tmp'),
    };
}
/**
 * Build the runner the tools share.
 *
 * The base every `script` is resolved against is the vendored skill directory,
 * not the package's `skills/` root — upstream's docs write `scripts/gate.mjs`.
 *
 * @param cfg - resolved plugin config
 * @param spawn - `ctx.subprocess.spawn`
 */
export function createRunner(cfg, spawn, options = {}) {
    const maxStdoutBytes = options.maxStdoutBytes ?? DEFAULT_MAX_STDOUT_BYTES;
    const maxStderrBytes = options.maxStderrBytes ?? DEFAULT_MAX_STDERR_BYTES;
    let skillDir = options.skillDir;
    const baseDir = async () => {
        skillDir ??= await skillDirectory(SKILLS_DIR);
        return skillDir;
    };
    const targetBaseDir = async (request) => {
        if (request.skill === undefined)
            return baseDir();
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(request.skill)) {
            throw new Error(`dsh-taste: invalid skill directory: ${request.skill}`);
        }
        if (options.skillDir !== undefined) {
            const parent = dirname(resolve(options.skillDir));
            return join(parent, request.skill);
        }
        return skillDirectoryByName(request.skill);
    };
    const failure = (request, scriptPath, message, started) => failureResult(scriptPath, [scriptPath, ...(request.args ?? [])], message, Date.now() - started);
    return {
        async run(request) {
            const started = Date.now();
            if (signalAborted(request.signal)) {
                return abortedResult(request.script, [request.script, ...(request.args ?? [])], abortMessage(request.signal));
            }
            let scriptPath = request.script;
            try {
                const base = request.scope === 'package' ? ROOT : await targetBaseDir(request);
                scriptPath = await resolveRealScriptPath(base, request.script);
            }
            catch (error) {
                return failure(request, scriptPath, errorMessage(error), started);
            }
            const deadlineMs = request.timeoutMs ?? cfg.timeoutMs;
            const deadline = AbortSignal.timeout(deadlineMs);
            const signal = request.signal ? AbortSignal.any([request.signal, deadline]) : deadline;
            const python = extname(scriptPath).toLowerCase() === '.py';
            const argv = [python ? cfg.pythonPath : cfg.nodePath, scriptPath, ...(request.args ?? [])];
            const spec = {
                argv,
                cwd: request.cwd ?? process.cwd(),
                stdio: {
                    stdin: 'ignore',
                    stdout: { maxBytes: maxStdoutBytes, spill: { maxBytes: maxStdoutBytes * SPILL_FACTOR } },
                    stderr: { maxBytes: maxStderrBytes, spill: { maxBytes: maxStderrBytes * SPILL_FACTOR } },
                },
                graceMs: cfg.graceMs,
                signal,
                env: {
                    ...(python
                        ? { PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1' }
                        : { ELECTRON_RUN_AS_NODE: '1' }),
                    ...(cfg.chromePath ? { CHROME_PATH: cfg.chromePath } : {}),
                    ...stateEnvironment(cfg),
                    ...request.env,
                },
            };
            let handle;
            try {
                handle = spawn(spec);
            }
            catch (error) {
                return failure(request, scriptPath, errorMessage(error), started);
            }
            let outcome;
            try {
                outcome = await handle.done;
            }
            catch (error) {
                return failure(request, scriptPath, errorMessage(error), started);
            }
            let rangeOpen = false;
            if (typeof handle.waitForExit === 'function') {
                try {
                    if (await handle.waitForExit(signal) === false)
                        rangeOpen = true;
                }
                catch (error) {
                    return failure(request, scriptPath, errorMessage(error), started);
                }
            }
            const stdout = readCollected(handle.collected?.stdout);
            const stderr = readCollected(handle.collected?.stderr);
            const cancelled = signalAborted(request.signal);
            const timedOut = deadline.aborted && !cancelled;
            const state = cancelled
                ? 'ABORTED'
                : rangeOpen
                    ? (timedOut ? 'TIMED_OUT' : 'ERROR')
                    : stateOf(scriptPath, outcome?.exitCode ?? null, { timedOut, stdout: stdout.text });
            return {
                ok: CONCLUSION_STATES.has(state),
                state,
                script: scriptPath,
                argv: argv.slice(1),
                exitCode: outcome?.exitCode ?? null,
                signal: outcome?.signal ?? null,
                timedOut,
                spawnFailed: false,
                stdout: stdout.text,
                stderr: stderr.text,
                truncated: stdout.lossy || stderr.lossy,
                spillPath: stdout.spillPath ?? stderr.spillPath ?? null,
                durationMs: Date.now() - started,
            };
        },
    };
}
const abortMessage = (signal) => signal?.reason === undefined ? 'aborted' : errorMessage(signal.reason);
/**
 * The result of a run that could not start or could not be awaited.
 *
 * @param argv - the argv reported to the caller; the absent executable is not included
 */
export function failureResult(script, argv, message, durationMs = 0) {
    return {
        ok: false,
        state: 'SPAWN_FAILED',
        script,
        argv,
        exitCode: null,
        signal: null,
        timedOut: false,
        spawnFailed: true,
        stdout: '',
        stderr: message,
        truncated: false,
        spillPath: null,
        durationMs,
    };
}
/**
 * The result of a run cancelled before the child was spawned.
 */
export function abortedResult(script, argv, message = 'aborted', durationMs = 0) {
    return {
        ok: false,
        state: 'ABORTED',
        script,
        argv,
        exitCode: null,
        signal: null,
        timedOut: false,
        spawnFailed: false,
        stdout: '',
        stderr: message,
        truncated: false,
        spillPath: null,
        durationMs,
    };
}
