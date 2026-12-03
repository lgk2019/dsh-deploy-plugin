/** Deployment pipeline, rollback and daily operations. */
import { posix } from 'node:path';
import { DeployError, Codes } from "./errors.js";
import { SSHSession } from "./ssh.js";
import { newId, now } from "./store.js";
function q(value) {
    return `'${String(value).replace(/'/g, `'\\''`)}'`;
}
function step(name, ok, output = '', error = '', duration = 0) {
    return { step: name, ok, output, error, duration };
}
function releaseId() {
    return new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14) + '-' + newId('r').slice(-6);
}
export class DeployEngine {
    store;
    config;
    constructor(store, config) {
        this.store = store;
        this.config = config;
    }
    resolve(project, releasePath) {
        if (!project.runDir)
            return releasePath;
        return project.runDir.startsWith('/') ? project.runDir : posix.join(releasePath, project.runDir);
    }
    releaseRoot(project) {
        return posix.join(project.remotePath.replace(/\/$/, ''), 'releases');
    }
    serviceCommand(project, action) {
        const custom = { start: project.startCommand, stop: project.stopCommand, restart: project.restartCommand, status: '' }[action];
        if (project.serviceManager === 'shell') {
            if (action === 'status')
                return `${custom} --status 2>/dev/null || true`;
            return custom;
        }
        const sudo = project.useSudo ? 'sudo -n ' : '';
        if (project.serviceManager === 'systemd')
            return `${sudo}systemctl ${action} ${q(project.serviceName)}`;
        if (project.serviceManager === 'pm2')
            return `${sudo}pm2 ${action} ${q(project.serviceName)}`;
        return '';
    }
    async session(serverId, signal) {
        const server = this.store.getServer(serverId);
        const session = new SSHSession(server);
        await session.connect(signal);
        return { session, server };
    }
    status() {
        return { ...this.store.snapshot(), maxParallel: this.config.maxParallel, sshTimeout: this.config.sshTimeout };
    }
    async testConnection(serverId, signal) {
        const started = Date.now();
        const { session } = await this.session(serverId, signal);
        try {
            const node = await session.exec('node --version 2>/dev/null || echo "node not installed"', { timeout: 20, signal });
            const git = await session.exec('git --version 2>/dev/null || echo "git not installed"', { timeout: 20, signal });
            const disk = await session.exec('df -h / | tail -1', { timeout: 20, signal });
            return {
                serverId, reachable: true,
                checks: {
                    ssh: { ok: true, detail: `${this.store.getServer(serverId).username}@${this.store.getServer(serverId).host}` },
                    node: { ok: !node.stdout.includes('not installed'), detail: node.stdout.trim() },
                    git: { ok: !git.stdout.includes('not installed'), detail: git.stdout.trim() },
                    disk: { ok: disk.ok, detail: disk.stdout.trim() },
                },
                duration: (Date.now() - started) / 1000,
            };
        }
        finally {
            session.close();
        }
    }
    healthUrl(project) {
        const path = project.healthCheck.path || '/';
        if (path.startsWith('http://') || path.startsWith('https://'))
            return path;
        return `http://127.0.0.1:${project.port || 80}${path}`;
    }
    async runHealthCheck(session, project, signal) {
        const check = project.healthCheck;
        if (!check.enabled || check.type === 'none')
            return step('health', true, 'health check disabled');
        const started = Date.now();
        let last = '';
        for (let attempt = 1; attempt <= check.retries + 1; attempt += 1) {
            if (signal?.aborted)
                throw new DeployError('Health check aborted by caller.', Codes.TIMEOUT);
            let ok = false;
            let note = '';
            if (check.type === 'http') {
                const result = await session.exec(`curl -sS -o /dev/null -w '%{http_code}' -m ${check.timeout} -X ${q(check.method)} ${q(this.healthUrl(project))}`, { timeout: check.timeout + 10, signal });
                const code = result.stdout.trim();
                ok = result.ok && code === String(check.expectedStatus);
                note = `HTTP ${code || 'no response'}, expected ${check.expectedStatus}`;
            }
            else if (check.type === 'tcp') {
                if (!project.port)
                    return step('health', false, '', 'tcp check requires port', 0);
                const result = await session.exec(`bash -c 'echo > /dev/tcp/127.0.0.1/${project.port}'`, { timeout: check.timeout + 5, signal });
                ok = result.ok;
                note = `TCP ${project.port} ${ok ? 'open' : 'closed'}`;
            }
            else {
                const result = await session.exec(check.command, { timeout: check.timeout + 10, signal });
                ok = result.ok;
                note = (result.stdout + result.stderr).slice(-500);
            }
            if (ok)
                return step('health', true, `attempt ${attempt}/${check.retries + 1}: ${note}`, '', (Date.now() - started) / 1000);
            last = note;
            if (attempt <= check.retries)
                await new Promise(resolve => setTimeout(resolve, check.interval * 1000));
        }
        return step('health', false, '', `health check failed after ${check.retries + 1} attempts: ${last}`, (Date.now() - started) / 1000);
    }
    async preflight(session, project, signal) {
        const started = Date.now();
        const notes = [];
        try {
            await session.execChecked(`mkdir -p ${q(project.remotePath)} && test -w ${q(project.remotePath)}`, { timeout: 20, signal });
            notes.push('remote path writable');
            await session.execChecked(`mkdir -p ${q(this.releaseRoot(project))}`, { timeout: 20, signal });
            if (project.codeSource === 'git') {
                await session.execChecked('command -v git >/dev/null', { timeout: 15, signal });
                notes.push('git available');
            }
            const runtime = project.installCommand.includes('pnpm') ? 'pnpm' : 'npm';
            const result = await session.exec(`command -v ${runtime} >/dev/null && node --version`, { timeout: 20, signal });
            notes.push(`node/runtime ${result.ok ? 'ok' : 'missing'}`);
            const disk = await session.exec(`df -P ${q(project.remotePath)} | tail -1`, { timeout: 15, signal });
            notes.push(`disk: ${disk.stdout.trim()}`);
            return step('preflight', true, notes.join('; '), '', (Date.now() - started) / 1000);
        }
        catch (error) {
            return step('preflight', false, '', error.message, (Date.now() - started) / 1000);
        }
    }
    async currentTarget(session, project) {
        const link = posix.join(project.remotePath.replace(/\/$/, ''), 'current');
        return (await session.exec(`readlink ${q(link)} 2>/dev/null || true`, { timeout: 15 })).stdout.trim();
    }
    async switch(session, project, target) {
        const link = posix.join(project.remotePath.replace(/\/$/, ''), 'current');
        await session.execChecked(`ln -sfn ${q(target)} ${q(link)} && sync`, { timeout: 30 });
    }
    async fetch(session, project, releasePath, signal) {
        const started = Date.now();
        try {
            if (project.codeSource === 'git') {
                const branch = q(project.branch || 'main');
                const repo = q(project.repoUrl);
                if (project.commit) {
                    await session.execChecked(`git clone --no-checkout --branch ${branch} ${repo} ${q(releasePath)}`, { timeout: project.stepTimeout, signal });
                    await session.execChecked(`git -C ${q(releasePath)} checkout ${q(project.commit)}`, { timeout: project.stepTimeout, signal });
                }
                else {
                    await session.execChecked(`git clone --depth 1 --branch ${branch} ${repo} ${q(releasePath)}`, { timeout: project.stepTimeout, signal });
                }
                const head = await session.exec(`git -C ${q(releasePath)} rev-parse --short HEAD`, { timeout: 20, signal });
                return step('fetch', true, `checkout ${head.stdout.trim() || project.branch}`, '', (Date.now() - started) / 1000);
            }
            const count = await session.uploadDir(project.localPath, releasePath);
            return step('fetch', true, `uploaded ${count} files`, '', (Date.now() - started) / 1000);
        }
        catch (error) {
            return step('fetch', false, '', error.message, (Date.now() - started) / 1000);
        }
    }
    async prune(session, project) {
        const root = this.releaseRoot(project);
        const result = await session.exec(`find ${q(root)} -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\\n' | sort -n | head -n -${project.keepReleases}`, { timeout: 30 });
        const removed = [];
        for (const line of result.stdout.split('\n')) {
            const path = line.trim().split(' ').slice(1).join(' ');
            if (path.startsWith(root + '/')) {
                await session.exec(`rm -rf ${q(path)}`, { timeout: 60 });
                removed.push(posix.basename(path));
            }
        }
        return removed.join(', ') || 'none';
    }
    async deploy(projectId, signal) {
        const started = Date.now();
        const project = this.store.getProject(projectId);
        const { session } = await this.session(project.serverId, signal);
        const id = releaseId();
        const releasePath = posix.join(this.releaseRoot(project), id);
        const steps = [];
        let previous = '';
        let release = {
            id, projectId, path: releasePath, createdAt: now(), commit: project.commit || project.branch,
            source: project.codeSource, status: 'building', previousRelease: '',
        };
        try {
            steps.push(step('connect', true, 'ssh session established'));
            const pre = await this.preflight(session, project, signal);
            steps.push(pre);
            if (!pre.ok)
                throw new DeployError(pre.error, Codes.CONNECTION);
            previous = await this.currentTarget(session, project);
            release.previousRelease = previous ? posix.basename(previous) : '';
            const fetched = await this.fetch(session, project, releasePath, signal);
            steps.push(fetched);
            if (!fetched.ok)
                throw new DeployError(fetched.error, Codes.COMMAND);
            const workdir = this.resolve(project, releasePath);
            const env = Object.fromEntries(Object.entries(project.env).map(([k, v]) => [k, String(v)]));
            if (project.preDeployCommand) {
                const result = await session.exec(project.preDeployCommand, { timeout: project.stepTimeout, cwd: workdir, env, signal });
                steps.push(step('pre_deploy', result.ok, result.stdout.slice(-1500), result.ok ? '' : result.stderr.slice(-1500), result.duration));
                if (!result.ok)
                    throw new DeployError('pre_deploy_command failed', Codes.DEPLOY);
            }
            const install = await session.exec(project.installCommand, { timeout: project.installTimeout, cwd: workdir, env, signal });
            steps.push(step('install', install.ok, install.stdout.slice(-2000), install.ok ? '' : install.stderr.slice(-2000), install.duration));
            if (!install.ok)
                throw new DeployError(`install failed: ${install.stderr.slice(-1200)}`, Codes.DEPLOY);
            if (project.buildCommand) {
                const build = await session.exec(project.buildCommand, { timeout: project.buildTimeout, cwd: workdir, env, signal });
                steps.push(step('build', build.ok, build.stdout.slice(-2000), build.ok ? '' : build.stderr.slice(-2000), build.duration));
                if (!build.ok)
                    throw new DeployError(`build failed: ${build.stderr.slice(-1200)}`, Codes.DEPLOY);
            }
            if (project.postDeployCommand) {
                const post = await session.exec(project.postDeployCommand, { timeout: project.stepTimeout, cwd: workdir, env, signal });
                steps.push(step('post_deploy', post.ok, post.stdout.slice(-1500), post.ok ? '' : post.stderr.slice(-1500), post.duration));
                if (!post.ok)
                    throw new DeployError('post_deploy_command failed', Codes.DEPLOY);
            }
            const stop = this.serviceCommand(project, 'stop');
            if (stop) {
                const result = await session.exec(stop, { timeout: project.stepTimeout, signal });
                steps.push(step('stop_old', true, result.stdout.slice(-800), '', result.duration));
            }
            await this.switch(session, project, releasePath);
            steps.push(step('activate', true, `current -> ${id}`));
            release.status = 'active';
            await this.store.saveRelease(release);
            const start = this.serviceCommand(project, 'start');
            if (start) {
                const result = await session.exec(start, { timeout: project.stepTimeout, env, signal });
                steps.push(step('start', result.ok, result.stdout.slice(-1500), result.ok ? '' : result.stderr.slice(-1500), result.duration));
                if (!result.ok)
                    throw new DeployError(`start failed: ${result.stderr.slice(-1200)}`, Codes.DEPLOY);
            }
            const health = await this.runHealthCheck(session, project, signal);
            steps.push(health);
            if (!health.ok)
                throw new DeployError(health.error, Codes.DEPLOY);
            const pruned = await this.prune(session, project);
            steps.push(step('prune', true, `removed: ${pruned}`));
            await this.store.audit('deploy', projectId, 'success', { release: id, durationMs: Date.now() - started });
            return {
                success: true, projectId, releaseId: id, releasePath, previousRelease: release.previousRelease,
                duration: (Date.now() - started) / 1000, steps: steps.map(s => ({ ...s })),
            };
        }
        catch (error) {
            const message = error.message;
            const rollback = { attempted: false, success: false, detail: '' };
            if (project.rollbackOnFailure && previous) {
                rollback.attempted = true;
                try {
                    const stop = this.serviceCommand(project, 'stop');
                    if (stop)
                        await session.exec(stop, { timeout: project.stepTimeout });
                    await this.switch(session, project, previous);
                    const start = this.serviceCommand(project, 'start');
                    if (start)
                        await session.exec(start, { timeout: project.stepTimeout });
                    const health = await this.runHealthCheck(session, project);
                    rollback.success = health.ok;
                    rollback.detail = health.output || health.error;
                    release.status = 'rolled_back';
                }
                catch (rollbackError) {
                    rollback.detail = rollbackError.message;
                }
            }
            else {
                release.status = 'failed';
            }
            await this.store.saveRelease(release);
            await this.store.audit('deploy', projectId, 'failed', { release: id, rollback, error: message.slice(1000) }, message.slice(500));
            return {
                success: false, projectId, releaseId: id, error: message, rollback,
                duration: (Date.now() - started) / 1000, steps: steps.map(s => ({ ...s })),
            };
        }
        finally {
            session.close();
        }
    }
    async rollback(projectId, targetId, signal) {
        const started = Date.now();
        const project = this.store.getProject(projectId);
        const releases = this.store.listReleases(projectId);
        const target = targetId
            ? releases.find(row => row.id === targetId)
            : (releases.find(row => row.status === 'active') ?? releases.find(row => row.status !== 'active'));
        if (!target)
            throw new DeployError('No release available for rollback.', Codes.NOT_FOUND, { projectId, targetId });
        const { session } = await this.session(project.serverId, signal);
        try {
            const stop = this.serviceCommand(project, 'stop');
            if (stop)
                await session.exec(stop, { timeout: project.stepTimeout, signal });
            await this.switch(session, project, target.path);
            const start = this.serviceCommand(project, 'start');
            if (start) {
                const result = await session.exec(start, { timeout: project.stepTimeout, signal });
                if (!result.ok)
                    throw new DeployError(`Rollback start failed: ${result.stderr.slice(-1000)}`, Codes.DEPLOY);
            }
            const health = await this.runHealthCheck(session, project, signal);
            if (!health.ok)
                throw new DeployError(`Rollback health check failed: ${health.error}`, Codes.DEPLOY);
            const rows = this.store.listReleases(projectId);
            for (const row of rows) {
                if (row.id === target.id)
                    row.status = 'active';
                else if (row.status === 'active')
                    row.status = 'rolled_back';
            }
            await this.store.replaceReleases(rows);
            await this.store.audit('rollback', projectId, 'success', { release: target.id });
            return { success: true, projectId, activeRelease: target.id, duration: (Date.now() - started) / 1000, health: health.output };
        }
        finally {
            session.close();
        }
    }
    async serviceControl(projectId, action, signal) {
        const project = this.store.getProject(projectId);
        const { session } = await this.session(project.serverId, signal);
        try {
            if (action === 'health') {
                const health = await this.runHealthCheck(session, project, signal);
                await this.store.audit('health', projectId, health.ok ? 'success' : 'failed', { detail: health.output || health.error });
                return { projectId, action, success: health.ok, detail: health.output || health.error };
            }
            const sudo = project.useSudo ? 'sudo -n ' : '';
            let command = '';
            if (project.serviceManager === 'systemd')
                command = `${sudo}systemctl ${action} ${q(project.serviceName)}`;
            else if (project.serviceManager === 'pm2')
                command = `${sudo}pm2 ${action} ${q(project.serviceName)}`;
            else
                command = this.serviceCommand(project, action);
            if (!command)
                return { projectId, action, success: false, detail: 'No command configured for this action' };
            const result = await session.exec(command, { timeout: project.stepTimeout, signal });
            await this.store.audit(`service_${action}`, projectId, result.ok ? 'success' : 'failed', { detail: result.stdout.slice(-300) });
            return { projectId, action, success: result.ok, exitCode: result.exitCode, detail: (result.stdout + result.stderr).slice(-4000) };
        }
        finally {
            session.close();
        }
    }
    async readLogs(projectId, lines, source, signal) {
        const project = this.store.getProject(projectId);
        const { session } = await this.session(project.serverId, signal);
        try {
            const commands = [];
            if (['auto', 'journal'].includes(source) && project.serviceManager === 'systemd') {
                commands.push(`journalctl -u ${q(project.serviceName)} -n ${lines} --no-pager 2>&1`);
            }
            if (['auto', 'file'].includes(source)) {
                commands.push(`tail -n ${lines} ${q(posix.join(project.remotePath, 'current/logs/app.log'))} 2>&1 || true`);
            }
            if (['auto', 'pm2'].includes(source) && project.serviceManager === 'pm2') {
                commands.push(`pm2 logs ${q(project.serviceName)} --lines ${lines} --nostream 2>&1 || true`);
            }
            const chunks = [];
            for (const command of commands) {
                const result = await session.exec(command, { timeout: 60, signal });
                if (result.stdout.trim())
                    chunks.push(result.stdout.trim());
            }
            return { projectId, lines, source, logs: chunks.join('\n---\n').slice(-20000) || '(no logs found)' };
        }
        finally {
            session.close();
        }
    }
    async resourceOverview(serverId, projectId, signal) {
        const server = this.store.getServer(serverId);
        const project = projectId ? this.store.getProject(projectId) : undefined;
        const session = new SSHSession(server);
        await session.connect(signal);
        try {
            const commands = [
                ['host', 'hostname && uname -sr'],
                ['uptime', 'uptime -p 2>/dev/null || uptime'],
                ['cpu', 'top -bn1 | head -n 3'],
                ['memory', 'free -h'],
                ['disk', `df -h ${q(project?.remotePath ?? '/')} 2>/dev/null || df -h /`],
            ];
            if (project?.port)
                commands.push(['port', `(ss -ltnp 2>/dev/null || netstat -ltnp 2>/dev/null) | grep ':${project.port} ' || echo 'not listening'`]);
            const metrics = {};
            for (const [key, command] of commands) {
                const result = await session.exec(command, { timeout: 30, signal });
                metrics[key] = (result.stdout || result.stderr).trim().slice(-2000);
            }
            return { serverId, server: server.alias || server.id, projectId, metrics };
        }
        finally {
            session.close();
        }
    }
    async batch(operation, projectIds, parallel, continueOnError, signal) {
        const ids = projectIds.length ? projectIds : this.store.listProjects().filter(p => p.enabled).map(p => p.id);
        if (!ids.length)
            throw new DeployError('No projects selected.', Codes.VALIDATION);
        const limit = Math.max(1, Math.min(parallel, this.config.maxParallel));
        const results = [];
        let cursor = 0;
        const worker = async () => {
            while (cursor < ids.length) {
                if (signal?.aborted)
                    return;
                const id = ids[cursor++];
                const started = Date.now();
                try {
                    let result;
                    if (operation === 'deploy')
                        result = await this.deploy(id, signal);
                    else if (operation === 'logs')
                        result = await this.readLogs(id, 50, 'auto', signal);
                    else
                        result = await this.serviceControl(id, operation, signal);
                    results.push({ projectId: id, success: Boolean(result.success), detail: JSON.stringify(result).slice(0, 300), duration: (Date.now() - started) / 1000 });
                }
                catch (error) {
                    results.push({ projectId: id, success: false, detail: error.message.slice(0, 500), duration: (Date.now() - started) / 1000 });
                    if (!continueOnError)
                        cursor = ids.length;
                }
            }
        };
        await Promise.all(Array.from({ length: limit }, worker));
        results.sort((a, b) => String(a.projectId).localeCompare(String(b.projectId)));
        const succeeded = results.filter(row => row.success).length;
        await this.store.audit(`batch_${operation}`, `${results.length} projects`, succeeded === results.length ? 'success' : 'partial', { succeeded, failed: results.length - succeeded });
        return { operation, total: results.length, succeeded, failed: results.length - succeeded, results };
    }
}
//# sourceMappingURL=engine.js.map