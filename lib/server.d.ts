/**
 * Loopback HTTP panel: deployment history, live progress, reports, permission documents.
 * Deliberately dependency-free (node:http only) so it works inside the DSH plugin runtime.
 */
import type { DeployEngine } from './engine.ts';
import type { ProgressLedger } from './progress.ts';
import type { ReportStore } from './report.ts';
import type { ConfigStore } from './store.ts';
export interface DashboardDeps {
    store: ConfigStore;
    progress: ProgressLedger;
    reports: ReportStore;
    engine: DeployEngine;
    status: () => Record<string, unknown>;
}
export interface DashboardOptions {
    enabled: boolean;
    bind: string;
    port: number;
}
export interface DashboardInfo {
    enabled: boolean;
    started: boolean;
    url: string;
    port: number;
    error: string;
    bind: string;
}
export declare class Dashboard {
    private readonly deps;
    private readonly options;
    private server;
    private info;
    constructor(deps: DashboardDeps, options: DashboardOptions);
    current(): DashboardInfo;
    start(): Promise<DashboardInfo>;
    private listen;
    stop(): Promise<void>;
    private cors;
    private json;
    private text;
    private state;
    private readBody;
    private handle;
}
