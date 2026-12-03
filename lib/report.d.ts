/** Deployment reports: Markdown written next to the store and shown in the Web panel. */
import type { ProjectConfig, ReleaseRecord, ServerConfig, StepResult } from './types.ts';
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
}
export interface ReportSummary {
    projectId: string;
    releaseId: string;
    path: string;
    size: number;
    updatedAt: string;
}
/** Render one deployment as a self-contained Markdown document. */
export declare function renderReport(input: ReportInput): string;
/** `<dataDir>/reports/<projectId>/<releaseId>.md` */
export declare class ReportStore {
    private readonly dir;
    constructor(dataDir: string);
    init(): Promise<void>;
    private file;
    save(projectId: string, releaseId: string, markdown: string): Promise<string>;
    read(projectId: string, releaseId: string): Promise<string | null>;
    list(projectId?: string): Promise<ReportSummary[]>;
}
