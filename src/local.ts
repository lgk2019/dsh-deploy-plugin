/**
 * Local packaging sandbox.
 *
 * Builds the artifact on this machine inside a throw-away directory, so a slow
 * remote build happens once here and the server only receives the result.
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { closeSync, openSync, readFileSync } from 'node:fs'
import { cp, mkdir, rm, stat } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { basename, join, relative, sep } from 'node:path'
import { DeployError, Codes } from './errors.ts'

/** Heavy or machine-specific paths that never belong in a sandbox copy. */
export const DEFAULT_SANDBOX_EXCLUDES = [
  '.git', 'node_modules', '.next', 'dist', 'build', '.venv', 'venv', '.tox',
  '__pycache__', '*.pyc', '*.log', '.DS_Store', '.idea', '.vscode',
]

/**
 * Excludes applied when uploading a locally built artifact: build output must
 * survive, only VCS/OS noise is dropped.
 */
export const ARTIFACT_EXCLUDES = ['.git', '.DS_Store', '*.log', '__pycache__', '*.pyc', '.idea', '.vscode', 'node_modules', '.venv', 'venv', '.next/cache']

export interface LocalRunOptions {
  cwd: string
  env?: Record<string, string>
  timeout?: number
  signal?: AbortSignal
  onChunk?: (text: string, stream: 'stdout' | 'stderr') => void
}

export interface LocalRunResult {
  command: string
  exitCode: number
  stdout: string
  stderr: string
  duration: number
  ok: boolean
}

export function sandboxRoot(): string {
  return join(tmpdir(), 'dsh-deploy-sandbox')
}

function matches(name: string, pattern: string): boolean {
  if (!pattern.includes('*')) return false
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
  return new RegExp(`^${escaped}$`).test(name)
}

function excluded(relativePath: string, name: string, patterns: string[]): boolean {
  return patterns.some(pattern => relativePath === pattern || name === pattern || matches(name, pattern))
}

/** Create (and clear) the per-release sandbox directory. */
export async function createSandbox(releaseId: string): Promise<string> {
  const dir = join(sandboxRoot(), releaseId.replace(/[^A-Za-z0-9_.-]/g, '_'))
  await rm(dir, { recursive: true, force: true })
  await mkdir(dir, { recursive: true })
  return dir
}

export async function removeSandbox(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true }).catch(() => undefined)
}

/** Copy a source tree into the sandbox, honouring the exclude patterns. */
export async function copyTree(src: string, dest: string, excludes: string[]): Promise<number> {
  let count = 0
  await cp(src, dest, {
    recursive: true,
    dereference: false,
    force: true,
    errorOnExist: false,
    filter: (source: string) => {
      if (source === src) return true
      const rel = relative(src, source).split(sep).join('/')
      if (excluded(rel, basename(source), excludes)) return false
      count += 1
      return true
    },
  })
  return count
}

/**
 * Some hosts (containerised or sandboxed runtimes) refuse to hand a child
 * process an anonymous pipe. When that happens the command is re-run with its
 * output redirected to real files instead, which every host allows.
 */
interface FileStdio {
  outPath: string
  errPath: string
  outFd: number
  errFd: number
  outOffset: number
  errOffset: number
}

function openFileStdio(): FileStdio {
  const stamp = `${Date.now()}-${randomUUID().slice(0, 8)}`
  const outPath = join(tmpdir(), `dsh-deploy-${stamp}.out.log`)
  const errPath = join(tmpdir(), `dsh-deploy-${stamp}.err.log`)
  return {
    outPath, errPath,
    outFd: openSync(outPath, 'w'),
    errFd: openSync(errPath, 'w'),
    outOffset: 0,
    errOffset: 0,
  }
}

function drain(files: FileStdio, sink: { out: string; err: string }, onChunk?: LocalRunOptions['onChunk']): void {
  const readNew = (path: string, offset: number, stream: 'stdout' | 'stderr'): { text: string; offset: number } => {
    let buffer: Buffer
    try {
      buffer = readFileSync(path)
    } catch {
      return { text: '', offset }
    }
    if (buffer.length <= offset) return { text: '', offset }
    const text = buffer.subarray(offset).toString()
    if (text) onChunk?.(text, stream)
    return { text, offset: buffer.length }
  }
  const out = readNew(files.outPath, files.outOffset, 'stdout')
  const err = readNew(files.errPath, files.errOffset, 'stderr')
  files.outOffset = out.offset
  files.errOffset = err.offset
  sink.out += out.text
  sink.err += err.text
}

