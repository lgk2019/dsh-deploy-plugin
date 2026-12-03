/**
 * Loopback HTTP dashboard: deployment progress, release history and reports.
 *
 * Binds 127.0.0.1 by default. It serves a self-contained page (no CDN, no build
 * step) plus a small JSON API that the DSH client panel reuses.
 */
import type { ProgressLedger } from './progress.ts';
import type { ReportStore } from './report.ts';
import type { ConfigStore } from './store.ts';
export interface DashboardDeps {
    store: ConfigStore;
    progress: ProgressLedger;
    reports: ReportStore;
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
}
export declare class Dashboard {
    private readonly deps;
    private readonly options;
    private server;
    private info;
    constructor(deps: DashboardDeps, options: DashboardOptions);
    current(): DashboardInfo;
    start(): Promise<DashboardInfo>;
    stop(): Promise<void>;
    private state;
    private handle;
}
