/** Deployment pipeline, rollback and daily operations. */
import type { ProgressLedger } from './progress.ts';
import { type ReportStore } from './report.ts';
import { SSHSession } from './ssh.ts';
import { type ConfigStore } from './store.ts';
import type { PluginConfig, ProjectConfig, StepResult } from './types.ts';
/** How the source code reaches the server: upload the local tree, or clone a repo. */
export type DeployMode = 'upload' | 'git';
export interface DeployOptions {
    /** Explicit source mode; required when the project is configured for both. */
    mode?: DeployMode;
    signal?: AbortSignal;
}
export declare class DeployEngine {
    private readonly store;
    private readonly config;
    private readonly progress;
    private readonly reports;
    constructor(store: ConfigStore, config: PluginConfig, progress?: ProgressLedger, reports?: ReportStore);
    private resolve;
    private releaseRoot;
    private serviceCommand;
    private session;
    status(): Record<string, unknown>;
    testConnection(serverId: string, signal?: AbortSignal): Promise<Record<string, unknown>>;
    healthUrl(project: ProjectConfig): string;
    runHealthCheck(session: SSHSession, project: ProjectConfig, signal?: AbortSignal): Promise<StepResult>;
    /**
     * What a deploy would do, before it does it.
     * Requirement: ask the operator how to deploy instead of silently guessing.
     */
    deployPlan(projectId: string): Promise<Record<string, unknown>>;
    private resolveMode;
    private preflight;
    private currentTarget;
    private switch;
    private fetchGit;
    private prune;
    deploy(projectId: string, options?: DeployOptions): Promise<Record<string, unknown>>;
    /**
     * 新版本上线后，把还没人确认的旧版本标记为“已被取代”，
     * 否则面板会一直堆着永远等不到点击的历史任务。
     */
    private supersedePending;
    /** Operator confirms the deploy finished; optionally keeps or drops the local build sandbox. */
    confirmRelease(projectId: string, releaseId: string, sandbox?: 'keep' | 'remove' | '', signal?: AbortSignal): Promise<Record<string, unknown>>;
    /** Releases waiting for the operator to click “confirm”. */
    pendingConfirmations(): Promise<Record<string, unknown>[]>;
    rollback(projectId: string, targetId: string, signal?: AbortSignal): Promise<Record<string, unknown>>;
    serviceControl(projectId: string, action: 'start' | 'stop' | 'restart' | 'status' | 'health', signal?: AbortSignal): Promise<Record<string, unknown>>;
    readLogs(projectId: string, lines: number, source: string, signal?: AbortSignal): Promise<Record<string, unknown>>;
    resourceOverview(serverId: string, projectId: string, signal?: AbortSignal): Promise<Record<string, unknown>>;
    /** Progress snapshots for the panel; falls back to an empty list when disabled. */
    progressOf(releaseId: string): Promise<Record<string, unknown>>;
    progressRecent(limit: number): Promise<Record<string, unknown>>;
    reportOf(projectId: string, releaseId: string): Promise<Record<string, unknown>>;
    permissionsOf(projectId: string, releaseId: string): Promise<Record<string, unknown>>;
    /** Everything the panel needs to describe past deploys. */
    history(limit?: number): Promise<Record<string, unknown>>;
    batch(operation: 'deploy' | 'start' | 'stop' | 'restart' | 'status' | 'health' | 'logs', projectIds: string[], parallel: number, continueOnError: boolean, signal?: AbortSignal): Promise<Record<string, unknown>>;
}
