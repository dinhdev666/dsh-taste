/**
 * Serve the vendored taste-skill tree through the DSH skill registry.
 *
 * The vendored tree is byte-identical to upstream, so everything upstream
 * cannot say for itself is added here, at serve time:
 *   - this module replaces the literal `<skill>` token with the real directory
 *     (upstream's hosts substitute an environment variable; DSH has none);
 *   - a preamble defines that directory for the whole skill, including the
 *     `references/*.md` files the model reads straight from disk, where no
 *     substitution can happen;
 *   - a file index saves the model from guessing reference, subskill, tool and
 *     script names.
 *
 * Every vendored skill is registered, not only the primary design skill. The
 * primary keeps its configurable `dsh-taste` name; `taste-copywriting` gets its
 * own configurable name and can be invoked independently.
 *
 * The Claude-Code `hooks:` block needs no handling: it lives in the frontmatter,
 * which the skill body never includes.
 */
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
export const PROVIDER_NAME = 'taste-provider';
export const SKILLS_DIR = fileURLToPath(new URL('../skills/', import.meta.url));
export const MANIFEST_PATH = join(SKILLS_DIR, 'taste.manifest.json');
const TRUTHY = new Set(['true', '1', 'yes', 'on']);
const manifestCache = new Map();
const aborted = (signal) => signal?.aborted === true;
const throwIfAborted = (...signals) => {
    for (const signal of signals) {
        if (aborted(signal))
            throw signal?.reason ?? new Error('dsh-taste: aborted');
    }
};
const isManifestSkill = (value) => {
    if (typeof value !== 'object' || value === null)
        return false;
    const entry = value;
    return typeof entry.dir === 'string' && typeof entry.name === 'string'
        && typeof entry.description === 'string' && typeof entry.treeHash === 'string'
        && typeof entry.bodyStart === 'number';
};
/**
 * Read and validate the generated manifest.
 */
export async function readManifest(skillsDir = SKILLS_DIR) {
    const path = join(skillsDir, 'taste.manifest.json');
    let raw;
    try {
        raw = await readFile(path, 'utf8');
    }
    catch (error) {
        const code = error.code ?? error.message;
        throw new Error(`dsh-taste: skills/taste.manifest.json is missing or unreadable (${code})`);
    }
    let parsed;
    try {
        parsed = JSON.parse(raw);
    }
    catch (error) {
        throw new Error(`dsh-taste: skills/taste.manifest.json is not valid JSON: ${error.message}`);
    }
    if (typeof parsed !== 'object' || parsed === null) {
        throw new Error('dsh-taste: skills/taste.manifest.json is not an object');
    }
    const manifest = parsed;
    if (!Array.isArray(manifest.skills) || manifest.skills.length === 0) {
        throw new Error('dsh-taste: skills/taste.manifest.json has no skills array');
    }
    const skills = manifest.skills.filter(isManifestSkill);
    if (skills.length !== manifest.skills.length) {
        throw new Error('dsh-taste: skills/taste.manifest.json has a malformed skill entry');
    }
    return { ...manifest, skills };
}
const loadManifest = async (skillsDir) => {
    const path = join(skillsDir, 'taste.manifest.json');
    const info = await stat(path);
    const key = `${info.mtimeMs}:${info.size}`;
    const cached = manifestCache.get(path);
    if (cached !== undefined && cached.key === key)
        return cached.manifest;
    const manifest = await readManifest(skillsDir);
    manifestCache.set(path, { key, manifest });
    return manifest;
};
const primaryOf = (manifest) => manifest.skills.find((skill) => skill.primary === true) ?? manifest.skills[0];
/**
 * The absolute directory of the primary vendored skill — the base every script
 * path is relative to. Falls back to the upstream directory name when the
 * manifest cannot be read, so the failure surfaces from the script spawn with a
 * path the user can act on.
 *
 * @param skillsDir - the vendor root (`skills/`)
 */
export async function skillDirectory(skillsDir = SKILLS_DIR) {
    try {
        return join(skillsDir, primaryOf(await readManifest(skillsDir)).dir);
    }
    catch {
        return join(skillsDir, 'taste-skill');
    }
}
/**
 * The name a skill is exposed under. The primary design skill keeps the
 * plugin's configurable alias; the copywriting skill has its own alias; any
 * future vendored skill keeps its upstream frontmatter name.
 */
export function servedName(cfg, skill) {
    if (skill.primary === true)
        return cfg.skillName;
    if (skill.dir === 'taste-copywriting')
        return cfg.copywritingSkillName;
    return skill.name;
}
/**
 * The skill body without its frontmatter. `bodyStart` is the offset the vendor
 * pipeline recorded, so no frontmatter regex runs at request time.
 */
export function stripFrontmatter(raw, bodyStart) {
    const offset = Number.isInteger(bodyStart) && bodyStart >= 0 ? bodyStart : 0;
    return raw.slice(offset).replace(/^\r?\n/, '');
}
/**
 * Live read of `disable-model-invocation`, so a host that rewrites the field
 * takes effect without a reinstall. `undefined` means the field is absent.
 */
export function frontmatterModelInvocable(raw) {
    const match = /^disable-model-invocation:[ \t]*(\S+)[ \t]*$/m.exec(raw);
    if (match === null)
        return undefined;
    return !TRUTHY.has(match[1].toLowerCase());
}
/**
 * Absolute paths of the files the model may want to read.
 */
