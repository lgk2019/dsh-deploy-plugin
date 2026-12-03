/** Deployment reports and permission documents: Markdown written next to the store and shown in the Web panel. */
import { mkdir, open, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { mask } from "./crypto.js";
/** Read only the head of a Markdown file and pull out its H1. */
async function readHeading(path) {
    let handle;
    try {
        handle = await open(path, 'r');
        const buffer = Buffer.alloc(1024);
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
        const text = buffer.subarray(0, bytesRead).toString('utf8');
        const line = text.split('\n').find(row => /^#\s+\S/.test(row.trim()));
        return line ? line.trim().replace(/^#\s+/, '').trim() : '';
    }
    catch {
        return '';
    }
    finally {
        await handle?.close().catch(() => undefined);
    }
}
function fence(text) {
    return '```\n' + (text || '(empty)').replace(/```/g, '`\u200b``') + '\n```';
}
function table(rows) {
    const lines = ['| 项 | 值 |', '| --- | --- |'];
    for (const [key, value] of rows)
        lines.push(`| ${key} | ${String(value).replace(/\|/g, '\\|')} |`);
    return lines;
}
function envRows(project, keys) {
    return keys.filter(key => key in project.env).map(key => [key, mask(project.env[key])]);
}
/** Blank out secret env values inside a config snapshot, so the report never leaks them. */
export function redactText(text, project) {
    let out = text;
    for (const [key, value] of Object.entries(project.env)) {
        // 只脱敏"看起来是密钥"的键：把普通值（库名、目录名）也整体替换掉会把配置快照打成马赛克。
        if (!/(SUDO|PASS(WORD)?|SECRET|TOKEN|_KEY$|PRIVATE)/i.test(key))
            continue;
        const secret = String(value);
        if (secret.length < 6)
            continue;
        out = out.split(secret).join(mask(secret));
    }
    return out;
}
/** Probes to run on the server after activation; single round trip, read-only. */
export function factsCommand(project) {
    const services = (project.services || []).join(' ');
    const parts = [
        'echo "HOSTNAME $(hostname 2>/dev/null)"',
        'echo "OS $(. /etc/os-release 2>/dev/null; echo ${PRETTY_NAME:-unknown})"',
        'echo "KERNEL $(uname -r)"',
        'echo "CPU $(nproc 2>/dev/null)"',
        'echo "MEM $(free -m 2>/dev/null | awk \'/MemTotal/{t=$2}/MemAvailable/{a=$2}END{printf "%d MB total, %d MB available", t, a}\')"',
        'echo "DISK $(df -Ph / | awk \'NR==2{printf "%s used of %s (%s)", $3, $2, $5}\')"',
        'echo "LISTEN $(ss -ltnp 2>/dev/null | awk \'NR>1{print $4}\' | sort -u | tr "\\n" " ")"',
        'echo "FIREWALL $(if command -v ufw >/dev/null 2>&1; then ufw status 2>/dev/null | head -1; else echo "ufw not installed"; fi)"',
    ];
    if (services) {
        parts.push(`for s in ${services}; do echo "SERVICE $s $(systemctl is-active $s 2>/dev/null || true) $(systemctl is-enabled $s 2>/dev/null || true)"; done`);
    }
    const user = project.env.MYSQL_USER;
    const password = project.env.MYSQL_PASSWORD;
    const database = project.env.MYSQL_DATABASE;
    if (user && password && database) {
        parts.push(`echo "GRANTS $(mysql -u${user} -p'${password}' -h127.0.0.1 -N -B -e "SHOW GRANTS FOR CURRENT_USER()" 2>/dev/null | tr "\\n" ";" )"`);
    }
    parts.push('echo "ENDFACTS"');
    return parts.join('\n');
}
/** Parse the single trip output of factsCommand(). */
export function parseFacts(output) {
    const facts = { hostname: '', os: '', cpu: '', memory: '', disk: '', listening: [], services: [], firewall: '', grants: [], files: [] };
    for (const raw of output.split('\n')) {
        const line = raw.trim();
        if (!line)
            continue;
        if (line.startsWith('HOSTNAME '))
            facts.hostname = line.slice(9).trim();
        else if (line.startsWith('OS '))
            facts.os = line.slice(3).trim();
        else if (line.startsWith('KERNEL '))
            facts.os = `${facts.os} (kernel ${line.slice(7).trim()})`.trim();
        else if (line.startsWith('CPU '))
            facts.cpu = line.slice(4).trim();
        else if (line.startsWith('MEM '))
            facts.memory = line.slice(4).trim();
        else if (line.startsWith('DISK '))
            facts.disk = line.slice(5).trim();
        else if (line.startsWith('LISTEN '))
            facts.listening = line.slice(7).trim().split(/\s+/).filter(Boolean);
        else if (line.startsWith('FIREWALL '))
            facts.firewall = line.slice(9).trim();
        else if (line.startsWith('GRANTS '))
            facts.grants = line.slice(7).split(';').map(row => row.trim()).filter(Boolean);
        else if (line.startsWith('SERVICE ')) {
            const [, name, active, enabled] = line.split(/\s+/);
            if (name)
                facts.services.push({ name, active: active || 'unknown', enabled: enabled || 'unknown' });
        }
    }
    return facts;
}
/** Render one deployment as a self-contained Markdown document. */
export function renderReport(input) {
    const { project, server, release, steps, result, duration, error, mode, buildOn, facts, snapshots, scripts, permissionsPath, sandbox } = input;
    const total = steps.reduce((sum, step) => sum + Number(step.duration || 0), 0);
    const envKeys = Object.keys(project.env).sort();
    const root = project.remotePath.replace(/\/$/, '');
    const lines = [];
    lines.push(`# 部署报告 · ${project.name || project.id}`);
    lines.push('');
    lines.push(`> 生成时间：${new Date().toISOString()}`);
    lines.push(`> 结果：**${result}**　总耗时：${duration.toFixed(1)}s`);
    lines.push('');
    lines.push('## 1. 概要');
    lines.push('');
    lines.push(...table([
        ['项目', `${project.name} (${project.id})`],
        ['Release', release.id],
        ['上一版本', release.previousRelease || '(无)'],
        ['部署方式', mode === 'git' ? '远程仓库拉取 (git)' : '本机代码上传 (upload)'],
        ['构建位置', buildOn === 'local' ? '本机沙箱 (local sandbox)' : '服务器 (server)'],
        ['服务管理', `${project.serviceManager}${project.serviceName ? ` / ${project.serviceName}` : ''}`],
        ['耗时', `${duration.toFixed(1)}s（各步骤合计 ${total.toFixed(1)}s）`],
        ['确认状态', release.status === 'awaiting_confirm' ? '待人工确认（面板“确认部署完成”）' : release.confirmedAt ? `已确认 @ ${release.confirmedAt}` : '无需确认'],
    ]));
    lines.push('');
    lines.push('## 2. 服务器信息');
    lines.push('');
    const serverRows = [
        ['标识', `${server.id}${server.alias && server.alias !== server.id ? ` (${server.alias})` : ''}`],
        ['地址', `${server.host}:${server.port}`],
        ['账号', server.username],
        ['认证', 'SSH 密码（AES-256-GCM 加密存储）'],
    ];
    if (facts) {
        if (facts.hostname)
            serverRows.push(['主机名', facts.hostname]);
        if (facts.os)
            serverRows.push(['系统', facts.os]);
        if (facts.cpu)
            serverRows.push(['CPU 核数', facts.cpu]);
        if (facts.memory)
            serverRows.push(['内存', facts.memory]);
        if (facts.disk)
            serverRows.push(['磁盘', facts.disk]);
        if (facts.firewall)
            serverRows.push(['防火墙', facts.firewall]);
    }
    lines.push(...table(serverRows));
    lines.push('');
    lines.push('## 3. 部署路径');
    lines.push('');
    const pathRows = [
        ['部署根目录', root],
        ['Release 目录', release.path],
        ['current 软链', `${root}/current -> releases/${release.id}`],
        ['运行目录', project.runDir || '(release 根目录)'],
        ['脚本目录', release.scriptsPath || (project.generateScripts ? posixJoin(project.scriptDir || `${root}/scripts`) : '(未生成)')],
        ['报告（服务器）', project.reportUpload ? `${root}/reports/${release.id}.md` : '(未上传)'],
        ['权限文档（服务器）', project.reportUpload ? `${root}/reports/${release.id}-permissions.md` : '(未上传)'],
        ['报告（本机）', release.reportPath || '-'],
        ['权限文档（本机）', permissionsPath || release.permissionsPath || '-'],
    ];
    lines.push(...table(pathRows));
    lines.push('');
    lines.push('## 4. 命令脚本');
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
    if (scripts?.length) {
        lines.push('### 便捷脚本（服务器上）');
        lines.push('');
        lines.push(...table(scripts.map(item => [item.name, item.path])));
        lines.push('');
    }
    lines.push('## 5. 配置信息');
    lines.push('');
    if (snapshots?.length) {
        for (const snapshot of snapshots) {
            lines.push(`### ${snapshot.title}`);
            lines.push('');
            lines.push(`路径：\`${snapshot.path}\``);
            lines.push('');
            lines.push(fence(redactText(snapshot.text, project)));
            lines.push('');
        }
    }
    else {
        lines.push('(本次未采集配置文件快照)');
        lines.push('');
    }
    lines.push('## 6. 环境变量（值已脱敏）');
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
    lines.push('## 7. 部署完成后的状态');
    lines.push('');
    const stateRows = [
        ['健康检查', project.healthCheck.enabled ? `${project.healthCheck.type} ${project.healthCheck.type === 'http' ? `http://127.0.0.1:${project.port || 80}${project.healthCheck.path}` : project.healthCheck.command || '-'}（期望 ${project.healthCheck.expectedStatus}）` : '已禁用'],
        ['访问端口', project.port ? String(project.port) : '(未设置)'],
        ['保留版本数', String(project.keepReleases)],
    ];
    if (facts?.services.length) {
        stateRows.push(['服务单元', facts.services.map(item => `${item.name}=${item.active}${item.enabled ? `/${item.enabled}` : ''}`).join('　')]);
    }
    if (facts?.listening.length)
        stateRows.push(['监听地址', facts.listening.join('　')]);
    if (sandbox)
        stateRows.push(['本机沙箱', `${sandbox.path}（${sandbox.decision === 'keep' ? '已保留，供下次构建复用' : sandbox.decision === 'remove' ? '已清除' : '待确认'}）`]);
    else if (buildOn === 'local')
        stateRows.push(['本机沙箱', '(已清除)']);
    lines.push(...table(stateRows));
    lines.push('');
    lines.push('## 8. 步骤时间线');
    lines.push('');
    lines.push('| # | 步骤 | 结果 | 耗时(s) |');
    lines.push('| --- | --- | --- | --- |');
    steps.forEach((step, index) => {
        lines.push(`| ${index + 1} | ${step.step} | ${step.ok ? 'OK' : 'FAIL'} | ${Number(step.duration || 0).toFixed(1)} |`);
    });
    lines.push('');
    const failed = steps.filter(step => !step.ok);
    if (failed.length || error) {
        lines.push('## 9. 失败详情');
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
    if (permissionsPath || facts) {
        lines.push('## 10. 权限与系统变更');
        lines.push('');
        lines.push('本次部署在服务器上做过的系统级改动（端口、服务、数据库授权、sudo、防火墙）另见独立文档：');
        lines.push('');
        lines.push(`- 本机：\`${permissionsPath || release.permissionsPath || '(未生成)'}\``);
        if (project.reportUpload)
            lines.push(`- 服务器：\`${root}/reports/${release.id}-permissions.md\``);
        lines.push('');
    }
    lines.push('---');
    lines.push('');
    lines.push('_由 dsh-deploy-plugin 自动生成_');
    lines.push('');
    return lines.join('\n');
}
function posixJoin(path) {
    return path.replace(/\/+$/, '');
}
/** Permission / system-change document: what was opened, created or granted on the server. */
export function renderPermissions(input) {
    const { project, server, release, facts, scripts, mode, buildOn } = input;
    const root = project.remotePath.replace(/\/$/, '');
    const envKeys = Object.keys(project.env).sort();
    const lines = [];
    lines.push(`# 权限与系统变更记录 · ${project.name || project.id}`);
    lines.push('');
    lines.push(`> 生成时间：${new Date().toISOString()}　Release：${release.id}`);
    lines.push('> 用途：记录本次部署在服务器上**开放/使用了哪些权限**，便于安全审计与回收。');
    lines.push('');
    lines.push('## 1. 接入与提权');
    lines.push('');
    const sudoKeys = envKeys.filter(key => /SUDO/i.test(key));
    const secretKeys = envKeys.filter(key => /(SUDO|PASS(WORD)?|SECRET|TOKEN)/i.test(key));
    const sudoUsed = /sudo\s/.test(`${project.installCommand} ${project.postDeployCommand} ${project.startCommand} ${project.stopCommand}`) || project.useSudo;
    lines.push(...table([
        ['SSH 账号', `${server.username}@${server.host}:${server.port}`],
        ['登录方式', '密码认证（插件加密存储，部署时经 SSH 通道使用）'],
        ['是否使用 sudo', sudoUsed ? '是（安装系统包/写 /etc/、systemctl 操作）' : '否'],
        ['sudo 凭据来源', sudoKeys.length ? `项目环境变量（仅列出键名，值加密）：${sudoKeys.join(', ')}` : '(未配置，需目标机 sudo 免密)'],
        ['含密钥的环境变量', secretKeys.length ? `键名：${secretKeys.join(', ')}（值加密存储、报告内脱敏）` : '(无)'],
        ['服务运行用户', project.serviceManager === 'systemd' ? '见服务单元 User= 字段' : `${server.username}`],
    ]));
    lines.push('');
    lines.push('## 2. 网络暴露面（对外端口）');
    lines.push('');
    const listen = facts?.listening?.length ? facts.listening : ['(未采集)'];
    lines.push(...table([
        ['项目声明端口', project.port ? String(project.port) : '(未设置)'],
        ['防火墙状态', facts?.firewall || '(未采集)'],
        ['服务器监听地址', listen.join('　')],
    ]));
    lines.push('');
    lines.push('> 说明：插件不会主动修改防火墙；若端口可从外部访问，是目标机原有网络/安全组策略决定的。');
    lines.push('');
    lines.push('## 3. 服务单元（systemd / pm2）');
    lines.push('');
    if (facts?.services?.length) {
        lines.push('| 单元 | 运行状态 | 开机自启 |');
        lines.push('| --- | --- | --- |');
        for (const item of facts.services)
            lines.push(`| ${item.name} | ${item.active} | ${item.enabled} |`);
    }
    else if (project.services?.length) {
        lines.push(project.services.map(name => `- ${name}`).join('\n'));
    }
    else {
        lines.push('(本次未登记服务单元)');
    }
    lines.push('');
    lines.push('## 4. 文件与目录权限');
    lines.push('');
    const files = [
        ['部署根目录', root],
        ['Release 目录', release.path],
        ['current 软链', `${root}/current`],
        ['脚本目录', release.scriptsPath || `${root}/scripts`],
        ['报告目录', `${root}/reports`],
    ];
    if (envKeys.includes('DEPLOY_SUDO_PW'))
        files.push(['sudo 凭据文件', `${root.replace(/\/FastAPIWebAdmin$/, '')}/.deploy-sudo（若命令自行创建，权限 600）`]);
    lines.push(...table(files));
    lines.push('');
    lines.push('## 5. 数据库与缓存授权');
    lines.push('');
    const dbKeys = envKeys.filter(key => /^(MYSQL|DB|DATABASE|POSTGRES)/i.test(key));
    const cacheKeys = envKeys.filter(key => /REDIS/i.test(key));
    if (dbKeys.length || facts?.grants?.length) {
        lines.push(...table([
            ['相关环境变量', dbKeys.join(', ') || '(无)'],
            ['库名', project.env.MYSQL_DATABASE || project.env.DATABASE_NAME || '(未声明)'],
            ['应用账号', project.env.MYSQL_USER || project.env.DATABASE_USER || '(未声明)'],
        ]));
        if (facts?.grants?.length) {
            lines.push('');
            lines.push('应用账号的实际授权（`SHOW GRANTS FOR CURRENT_USER()`）：');
            lines.push('');
            lines.push(fence(facts.grants.join('\n')));
        }
    }
    else {
        lines.push('(未声明数据库环境变量)');
    }
    lines.push('');
    if (cacheKeys.length) {
        lines.push(...table([['缓存相关环境变量', cacheKeys.join(', ')]]));
        lines.push('');
    }
    lines.push('## 6. 安装过的系统软件包');
    lines.push('');
    const packages = Array.from(new Set((project.installCommand.match(/\b(mysql-server|redis-server|nginx|python3\.\d+|nodejs|npm|docker\.io|docker-ce|postgresql|supervisor|build-essential|git)\b/g) || [])));
    lines.push(packages.length ? packages.map(name => `- ${name}`).join('\n') : '(安装命令未包含可识别的系统包；依赖可能装在虚拟环境或项目目录内)');
    lines.push('');
    lines.push('## 7. 部署生成的脚本（可用于启停/排查）');
    lines.push('');
    if (scripts?.length) {
        lines.push('| 脚本 | 路径 |');
        lines.push('| --- | --- |');
        for (const item of scripts)
            lines.push(`| ${item.name} | ${item.path} |`);
    }
    else {
        lines.push('(未生成)');
    }
    lines.push('');
    lines.push('## 8. 可回收项（不再需要时如何关闭）');
    lines.push('');
    lines.push(`1. 停止服务：\`${release.scriptsPath ? `${release.scriptsPath}/stop.sh` : `${root}/scripts/stop.sh`}\``);
    lines.push(`2. 关闭开机自启：\`systemctl disable ${(project.services || []).join(' ') || '<unit>'}\``);
    lines.push(`3. 回收数据库授权：\`DROP USER IF EXISTS '${project.env.MYSQL_USER || '<user>'}'@'localhost';\`（并备份库）`);
    lines.push(`4. 删除部署目录：\`${root}\`（先确认 current 指向之外的 release 已不再需要）`);
    lines.push('');
    lines.push('---');
    lines.push('');
    lines.push('_由 dsh-deploy-plugin 自动生成_');
    lines.push('');
    lines.push(`<!-- mode=${mode} buildOn=${buildOn} -->`);
    lines.push('');
    return lines.join('\n');
}
/** `<dataDir>/reports/<projectId>/<releaseId>.md` and `...-permissions.md` */
export class ReportStore {
    dir;
    constructor(dataDir) {
        this.dir = join(dataDir, 'reports');
    }
    async init() {
        await mkdir(this.dir, { recursive: true });
    }
    safe(value) {
        return value.replace(/[^A-Za-z0-9_.-]/g, '_');
    }
    file(projectId, releaseId, kind = 'report') {
        const name = kind === 'permissions' ? `${this.safe(releaseId)}-permissions.md` : `${this.safe(releaseId)}.md`;
        return join(this.dir, this.safe(projectId), name);
    }
    async save(projectId, releaseId, markdown) {
        const path = this.file(projectId, releaseId);
        await mkdir(join(this.dir, this.safe(projectId)), { recursive: true });
        await writeFile(path, markdown, 'utf8');
        return path;
    }
    async savePermissions(projectId, releaseId, markdown) {
        const path = this.file(projectId, releaseId, 'permissions');
        await mkdir(join(this.dir, this.safe(projectId)), { recursive: true });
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
    async readPermissions(projectId, releaseId) {
        try {
            return await readFile(this.file(projectId, releaseId, 'permissions'), 'utf8');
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
            if (projectId && project !== this.safe(projectId))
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
                    const kind = /-permissions\.md$/.test(file) ? 'permissions' : 'report';
                    const title = await readHeading(path);
                    rows.push({
                        projectId: project,
                        releaseId: file.replace(/-permissions\.md$|\.md$/, ''),
                        title: title || (kind === 'permissions' ? '权限与系统变更记录' : '部署报告'),
                        kind,
                        path,
                        size: info.size,
                        updatedAt: info.mtime.toISOString(),
                    });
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