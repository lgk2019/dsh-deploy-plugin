/** Encrypted config store and append-only audit log. */
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { SecretBox, redact } from "./crypto.js";
import { DeployError, Codes } from "./errors.js";
import { healthFrom, projectFrom } from "./types.js";
export function now() {
    return new Date().toISOString();
}
export function newId(prefix) {
    return `${prefix}-${randomUUID().slice(0, 10)}`;
}
export class ConfigStore {
    box;
    path;
    auditPath;
    data;
    queue = Promise.resolve();
    dataDir;
    constructor(dataDir) {
        this.dataDir = dataDir;
        this.path = join(dataDir, 'store.json');
        this.auditPath = join(dataDir, 'audit.jsonl');
        this.box = new SecretBox(dataDir);
    }
    async init() {
        await mkdir(this.dataDir, { recursive: true });
        await this.box.init();
        try {
            this.data = JSON.parse(await readFile(this.path, 'utf8'));
            this.data.servers ??= {};
            this.data.projects ??= {};
            this.data.releases ??= {};
        }
        catch (error) {
            if (error.code !== 'ENOENT')
                throw error;
            this.data = { version: 1, servers: {}, projects: {}, releases: {}, updatedAt: '' };
        }
    }
    /** Serialize all mutations so concurrent tool calls cannot lose writes. */
    locked(fn) {
        const run = this.queue.then(fn, fn);
        this.queue = run.catch(() => undefined);
        return run;
    }
    async flush() {
        this.data.updatedAt = now();
        const tmp = `${this.path}.${process.pid}.tmp`;
        await writeFile(tmp, JSON.stringify(this.data, null, 2), 'utf8');
        await rename(tmp, this.path);
    }
    sealServer(config) {
        return { ...config, password: this.box.encrypt(config.password) };
    }
    unsealServer(raw) {
        return { ...raw, password: this.box.decrypt(String(raw.password ?? '')) };
    }
    sealProject(config) {
        const env = {};
        for (const [key, value] of Object.entries(config.env))
            env[key] = this.box.encrypt(String(value));
        return { ...config, env };
    }
    unsealProject(raw) {
        const env = {};
        for (const [key, value] of Object.entries(raw.env ?? {})) {
            env[key] = this.box.decrypt(value);
        }
        return projectFrom({ ...raw, env, healthCheck: healthFrom(raw.healthCheck) });
    }
    async saveServer(config) {
        return this.locked(async () => {
            const previous = this.data.servers[config.id];
            const saved = {
                ...config,
                createdAt: previous?.createdAt ?? now(),
                updatedAt: now(),
            };
            this.data.servers[config.id] = this.sealServer(saved);
            await this.flush();
            return saved;
        });
    }
    getServer(id) {
        const raw = this.data.servers[id];
        if (!raw)
            throw new DeployError(`Server '${id}' not found`, Codes.NOT_FOUND, { id });
        return this.unsealServer(raw);
    }
    listServers() {
        return Object.values(this.data.servers).map(raw => this.unsealServer(raw));
    }
    async deleteServer(id) {
        return this.locked(async () => {
            if (!this.data.servers[id])
                return false;
            delete this.data.servers[id];
            for (const [projectId, raw] of Object.entries(this.data.projects)) {
                if (raw.serverId === id)
                    delete this.data.projects[projectId];
            }
            await this.flush();
            return true;
        });
    }
    async saveProject(config) {
        return this.locked(async () => {
            const previous = this.data.projects[config.id];
            const saved = {
                ...config,
                createdAt: previous?.createdAt ?? now(),
                updatedAt: now(),
            };
            this.data.projects[config.id] = this.sealProject(saved);
            await this.flush();
            return saved;
        });
    }
    getProject(id) {
        const raw = this.data.projects[id];
        if (!raw)
            throw new DeployError(`Project '${id}' not found`, Codes.NOT_FOUND, { id });
        return this.unsealProject(raw);
    }
    listProjects() {
        return Object.values(this.data.projects).map(raw => this.unsealProject(raw));
    }
    async deleteProject(id) {
        return this.locked(async () => {
            const existed = Boolean(this.data.projects[id]);
            delete this.data.projects[id];
            for (const [releaseId, release] of Object.entries(this.data.releases)) {
                if (release.projectId === id)
                    delete this.data.releases[releaseId];
            }
            if (existed)
                await this.flush();
            return existed;
        });
    }
    async saveRelease(release) {
        return this.locked(async () => {
            this.data.releases[release.id] = release;
            await this.flush();
            return release;
        });
    }
    listReleases(projectId) {
        return Object.values(this.data.releases)
            .filter(release => !projectId || release.projectId === projectId)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }
    async replaceReleases(rows) {
        return this.locked(async () => {
            for (const row of rows)
                this.data.releases[row.id] = row;
            await this.flush();
        });
    }
    async audit(action, target, result, details = {}, error = '') {
        const entry = {
            ts: now(), requestId: newId('req'), actor: 'dsh-agent', action, target, result,
            error, details: redact(details),
        };
        await appendFile(this.auditPath, `${JSON.stringify(entry)}\n`, 'utf8');
    }
    async readAudit(limit = 50, action = '', target = '') {
        let text;
        try {
            text = await readFile(this.auditPath, 'utf8');
        }
        catch (error) {
            if (error.code === 'ENOENT')
                return [];
            throw error;
        }
        return text.split('\n').filter(Boolean).map(line => JSON.parse(line))
            .filter(row => (!action || String(row.action).includes(action)) && (!target || String(row.target).includes(target)))
            .slice(-Math.max(1, Math.min(limit, 1000))).reverse();
    }
    snapshot() {
        return {
            dataDir: this.dataDir,
            crypto: 'aes-256-gcm',
            servers: Object.keys(this.data.servers).length,
            projects: Object.keys(this.data.projects).length,
            releases: Object.keys(this.data.releases).length,
            updatedAt: this.data.updatedAt,
        };
    }
}
//# sourceMappingURL=store.js.map