/**
 * Local packaging sandbox.
 *
 * Builds the artifact on this machine inside a throw-away directory, so a slow
 * remote build happens once here and the server only receives the result.
 */
/** Heavy or machine-specific paths that never belong in a sandbox copy. */
export declare const DEFAULT_SANDBOX_EXCLUDES: string[];
/**
 * Excludes applied when uploading a locally built artifact: build output must
 * survive, only VCS/OS noise is dropped.
 */
export declare const ARTIFACT_EXCLUDES: string[];
export interface LocalRunOptions {
    cwd: string;
    env?: Record<string, string>;
    timeout?: number;
    signal?: AbortSignal;
    onChunk?: (text: string, stream: 'stdout' | 'stderr') => void;
}
export interface LocalRunResult {
    command: string;
    exitCode: number;
    stdout: string;
    stderr: string;
    duration: number;
    ok: boolean;
}
export declare function sandboxRoot(): string;
/** Create (and clear) the per-release sandbox directory. */
export declare function createSandbox(releaseId: string): Promise<string>;
export declare function removeSandbox(dir: string): Promise<void>;
/** Copy a source tree into the sandbox, honouring the exclude patterns. */
export declare function copyTree(src: string, dest: string, excludes: string[]): Promise<number>;
/** Run one command locally with streaming output, timeout and abort support. */
export declare function runLocal(command: string, options: LocalRunOptions): Promise<LocalRunResult>;
/** True when the path exists and is a directory. */
export declare function isDirectory(path: string): Promise<boolean>;
