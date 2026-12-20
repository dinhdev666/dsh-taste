/**
 * Pure wiring: everything the plugin registers, with the harness-supplied
 * pieces passed in. `lib/index.ts` is the thin DSH adapter that supplies them,
 * which keeps this module importable — and testable — outside an installed
 * DSH.
 */
import { resolveConfig } from './config.js';
import { createRunner } from './exec.js';
import { createSkillProvider } from './provider.js';
import { buildTools } from './tools.js';
import { buildCommands } from './commands.js';
/**
 * Register everything the plugin contributes.
 *
 * @param ctx - the cordis context
 * @param rawConfig - the row's `config`
 */
export function activate(ctx, rawConfig, deps) {
    const cfg = resolveConfig(rawConfig);
    const disposers = [];
    const keep = (dispose) => {
        if (typeof dispose === 'function')
            disposers.push(dispose);
    };
    keep(ctx.skills.registerProvider((control) => createSkillProvider(cfg, control)));
    // `ctx.get` rather than `inject`: a composition without the working-directory
    // service should fall back, not keep this plugin pending forever.
    const resolveCwd = async (exec) => {
        const service = ctx.get?.('workingDirectory');
        if (service?.ensure !== undefined && exec?.agent !== undefined) {
            try {
                return await service.ensure(exec.agent, exec.signal);
            }
            catch (error) {
                if (exec.signal?.aborted === true)
                    throw error;
                // Fall through to the header, which is the original project directory.
            }
        }
        return exec?.agent?.session?.header?.cwd ?? process.cwd();
    };
    const runner = createRunner(cfg, (spec) => ctx.subprocess.spawn(spec), {
        ...(deps.skillDir === undefined ? {} : { skillDir: deps.skillDir }),
    });
    const tools = buildTools(cfg, runner, { ...deps, resolveCwd });
    for (const tool of tools)
        keep(ctx.tools.register(tool));
    const commands = buildCommands({ tools });
    for (const command of commands)
        keep(ctx.commands.register(command));
    // The listener's own disposer is deliberately not collected: a listener that
    // unregisters itself while running would otherwise run it twice.
    ctx.on('dispose', () => {
        for (const dispose of disposers) {
            try {
                dispose();
            }
            catch {
                // Teardown must never throw into the host.
            }
        }
    });
}
