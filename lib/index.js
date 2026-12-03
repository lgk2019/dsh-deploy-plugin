/**
 * dsh-deploy-plugin - DeepSeek Harness plugin for one-click deployment.
 *
 * Loaded by Cordis as a local plugin. Registers 18 model-facing tools on
 * ctx.tools. All server passwords and project env values are
 * encrypted at rest with AES-256-GCM; keys stay in the plugin data directory.
 * @module dsh-deploy-plugin
 */
import Schema from '@deepseek-ai/schemastery';
import { DeployEngine } from "./engine.js";
import { ConfigStore } from "./store.js";
import { registerTools } from "./tools.js";
export const name = 'dsh-deploy-plugin';
export const inject = ['tools'];
/** Deployment plugin configuration. */
export const Config = Schema.object({
    dataDir: Schema.string().default('~/.dsh-deploy-plugin'),
    sshTimeout: Schema.number().min(1).max(300).default(15),
    maxParallel: Schema.number().min(1).max(10).default(4),
});
function expandHome(input) {
    if (!input.startsWith('~'))
        return input;
    const home = process.env.HOME ?? process.env.USERPROFILE ?? '';
    return input === '~' ? home : `${home}/${input.slice(2)}`;
}
export async function apply(ctx, config) {
    const pluginConfig = {
        dataDir: expandHome(config.dataDir),
        sshTimeout: config.sshTimeout,
        maxParallel: config.maxParallel,
    };
    const store = new ConfigStore(pluginConfig.dataDir);
    await store.init();
    const engine = new DeployEngine(store, pluginConfig);
    registerTools(ctx, store, engine);
    await store.audit('plugin_load', 'dsh-deploy-plugin', 'success', { dataDir: pluginConfig.dataDir });
}
//# sourceMappingURL=index.js.map