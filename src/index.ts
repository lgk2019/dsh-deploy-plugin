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

import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import { DeployEngine } from './engine.ts'
import { ProgressLedger } from './progress.ts'
import { ReportStore } from './report.ts'
import { Dashboard } from './server.ts'
import { ConfigStore } from './store.ts'
import { registerTools } from './tools.ts'
import type { PluginConfig } from './types.ts'

export const name = 'dsh-deploy-plugin'
export const inject = ['tools']

export interface Config extends PluginConfig {
  dashboardEnabled: boolean
  dashboardPort: number
  dashboardBind: string
}

/** Deployment plugin configuration. */
export const Config = Schema.object({
  dataDir: Schema.string().default('~/.dsh-deploy-plugin'),
  sshTimeout: Schema.number().min(1).max(300).default(15),
  maxParallel: Schema.number().min(1).max(10).default(4),
  dashboardEnabled: Schema.boolean().default(true),
  dashboardPort: Schema.number().min(1024).max(65535).default(7317),
  dashboardBind: Schema.string().default('127.0.0.1'),
})

function expandHome(input: string): string {
  if (!input.startsWith('~')) return input
  const home = process.env.HOME ?? process.env.USERPROFILE ?? ''
  return input === '~' ? home : `${home}/${input.slice(2)}`
}

export async function apply(ctx: Context, config: Config): Promise<void> {
  const pluginConfig: PluginConfig = {
    dataDir: expandHome(config.dataDir),
    sshTimeout: config.sshTimeout,
    maxParallel: config.maxParallel,
  }
  const store = new ConfigStore(pluginConfig.dataDir)
  await store.init()

  const progress = new ProgressLedger(pluginConfig.dataDir)
  await progress.init()
  const reports = new ReportStore(pluginConfig.dataDir)
  await reports.init()

  const engine = new DeployEngine(store, pluginConfig, progress, reports)

  const dashboard = new Dashboard(
    {
      store, progress, reports, engine,
      status: () => ({ ...engine.status(), reportsDir: `${pluginConfig.dataDir}/reports`, progressDir: `${pluginConfig.dataDir}/progress` }),
    },
    { enabled: config.dashboardEnabled !== false, bind: config.dashboardBind || '127.0.0.1', port: config.dashboardPort || 7317 },
  )
  const info = await dashboard.start()
  if (info.started) {
    ctx.logger?.info?.('dsh-deploy-plugin dashboard on %s', info.url)
  } else if (info.enabled) {
    ctx.logger?.warn?.('dsh-deploy-plugin dashboard failed to start: %s', info.error)
  }

  registerTools(ctx, store, engine, () => ({
    ...dashboard.current(),
    endpoints: [
      '/api/state', '/api/history', '/api/jobs', '/api/jobs/<releaseId>',
      '/api/reports', '/api/reports/<projectId>/<releaseId>',
      '/api/permissions/<projectId>/<releaseId>', 'POST /api/confirm',
    ],
  }))

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => { void dashboard.stop() })
  } else if (typeof ctx.on === 'function') {
    ctx.on('dispose', () => { void dashboard.stop() })
  }

  await store.audit('plugin_load', 'dsh-deploy-plugin', 'success', {
    dataDir: pluginConfig.dataDir,
    dashboard: info.started ? info.url : info.error || 'disabled',
  })
}
