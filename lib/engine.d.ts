/** Deployment pipeline, rollback and daily operations. */
import { SSHSession } from './ssh.ts';
import { type ConfigStore } from './store.ts';
import type { PluginConfig, ProjectConfig, StepResult } from './types.ts';
export declare class DeployEngine {
    private readonly store;
    private readonly config;
    constructor(store: ConfigStore, config: PluginConfig);
    private resolve;
    private releaseRoot;
    private serviceCommand;
    private session;
    status(): Record<string, unknown>;
    testConnection(serverId: string, signal?: AbortSignal): Promise<Record<string, unknown>>;
    healthUrl(project: ProjectConfig): string;
    runHealthCheck(session: SSHSession, project: ProjectConfig, signal?: AbortSignal): Promise<StepResult>;
    private preflight;
    private currentTarget;
    private switch;
    private fetch;
    private prune;
    deploy(projectId: string, signal?: AbortSignal): Promise<Record<string, unknown>>;
    rollback(projectId: string, targetId: string, signal?: AbortSignal): Promise<Record<string, unknown>>;
    serviceControl(projectId: string, action: 'start' | 'stop' | 'restart' | 'status' | 'health', signal?: AbortSignal): Promise<Record<string, unknown>>;
    readLogs(projectId: string, lines: number, source: string, signal?: AbortSignal): Promise<Record<string, unknown>>;
    resourceOverview(serverId: string, projectId: string, signal?: AbortSignal): Promise<Record<string, unknown>>;
    batch(operation: 'deploy' | 'start' | 'stop' | 'restart' | 'status' | 'health' | 'logs', projectIds: string[], parallel: number, continueOnError: boolean, signal?: AbortSignal): Promise<Record<string, unknown>>;
}
