/** Tool definitions registered on ctx.tools. */

import { defineTool } from '@deepseek-ai/dsh-tools'
import type { Context } from '@deepseek-ai/cordis'
import { redact } from './crypto.ts'
import { DeployError, Codes, invalidArgs } from './errors.ts'
import { DeployEngine } from './engine.ts'
import type { ConfigStore } from './store.ts'
import { newId, now } from './store.ts'
import { healthFrom, projectFrom } from './types.ts'
import type { ProjectConfig, ServerConfig } from './types.ts'
import { validateProject, validateServer } from './validator.ts'

const OUTPUT = {
  type: 'object' as const,
  additionalProperties: false as const,
  properties: {
    ok: { type: 'boolean' as const, required: true as const },
    data: { type: 'string' as const, required: true as const },
    error: { type: 'string' as const },
  },
}

type Args = Record<string, any>
type Run = (args: Args, signal: AbortSignal) => Promise<unknown>

function makeTool(name: string, description: string, parameters: Record<string, unknown>, run: Run) {
  return defineTool({
    name,
    description,
    parameters: parameters as never,
    output: {
      schema: OUTPUT,
      render: (_args, value) => [{ type: 'text' as const, text: value.data }],
    },
    async execute(args, exec) {
      const data = await run(args as Args, exec.signal)
      return { ok: true, data: JSON.stringify(redact(data), null, 2), error: '' }
    },
  })
}

function str(description: string, required = false): Record<string, unknown> {
  return { type: 'string', description, ...(required ? { required: true } : {}) }
}

function int(description: string, defaultValue?: number): Record<string, unknown> {
  return { type: 'integer', description, ...(defaultValue !== undefined ? { default: defaultValue } : {}) }
}

function bool(description: string, defaultValue?: boolean): Record<string, unknown> {
  return { type: 'boolean', description, ...(defaultValue !== undefined ? { default: defaultValue } : {}) }
}

const HEALTH_PARAM = {
  type: 'object',
  additionalProperties: false,
  description: 'Health check: enabled, type(http/command/tcp/none), path, method, expectedStatus, timeout, retries, interval, command',
  properties: {
    enabled: { type: 'boolean' },
    type: { type: 'string', enum: ['http', 'command', 'tcp', 'none'] },
    path: { type: 'string' },
    method: { type: 'string' },
    expectedStatus: { type: 'integer' },
    timeout: { type: 'integer' },
    retries: { type: 'integer' },
    interval: { type: 'integer' },
    command: { type: 'string' },
  },
}

const PROJECT_PARAMS: Record<string, unknown> = {
  id: str('Project unique id', true),
  name: str('Project display name', true),
  serverId: str('Server id this project belongs to', true),
  codeSource: { type: 'string', enum: ['git', 'upload'], description: 'git pull or local upload' },
  repoUrl: str('Git repository URL (required for git)'),
  branch: str('Git branch or tag'),
  commit: str('Fixed commit hash; empty means branch HEAD'),
  localPath: str('Local source directory (required for upload)'),
  remotePath: str('Absolute deploy root on the server, e.g. /opt/dsh/app', true),
  runDir: str('Run directory relative to release dir'),
  installCommand: str('Dependency install command'),
  buildCommand: str('Build command'),
  startCommand: str('Start command (required for shell manager)'),
  stopCommand: str('Stop command (required for shell manager)'),
  restartCommand: str('Restart command (required for shell manager)'),
  serviceManager: { type: 'string', enum: ['shell', 'systemd', 'pm2', 'none'] },
  serviceName: str('systemd unit or pm2 process name'),
  useSudo: bool('Prefix service commands with sudo -n'),
  port: int('Service port (0 disables port checks)'),
  env: { type: 'object', additionalProperties: true, description: 'Environment variables; values are encrypted at rest' },
  healthCheck: HEALTH_PARAM,
  preDeployCommand: str('Command after fetch, before install'),
  postDeployCommand: str('Command after build, before activation'),
  keepReleases: int('Number of releases to keep (1-50)'),
  stepTimeout: int('Generic step timeout seconds'),
  installTimeout: int('Install timeout seconds'),
  buildTimeout: int('Build timeout seconds'),
  healthTimeout: int('Health check budget seconds'),
  rollbackOnFailure: bool('Automatically roll back on failed deploy'),
  buildOn: { type: 'string', enum: ['server', 'local'], description: 'Where to run install/build: server (default) or a sandbox on this machine before upload' },
  sandboxExcludes: { type: 'array', items: { type: 'string' }, description: 'Extra glob names to skip when copying the local tree into the build sandbox' },
  reportUpload: bool('Also upload the deployment report to <remotePath>/reports/ (default true)'),
  services: { type: 'array', items: { type: 'string' }, description: 'systemd/pm2 unit names this project owns (start/stop/restart, status, permission doc)' },
  confirmAfterDeploy: bool('After a successful deploy, wait for the operator to confirm in the panel (default true)'),
  generateScripts: bool('Write start.sh / stop.sh / restart.sh / status.sh into scriptDir on the server (default true)'),
  scriptDir: str('Absolute script directory on the server; empty means <remotePath>/scripts'),
  snapshotFiles: { type: 'array', items: { type: 'string' }, description: 'Absolute server file paths whose content is embedded in the deployment report' },
  description: str('Notes'),
  tags: { type: 'array', items: { type: 'string' }, description: 'Tags' },
  enabled: bool('Include in batch operations'),
}

