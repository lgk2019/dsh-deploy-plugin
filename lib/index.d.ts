/**
 * dsh-deploy-plugin - DeepSeek Harness plugin for one-click deployment.
 *
 * Loaded by Cordis as a local plugin. Registers 22 model-facing tools on
 * ctx.tools, keeps an append-only progress ledger and Markdown deployment
 * reports, and serves a local Web dashboard. All server passwords and project
 * env values are encrypted at rest with AES-256-GCM; keys stay in the plugin
 * data directory.
 * @module dsh-deploy-plugin
 */
import type { Context } from '@deepseek-ai/cordis';
import type { PluginConfig } from './types.ts';
export declare const name = "dsh-deploy-plugin";
export declare const inject: string[];
export interface Config extends PluginConfig {
    dashboardEnabled: boolean;
    dashboardPort: number;
    dashboardBind: string;
}
/** Deployment plugin configuration. */
export declare const Config: any;
export declare function apply(ctx: Context, config: Config): Promise<void>;
