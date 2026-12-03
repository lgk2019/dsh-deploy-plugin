/** Deployment reports: Markdown written next to the store and shown in the Web panel. */
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { mask } from "./crypto.js";
function fence(text) {
    return '```\n' + (text || '(empty)').replace(/```/g, '`\u200b``') + '\n```';
}
/** Render one deployment as a self-contained Markdown document. */
export function renderReport(input) {
    const { project, server, release, steps, result, duration, error, mode, buildOn } = input;
    const envKeys = Object.keys(project.env).sort();
    const total = steps.reduce((sum, step) => sum + Number(step.duration || 0), 0);
    const lines = [];
    lines.push(`# 部署报告 · ${project.name || project.id}`);
    lines.push('');
    lines.push(`> 生成时间：${new Date().toISOString()}`);
    lines.push(`> 结果：**${result}**　总耗时：${duration.toFixed(1)}s`);
    lines.push('');
    lines.push('## 1. 概要');
    lines.push('');
    lines.push('| 项 | 值 |');
    lines.push('| --- | --- |');
    lines.push(`| 项目 | ${project.name} (${project.id}) |`);
    lines.push(`| Release | ${release.id} |`);
    lines.push(`| 上一版本 | ${release.previousRelease || '(无)'} |`);
    lines.push(`| 部署方式 | ${mode === 'git' ? '远程仓库拉取 (git)' : '本机代码上传 (local)'} |`);
    lines.push(`| 构建位置 | ${buildOn === 'local' ? '本机沙箱 (local sandbox)' : '服务器 (server)'} |`);
    lines.push(`| 耗时 | ${duration.toFixed(1)}s（各步骤合计 ${total.toFixed(1)}s） |`);
    lines.push('');
    lines.push('## 2. 服务器');
    lines.push('');
    lines.push('| 项 | 值 |');
    lines.push('| --- | --- |');
    lines.push(`| 标识 | ${server.id}${server.alias && server.alias !== server.id ? ` (${server.alias})` : ''} |`);
    lines.push(`| 地址 | ${server.host}:${server.port} |`);
    lines.push(`| 账号 | ${server.username} |`);
    lines.push(`| 认证 | SSH 密码（AES-256-GCM 加密存储） |`);
    lines.push('');
    lines.push('## 3. 路径与运行');
    lines.push('');
    lines.push('| 项 | 值 |');
    lines.push('| --- | --- |');
    lines.push(`| 部署根目录 | ${project.remotePath} |`);
    lines.push(`| Release 目录 | ${release.path} |`);
    lines.push(`| current 软链 | ${project.remotePath.replace(/\/$/, '')}/current -> releases/${release.id} |`);
    lines.push(`| 运行目录 | ${project.runDir || '(release 根目录)'} |`);
    lines.push(`| 服务管理 | ${project.serviceManager}${project.serviceName ? ` / ${project.serviceName}` : ''}${project.useSudo ? '（sudo -n）' : ''} |`);
    lines.push(`| 端口 | ${project.port || '(未设置)'} |`);
    lines.push(`| 健康检查 | ${project.healthCheck.enabled ? `${project.healthCheck.type} ${project.healthCheck.type === 'http' ? `http://127.0.0.1:${project.port || 80}${project.healthCheck.path}` : project.healthCheck.command || '-'}（期望 ${project.healthCheck.expectedStatus}）` : '已禁用'} |`);
    lines.push(`| 保留版本数 | ${project.keepReleases} |`);
    lines.push('');
    lines.push('## 4. 命令');
    lines.push('');
    const commands = [
        ['安装', project.installCommand],
        ['构建', project.buildCommand],
        ['启动', project.startCommand],
        ['停止', project.stopCommand],
        ['重启', project.restartCommand],
        ['前置', project.preDeployCommand],
        ['后置', project.postDeployCommand],
    ];
    for (const [label, command] of commands) {
        if (!command)
            continue;
        lines.push(`### ${label}`);
        lines.push('');
        lines.push(fence(command));
        lines.push('');
    }
    lines.push('## 5. 环境变量（值已脱敏）');
    lines.push('');
    if (!envKeys.length) {
        lines.push('(未配置)');
    }
    else {
        lines.push('| 变量 | 值 |');
        lines.push('| --- | --- |');
        for (const key of envKeys)
            lines.push(`| ${key} | ${mask(project.env[key])} |`);
    }
    lines.push('');
    lines.push('## 6. 步骤时间线');
    lines.push('');
    lines.push('| # | 步骤 | 结果 | 耗时(s) |');
    lines.push('| --- | --- | --- | --- |');
    steps.forEach((step, index) => {
        lines.push(`| ${index + 1} | ${step.step} | ${step.ok ? 'OK' : 'FAIL'} | ${Number(step.duration || 0).toFixed(1)} |`);
    });
    lines.push('');
    const failed = steps.filter(step => !step.ok);
    if (failed.length || error) {
        lines.push('## 7. 失败详情');
        lines.push('');
        if (error)
            lines.push(fence(error));
        for (const step of failed) {
            lines.push(`### ${step.step}`);
            lines.push('');
            lines.push(fence(step.error || step.output));
        }
        lines.push('');
    }
    lines.push('---');
    lines.push('');
    lines.push('_由 dsh-deploy-plugin 自动生成_');
    lines.push('');
    return lines.join('\n');
}
/** `<dataDir>/reports/<projectId>/<releaseId>.md` */
export class ReportStore {
    dir;
    constructor(dataDir) {
        this.dir = join(dataDir, 'reports');
    }
    async init() {
        await mkdir(this.dir, { recursive: true });
    }
    file(projectId, releaseId) {
        const safeProject = projectId.replace(/[^A-Za-z0-9_.-]/g, '_');
        const safeRelease = releaseId.replace(/[^A-Za-z0-9_.-]/g, '_');
        return join(this.dir, safeProject, `${safeRelease}.md`);
    }
    async save(projectId, releaseId, markdown) {
        const path = this.file(projectId, releaseId);
        await mkdir(join(this.dir, projectId.replace(/[^A-Za-z0-9_.-]/g, '_')), { recursive: true });
        await writeFile(path, markdown, 'utf8');
        return path;
    }
    async read(projectId, releaseId) {
        try {
            return await readFile(this.file(projectId, releaseId), 'utf8');
        }
        catch {
            return null;
        }
    }
    async list(projectId = '') {
        let projects = [];
        try {
            projects = await readdir(this.dir);
        }
        catch {
            return [];
        }
        const rows = [];
        for (const project of projects) {
            if (projectId && project !== projectId.replace(/[^A-Za-z0-9_.-]/g, '_'))
                continue;
            let files = [];
            try {
                files = await readdir(join(this.dir, project));
            }
            catch {
                continue;
            }
            for (const file of files) {
                if (!file.endsWith('.md'))
                    continue;
                const path = join(this.dir, project, file);
                try {
                    const info = await stat(path);
                    rows.push({ projectId: project, releaseId: file.slice(0, -3), path, size: info.size, updatedAt: info.mtime.toISOString() });
                }
                catch {
                    /* raced */
                }
            }
        }
        return rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    }
}
//# sourceMappingURL=report.js.map