export function registerTools(
  ctx: Context, store: ConfigStore, engine: DeployEngine,
  dashboard?: () => Record<string, unknown>,
): void {
  const dashboardInfo = (): Record<string, unknown> => (dashboard ? dashboard() : { enabled: false, started: false, url: '', hint: 'dashboard disabled (config.dashboardEnabled=false)' })
  ctx.tools.register(makeTool(
    'harness_deploy_status',
    'Check plugin status: data dir, encryption backend, counts of servers/projects/releases, and concurrency settings.',
    {},
    async () => engine.status(),
  ))

  ctx.tools.register(makeTool(
    'harness_configure_server',
    'Add or update a target server. Password is encrypted at rest and never echoed. Required before connection tests or deployment.',
    {
      id: str('Server unique id', true),
      host: str('Server IP or hostname', true),
      port: int('SSH port', 22),
      username: str('SSH account', true),
      password: str('SSH password (encrypted at rest)', true),
      timeout: int('SSH connection timeout seconds', 15),
      alias: str('Readable alias'),
      description: str('Notes'),
      tags: { type: 'array', items: { type: 'string' } },
    },
    async args => {
      const config: ServerConfig = {
        id: String(args.id).trim(), host: String(args.host).trim(), port: Number(args.port ?? 22),
        username: String(args.username).trim(), password: String(args.password), timeout: Number(args.timeout ?? 15),
        alias: String(args.alias ?? ''), description: String(args.description ?? ''),
        tags: Array.isArray(args.tags) ? args.tags.map(String) : [],
        createdAt: '', updatedAt: '',
      }
      validateServer(config)
      const saved = await store.saveServer(config)
      await store.audit('configure_server', saved.id, 'success', { host: saved.host, port: saved.port })
      return { success: true, server: { ...saved, password: undefined }, secretMode: 'aes-256-gcm' }
    },
  ))

  ctx.tools.register(makeTool(
    'harness_list_servers',
    'List configured servers. Passwords are always masked.',
    {},
    async () => ({ servers: store.listServers().map(server => ({ ...server, password: undefined })) }),
  ))

  ctx.tools.register(makeTool(
    'harness_remove_server',
    'Delete a server and all projects that reference it. Destructive: confirm with the user before calling.',
    { serverId: str('Server id', true) },
    async args => {
      const id = String(args.serverId)
      const removed = await store.deleteServer(id)
      await store.audit('remove_server', id, removed ? 'success' : 'not_found')
      return { removed }
    },
  ))

  ctx.tools.register(makeTool(
    'harness_test_connection',
    'Test SSH connectivity, Node/Git runtime and disk space. Call before the first deployment.',
    { serverId: str('Server id', true) },
    async (args, signal) => engine.testConnection(String(args.serverId), signal),
  ))

  ctx.tools.register(makeTool(
    'harness_save_project',
    'Create or update a deployment project. Validates fields, command safety and server reference before saving.',
    PROJECT_PARAMS,
    async args => {
      const raw: Partial<ProjectConfig> = { ...args }
      raw.healthCheck = healthFrom(args.healthCheck as never)
      const config = projectFrom(raw)
      validateProject(config, store.listServers())
      const saved = await store.saveProject(config)
      await store.audit('save_project', saved.id, 'success', { serverId: saved.serverId, port: saved.port })
      return { success: true, project: { ...saved, env: undefined }, envKeys: Object.keys(saved.env), secretMode: 'aes-256-gcm' }
    },
  ))

  ctx.tools.register(makeTool(
    'harness_list_projects',
    'List all projects with environment values masked.',
    {},
    async () => ({ projects: store.listProjects().map(project => ({ ...project, env: Object.fromEntries(Object.keys(project.env).map(k => [k, '<encrypted>'])) })) }),
  ))

  ctx.tools.register(makeTool(
    'harness_get_project',
    'Get one project configuration and its recent releases. Environment values are not returned.',
    { projectId: str('Project id', true) },
    async args => {
      const id = String(args.projectId)
      const project = store.getProject(id)
      return { project: { ...project, env: undefined }, envKeys: Object.keys(project.env), recentReleases: store.listReleases(id).slice(0, 5) }
    },
  ))

  ctx.tools.register(makeTool(
    'harness_remove_project',
    'Delete a project and its release records. Destructive: confirm with the user before calling.',
    { projectId: str('Project id', true) },
    async args => {
      const id = String(args.projectId)
      const removed = await store.deleteProject(id)
      await store.audit('remove_project', id, removed ? 'success' : 'not_found')
      return { removed }
    },
  ))

  ctx.tools.register(makeTool(
    'harness_validate_config',
    'Validate one or all project/server configurations without modifying anything.',
    { projectId: str('Project id; omit to validate all'), serverId: str('Server id; omit to validate all') },
    async args => {
      const problems: unknown[] = []
      const servers = store.listServers()
      for (const server of args.serverId ? servers.filter(s => s.id === args.serverId) : servers) {
        try { validateServer(server) } catch (error) { problems.push((error as DeployError).details) }
      }
      const projects = args.projectId ? store.listProjects().filter(p => p.id === args.projectId) : store.listProjects()
      for (const project of projects) {
        try { validateProject(project, servers) } catch (error) { problems.push((error as DeployError).details) }
      }
      return { valid: problems.length === 0, problems, checked: projects.length }
    },
  ))

  ctx.tools.register(makeTool(
    'harness_deploy_plan',
    'Describe what a deploy would do BEFORE doing it, and return the questions to ask the operator (source mode when both localPath and repoUrl exist, build location, health check). Call this first, confirm with the user, then call harness_deploy.',
    { projectId: str('Project id', true) },
    async args => engine.deployPlan(String(args.projectId)),
  ))

  ctx.tools.register(makeTool(
    'harness_deploy',
    'One-click deploy: preflight, fetch code (upload local tree or clone repo), install, build (on the server, or in a local sandbox when buildOn=local), activate current symlink, start, health check, prune, write the deployment report; automatic rollback on failure. Pass mode when the project has both a localPath and a repoUrl. Destructive: confirm with the user first.',
    {
      projectId: str('Project id', true),
      mode: { type: 'string', enum: ['upload', 'git'], description: 'Source mode: upload the local tree, or clone the remote repo. Required when the project configures both.' },
    },
    async (args, signal) => {
      const mode = args.mode === undefined || args.mode === '' ? undefined : String(args.mode) as 'upload' | 'git'
      if (mode && mode !== 'upload' && mode !== 'git') throw invalidArgs('Unsupported mode', { mode })
      return engine.deploy(String(args.projectId), { mode, signal })
    },
  ))

  ctx.tools.register(makeTool(
    'harness_deploy_progress',
    'Read live deploy progress: pass releaseId for one job (events + folded summary), or omit it for the most recent jobs. Use this to monitor a running deployment.',
    { releaseId: str('Release id; omit for the recent job list'), limit: int('How many recent jobs to list', 20) },
    async args => {
      const releaseId = String(args.releaseId ?? '')
      if (releaseId) return engine.progressOf(releaseId)
      return engine.progressRecent(Number(args.limit ?? 20))
    },
  ))

  ctx.tools.register(makeTool(
    'harness_deploy_report',
    'Read the Markdown deployment report of one release (server details, paths, commands, config snapshots, env keys, post-deploy state, step timeline, failure detail).',
    { projectId: str('Project id', true), releaseId: str('Release id', true) },
    async args => engine.reportOf(String(args.projectId), String(args.releaseId)),
  ))

  ctx.tools.register(makeTool(
    'harness_deploy_permissions',
    'Read the permission / system-change document of one release: ports opened, service units, DB grants, sudo usage, installed packages, files and how to revoke them.',
    { projectId: str('Project id', true), releaseId: str('Release id', true) },
    async args => engine.permissionsOf(String(args.projectId), String(args.releaseId)),
  ))

  ctx.tools.register(makeTool(
    'harness_confirm_deploy',
    'Mark a finished deploy as confirmed by the operator, and record whether the local build sandbox should be kept for reuse or removed. Call this after the operator clicks “确认部署完成” in the panel (or explicitly asks you to confirm).',
    {
      projectId: str('Project id', true),
      releaseId: str('Release id; empty means the newest release'),
      sandbox: { type: 'string', enum: ['keep', 'remove', ''], description: 'keep = reuse next build, remove = free the disk, empty = decide later' },
    },
    async (args, signal) => engine.confirmRelease(
      String(args.projectId),
      String(args.releaseId ?? ''),
      (args.sandbox === 'keep' || args.sandbox === 'remove' ? args.sandbox : '') as 'keep' | 'remove' | '',
      signal,
    ),
  ))

  ctx.tools.register(makeTool(
    'harness_pending_confirmations',
    'List releases that finished but still wait for the operator to confirm the deploy completed.',
    {},
    async () => ({ pending: await engine.pendingConfirmations() }),
  ))

  ctx.tools.register(makeTool(
    'harness_deploy_history',
    'Full deployment history across projects: server, path, port, services, release status, confirmation time, sandbox state, report/permission/script paths, plus the list of generated documents.',
    { limit: int('How many releases to return', 60) },
    async args => engine.history(Number(args.limit ?? 60)),
  ))

  ctx.tools.register(makeTool(
    'harness_dashboard',
    'Report the local Web dashboard address (progress, history, reports and permissions) and how to open it.',
    {},
    async () => dashboardInfo(),
  ))

  ctx.tools.register(makeTool(
    'harness_rollback',
    'Roll back to a specific release or the previous one. Destructive: confirm with the user first.',
    { projectId: str('Project id', true), releaseId: str('Release id; omit for previous') },
    async (args, signal) => engine.rollback(String(args.projectId), String(args.releaseId ?? ''), signal),
  ))

  ctx.tools.register(makeTool(
    'harness_list_releases',
    'List releases and their status: building, active, failed or rolled_back.',
    { projectId: str('Project id', true) },
    async args => ({ projectId: args.projectId, releases: store.listReleases(String(args.projectId)) }),
  ))

  ctx.tools.register(makeTool(
    'harness_service_control',
    'Start, stop, restart, query status or run the health check for a project service.',
    {
      projectId: str('Project id', true),
      action: { type: 'string', enum: ['start', 'stop', 'restart', 'status', 'health'], description: 'Action', required: true },
    },
    async (args, signal) => {
      const action = String(args.action) as 'start' | 'stop' | 'restart' | 'status' | 'health'
      if (!['start', 'stop', 'restart', 'status', 'health'].includes(action)) throw invalidArgs('Unsupported action', { action })
      return engine.serviceControl(String(args.projectId), action, signal)
    },
  ))

  ctx.tools.register(makeTool(
    'harness_read_logs',
    'Read service logs from journald, pm2 or the application log file.',
    {
      projectId: str('Project id', true),
      lines: int('Number of lines', 100),
      source: { type: 'string', enum: ['auto', 'journal', 'file', 'pm2'] },
    },
    async (args, signal) => engine.readLogs(String(args.projectId), Number(args.lines ?? 100), String(args.source ?? 'auto'), signal),
  ))

  ctx.tools.register(makeTool(
    'harness_resource_overview',
    'Show host, uptime, CPU, memory, disk and optional port status for a server.',
    { serverId: str('Server id'), projectId: str('Project id; adds port check') },
    async (args, signal) => {
      const projectId = String(args.projectId ?? '')
      const serverId = String(args.serverId ?? (projectId ? store.getProject(projectId).serverId : ''))
      if (!serverId) throw invalidArgs('Provide serverId or projectId')
      return engine.resourceOverview(serverId, projectId, signal)
    },
  ))

  ctx.tools.register(makeTool(
    'harness_batch_operation',
    'Batch deploy/start/stop/restart/status/health/logs across projects with bounded concurrency. Destructive: confirm before calling.',
    {
      operation: { type: 'string', enum: ['deploy', 'start', 'stop', 'restart', 'status', 'health', 'logs'], description: 'Operation', required: true },
      projectIds: { type: 'array', items: { type: 'string' }, description: 'Project ids; omit for all enabled projects' },
      parallel: int('Concurrency 1-10', 4),
      continueOnError: bool('Continue after a single failure', true),
    },
    async (args, signal) => {
      const operation = String(args.operation) as 'deploy' | 'start' | 'stop' | 'restart' | 'status' | 'health' | 'logs'
      if (!['deploy', 'start', 'stop', 'restart', 'status', 'health', 'logs'].includes(operation)) throw invalidArgs('Unsupported operation', { operation })
      const ids = Array.isArray(args.projectIds) ? args.projectIds.map(String) : []
      return engine.batch(operation, ids, Number(args.parallel ?? 4), args.continueOnError !== false, signal)
    },
  ))

  ctx.tools.register(makeTool(
    'harness_audit_log',
    'Query the append-only audit log with sensitive fields masked.',
    {
      limit: int('Max entries 1-1000', 50),
      action: str('Action filter'),
      target: str('Target id filter'),
    },
    async args => ({
      entries: await store.readAudit(Number(args.limit ?? 50), String(args.action ?? ''), String(args.target ?? '')),
      generatedAt: now(),
    }),
  ))
}
