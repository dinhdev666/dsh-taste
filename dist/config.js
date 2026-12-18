/**
 * Plugin configuration: validation with defaults, resolved once at activation.
 *
 * A bad value throws instead of being clamped. The plugin is loaded by the
 * harness at startup, so an early loud failure beats a silently different
 * timeout or rank discovered an hour later.
 */
import { homedir } from 'node:os';
import { join } from 'node:path';
export const DEFAULT_SKILL_NAME = 'dsh-taste';
export const DEFAULT_COPYWRITING_SKILL_NAME = 'taste-copywriting';
export const DEFAULT_RANK = 380;
export const DEFAULT_TIMEOUT_MS = 300000;
export const DEFAULT_GRACE_MS = 10000;
const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_SKILL_NAME = 64;
const fail = (message) => {
    throw new Error(`dsh-taste: ${message}`);
};
const optionalString = (value, field) => {
    if (value === undefined || value === null)
        return undefined;
    if (typeof value !== 'string')
        fail(`${field} must be a string`);
    const trimmed = value.trim();
    if (trimmed === '')
        fail(`${field} must be a non-empty string`);
    return trimmed;
};
const optionalInteger = (value, field, min, max) => {
    if (value === undefined || value === null)
        return undefined;
    if (typeof value !== 'number' || !Number.isInteger(value))
        fail(`${field} must be an integer`);
    const integer = value;
    if (integer < min || integer > max)
        fail(`${field} must be between ${min} and ${max}`);
    return integer;
};
const skillName = (value, field, fallback) => {
    const resolved = value === undefined || value === null
        ? fallback
        : typeof value === 'string'
            ? value
            : fail(`${field} must be a string`);
    if (!SKILL_NAME_PATTERN.test(resolved) || resolved.length > MAX_SKILL_NAME) {
        fail(`${field} must match ${SKILL_NAME_PATTERN} and be at most ${MAX_SKILL_NAME} characters`);
    }
    return resolved;
};
/**
 * Resolve the plugin configuration.
 *
 * @param raw - the `config` object from the cordis patch row.
 * @param env - environment used for interpreter and state fallbacks; injected
 *   so tests do not depend on the process.
 */
export function resolveConfig(raw, env = process.env) {
    if (raw !== undefined && raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) {
        fail('config must be an object');
    }
    const input = (raw ?? {});
    const primaryName = skillName(input.skillName, 'skillName', DEFAULT_SKILL_NAME);
    const secondaryName = skillName(input.copywritingSkillName, 'copywritingSkillName', DEFAULT_COPYWRITING_SKILL_NAME);
    if (primaryName === secondaryName) {
        fail('copywritingSkillName must differ from skillName');
    }
    let listScripts = false;
    if (input.listScripts !== undefined && input.listScripts !== null) {
        if (typeof input.listScripts !== 'boolean')
            fail('listScripts must be a boolean');
        listScripts = input.listScripts;
    }
    const configuredNode = optionalString(input.nodePath, 'nodePath');
    const configuredChrome = optionalString(input.chromePath, 'chromePath');
    const envNode = optionalString(env?.DSH_TASTE_NODE, 'DSH_TASTE_NODE');
    const hostNode = optionalString(env?.DSH_NODE_EXECUTABLE, 'DSH_NODE_EXECUTABLE');
    const configuredState = optionalString(input.stateDir, 'stateDir');
    const envState = optionalString(env?.DSH_TASTE_STATE, 'DSH_TASTE_STATE');
    const dshHome = optionalString(env?.DSH_HOME, 'DSH_HOME') ?? join(homedir(), '.dsh');
    return {
        skillName: primaryName,
        copywritingSkillName: secondaryName,
        rank: optionalInteger(input.rank, 'rank', 1, 10000) ?? DEFAULT_RANK,
        timeoutMs: optionalInteger(input.timeoutMs, 'timeoutMs', 10000, 3600000) ?? DEFAULT_TIMEOUT_MS,
        graceMs: optionalInteger(input.graceMs, 'graceMs', 1000, 120000) ?? DEFAULT_GRACE_MS,
        nodePath: configuredNode ?? envNode ?? hostNode ?? process.execPath,
        chromePath: configuredChrome,
        listScripts,
        stateDir: configuredState ?? envState ?? join(dshHome, 'dsh-taste'),
    };
}