export function skillIndex(skill, skillDir) {
    const absolute = (paths) => (paths ?? []).map((path) => join(skillDir, ...path.split('/')).replaceAll('\\', '/'));
    return {
        references: absolute(skill.references),
        scripts: absolute(skill.scripts),
        subskills: absolute(skill.subskills),
        tools: absolute(skill.tools),
    };
}
const indexSection = (skill, skillDir) => {
    const { references, scripts, subskills, tools } = skillIndex(skill, skillDir);
    const lines = ['## Files in this skill', ''];
    const section = (title, paths) => {
        if (paths.length === 0)
            return;
        lines.push(`${title}:`, ...paths.map((path) => `- \`${path}\``), '');
    };
    section('References', references);
    section('Subskills', subskills);
    section('Tools', tools);
    section('Scripts', scripts);
    return lines.length > 2 ? lines.join('\n') : '';
};
/**
 * Compose the served body: preamble, vendored text with the directory token
 * resolved, then the file index.
 *
 * @param raw - the on-disk SKILL.md
 * @param skill - the manifest entry
 * @param skillDir - absolute skill directory
 */
export function renderSkillBody(raw, skill, skillDir) {
    const directory = skillDir.replaceAll('\\', '/');
    const stripped = stripFrontmatter(raw, skill.bodyStart);
    const body = stripped.replaceAll('<skill>', directory);
    const index = indexSection(skill, skillDir);
    const needsPreamble = stripped.includes('<skill>') || (skill.references?.length ?? 0) > 0;
    const preamble = needsPreamble
        ? [
            '> **Skill directory.** This skill ships inside the plugin package. The placeholder token',
            '> (angle brackets around "skill") that appears below and in every file under `references/` means',
            `> \`${directory}\` — forward slashes, valid on Windows and POSIX alike. Run the scripts with that`,
            `> absolute path, for example \`node ${directory}/scripts/gate.mjs\`.`,
            '',
        ].join('\n')
        : '';
    return [preamble, body.trimEnd(), index].filter((part) => part !== '').join('\n\n') + '\n';
}
const summaryOf = (skill, skillDir, cfg, modelInvocable) => ({
    name: servedName(cfg, skill),
    description: skill.description,
    ...(skill.whenToUse ? { whenToUse: skill.whenToUse } : {}),
    invocation: {
        modelInvocable,
        userInvocable: skill.userInvocable !== false,
    },
    source: 'bundled',
    provider: PROVIDER_NAME,
    path: join(skillDir, 'SKILL.md'),
    resourceBase: { kind: 'directory', path: skillDir },
});
const readModelInvocable = async (skillDir, skill) => {
    try {
        const raw = await readFile(join(skillDir, 'SKILL.md'), 'utf8');
        return frontmatterModelInvocable(raw) ?? skill.modelInvocable !== false;
    }
    catch {
        // The manifest default stands when the file cannot be read; get() reports
        // the skill as unloadable instead.
        return skill.modelInvocable !== false;
    }
};
/**
 * Build the provider the registry calls.
 *
 * `list()` never throws for a broken package: a missing or malformed manifest
 * reports `complete: false` with an empty catalog, which keeps the rest of the
 * skill registry usable.
 */
export function createSkillProvider(cfg, control, skillsDir = SKILLS_DIR) {
    return {
        name: PROVIDER_NAME,
        async list(options = {}) {
            throwIfAborted(control?.signal, options.signal);
            let manifest;
            try {
                manifest = await loadManifest(skillsDir);
            }
            catch {
                return { candidates: [], complete: false };
            }
            const ordered = [...manifest.skills].sort((a, b) => Number(b.primary === true) - Number(a.primary === true));
            const candidates = [];
            let secondary = 0;
            for (const skill of ordered) {
                const skillDir = join(skillsDir, skill.dir);
                const modelInvocable = await readModelInvocable(skillDir, skill);
                const rank = skill.primary === true ? cfg.rank : cfg.rank + (secondary += 1);
                candidates.push({
                    ...summaryOf(skill, skillDir, cfg, modelInvocable),
                    rank,
                    locator: { dir: skill.dir, treeHash: skill.treeHash },
                });
            }
            return { complete: true, candidates };
        },
        async get(candidate, options = {}) {
            throwIfAborted(control?.signal, options.signal);
            let manifest;
            try {
                manifest = await loadManifest(skillsDir);
            }
            catch {
                return undefined;
            }
            const locator = candidate?.locator;
            const skill = manifest.skills.find((entry) => entry.dir === locator?.dir && entry.treeHash === locator.treeHash);
            if (skill === undefined || candidate.name !== servedName(cfg, skill))
                return undefined;
            const skillDir = join(skillsDir, skill.dir);
            let raw;
            try {
                raw = await readFile(join(skillDir, 'SKILL.md'), 'utf8');
            }
            catch {
                return undefined;
            }
            const summary = summaryOf(skill, skillDir, cfg, frontmatterModelInvocable(raw) ?? skill.modelInvocable !== false);
            const definition = {
                ...summary,
                content: renderSkillBody(raw, skill, skillDir),
            };
            return definition;
        },
    };
}
