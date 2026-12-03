/** Tool definitions registered on ctx.tools. */
import type { Context } from '@deepseek-ai/cordis';
import { DeployEngine } from './engine.ts';
import type { ConfigStore } from './store.ts';
export declare function registerTools(ctx: Context, store: ConfigStore, engine: DeployEngine, dashboard?: () => Record<string, unknown>): void;
