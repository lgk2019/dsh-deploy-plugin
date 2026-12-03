/** Deployment reports and permission documents: Markdown written next to the store and shown in the Web panel. */
import type { ProjectConfig, ReleaseRecord, ServerConfig, StepResult } from './types.ts';
/** What the server looked like right after the service came up. */
export interface DeployFacts {
    hostname: string;
    os: string;
    cpu: string;
    memory: string;
    disk: string;
    listening: string[];
    services: {
        name: string;
        active: string;
        enabled: string;
    }[];
    firewall: string;
    grants: string[];
    files: {
        path: string;
        mode: string;
        owner: string;
    }[];
}
export interface ConfigSnapshot {
    title: string;
    path: string;
    text: string;
}
export interface ReportInput {
    project: ProjectConfig;
    server: ServerConfig;
    release: ReleaseRecord;
    steps: StepResult[];
    result: 'success' | 'failed' | 'rolled_back';
    duration: number;
    error: string;
    mode: string;
    buildOn: string;
    facts?: DeployFacts;
    snapshots?: ConfigSnapshot[];
    scripts?: {
        name: string;
        path: string;
    }[];
    permissionsPath?: string;
    sandbox?: {
        path: string;
        decision: string;
    };
}
export interface ReportSummary {
    projectId: string;
    releaseId: string;
    /** Document heading (first `# ` line), so the panel can list documents by name. */
    title: string;
    kind: 'report' | 'permissions';
    path: string;
    size: number;
    updatedAt: string;
}
/** Blank out secret env values inside a config snapshot, so the report never leaks them. */
export declare function redactText(text: string, project: ProjectConfig): string;
/** Probes to run on the server after activation; single round trip, read-only. */
export declare function factsCommand(project: ProjectConfig): string;
/** Parse the single trip output of factsCommand(). */
export declare function parseFacts(output: string): DeployFacts;
/** Render one deployment as a self-contained Markdown document. */
export declare function renderReport(input: ReportInput): string;
/** Permission / system-change document: what was opened, created or granted on the server. */
export declare function renderPermissions(input: ReportInput): string;
/** `<dataDir>/reports/<projectId>/<releaseId>.md` and `...-permissions.md` */
export declare class ReportStore {
    private readonly dir;
    constructor(dataDir: string);
    init(): Promise<void>;
    private safe;
    private file;
    save(projectId: string, releaseId: string, markdown: string): Promise<string>;
    savePermissions(projectId: string, releaseId: string, markdown: string): Promise<string>;
    read(projectId: string, releaseId: string): Promise<string | null>;
    readPermissions(projectId: string, releaseId: string): Promise<string | null>;
    list(projectId?: string): Promise<ReportSummary[]>;
}
