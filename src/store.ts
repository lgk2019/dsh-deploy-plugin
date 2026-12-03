/** Encrypted config store and append-only audit log. */

import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { SecretBox, redact } from './crypto.ts'
import { DeployError, Codes } from './errors.ts'
import { healthFrom, projectFrom } from './types.ts'
import type { ProjectConfig, ReleaseRecord, ServerConfig } from './types.ts'

interface StoreData {
  version: number
  servers: Record<string, Record<string, unknown>>
  projects: Record<string, Record<string, unknown>>
  releases: Record<string, ReleaseRecord>
  updatedAt: string
}

export function now(): string {
  return new Date().toISOString()
}

export function newId(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 10)}`
}

export class ConfigStore {
  readonly box: SecretBox
  private readonly path: string
  private readonly auditPath: string
  private data!: StoreData
  private queue: Promise<unknown> = Promise.resolve()

  private readonly dataDir: string

  constructor(dataDir: string) {
    this.dataDir = dataDir
    this.path = join(dataDir, 'store.json')
    this.auditPath = join(dataDir, 'audit.jsonl')
    this.box = new SecretBox(dataDir)
  }

  async init(): Promise<void> {
    await mkdir(this.dataDir, { recursive: true })
    await this.box.init()
    try {
      this.data = JSON.parse(await readFile(this.path, 'utf8')) as StoreData
      this.data.servers ??= {}
      this.data.projects ??= {}
      this.data.releases ??= {}
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      this.data = { version: 1, servers: {}, projects: {}, releases: {}, updatedAt: '' }
    }
  }

  /** Serialize all mutations so concurrent tool calls cannot lose writes. */
  private locked<T>(fn: () => Promise<T> | T): Promise<T> {
    const run = this.queue.then(fn, fn)
    this.queue = run.catch(() => undefined)
    return run
  }

  private async flush(): Promise<void> {
    this.data.updatedAt = now()
    const tmp = `${this.path}.${process.pid}.tmp`
    await writeFile(tmp, JSON.stringify(this.data, null, 2), 'utf8')
    await rename(tmp, this.path)
  }

  private sealServer(config: ServerConfig): Record<string, unknown> {
    return { ...config, password: this.box.encrypt(config.password) }
  }

  private unsealServer(raw: Record<string, unknown>): ServerConfig {
    return { ...raw, password: this.box.decrypt(String(raw.password ?? '')) } as ServerConfig
  }

  private sealProject(config: ProjectConfig): Record<string, unknown> {
    const env: Record<string, string> = {}
    for (const [key, value] of Object.entries(config.env)) env[key] = this.box.encrypt(String(value))
    return { ...config, env }
  }

  private unsealProject(raw: Record<string, unknown>): ProjectConfig {
    const env: Record<string, string> = {}
    for (const [key, value] of Object.entries(raw.env as Record<string, string> ?? {})) {
      env[key] = this.box.decrypt(value)
    }
    return projectFrom({ ...raw, env, healthCheck: healthFrom(raw.healthCheck as never) })
  }

  async saveServer(config: ServerConfig): Promise<ServerConfig> {
    return this.locked(async () => {
      const previous = this.data.servers[config.id]
      const saved: ServerConfig = {
        ...config,
        createdAt: (previous?.createdAt as string) ?? now(),
        updatedAt: now(),
      }
      this.data.servers[config.id] = this.sealServer(saved)
      await this.flush()
      return saved
    })
  }

  getServer(id: string): ServerConfig {
    const raw = this.data.servers[id]
    if (!raw) throw new DeployError(`Server '${id}' not found`, Codes.NOT_FOUND, { id })
    return this.unsealServer(raw)
  }

  listServers(): ServerConfig[] {
    return Object.values(this.data.servers).map(raw => this.unsealServer(raw))
  }

  async deleteServer(id: string): Promise<boolean> {
    return this.locked(async () => {
      if (!this.data.servers[id]) return false
      delete this.data.servers[id]
      for (const [projectId, raw] of Object.entries(this.data.projects)) {
        if (raw.serverId === id) delete this.data.projects[projectId]
      }
      await this.flush()
      return true
    })
  }

  async saveProject(config: ProjectConfig): Promise<ProjectConfig> {
    return this.locked(async () => {
      const previous = this.data.projects[config.id]
      const saved: ProjectConfig = {
        ...config,
        createdAt: (previous?.createdAt as string) ?? now(),
        updatedAt: now(),
      }
      this.data.projects[config.id] = this.sealProject(saved)
      await this.flush()
      return saved
    })
  }

  getProject(id: string): ProjectConfig {
    const raw = this.data.projects[id]
    if (!raw) throw new DeployError(`Project '${id}' not found`, Codes.NOT_FOUND, { id })
    return this.unsealProject(raw)
  }

  listProjects(): ProjectConfig[] {
    return Object.values(this.data.projects).map(raw => this.unsealProject(raw))
  }

  async deleteProject(id: string): Promise<boolean> {
    return this.locked(async () => {
      const existed = Boolean(this.data.projects[id])
      delete this.data.projects[id]
      for (const [releaseId, release] of Object.entries(this.data.releases)) {
        if (release.projectId === id) delete this.data.releases[releaseId]
      }
      if (existed) await this.flush()
      return existed
    })
  }

  async saveRelease(release: ReleaseRecord): Promise<ReleaseRecord> {
    return this.locked(async () => {
      this.data.releases[release.id] = release
      await this.flush()
      return release
    })
  }

  listReleases(projectId?: string): ReleaseRecord[] {
    return Object.values(this.data.releases)
      .filter(release => !projectId || release.projectId === projectId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  async replaceReleases(rows: ReleaseRecord[]): Promise<void> {
    return this.locked(async () => {
      for (const row of rows) this.data.releases[row.id] = row
      await this.flush()
    })
  }

  async audit(action: string, target: string, result: string, details: Record<string, unknown> = {}, error = ''): Promise<void> {
    const entry = {
      ts: now(), requestId: newId('req'), actor: 'dsh-agent', action, target, result,
      error, details: redact(details) as Record<string, unknown>,
    }
    await appendFile(this.auditPath, `${JSON.stringify(entry)}\n`, 'utf8')
  }

  async readAudit(limit = 50, action = '', target = ''): Promise<Record<string, unknown>[]> {
    let text: string
    try {
      text = await readFile(this.auditPath, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
    return text.split('\n').filter(Boolean).map(line => JSON.parse(line) as Record<string, unknown>)
      .filter(row => (!action || String(row.action).includes(action)) && (!target || String(row.target).includes(target)))
      .slice(-Math.max(1, Math.min(limit, 1000))).reverse()
  }

  snapshot(): Record<string, unknown> {
    return {
      dataDir: this.dataDir,
      crypto: 'aes-256-gcm',
      servers: Object.keys(this.data.servers).length,
      projects: Object.keys(this.data.projects).length,
      releases: Object.keys(this.data.releases).length,
      updatedAt: this.data.updatedAt,
    }
  }
}
