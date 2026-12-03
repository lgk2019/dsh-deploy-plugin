/** SSH/SFTP transport built on ssh2, with timeouts and abort support. */
import { Client } from 'ssh2';
import { dirname, join, posix } from 'node:path';
import { readdir } from 'node:fs/promises';
import { DeployError, Codes } from "./errors.js";
const DEFAULT_EXCLUDES = [
    '.git', 'node_modules', '.next', 'dist', 'build', '.venv', 'venv',
    '__pycache__', '*.log', '.DS_Store', '.env', '.env.*',
];
function quote(value) {
    return `'${String(value).replace(/'/g, `'\\''`)}'`;
}
export class SSHSession {
    client = null;
    fingerprint;
    server;
    constructor(server) {
        this.server = server;
        this.fingerprint = '';
    }
    get connected() {
        return this.client !== null;
    }
    async connect(signal) {
        if (signal?.aborted)
            throw new DeployError('SSH connection aborted by caller.', Codes.TIMEOUT);
        const config = {
            host: this.server.host,
            port: this.server.port,
            username: this.server.username,
            password: this.server.password,
            readyTimeout: this.server.timeout * 1000,
            keepaliveInterval: 15000,
            keepaliveCountMax: 3,
        };
        this.client = await new Promise((resolve, reject) => {
            const client = new Client();
            let settled = false;
            const finish = (error, value) => {
                if (settled)
                    return;
                settled = true;
                signal?.removeEventListener('abort', onAbort);
                if (error)
                    reject(error);
                else
                    resolve(value);
            };
            const onAbort = () => {
                client.end();
                finish(new DeployError('SSH connection aborted by caller.', Codes.TIMEOUT));
            };
            signal?.addEventListener('abort', onAbort, { once: true });
            client.once('ready', () => finish(undefined, client));
            client.once('error', error => finish(new DeployError(`Cannot connect to ${this.server.host}:${this.server.port} as ${this.server.username}: ${error.message}`, Codes.CONNECTION, { host: this.server.host, port: this.server.port }, { cause: error })));
            client.connect(config);
        });
    }
    close() {
        if (this.client) {
            this.client.end();
            this.client = null;
        }
    }
    exec(command, options = {}) {
        const client = this.client;
        if (!client)
            throw new DeployError('SSH session is not connected.', Codes.CONNECTION);
        const timeout = Math.max(1, options.timeout ?? 120);
        const parts = [];
        for (const [key, value] of Object.entries(options.env ?? {})) {
            if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
                throw new DeployError(`Invalid environment variable name: ${key}`, Codes.VALIDATION);
            }
            parts.push(`export ${key}=${quote(String(value))};`);
        }
        if (options.cwd)
            parts.push(`cd ${quote(options.cwd)} &&`);
        parts.push(command);
        const wrapped = parts.join(' ');
        const started = Date.now();
        return new Promise((resolve, reject) => {
            client.exec(wrapped, (error, stream) => {
                if (error) {
                    reject(new DeployError(`Remote command failed to start: ${error.message}`, Codes.COMMAND, { command }, { cause: error }));
                    return;
                }
                let stdout = '';
                let stderr = '';
                let settled = false;
                const timer = setTimeout(() => {
                    stream.close();
                    fail(new DeployError(`Remote command timed out after ${timeout}s: ${command.slice(0, 120)}`, Codes.TIMEOUT, { timeout, command }));
                }, timeout * 1000);
                const onAbort = () => {
                    stream.close();
                    fail(new DeployError('Remote command aborted by caller.', Codes.TIMEOUT, { command }));
                };
                options.signal?.addEventListener('abort', onAbort, { once: true });
                const done = () => {
                    clearTimeout(timer);
                    options.signal?.removeEventListener('abort', onAbort);
                    resolve({
                        command,
                        exitCode: code,
                        stdout,
                        stderr,
                        duration: (Date.now() - started) / 1000,
                        ok: code === 0,
                    });
                };
                const fail = (err) => {
                    if (settled)
                        return;
                    settled = true;
                    clearTimeout(timer);
                    options.signal?.removeEventListener('abort', onAbort);
                    reject(err);
                };
                let code = -1;
                stream.on('data', (chunk) => { stdout += chunk.toString(); });
                stream.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
                stream.on('close', (exitCode) => {
                    code = exitCode ?? -1;
                    if (!settled) {
                        settled = true;
                        done();
                    }
                });
            });
        });
    }
    async execChecked(command, options = {}) {
        const result = await this.exec(command, options);
        if (!result.ok) {
            throw new DeployError(`Remote command exited ${result.exitCode}: ${command.slice(0, 120)}\n${(result.stdout + result.stderr).slice(-2000)}`, Codes.COMMAND, { exitCode: result.exitCode, command });
        }
        return result;
    }
    async exists(path) {
        return (await this.exec(`test -e ${quote(path)}`, { timeout: 15 })).ok;
    }
    async readFile(path, maxBytes = 200000) {
        const client = this.client;
        if (!client)
            throw new DeployError('SSH session is not connected.', Codes.CONNECTION);
        return new Promise((resolve, reject) => {
            client.sftp((error, sftp) => {
                if (error) {
                    reject(error);
                    return;
                }
                const stream = sftp.createReadStream(path, { start: 0, end: maxBytes - 1 });
                let text = '';
                stream.on('data', (chunk) => { text += chunk.toString(); });
                stream.on('error', reject);
                stream.on('close', () => { sftp.end(); resolve(text); });
            });
        });
    }
    async writeFile(path, content, mode = 0o600) {
        await this.execChecked(`mkdir -p ${quote(dirname(path))}`, { timeout: 20 });
        const client = this.client;
        if (!client)
            throw new DeployError('SSH session is not connected.', Codes.CONNECTION);
        return new Promise((resolve, reject) => {
            client.sftp((error, sftp) => {
                if (error) {
                    reject(error);
                    return;
                }
                const stream = sftp.createWriteStream(path, { mode });
                stream.on('error', reject);
                stream.on('close', () => { sftp.end(); resolve(); });
                stream.end(content, 'utf8');
            });
        });
    }
    /** Upload a local directory tree via SFTP, excluding heavy/generated files. */
    async uploadDir(localDir, remoteDir, excludes = DEFAULT_EXCLUDES) {
        await this.execChecked(`mkdir -p ${quote(remoteDir)}`, { timeout: 30 });
        const client = this.client;
        if (!client)
            throw new DeployError('SSH session is not connected.', Codes.CONNECTION);
        const files = [];
        const walk = async (dir, prefix) => {
            for (const entry of await readdir(dir, { withFileTypes: true })) {
                const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
                if (excludes.some(pattern => relative === pattern || entry.name === pattern || matches(entry.name, pattern)))
                    continue;
                const local = join(dir, entry.name);
                if (entry.isDirectory()) {
                    await this.execChecked(`mkdir -p ${quote(posix.join(remoteDir, relative))}`, { timeout: 30 });
                    await walk(local, relative);
                }
                else if (entry.isFile()) {
                    files.push({ local, remote: posix.join(remoteDir, relative) });
                }
            }
        };
        await walk(localDir, '');
        return new Promise((resolve, reject) => {
            client.sftp((error, sftp) => {
                if (error) {
                    reject(error);
                    return;
                }
                let done = 0;
                if (!files.length) {
                    sftp.end();
                    resolve(0);
                    return;
                }
                for (const file of files) {
                    sftp.fastPut(file.local, file.remote, err => {
                        if (err) {
                            sftp.end();
                            reject(err);
                            return;
                        }
                        done += 1;
                        if (done === files.length) {
                            sftp.end();
                            resolve(done);
                        }
                    });
                }
            });
        });
    }
}
function matches(name, pattern) {
    if (!pattern.includes('*'))
        return false;
    const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    return new RegExp(`^${escaped}$`).test(name);
}
//# sourceMappingURL=ssh.js.map