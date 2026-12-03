/** SSH/SFTP transport built on ssh2, with timeouts and abort support. */
var __rewriteRelativeImportExtension = (this && this.__rewriteRelativeImportExtension) || function (path, preserveJsx) {
    if (typeof path === "string" && /^\.\.?\//.test(path)) {
        return path.replace(/\.(tsx)$|((?:\.d)?)((?:\.[^./]+?)?)\.([cm]?)ts$/i, function (m, tsx, d, ext, cm) {
            return tsx ? preserveJsx ? ".jsx" : ".js" : d && (!ext || !cm) ? m : (d + ext + "." + cm.toLowerCase() + "js");
        });
    }
    return path;
};
import ssh2Default from 'ssh2';
import * as ssh2ns from 'ssh2';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { readdir } from 'node:fs/promises';
import { DeployError, Codes } from "./errors.js";
/**
 * The Harness plugin loader wraps CommonJS dependencies, so `import { Client }
 * from 'ssh2'` can yield a namespace object instead of the constructor. Walk a
 * few known shapes before giving up.
 */
function pickClientCtor(value, depth = 0) {
    if (typeof value === 'function')
        return value;
    if (!value || typeof value !== 'object' || depth > 6)
        return null;
    const record = value;
    for (const key of ['Client', 'default', 'module.exports']) {
        if (key in record) {
            const found = pickClientCtor(record[key], depth + 1);
            if (found)
                return found;
        }
    }
    return null;
}
function requireBases() {
    const bases = [];
    if (typeof __filename === 'string' && __filename)
        bases.push(__filename);
    try {
        bases.push(join(homedir(), '.dsh', 'profiles', 'desktop', 'noop.js'));
    }
    catch {
        /* homedir unavailable */
    }
    bases.push(join(process.cwd(), 'noop.js'));
    return bases;
}
let clientCtorCache = null;
async function ensureClientCtor() {
    if (clientCtorCache)
        return clientCtorCache;
    const direct = pickClientCtor(ssh2ns) ?? pickClientCtor(ssh2Default);
    if (direct) {
        clientCtorCache = direct;
        return direct;
    }
    for (const base of requireBases()) {
        try {
            const found = pickClientCtor(createRequire(base)('ssh2'));
            if (found) {
                clientCtorCache = found;
                return found;
            }
        }
        catch {
            /* try the next resolution base */
        }
    }
    for (const specifier of ['ssh2/lib/index.js', 'ssh2/lib/client.js']) {
        try {
            const found = pickClientCtor(await import(__rewriteRelativeImportExtension(specifier)));
            if (found) {
                clientCtorCache = found;
                return found;
            }
        }
        catch {
            /* keep looking */
        }
    }
    throw new DeployError('ssh2 interop unresolved: could not obtain the ssh2 Client constructor from this module loader.', Codes.CONFIG);
}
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
        const ClientCtor = await ensureClientCtor();
        this.client = await new Promise((resolve, reject) => {
            const client = new ClientCtor();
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
                stream.on('data', (chunk) => {
                    const text = chunk.toString();
                    stdout += text;
                    options.onData?.(text, 'stdout');
                });
                stream.stderr.on('data', (chunk) => {
                    const text = chunk.toString();
                    stderr += text;
                    options.onData?.(text, 'stderr');
                });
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