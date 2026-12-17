/**
 * Pure wiring: everything the plugin registers, with the harness-supplied
 * pieces passed in. `lib/index.js` is the thin DSH adapter that supplies them,
 * which keeps this module importable — and testable — outside an installed
 * DSH.
 */

import { resolveConfig } from './config.js'
import { createRunner } from './exec.js'
import { createSkillProvider } from './provider.js'
import { buildTools } from './tools.js'
import { buildCommands } from './commands.js'

/**
 * Register everything the plugin contributes.
 *
 * @param {object} ctx - the cordis context
 * @param {unknown} rawConfig - the row's `config`
 * @param {{ defineTool: Function, skillsDir?: string }} deps
 */
export function activate(ctx, rawConfig, deps) {
  const cfg = resolveConfig(rawConfig)
  const disposers = []
  const keep = (dispose) => {
    if (typeof dispose === 'function') disposers.push(dispose)
  }

  keep(ctx.skills.registerProvider((control) => createSkillProvider(cfg, control, deps.skillsDir)))

  const runner = createRunner(cfg, (spec) => ctx.subprocess.spawn(spec), { skillsDir: deps.skillsDir })
  const tools = buildTools(cfg, runner, deps)
  for (const tool of tools) keep(ctx.tools.register(tool))
  for (const command of buildCommands({ tools })) keep(ctx.commands.register(command))

  // The listener's own disposer is deliberately not collected: a listener that
  // unregisters itself while running would otherwise run it twice.
  ctx.on('dispose', () => {
    for (const dispose of disposers) {
      try {
        dispose()
      } catch {
        // Teardown must never throw into the host.
      }
    }
  })
}
