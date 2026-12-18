/**
 * The DSH adapter. Everything testable lives in `./plugin.js` (compiled from
 * `./plugin.ts`); this file only binds the plugin to the packages the harness
 * installs.
 */
import { defineTool } from '@deepseek-ai/dsh-tools';
import { activate } from './plugin.js';
export const name = 'dsh-taste';
export const inject = ['skills', 'tools', 'commands', 'subprocess'];
export function apply(ctx, config) {
    activate(ctx, config, { defineTool: defineTool });
}
