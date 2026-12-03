/** Deployment pipeline, rollback and daily operations. */
import { posix } from 'node:path';
import { DeployError, Codes } from "./errors.js";
import { ARTIFACT_EXCLUDES, copyTree, createSandbox, isDirectory, removeSandbox, runLocal } from "./local.js";
import { factsCommand, parseFacts, renderPermissions, renderReport, } from "./report.js";
import { renderScripts, scriptDir } from "./scripts.js";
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
    progress;
    reports;
    constructor(store, config, progress, reports) {
        this.store = store;
        this.config = config;
        this.progress = progress ?? null;
        this.reports = reports ?? null;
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
    /* ---------------------------------------------------------------- planning */
    /**
     * What a deploy would do, before it does it.
     * Requirement: ask the operator how to deploy instead of silently guessing.
     */
    async deployPlan(projectId) {
        const project = this.store.getProject(projectId);
        const server = this.store.getServer(project.serverId);
        const hasLocal = Boolean(project.localPath);
        const hasGit = Boolean(project.repoUrl);
        const options = [];
        if (hasLocal)
            options.push({ mode: 'upload', label: '上传本机代码', detail: project.localPath });
        if (hasGit)
            options.push({ mode: 'git', label: '从远程仓库拉取', detail: `${project.repoUrl} @ ${project.branch || 'main'}${project.commit ? '#' + project.commit : ''}` });
        const localReady = hasLocal ? await isDirectory(project.localPath) : false;
        const questions = [];
        if (options.length === 0) {
            throw new DeployError('项目既没有配置 localPath 也没有配置 repoUrl，无法部署。', Codes.VALIDATION, { projectId });
        }
        if (options.length > 1) {
            questions.push(`本次部署使用哪种源码方式？可选：${options.map(item => `${item.mode}（${item.label}）`).join(' / ')}`);
        }
        questions.push(`执行方式：${project.buildOn === 'local' ? '先在本机沙箱 install + build，只上传产物' : '把源码传到服务器后再 install + build'}。确认继续？`);
        const notes = [];
        if (hasLocal && !localReady)
            notes.push(`localPath 不存在或不是目录：${project.localPath}`);
        if (project.buildOn === 'local' && !hasLocal && !hasGit)
            notes.push('本机构建需要可用的源码');
        if (project.buildOn === 'local' && !project.installCommand)
            notes.push('buildOn=local 但 installCommand 为空，本机不会安装依赖');
        if (!project.healthCheck.enabled)
            notes.push('健康检查已关闭，部署成功判定只依赖进程退出码');
        return {
            projectId,
            projectName: project.name || project.id,
            server: { id: server.id, host: server.host, port: server.port, username: server.username, alias: server.alias },
            remotePath: project.remotePath,
            releaseRoot: this.releaseRoot(project),
            options,
            defaultMode: options[0].mode,
            needsChoice: options.length > 1,
            buildOn: project.buildOn,
            buildLocation: project.buildOn === 'local' ? '本机沙箱' : '服务器',
            installCommand: project.installCommand,
            buildCommand: project.buildCommand,
            startCommand: project.startCommand,
            stopCommand: project.stopCommand,
            healthCheck: { enabled: project.healthCheck.enabled, type: project.healthCheck.type, url: this.healthUrl(project), expectedStatus: project.healthCheck.expectedStatus },
            keepReleases: project.keepReleases,
            rollbackOnFailure: project.rollbackOnFailure,
            envKeys: Object.keys(project.env).sort(),
            questions,
            notes,
            next: `确认后调用 harness_deploy，参数 projectId="${projectId}"${options.length > 1 ? '、mode="upload"|"git"' : ''}`,
        };
    }
    resolveMode(project, requested) {
        const hasLocal = Boolean(project.localPath);
        const hasGit = Boolean(project.repoUrl);
        if (requested) {
            if (requested === 'upload' && !hasLocal)
                throw new DeployError('mode=upload 需要配置 localPath。', Codes.VALIDATION);
            if (requested === 'git' && !hasGit)
                throw new DeployError('mode=git 需要配置 repoUrl。', Codes.VALIDATION);
            return requested;
        }
        if (hasLocal && hasGit) {
            throw new DeployError('该项目同时配置了 localPath 与 repoUrl，必须先确认部署方式：请先调用 harness_deploy_plan，然后重新调用 harness_deploy 并传 mode="upload"（上传本机代码）或 mode="git"（拉取远程仓库）。', Codes.VALIDATION, { projectId: project.id, options: ['upload', 'git'] });
        }
        if (hasLocal)
            return 'upload';
        if (hasGit)
            return 'git';
        throw new DeployError('项目没有可用的源码来源（localPath / repoUrl 均为空）。', Codes.VALIDATION, { projectId: project.id });
    }
    /* ------------------------------------------------------------- primitives */
    async preflight(session, project, mode, signal) {
        const started = Date.now();
        const notes = [];
        try {
            await session.execChecked(`mkdir -p ${q(project.remotePath)} && test -w ${q(project.remotePath)}`, { timeout: 20, signal });
            notes.push('remote path writable');
            await session.execChecked(`mkdir -p ${q(this.releaseRoot(project))}`, { timeout: 20, signal });
            if (mode === 'git') {
                await session.execChecked('command -v git >/dev/null', { timeout: 15, signal });
                notes.push('git available');
            }
            const needsRemoteBuild = project.buildOn !== 'local';
            const runtime = project.installCommand.includes('pnpm') ? 'pnpm' : 'npm';
            const result = needsRemoteBuild
                ? await session.exec(`command -v ${runtime} >/dev/null && node --version`, { timeout: 20, signal })
                : await session.exec('node --version 2>/dev/null || echo "node not installed"', { timeout: 20, signal });
            notes.push(needsRemoteBuild ? `node/runtime ${result.ok ? 'ok' : 'missing'}` : `remote build skipped (buildOn=local); node ${result.ok ? 'available' : 'missing'}`);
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
    async fetchGit(session, project, releasePath, signal) {
        const started = Date.now();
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
    /* ---------------------------------------------------------------- deploy */
    async deploy(projectId, options = {}) {
        const started = Date.now();
        const project = this.store.getProject(projectId);
        const mode = this.resolveMode(project, options.mode);
        const signal = options.signal;
        const id = releaseId();
        const buildOn = project.buildOn === 'local' ? 'local' : 'server';
        const sink = this.progress;
        const track = (type, payload = {}) => {
            if (!sink)
                return;
            void sink.append({ releaseId: id, projectId, type, ...payload });
        };
        const logTap = (chunk, stream) => {
            if (!sink)
                return;
            const text = stream === 'stderr' ? chunk : chunk;
            if (!text.trim())
                return;
            void sink.append({ releaseId: id, projectId, type: 'log', message: text });
        };
        track('job', { status: 'running', message: `deploy ${project.name || projectId} via ${mode} (build on ${buildOn})` });
        const { session, server } = await this.session(project.serverId, signal);
        const releasePath = posix.join(this.releaseRoot(project), id);
        const steps = [];
        let previous = '';
        let sandbox = '';
        let facts;
        let snapshots = [];
        let generated = [];
        const release = {
            id, projectId, path: releasePath, createdAt: now(),
            commit: mode === 'git' ? (project.commit || project.branch) : 'workspace',
            source: mode, status: 'building', previousRelease: '', mode, buildOn,
        };
        const push = (result) => {
            steps.push(result);
            void sink?.append({ releaseId: id, projectId, type: 'step', step: result.step, ok: result.ok, duration: result.duration, output: (result.output || result.error || '').slice(-4000), message: result.ok ? '' : result.error.slice(-400) });
            return result;
        };
        let failure = '';
        let result = 'failed';
        const rollback = { attempted: false, success: false, detail: '' };
        try {
            push(step('connect', true, `ssh ${server.username}@${server.host} (mode=${mode}, buildOn=${buildOn})`));
            const pre = push(await this.preflight(session, project, mode, signal));
            if (!pre.ok)
                throw new DeployError(pre.error, Codes.CONNECTION);
            previous = await this.currentTarget(session, project);
            release.previousRelease = previous ? posix.basename(previous) : '';
            // Persist the in-flight release so a crash still leaves a record and the panel can show it.
            await this.store.saveRelease({ ...release });
            track('job', { status: 'running', message: `release ${id} started`, data: { releasePath, previousRelease: release.previousRelease } });
            const env = Object.fromEntries(Object.entries(project.env).map(([k, v]) => [k, String(v)]));
            const localEnv = { ...env };
            if (buildOn === 'local') {
                /* ---- sandbox build on this machine, upload only the artifacts ---- */
                const sandboxStep = Date.now();
                sandbox = await createSandbox(id);
                if (mode === 'upload') {
                    if (!project.localPath)
                        throw new DeployError('mode=upload 需要 localPath。', Codes.VALIDATION);
                    const copied = await copyTree(project.localPath, sandbox, project.sandboxExcludes || []);
                    push(step('sandbox', true, `copied ${copied} entries to ${sandbox}`, '', (Date.now() - sandboxStep) / 1000));
                }
                else {
                    const clone = await runLocal(`git clone --depth 1 --branch ${project.branch || 'main'} ${project.repoUrl} .`, { cwd: sandbox, timeout: project.stepTimeout * 1000, signal, onChunk: logTap });
                    push(step('sandbox', clone.ok, clone.stdout.slice(-1000), clone.ok ? '' : clone.stderr.slice(-2000), clone.duration));
                    if (!clone.ok)
                        throw new DeployError(`sandbox clone failed: ${clone.stderr.slice(-800)}`, Codes.COMMAND);
                }
                if (project.installCommand) {
                    const install = await runLocal(project.installCommand, {
                        cwd: sandbox, env: localEnv, timeout: project.installTimeout * 1000, signal, onChunk: logTap,
                    });
                    push(step('install', install.ok, install.stdout.slice(-1500), install.ok ? '' : install.stderr.slice(-3000), install.duration));
                    if (!install.ok)
                        throw new DeployError(`本机 install 失败：${install.stderr.slice(-1200)}`, Codes.DEPLOY);
                }
                if (project.buildCommand) {
                    const build = await runLocal(project.buildCommand, {
                        cwd: sandbox, env: localEnv, timeout: project.buildTimeout * 1000, signal, onChunk: logTap,
                    });
                    push(step('build', build.ok, build.stdout.slice(-1500), build.ok ? '' : build.stderr.slice(-3000), build.duration));
                    if (!build.ok)
                        throw new DeployError(`本机 build 失败：${build.stderr.slice(-1200)}`, Codes.DEPLOY);
                }
                const uploadStarted = Date.now();
                const uploaded = await session.uploadDir(sandbox, releasePath, ARTIFACT_EXCLUDES);
                push(step('upload', true, `uploaded ${uploaded} artifacts`, '', (Date.now() - uploadStarted) / 1000));
            }
            else {
                /* ---- build on the server, as before ---- */
                const fetched = project.codeSource === 'git' || mode === 'git'
                    ? push(await this.fetchGit(session, project, releasePath, signal))
                    : push(step('fetch', true, `uploaded ${await session.uploadDir(project.localPath, releasePath)} files`));
                if (!fetched.ok)
                    throw new DeployError(fetched.error, Codes.COMMAND);
                const workdir = this.resolve(project, releasePath);
                if (project.preDeployCommand) {
                    const preDeploy = await session.exec(project.preDeployCommand, { timeout: project.stepTimeout, cwd: workdir, env, signal, onData: logTap });
                    push(step('pre_deploy', preDeploy.ok, preDeploy.stdout.slice(-1500), preDeploy.ok ? '' : preDeploy.stderr.slice(-1500), preDeploy.duration));
                    if (!preDeploy.ok)
                        throw new DeployError('pre_deploy_command failed', Codes.DEPLOY);
                }
                const install = await session.exec(project.installCommand, { timeout: project.installTimeout, cwd: workdir, env, signal, onData: logTap });
                push(step('install', install.ok, install.stdout.slice(-2000), install.ok ? '' : install.stderr.slice(-3000), install.duration));
                if (!install.ok)
                    throw new DeployError(`install failed: ${install.stderr.slice(-1200)}`, Codes.DEPLOY);
                if (project.buildCommand) {
                    const build = await session.exec(project.buildCommand, { timeout: project.buildTimeout, cwd: workdir, env, signal, onData: logTap });
                    push(step('build', build.ok, build.stdout.slice(-2000), build.ok ? '' : build.stderr.slice(-3000), build.duration));
                    if (!build.ok)
                        throw new DeployError(`build failed: ${build.stderr.slice(-1200)}`, Codes.DEPLOY);
                }
            }
            const workdir = this.resolve(project, releasePath);
            // post_deploy 与 buildOn 无关：两种构建位置都要在切换 current 之前执行
            if (project.postDeployCommand) {
                const post = await session.exec(project.postDeployCommand, { timeout: project.stepTimeout, cwd: workdir, env, signal, onData: logTap });
                push(step('post_deploy', post.ok, post.stdout.slice(-1500), post.ok ? '' : post.stderr.slice(-1500), post.duration));
                if (!post.ok)
                    throw new DeployError('post_deploy_command failed', Codes.DEPLOY);
            }
            const stop = this.serviceCommand(project, 'stop');
            if (stop) {
                const stopped = await session.exec(stop, { timeout: project.stepTimeout, signal, onData: logTap });
                push(step('stop_old', stopped.ok, stopped.stdout.slice(-800), stopped.ok ? '' : stopped.stderr.slice(-800), stopped.duration));
            }
            await this.switch(session, project, releasePath);
            push(step('activate', true, `current -> ${id}`));
            release.status = 'active';
            await this.store.saveRelease({ ...release });
            await this.supersedePending(project.id, id);
            const start = this.serviceCommand(project, 'start');
            if (start) {
                const started2 = await session.exec(start, { timeout: project.stepTimeout, env, signal, onData: logTap });
                push(step('start', started2.ok, started2.stdout.slice(-1500), started2.ok ? '' : started2.stderr.slice(-1500), started2.duration));
                if (!started2.ok)
                    throw new DeployError(`start failed: ${started2.stderr.slice(-1200)}`, Codes.DEPLOY);
            }
            const health = push(await this.runHealthCheck(session, project, signal));
            if (!health.ok)
                throw new DeployError(health.error, Codes.DEPLOY);
            /* 采集运行态事实：报告与权限文档都靠它写“部署完成后到底变成了什么样” */
            const factsStarted = Date.now();
            try {
                const probe = await session.exec(factsCommand(project), { timeout: 90, signal });
                if (probe.stdout.includes('ENDFACTS')) {
                    facts = parseFacts(probe.stdout);
                    release.facts = {
                        hostname: facts.hostname, os: facts.os, disk: facts.disk,
                        services: String(facts.services.length), listeners: facts.listening.join(' '),
                    };
                }
                push(step('facts', Boolean(facts), facts ? `${facts.hostname || 'host'} · ${facts.services.length} 个服务单元 · ${facts.listening.length} 个监听地址` : probe.stderr.slice(-300) || 'no facts collected', '', (Date.now() - factsStarted) / 1000));
            }
            catch (error) {
                push(step('facts', false, '', error.message, (Date.now() - factsStarted) / 1000));
            }
            /* 生成 start/stop/restart/status 脚本，放进部署目录 */
            const scriptsStarted = Date.now();
            generated = renderScripts(project, release);
            if (generated.length) {
                try {
                    const target = scriptDir(project);
                    await session.execChecked(`mkdir -p ${q(target)}`, { timeout: 30, signal });
                    for (const item of generated)
                        await session.writeFile(item.path, item.content, item.mode);
                    release.scriptsPath = target;
                    push(step('scripts', true, `${generated.map(item => item.name).join(' ')} -> ${target}`, '', (Date.now() - scriptsStarted) / 1000));
                }
                catch (error) {
                    push(step('scripts', false, '', error.message, (Date.now() - scriptsStarted) / 1000));
                }
            }
            /* 采集配置文件快照，嵌进报告 */
            for (const path of (project.snapshotFiles || []).slice(0, 8)) {
                try {
                    const text = await session.readFile(path, 30000);
                    if (text && text.trim())
                        snapshots.push({ title: posix.basename(path), path, text });
                }
                catch {
                    /* missing snapshot file is not an error */
                }
            }
            const pruned = await this.prune(session, project);
            push(step('prune', true, `removed: ${pruned}`));
            result = 'success';
            if (sandbox) {
                // 沙箱留着等操作者决定：确认流程里会问“保留还是清除”
                release.sandboxPath = sandbox;
                if (!project.confirmAfterDeploy)
                    release.sandboxDecision = 'remove';
            }
            if (project.confirmAfterDeploy) {
                release.status = 'awaiting_confirm';
                track('job', { status: 'awaiting_confirm', message: '部署完成，等待在面板中点击“确认部署完成”' });
            }
            await this.store.audit('deploy', projectId, 'success', { release: id, mode, buildOn, durationMs: Date.now() - started });
        }
        catch (error) {
            failure = error.message;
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
                    result = 'rolled_back';
                }
                catch (rollbackError) {
                    rollback.detail = rollbackError.message;
                }
            }
            else {
                release.status = 'failed';
            }
            await this.store.saveRelease({ ...release });
            await this.store.audit('deploy', projectId, 'failed', { release: id, mode, buildOn, rollback, error: failure.slice(1000) }, failure.slice(500));
        }
        finally {
            // 成功的本机构建把沙箱留给操作者决定（确认流程里问“清除还是保留”）
            const keepSandbox = Boolean(sandbox) && Boolean(release.sandboxPath) && release.sandboxDecision !== 'remove';
            if (sandbox && !keepSandbox)
                await removeSandbox(sandbox);
            session.close();
        }
        /* ------------------------------------------------------------- report */
        const duration = (Date.now() - started) / 1000;
        const scripts = generated.map(item => ({ name: item.name, path: item.path }));
        const sandboxState = release.sandboxPath
            ? { path: release.sandboxPath, decision: release.sandboxDecision || '' }
            : undefined;
        let reportPath = '';
        let permissionsPath = '';
        if (this.reports) {
            try {
                const base = { project, server, release, steps, result, duration, error: failure, mode, buildOn, facts, snapshots, scripts, sandbox: sandboxState };
                const markdown = renderReport({ ...base, permissionsPath: '' });
                reportPath = await this.reports.save(projectId, id, markdown);
                const permissions = renderPermissions({ ...base, permissionsPath: '' });
                permissionsPath = await this.reports.savePermissions(projectId, id, permissions);
                if (project.reportUpload) {
                    try {
                        const session = new SSHSession(server);
                        await session.connect();
                        try {
                            const root = project.remotePath.replace(/\/$/, '');
                            await session.execChecked(`mkdir -p ${q(posix.join(root, 'reports'))}`, { timeout: 20 });
                            await session.writeFile(posix.join(root, 'reports', `${id}.md`), markdown, 0o644);
                            await session.writeFile(posix.join(root, 'reports', `${id}-permissions.md`), permissions, 0o644);
                        }
                        finally {
                            session.close();
                        }
                    }
                    catch {
                        /* uploading the report is best effort */
                    }
                }
            }
            catch {
                /* report generation is best effort */
            }
        }
        release.reportPath = reportPath;
        release.permissionsPath = permissionsPath;
        await this.store.saveRelease({ ...release });
        track('done', {
            status: result, ok: result === 'success', message: failure || 'ok',
            data: { reportPath, permissionsPath, duration, awaitingConfirm: release.status === 'awaiting_confirm' },
        });
        return {
            success: result === 'success',
            projectId, releaseId: id, releasePath, mode, buildOn,
            previousRelease: release.previousRelease,
            status: release.status, error: failure, rollback, reportPath, permissionsPath,
            scriptsPath: release.scriptsPath || '',
            sandboxPath: release.sandboxPath || '',
            awaitingConfirm: release.status === 'awaiting_confirm',
            next: release.status === 'awaiting_confirm'
                ? `部署已就绪，等待确认：调用 harness_confirm_deploy(projectId="${projectId}", releaseId="${id}") 或在面板点击“确认部署完成”，随后会询问是否清除本机沙箱。`
                : '部署完成',
            duration, steps: steps.map(row => ({ ...row })),
        };
    }
    /**
     * 新版本上线后，把还没人确认的旧版本标记为“已被取代”，
     * 否则面板会一直堆着永远等不到点击的历史任务。
     */
    async supersedePending(projectId, releaseId) {
        const releases = await this.store.listReleases(projectId);
        const dirty = [];
        for (const row of releases) {
            if (row.id === releaseId || row.status !== 'awaiting_confirm')
                continue;
            row.status = 'active';
            row.supersededBy = releaseId;
            dirty.push(row);
        }
        for (const row of dirty)
            await this.store.saveRelease({ ...row });
    }
    /** Operator confirms the deploy finished; optionally keeps or drops the local build sandbox. */
    async confirmRelease(projectId, releaseId, sandbox = '', signal) {
        const project = this.store.getProject(projectId);
        const releases = this.store.listReleases(projectId);
        const release = releaseId ? releases.find(row => row.id === releaseId) : releases[0];
        if (!release)
            throw new DeployError('没有可确认的部署记录。', Codes.NOT_FOUND, { projectId, releaseId });
        const notes = [];
        if (sandbox === 'remove' && release.sandboxPath) {
            try {
                await removeSandbox(release.sandboxPath);
                release.sandboxDecision = 'remove';
                notes.push(`已清除本机沙箱：${release.sandboxPath}`);
                release.sandboxPath = '';
            }
            catch (error) {
                notes.push(`清除沙箱失败：${error.message}`);
            }
        }
        else if (sandbox === 'keep') {
            release.sandboxDecision = 'keep';
            notes.push(`保留本机沙箱供下次构建复用：${release.sandboxPath || '(无本地沙箱)'}`);
        }
        const wasPending = release.status === 'awaiting_confirm';
        if (wasPending) {
            release.status = 'active';
            release.confirmedAt = now();
        }
        await this.store.saveRelease({ ...release });
        await this.store.audit('confirm', projectId, 'success', { release: release.id, sandbox, wasPending });
        return {
            projectId, releaseId: release.id,
            confirmed: wasPending, confirmedAt: release.confirmedAt || '',
            status: release.status,
            sandboxPath: release.sandboxPath || '', sandboxDecision: release.sandboxDecision || 'pending',
            notes,
            question: release.sandboxPath && !release.sandboxDecision ? '是否清除本机构建沙箱？清除可释放磁盘；保留可让下次构建复用依赖缓存。' : '',
            project: project.name || project.id,
        };
    }
    /** Releases waiting for the operator to click “confirm”. */
    async pendingConfirmations() {
        const rows = [];
        for (const project of this.store.listProjects()) {
            for (const release of this.store.listReleases(project.id)) {
                if (release.status !== 'awaiting_confirm')
                    continue;
                rows.push({
                    projectId: project.id, projectName: project.name || project.id, releaseId: release.id,
                    createdAt: release.createdAt, sandboxPath: release.sandboxPath || '', reportPath: release.reportPath || '',
                });
            }
        }
        return rows.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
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
    /** Progress snapshots for the panel; falls back to an empty list when disabled. */
    async progressOf(releaseId) {
        if (!this.progress)
            return { releaseId, events: [], summary: null };
        return {
            releaseId,
            events: await this.progress.read(releaseId),
            summary: await this.progress.summarize(releaseId),
        };
    }
    async progressRecent(limit) {
        if (!this.progress)
            return { jobs: [] };
        return { jobs: await this.progress.recent(limit) };
    }
    async reportOf(projectId, releaseId) {
        if (!this.reports)
            return { projectId, releaseId, markdown: null };
        return { projectId, releaseId, markdown: await this.reports.read(projectId, releaseId) };
    }
    async permissionsOf(projectId, releaseId) {
        if (!this.reports)
            return { projectId, releaseId, markdown: null };
        return { projectId, releaseId, markdown: await this.reports.readPermissions(projectId, releaseId) };
    }
    /** Everything the panel needs to describe past deploys. */
    async history(limit = 60) {
        const projects = this.store.listProjects();
        const servers = this.store.listServers();
        const rows = [];
        for (const project of projects) {
            const server = servers.find(row => row.id === project.serverId);
            for (const release of this.store.listReleases(project.id)) {
                rows.push({
                    projectId: project.id,
                    projectName: project.name || project.id,
                    serverId: project.serverId,
                    server: server ? `${server.alias || server.id} · ${server.host}:${server.port}` : project.serverId,
                    host: server?.host || '',
                    remotePath: project.remotePath,
                    port: project.port,
                    serviceManager: project.serviceManager,
                    services: project.services,
                    buildOn: project.buildOn,
                    codeSource: project.codeSource,
                    releaseId: release.id,
                    status: release.status,
                    createdAt: release.createdAt,
                    confirmedAt: release.confirmedAt || '',
                    commit: release.commit,
                    mode: release.mode || '',
                    facts: release.facts || {},
                    reportPath: release.reportPath || '',
                    permissionsPath: release.permissionsPath || '',
                    scriptsPath: release.scriptsPath || '',
                    sandboxPath: release.sandboxPath || '',
                    sandboxDecision: release.sandboxDecision || '',
                });
            }
        }
        rows.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
        return {
            projects: projects.length,
            servers: servers.length,
            releases: rows.length,
            awaitingConfirm: rows.filter(row => row.status === 'awaiting_confirm').length,
            items: rows.slice(0, limit),
            reports: this.reports ? await this.reports.list() : [],
        };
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
                        result = await this.deploy(id, { signal });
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