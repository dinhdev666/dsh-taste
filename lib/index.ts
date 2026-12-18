/**
 * The DSH adapter. Everything testable lives in `./plugin.js` (compiled from
 * `./plugin.ts`); this file only binds the plugin to the packages the harness
 * installs.
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { activate } from './plugin.js'
import type { PluginContext } from './plugin.js'
import type { DefineTool } from './tools.js'

export const name = 'dsh-taste'
export const inject = ['skills', 'tools', 'commands', 'subprocess']

export function apply(ctx: Context, config: unknown): void {
  activate(ctx as unknown as PluginContext, config, { defineTool: defineTool as unknown as DefineTool })
}