function closeFileStdio(files: FileStdio): void {
  for (const fd of [files.outFd, files.errFd]) {
    try { closeSync(fd) } catch { /* already closed */ }
  }
  for (const path of [files.outPath, files.errPath]) {
    void rm(path, { force: true }).catch(() => undefined)
  }
}

/** Run one command locally with streaming output, timeout and abort support. */
export function runLocal(command: string, options: LocalRunOptions): Promise<LocalRunResult> {
  const timeout = Math.max(1, options.timeout ?? 600)
  const started = Date.now()
  return new Promise<LocalRunResult>((resolve, reject) => {
    const spawnOptions = {
      cwd: options.cwd,
      shell: true,
      windowsHide: true,
      env: { ...process.env, ...(options.env ?? {}) },
    }
    let child: ChildProcess
    let files: FileStdio | undefined
    try {
      child = spawn(command, spawnOptions)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'EPERM' && code !== 'EACCES' && code !== 'EMFILE' && code !== 'ENOTSUP') {
        reject(new DeployError(`Cannot start local command: ${(error as Error).message}`, Codes.COMMAND, { command }))
        return
      }
      files = openFileStdio()
      try {
        child = spawn(command, { ...spawnOptions, stdio: ['ignore', files.outFd, files.errFd] } as never)
      } catch (retryError) {
        closeFileStdio(files)
        reject(new DeployError(`Cannot start local command: ${(retryError as Error).message}`, Codes.COMMAND, { command }))
        return
      }
    }
    let stdout = ''
    let stderr = ''
    let settled = false
    let timer: NodeJS.Timeout | undefined
    let pump: NodeJS.Timeout | undefined
    const sink = { out: '', err: '' }

    const killTree = (): void => {
      if (!child.pid) return
      if (process.platform === 'win32') {
        try {
          // `stdio: 'ignore'` matters: a host that refuses pipes would otherwise
          // throw synchronously here and mask the real timeout error.
          spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
            .on('error', () => undefined)
        } catch {
          try { child.kill() } catch { /* already gone */ }
        }
      } else {
        try { child.kill('SIGKILL') } catch { /* already gone */ }
      }
    }

    const finish = (error?: DeployError): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      if (pump) clearInterval(pump)
      options.signal?.removeEventListener('abort', onAbort)
      if (files) {
        drain(files, sink, options.onChunk)
        stdout = sink.out
        stderr = sink.err
        closeFileStdio(files)
      }
      if (error) { reject(error); return }
      resolve({
        command, exitCode: code, stdout, stderr,
        duration: (Date.now() - started) / 1000, ok: code === 0,
      })
    }

    let code = -1
    const onAbort = (): void => {
      killTree()
      finish(new DeployError('Local command aborted by caller.', Codes.TIMEOUT, { command }))
    }
    options.signal?.addEventListener('abort', onAbort, { once: true })

    timer = setTimeout(() => {
      killTree()
      finish(new DeployError(`Local command timed out after ${timeout}s: ${command.slice(0, 120)}`, Codes.TIMEOUT, { timeout, command }))
    }, timeout * 1000)

    if (files) {
      const handle = files
      pump = setInterval(() => drain(handle, sink, options.onChunk), 800)
      pump.unref?.()
    }

    child.stdout?.on('data', (chunk: Buffer) => {
      const text = chunk.toString()
      stdout += text
      options.onChunk?.(text, 'stdout')
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString()
      stderr += text
      options.onChunk?.(text, 'stderr')
    })
    child.on('error', error => finish(new DeployError(`Local command failed to start: ${error.message}`, Codes.COMMAND, { command })))
    child.on('close', (exitCode: number | null) => {
      code = exitCode ?? -1
      // Let the last buffered writes land before draining the files.
      if (files) setTimeout(() => finish(), 50)
      else finish()
    })
  })
}

/** True when the path exists and is a directory. */
export async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}
