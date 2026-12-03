/** SSH/SFTP transport built on ssh2, with timeouts and abort support. */
import type { CommandResult, ServerConfig } from './types.ts';
export interface ExecOptions {
    timeout?: number;
    cwd?: string;
    env?: Record<string, string>;
    signal?: AbortSignal;
    /** Live output tap, used to stream long builds into the progress ledger. */
    onData?: (chunk: string, stream: 'stdout' | 'stderr') => void;
}
export declare class SSHSession {
    private client;
    readonly fingerprint: string;
    private readonly server;
    constructor(server: ServerConfig);
    get connected(): boolean;
    connect(signal?: AbortSignal): Promise<void>;
    close(): void;
    exec(command: string, options?: ExecOptions): Promise<CommandResult>;
    execChecked(command: string, options?: ExecOptions): Promise<CommandResult>;
    exists(path: string): Promise<boolean>;
    readFile(path: string, maxBytes?: number): Promise<string>;
    writeFile(path: string, content: string, mode?: number): Promise<void>;
    /** Upload a local directory tree via SFTP, excluding heavy/generated files. */
    uploadDir(localDir: string, remoteDir: string, excludes?: string[]): Promise<number>;
}
