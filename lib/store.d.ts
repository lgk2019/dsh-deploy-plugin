/** Encrypted config store and append-only audit log. */
import { SecretBox } from './crypto.ts';
import type { ProjectConfig, ReleaseRecord, ServerConfig } from './types.ts';
export declare function now(): string;
export declare function newId(prefix: string): string;
export declare class ConfigStore {
    readonly box: SecretBox;
    private readonly path;
    private readonly auditPath;
    private data;
    private queue;
    private readonly dataDir;
    constructor(dataDir: string);
    init(): Promise<void>;
    /** Serialize all mutations so concurrent tool calls cannot lose writes. */
    private locked;
    private flush;
    private sealServer;
    private unsealServer;
    private sealProject;
    private unsealProject;
    saveServer(config: ServerConfig): Promise<ServerConfig>;
    getServer(id: string): ServerConfig;
    listServers(): ServerConfig[];
    deleteServer(id: string): Promise<boolean>;
    saveProject(config: ProjectConfig): Promise<ProjectConfig>;
    getProject(id: string): ProjectConfig;
    listProjects(): ProjectConfig[];
    deleteProject(id: string): Promise<boolean>;
    saveRelease(release: ReleaseRecord): Promise<ReleaseRecord>;
    listReleases(projectId?: string): ReleaseRecord[];
    replaceReleases(rows: ReleaseRecord[]): Promise<void>;
    audit(action: string, target: string, result: string, details?: Record<string, unknown>, error?: string): Promise<void>;
    readAudit(limit?: number, action?: string, target?: string): Promise<Record<string, unknown>[]>;
    snapshot(): Record<string, unknown>;
}
