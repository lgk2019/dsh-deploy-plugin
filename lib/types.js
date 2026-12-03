/** Shared data shapes for the deploy plugin. All fields are JSON-safe. */
export const DEFAULT_HEALTH = {
    enabled: true,
    type: 'http',
    path: '/',
    method: 'GET',
    expectedStatus: 200,
    timeout: 5,
    retries: 6,
    interval: 5,
    command: '',
};
export function healthFrom(raw) {
    return { ...DEFAULT_HEALTH, ...(raw ?? {}) };
}
export function projectFrom(raw) {
    const now = new Date().toISOString();
    return {
        id: '',
        name: '',
        serverId: '',
        codeSource: 'git',
        repoUrl: '',
        branch: 'main',
        commit: '',
        localPath: '',
        remotePath: '',
        runDir: '',
        installCommand: 'pnpm install',
        buildCommand: 'pnpm run build',
        startCommand: '',
        stopCommand: '',
        restartCommand: '',
        serviceManager: 'shell',
        serviceName: '',
        useSudo: false,
        port: 0,
        env: {},
        healthCheck: healthFrom(raw.healthCheck),
        preDeployCommand: '',
        postDeployCommand: '',
        keepReleases: 5,
        stepTimeout: 300,
        installTimeout: 600,
        buildTimeout: 600,
        healthTimeout: 60,
        rollbackOnFailure: true,
        buildOn: 'server',
        sandboxExcludes: [],
        reportUpload: true,
        services: [],
        confirmAfterDeploy: true,
        generateScripts: true,
        scriptDir: '',
        snapshotFiles: [],
        description: '',
        tags: [],
        enabled: true,
        createdAt: now,
        updatedAt: now,
        ...raw,
    };
}
//# sourceMappingURL=types.js.map