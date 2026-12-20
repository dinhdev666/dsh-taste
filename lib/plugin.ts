/**
 * Pure wiring: everything the plugin registers, with the harness-supplied
 * pieces passed in. `lib/index.ts` is the thin DSH adapter that supplies them,
 * which keeps this module importable — and testable — outside an installed
 * DSH.
 */

import type { CommandDefinition } from '@deepseek-ai/dsh-commands'
import type { SkillProvider, SkillProviderControl } from '@deepseek-ai/dsh-skill'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { resolveConfig } from './config.js'
import { createRunner } from './exec.js'
import type { ScriptSpawnSpec, SubprocessHandleLike } from './exec.js'
import { createSkillProvider } from './provider.js'
import { buildTools } from './tools.js'
import type { DefineTool, ToolExecContext } from './tools.js'
import { buildCommands } from './commands.js'

/** Harness services DSH Taste uses, narrowed to the methods it calls. */
export interface PluginContext {
  readonly skills: {
    registerProvider(create: (control: SkillProviderControl) => SkillProvider): () => void
  }
  readonly tools: {
    register(tool: ToolDefinition): () => void
  }
  readonly commands: {
    register(command: CommandDefinition): () => void
  }
  readonly subprocess: {
    spawn(spec: ScriptSpawnSpec): SubprocessHandleLike
  }
  get?(name: string): unknown
  on(event: 'dispose', listener: () => void): unknown
}

interface ActivationDeps {
  readonly defineTool: DefineTool
  readonly skillDir?: string
}

interface WorkingDirectoryService {
  ensure(agent: unknown, signal?: AbortSignal): Promise<string>
}

/**
 * Register everything the plugin contributes.
 *
 * @param ctx - the cordis context
 * @param rawConfig - the row's `config`
 */
export function activate(ctx: PluginContext, rawConfig: unknown, deps: ActivationDeps): void {
  const cfg = resolveConfig(rawConfig)
  const disposers: Array<() => void> = []
  const keep = (dispose: unknown): void => {
    if (typeof dispose === 'function') disposers.push(dispose as () => void)
  }

  keep(ctx.skills.registerProvider((control) => createSkillProvider(cfg, control)))

  // `ctx.get` rather than `inject`: a composition without the working-directory
  // service should fall back, not keep this plugin pending forever.
  const resolveCwd = async (exec: ToolExecContext | undefined): Promise<string> => {
    const service = ctx.get?.('workingDirectory') as Partial<WorkingDirectoryService> | undefined
    if (service?.ensure !== undefined && exec?.agent !== undefined) {
      try {
        return await service.ensure(exec.agent, exec.signal)
      } catch (error) {
        if (exec.signal?.aborted === true) throw error
        // Fall through to the header, which is the original project directory.
      }
    }
    return exec?.agent?.session?.header?.cwd ?? process.cwd()
  }

  const runner = createRunner(cfg, (spec) => ctx.subprocess.spawn(spec), {
    ...(deps.skillDir === undefined ? {} : { skillDir: deps.skillDir }),
  })
  const tools = buildTools(cfg, runner, { ...deps, resolveCwd })
  for (const tool of tools) keep(ctx.tools.register(tool))
  const commands = buildCommands({ tools })
  for (const command of commands) keep(ctx.commands.register(command))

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
