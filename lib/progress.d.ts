/** Append-only progress ledger so a deploy can be watched live from the Web panel. */
export type ProgressType = 'job' | 'step' | 'log' | 'done';
export interface ProgressEvent {
    ts: string;
    releaseId: string;
    projectId: string;
    type: ProgressType;
    step?: string;
    ok?: boolean;
    status?: string;
    message?: string;
    output?: string;
    duration?: number;
    data?: Record<string, unknown>;
}
export interface ProgressSummary {
    releaseId: string;
    projectId: string;
    status: string;
    startedAt: string;
    updatedAt: string;
    currentStep: string;
    steps: {
        step: string;
        ok: boolean;
        duration: number;
    }[];
    lastMessage: string;
}
/**
 * One JSONL file per release under `<dataDir>/progress/`.
 * Writes are best-effort: a progress failure must never abort a deploy.
 */
export declare class ProgressLedger {
    private readonly dir;
    constructor(dataDir: string);
    init(): Promise<void>;
    private file;
    append(event: Omit<ProgressEvent, 'ts'> & {
        ts?: string;
    }): Promise<void>;
    read(releaseId: string): Promise<ProgressEvent[]>;
    /** Newest-first list of ledger files. */
    list(limit?: number): Promise<{
        releaseId: string;
        updatedAt: string;
        events: number;
    }[]>;
    /** Fold one ledger into a snapshot the Web panel can render directly. */
    summarize(releaseId: string): Promise<ProgressSummary | null>;
    /** Recent ledgers, newest first, already folded. */
    recent(limit?: number): Promise<ProgressSummary[]>;
}
