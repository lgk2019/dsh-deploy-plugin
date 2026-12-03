/** Shared data shapes for the deploy plugin. All fields are JSON-safe. */
export interface ServerConfig {
    id: string;
    host: string;
    port: number;
    username: string;
    password: string;
    timeout: number;
    alias: string;
    description: string;
    tags: string[];
    createdAt: string;
    updatedAt: string;
}
export interface HealthCheckConfig {
    enabled: boolean;
    type: 'http' | 'command' | 'tcp' | 'none';
    path: string;
    method: string;
    expectedStatus: number;
    timeout: number;
    retries: number;
    interval: number;
    command: string;
}
export interface ProjectConfig {
    id: string;
    name: string;
    serverId: string;
    codeSource: 'git' | 'upload';
    repoUrl: string;
    branch: string;
    commit: string;
    localPath: string;
    remotePath: string;
    runDir: string;
    installCommand: string;
    buildCommand: string;
    startCommand: string;
    stopCommand: string;
    restartCommand: string;
    serviceManager: 'shell' | 'systemd' | 'pm2' | 'none';
    serviceName: string;
    useSudo: boolean;
    port: number;
    env: Record<string, string>;
    healthCheck: HealthCheckConfig;
    preDeployCommand: string;
    postDeployCommand: string;
    keepReleases: number;
    stepTimeout: number;
    installTimeout: number;
    buildTimeout: number;
    healthTimeout: number;
    rollbackOnFailure: boolean;
    /** Where install/build run: on the server after upload, or locally in a sandbox first. */
    buildOn: 'server' | 'local';
    /** Extra exclude patterns applied on top of the sandbox defaults. */
    sandboxExcludes: string[];
    /** Upload the generated report to <remotePath>/reports/<releaseId>.md. */
    reportUpload: boolean;
    description: string;
    tags: string[];
    enabled: boolean;
    createdAt: string;
    updatedAt: string;
}
export interface ReleaseRecord {
    id: string;
    projectId: string;
    path: string;
    createdAt: string;
    commit: string;
    source: string;
    status: 'building' | 'active' | 'failed' | 'rolled_back';
    previousRelease: string;
    /** Resolved deploy mode for this release: local upload or git pull. */
    mode?: string;
    /** Where the artifact was built. */
    buildOn?: string;
    /** Generated report path on the deploying machine. */
    reportPath?: string;
}
export interface StepResult {
    step: string;
    ok: boolean;
    duration: number;
    output: string;
    error: string;
}
export interface CommandResult {
    command: string;
    exitCode: number;
    stdout: string;
    stderr: string;
    duration: number;
    ok: boolean;
}
export interface PluginConfig {
    dataDir: string;
    sshTimeout: number;
    maxParallel: number;
}
export declare const DEFAULT_HEALTH: HealthCheckConfig;
export declare function healthFrom(raw: Partial<HealthCheckConfig> | undefined): HealthCheckConfig;
export declare function projectFrom(raw: Partial<ProjectConfig>): ProjectConfig;
