/**
 * Local packaging sandbox.
 *
 * Builds the artifact on this machine inside a throw-away directory, so a slow
 * remote build happens once here and the server only receives the result.
 */
import { spawn } from 'node:child_process';
import { closeSync, openSync, readFileSync } from 'node:fs';
import { cp, mkdir, rm, stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { basename, join, relative, sep } from 'node:path';
import { DeployError, Codes } from "./errors.js";
/** Heavy or machine-specific paths that never belong in a sandbox copy. */
export const DEFAULT_SANDBOX_EXCLUDES = [
    '.git', 'node_modules', '.next', 'dist', 'build', '.venv', 'venv', '.tox',
    '__pycache__', '*.pyc', '*.log', '.DS_Store', '.idea', '.vscode',
];
/**
 * Excludes applied when uploading a locally built artifact: build output must
 * survive, only VCS/OS noise is dropped.
 */
export const ARTIFACT_EXCLUDES = ['.git', '.DS_Store', '*.log', '__pycache__', '*.pyc', '.idea', '.vscode', 'node_modules', '.venv', 'venv', '.next/cache'];
export function sandboxRoot() {
    return join(tmpdir(), 'dsh-deploy-sandbox');
}
function matches(name, pattern) {
    if (!pattern.includes('*'))
        return false;
    const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    return new RegExp(`^${escaped}$`).test(name);
}
function excluded(relativePath, name, patterns) {
    return patterns.some(pattern => relativePath === pattern || name === pattern || matches(name, pattern));
}
/** Create (and clear) the per-release sandbox directory. */
export async function createSandbox(releaseId) {
    const dir = join(sandboxRoot(), releaseId.replace(/[^A-Za-z0-9_.-]/g, '_'));
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    return dir;
}
export async function removeSandbox(dir) {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
}
/** Copy a source tree into the sandbox, honouring the exclude patterns. */
export async function copyTree(src, dest, excludes) {
    let count = 0;
    await cp(src, dest, {
        recursive: true,
        dereference: false,
        force: true,
        errorOnExist: false,
        filter: (source) => {
            if (source === src)
                return true;
            const rel = relative(src, source).split(sep).join('/');
            if (excluded(rel, basename(source), excludes))
                return false;
            count += 1;
            return true;
        },
    });
    return count;
}
function openFileStdio() {
    const stamp = `${Date.now()}-${randomUUID().slice(0, 8)}`;
    const outPath = join(tmpdir(), `dsh-deploy-${stamp}.out.log`);
    const errPath = join(tmpdir(), `dsh-deploy-${stamp}.err.log`);
    return {
        outPath, errPath,
        outFd: openSync(outPath, 'w'),
        errFd: openSync(errPath, 'w'),
        outOffset: 0,
        errOffset: 0,
    };
}
function drain(files, sink, onChunk) {
    const readNew = (path, offset, stream) => {
        let buffer;
        try {
            buffer = readFileSync(path);
        }
        catch {
            return { text: '', offset };
        }
        if (buffer.length <= offset)
            return { text: '', offset };
        const text = buffer.subarray(offset).toString();
        if (text)
            onChunk?.(text, stream);
        return { text, offset: buffer.length };
    };
    const out = readNew(files.outPath, files.outOffset, 'stdout');
    const err = readNew(files.errPath, files.errOffset, 'stderr');
    files.outOffset = out.offset;
    files.errOffset = err.offset;
    sink.out += out.text;
    sink.err += err.text;
}
function closeFileStdio(files) {
    for (const fd of [files.outFd, files.errFd]) {
        try {
            closeSync(fd);
        }
        catch { /* already closed */ }
    }
    for (const path of [files.outPath, files.errPath]) {
        void rm(path, { force: true }).catch(() => undefined);
    }
}
/** Run one command locally with streaming output, timeout and abort support. */
export function runLocal(command, options) {
    const timeout = Math.max(1, options.timeout ?? 600);
    const started = Date.now();
    return new Promise((resolve, reject) => {
        const spawnOptions = {
            cwd: options.cwd,
            shell: true,
            windowsHide: true,
            env: { ...process.env, ...(options.env ?? {}) },
        };
        let child;
        let files;
        try {
            child = spawn(command, spawnOptions);
        }
        catch (error) {
            const code = error.code;
            if (code !== 'EPERM' && code !== 'EACCES' && code !== 'EMFILE' && code !== 'ENOTSUP') {
                reject(new DeployError(`Cannot start local command: ${error.message}`, Codes.COMMAND, { command }));
                return;
            }
            files = openFileStdio();
            try {
                child = spawn(command, { ...spawnOptions, stdio: ['ignore', files.outFd, files.errFd] });
            }
            catch (retryError) {
                closeFileStdio(files);
                reject(new DeployError(`Cannot start local command: ${retryError.message}`, Codes.COMMAND, { command }));
                return;
            }
        }
        let stdout = '';
        let stderr = '';
        let settled = false;
        let timer;
        let pump;
        const sink = { out: '', err: '' };
        const killTree = () => {
            if (!child.pid)
                return;
            if (process.platform === 'win32') {
                try {
                    // `stdio: 'ignore'` matters: a host that refuses pipes would otherwise
                    // throw synchronously here and mask the real timeout error.
                    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
                        .on('error', () => undefined);
                }
                catch {
                    try {
                        child.kill();
                    }
                    catch { /* already gone */ }
                }
            }
            else {
                try {
                    child.kill('SIGKILL');
                }
                catch { /* already gone */ }
            }
        };
        const finish = (error) => {
            if (settled)
                return;
            settled = true;
            if (timer)
                clearTimeout(timer);
            if (pump)
                clearInterval(pump);
            options.signal?.removeEventListener('abort', onAbort);
            if (files) {
                drain(files, sink, options.onChunk);
                stdout = sink.out;
                stderr = sink.err;
                closeFileStdio(files);
            }
            if (error) {
                reject(error);
                return;
            }
            resolve({
                command, exitCode: code, stdout, stderr,
                duration: (Date.now() - started) / 1000, ok: code === 0,
            });
        };
        let code = -1;
        const onAbort = () => {
            killTree();
            finish(new DeployError('Local command aborted by caller.', Codes.TIMEOUT, { command }));
        };
        options.signal?.addEventListener('abort', onAbort, { once: true });
        timer = setTimeout(() => {
            killTree();
            finish(new DeployError(`Local command timed out after ${timeout}s: ${command.slice(0, 120)}`, Codes.TIMEOUT, { timeout, command }));
        }, timeout * 1000);
        if (files) {
            const handle = files;
            pump = setInterval(() => drain(handle, sink, options.onChunk), 800);
            pump.unref?.();
        }
        child.stdout?.on('data', (chunk) => {
            const text = chunk.toString();
            stdout += text;
            options.onChunk?.(text, 'stdout');
        });
        child.stderr?.on('data', (chunk) => {
            const text = chunk.toString();
            stderr += text;
            options.onChunk?.(text, 'stderr');
        });
        child.on('error', error => finish(new DeployError(`Local command failed to start: ${error.message}`, Codes.COMMAND, { command })));
        child.on('close', (exitCode) => {
            code = exitCode ?? -1;
            // Let the last buffered writes land before draining the files.
            if (files)
                setTimeout(() => finish(), 50);
            else
                finish();
        });
    });
}
/** True when the path exists and is a directory. */
export async function isDirectory(path) {
    try {
        return (await stat(path)).isDirectory();
    }
    catch {
        return false;
    }
}
//# sourceMappingURL=local.js.map