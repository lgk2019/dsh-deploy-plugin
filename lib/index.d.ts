/**
 * dsh-deploy-plugin - DeepSeek Harness plugin for one-click deployment.
 *
 * Loaded by Cordis as a local plugin. Registers 18 model-facing tools on
 * ctx.tools. All server passwords and project env values are
 * encrypted at rest with AES-256-GCM; keys stay in the plugin data directory.
 * @module dsh-deploy-plugin
 */
import type { Context } from '@deepseek-ai/cordis';
import Schema from '@deepseek-ai/schemastery';
import type { PluginConfig } from './types.ts';
export declare const name = "dsh-deploy-plugin";
export declare const inject: string[];
export interface Config extends PluginConfig {
}
/** Deployment plugin configuration. */
export declare const Config: Schema<Schemastery.ObjectS<NoInfer<{
    dataDir: Schema<string, string, "defined">;
    sshTimeout: Schema<number, number, "defined">;
    maxParallel: Schema<number, number, "defined">;
}>>, Schemastery.ObjectT<NoInfer<{
    dataDir: Schema<string, string, "defined">;
    sshTimeout: Schema<number, number, "defined">;
    maxParallel: Schema<number, number, "defined">;
}>>, "plain">;
export declare function apply(ctx: Context, config: Config): Promise<void>;
