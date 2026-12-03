/** Ready-to-run start/stop/restart scripts written into the deploy directory. */

import { posix } from 'node:path'
import type { ProjectConfig, ReleaseRecord } from './types.ts'

export interface GeneratedScript {
  name: string
  path: string
  mode: number
  content: string
}

function dir(project: ProjectConfig): string {
  const base = project.scriptDir?.trim()
  if (base) return base.startsWith('/') ? base : posix.join(project.remotePath.replace(/\/$/, ''), base)
  return posix.join(project.remotePath.replace(/\/$/, ''), 'scripts')
}

/** Absolute directory holding the generated scripts. */
export function scriptDir(project: ProjectConfig): string {
  return dir(project)
}

function systemdUnits(project: ProjectConfig): string[] {
  if (project.services?.length) return project.services
  return project.serviceName ? [project.serviceName] : []
}

function quote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

/** First non-empty line of a command, trimmed to a short process match. */
function firstLine(command: string, max = 48): string {
  const line = command.split('\n').map(row => row.trim()).find(row => row.length > 0) ?? ''
  return line.slice(0, max)
}

function shellCommand(project: ProjectConfig, action: 'start' | 'stop' | 'restart' | 'status'): string {
  const custom = {
    start: project.startCommand,
    stop: project.stopCommand,
    restart: project.restartCommand,
    status: '',
  }[action]
  if (project.serviceManager === 'shell') {
    if (action === 'status') {
      const units = systemdUnits(project)
      // 混合模式：shell 管理器 + 托管 systemd 单元时，状态优先问 systemd，避免拿多行命令去做 grep。
      if (units.length) return `echo "==> 服务单元"; systemctl is-active ${units.join(' ')} 2>/dev/null || true`
      const needle = firstLine(project.startCommand || '')
      return needle ? `echo "==> 进程匹配 ${needle}"; pgrep -af ${quote(needle)} || echo "(未找到进程)"` : ''
    }
    return custom
  }
  const sudo = project.useSudo ? 'sudo ' : ''
  const units = systemdUnits(project).join(' ')
  if (project.serviceManager === 'systemd') return units ? `${sudo}systemctl ${action} ${units}` : ''
  if (project.serviceManager === 'pm2') return units ? `${sudo}pm2 ${action} ${units}` : ''
  return ''
}

function header(project: ProjectConfig, release: ReleaseRecord, title: string): string {
  return [
    '#!/usr/bin/env bash',
    `# ${title}`,
    `# 项目：${project.name || project.id}`,
    `# Release：${release.id}`,
    `# 由 dsh-deploy-plugin 自动生成于 ${new Date().toISOString()}`,
    '# 说明：脚本操作的是 current 软链（切换版本后无需修改脚本）。',
    '',
    'set -euo pipefail',
    '',
    `APP_DIR="${project.remotePath.replace(/\/$/, '')}"`,
    'cd "$APP_DIR"',
    '',
  ].join('\n')
}

/** Build the four operator scripts; empty commands are reported honestly, not silently skipped. */
export function renderScripts(project: ProjectConfig, release: ReleaseRecord): GeneratedScript[] {
  if (!project.generateScripts) return []
  const base = dir(project)
  const scripts: GeneratedScript[] = []
  const add = (name: string, title: string, body: string[]): void => {
    scripts.push({ name, path: posix.join(base, name), mode: 0o755, content: header(project, release, title) + body.join('\n') + '\n' })
  }

  const start = shellCommand(project, 'start')
  const stop = shellCommand(project, 'stop')
  const restart = shellCommand(project, 'restart')
  const status = shellCommand(project, 'status')

  add('start.sh', '启动服务', [
    'echo "==> 启动 ' + (project.name || project.id) + '"',
    start ? start : 'echo "未配置启动命令（serviceManager=' + project.serviceManager + '）" >&2; exit 1',
    'echo "==> 完成；健康检查：' + (project.healthCheck.enabled ? `${project.healthCheck.path || '/'} (${project.port || 80})` : '已禁用') + '"',
  ])

  add('stop.sh', '停止服务', [
    'echo "==> 停止 ' + (project.name || project.id) + '"',
    stop ? stop : 'echo "未配置停止命令（serviceManager=' + project.serviceManager + '）" >&2; exit 1',
    'echo "==> 完成"',
  ])

  add('restart.sh', '重启服务', [
    'echo "==> 重启 ' + (project.name || project.id) + '"',
    restart ? restart : `${quote(posix.join(base, 'stop.sh'))} || true\n${quote(posix.join(base, 'start.sh'))}`,
    'echo "==> 完成"',
  ])

  const portLine = project.port
    ? `echo "==> 端口 ${project.port}"; (ss -ltnp 2>/dev/null || true) | grep ':${project.port} ' || echo "未监听"`
    : ''
  const healthLine = project.healthCheck.enabled && project.healthCheck.type === 'http'
    ? `echo "==> 健康检查"; curl -sS -o /dev/null -w 'HTTP %{http_code}' -m ${project.healthCheck.timeout || 5} http://127.0.0.1:${project.port || 80}${project.healthCheck.path || '/'} || true`
    : ''
  add('status.sh', '查看状态', [
    'echo "==> 运行状态"',
    status || 'echo "(无状态命令)"',
    portLine,
    'echo "==> current 指向"; readlink current 2>/dev/null || echo "(没有 current 软链)"',
    healthLine,
  ].filter(Boolean) as string[])

  return scripts
}
