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
import { basename, isAbsolute, join, resolve, sep } from 'node:path';
import { errorMessage } from './errors.js';
import { SKILLS_DIR } from './paths.js';
import { skillDirectory } from './provider.js';
const DEFAULT_MAX_STDOUT_BYTES = 8 * 1024 * 1024;
const DEFAULT_MAX_STDERR_BYTES = 2 * 1024 * 1024;
const SPILL_FACTOR = 8;
/** Exit code → state, for scripts whose vocabulary the design pins. */
const EXIT_STATES = {
    'copy-lint.mjs': { 0: 'CLEAN', 1: 'FINDINGS', 2: 'USAGE' },
    'consistency.mjs': { 0: 'CLEAN', 1: 'FAIL', 2: 'USAGE', 130: 'INTERRUPTED' },
    'shoot.mjs': { 0: 'OK', 1: 'USAGE', 2: 'TIMED_OUT' },
    'perf.mjs': { 0: 'OK', 1: 'USAGE', 2: 'TIMED_OUT' },
    'start.mjs': { 0: 'OK', 1: 'USAGE', 2: 'USAGE' },
    // style.mjs exits 1 for invalid options or a failed run; that is not a
    // finding about a page, so it stays a tool error.
    'style.mjs': { 0: 'OK', 1: 'ERROR', 2: 'USAGE' },
    // look.mjs exits 1 when a layout breaks or a task step fails, which is a
    // conclusion about the page, and 2 when the check could not complete.
    'look.mjs': { 0: 'OK', 1: 'FAIL', 2: 'USAGE' },
};
/**
 * Exit codes that mean the same thing for every upstream script: 2 is the
 * shared usage/uncheckable code, 0 is success.
 */
const DEFAULT_EXIT_STATES = { 0: 'OK', 2: 'USAGE' };
/** States that are a conclusion about the page, not a failure to run. */
const CONCLUSION_STATES = new Set([
    'CLEAN', 'FINDINGS', 'PASS', 'FAIL', 'OPEN', 'SETUP', 'OFF', 'DONE', 'OK', 'INTERRUPTED',
]);
const GATE_LINE = /^GATE:\s*(PASS|FAIL|OPEN|SETUP|ERROR|OFF|DONE)\s*$/m;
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
    if (!relative.endsWith('.mjs')) {
        throw new Error(`dsh-taste: script must be a .mjs file, got ${relative}`);
    }
    const root = resolve(skillsDir);
    const target = resolve(root, relative);
    if (target !== root && !target.startsWith(root + sep)) {
        throw new Error(`dsh-taste: script escapes the skill directory: ${relative}`);
    }
    return target;
}
const readCollected = (reader) => {
    if (reader === undefined)
        return { text: '', lossy: false, spillPath: undefined };
    const read = reader.readFrom(0);
    return { text: read.text ?? '', lossy: read.lossy === true, spillPath: read.spillPath };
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
    const failure = (request, scriptPath, message, started) => failureResult(scriptPath, [scriptPath, ...(request.args ?? [])], message, Date.now() - started);
    return {
        async run(request) {
            const started = Date.now();
            let scriptPath = request.script;
            try {
                scriptPath = resolveScriptPath(await baseDir(), request.script);
            }
            catch (error) {
                return failure(request, scriptPath, errorMessage(error), started);
            }
            const deadlineMs = request.timeoutMs ?? cfg.timeoutMs;
            const deadline = AbortSignal.timeout(deadlineMs);
            const signal = request.signal ? AbortSignal.any([request.signal, deadline]) : deadline;
            const argv = [cfg.nodePath, scriptPath, ...(request.args ?? [])];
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
                    ELECTRON_RUN_AS_NODE: '1',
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
            const stdout = readCollected(handle.collected?.stdout);
            const stderr = readCollected(handle.collected?.stderr);
            const timedOut = deadline.aborted && request.signal?.aborted !== true;
            const cancelled = request.signal?.aborted === true;
            const state = cancelled
                ? 'ABORTED'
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
                spillPath: stdout.spillPath ?? stderr.spillPath,
                durationMs: Date.now() - started,
            };
        },
    };
}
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
        spillPath: undefined,
        durationMs,
    };
}
