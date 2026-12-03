/**
 * Loopback HTTP dashboard: deployment progress, release history and reports.
 *
 * Binds 127.0.0.1 by default. It serves a self-contained page (no CDN, no build
 * step) plus a small JSON API that the DSH client panel reuses.
 */
import { createServer } from 'node:http';
import { URL } from 'node:url';
function json(res, status, body) {
    const text = JSON.stringify(body);
    res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'access-control-allow-origin': '*',
        'cache-control': 'no-store',
    });
    res.end(text);
}
function text(res, status, body, type = 'text/plain; charset=utf-8') {
    res.writeHead(status, { 'content-type': type, 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
    res.end(body);
}
export class Dashboard {
    deps;
    options;
    server = null;
    info;
    constructor(deps, options) {
        this.deps = deps;
        this.options = options;
        this.info = { enabled: options.enabled, started: false, url: '', port: options.port, error: '' };
    }
    current() {
        return { ...this.info };
    }
    async start() {
        if (!this.options.enabled)
            return this.current();
        if (this.server)
            return this.current();
        const server = createServer((req, res) => {
            this.handle(req, res).catch(error => {
                json(res, 500, { error: error.message });
            });
        });
        this.server = server;
        const base = Math.max(1, Math.min(65535, this.options.port || 7317));
        let lastError = '';
        for (let offset = 0; offset < 12; offset += 1) {
            const port = base + offset;
            if (port > 65535)
                break;
            try {
                await new Promise((resolve, reject) => {
                    server.once('error', reject);
                    server.listen(port, this.options.bind || '127.0.0.1', () => {
                        server.removeListener('error', reject);
                        resolve();
                    });
                });
                const address = server.address();
                const actual = address?.port ?? port;
                this.info = { enabled: true, started: true, url: `http://127.0.0.1:${actual}`, port: actual, error: '' };
                server.on('error', () => undefined);
                return this.current();
            }
            catch (error) {
                lastError = error.message;
            }
        }
        this.server = null;
        this.info = { ...this.info, started: false, url: '', error: lastError || 'no free port' };
        return this.current();
    }
    async stop() {
        const server = this.server;
        this.server = null;
        this.info = { ...this.info, started: false, url: '' };
        if (!server)
            return;
        await new Promise(resolve => server.close(() => resolve()));
    }
    async state() {
        const servers = this.deps.store.listServers().map(server => ({
            id: server.id, host: server.host, port: server.port, username: server.username,
            alias: server.alias, timeout: server.timeout,
        }));
        const projects = this.deps.store.listProjects().map(project => {
            const releases = this.deps.store.listReleases(project.id);
            const active = releases.find(row => row.status === 'active');
            return {
                id: project.id, name: project.name, serverId: project.serverId,
                codeSource: project.codeSource, hasLocalPath: Boolean(project.localPath),
                hasRepo: Boolean(project.repoUrl), buildOn: project.buildOn,
                remotePath: project.remotePath, runDir: project.runDir, port: project.port,
                serviceManager: project.serviceManager, serviceName: project.serviceName,
                envKeys: Object.keys(project.env), enabled: project.enabled,
                healthCheck: {
                    enabled: project.healthCheck.enabled, type: project.healthCheck.type,
                    path: project.healthCheck.path, expectedStatus: project.healthCheck.expectedStatus,
                },
                updatedAt: project.updatedAt,
                activeRelease: active ? { id: active.id, createdAt: active.createdAt, mode: active.mode ?? '', buildOn: active.buildOn ?? '' } : null,
                releaseCount: releases.length,
            };
        });
        const jobs = await this.deps.progress.recent(25);
        const reports = await this.deps.reports.list();
        return {
            generatedAt: new Date().toISOString(),
            dashboard: this.current(),
            plugin: this.deps.status(),
            servers, projects, jobs,
            reports: reports.slice(0, 40),
            counts: { servers: servers.length, projects: projects.length, jobs: jobs.length, reports: reports.length },
        };
    }
    async handle(req, res) {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        const path = url.pathname;
        if (req.method === 'OPTIONS') {
            res.writeHead(204, {
                'access-control-allow-origin': '*',
                'access-control-allow-methods': 'GET,OPTIONS',
                'access-control-allow-headers': 'content-type',
            });
            res.end();
            return;
        }
        if (path === '/' || path === '/index.html') {
            text(res, 200, page(), 'text/html; charset=utf-8');
            return;
        }
        if (path === '/api/health') {
            json(res, 200, { ok: true, ts: new Date().toISOString() });
            return;
        }
        if (path === '/api/state') {
            json(res, 200, await this.state());
            return;
        }
        if (path === '/api/jobs') {
            json(res, 200, { jobs: await this.deps.progress.recent(Number(url.searchParams.get('limit') ?? 25)) });
            return;
        }
        if (path.startsWith('/api/jobs/')) {
            const releaseId = decodeURIComponent(path.slice('/api/jobs/'.length));
            const events = await this.deps.progress.read(releaseId);
            if (events.length === 0) {
                json(res, 404, { error: 'release not found', releaseId });
                return;
            }
            json(res, 200, { releaseId, events, summary: await this.deps.progress.summarize(releaseId) });
            return;
        }
        if (path === '/api/reports') {
            json(res, 200, { reports: await this.deps.reports.list(String(url.searchParams.get('projectId') ?? '')) });
            return;
        }
        if (path.startsWith('/api/reports/')) {
            const rest = path.slice('/api/reports/'.length).split('/');
            if (rest.length < 2) {
                json(res, 400, { error: 'expected /api/reports/<projectId>/<releaseId>' });
                return;
            }
            const markdown = await this.deps.reports.read(decodeURIComponent(rest[0]), decodeURIComponent(rest[1]));
            if (markdown === null) {
                json(res, 404, { error: 'report not found' });
                return;
            }
            if (url.searchParams.get('format') === 'md') {
                text(res, 200, markdown, 'text/markdown; charset=utf-8');
                return;
            }
            json(res, 200, { projectId: rest[0], releaseId: rest[1], markdown });
            return;
        }
        json(res, 404, { error: `unknown route ${path}` });
    }
}
/** The dashboard page: no external assets, so it works offline. */
function page() {
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>部署面板 · dsh-deploy-plugin</title>
<style>
  :root {
    --bg: #0f1115; --panel: #171a21; --panel2: #1d212a; --line: #2a2f3a;
    --fg: #e6e8ee; --dim: #98a0b0; --accent: #4c8dff; --ok: #35c46a; --warn: #f0b32a; --bad: #ef5a5a;
    --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--fg);
    font: 14px/1.55 -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif; }
  header { display: flex; align-items: center; gap: 12px; padding: 12px 18px;
    border-bottom: 1px solid var(--line); background: var(--panel); position: sticky; top: 0; z-index: 5; }
  header h1 { font-size: 15px; margin: 0; font-weight: 600; }
  .badge { font-size: 12px; padding: 1px 7px; border-radius: 999px; border: 1px solid var(--line); color: var(--dim); }
  .spacer { flex: 1; }
  button { background: var(--panel2); color: var(--fg); border: 1px solid var(--line);
    border-radius: 6px; padding: 4px 10px; font-size: 12px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  main { padding: 16px 18px 60px; max-width: 1500px; margin: 0 auto; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin-bottom: 16px; }
  .card { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; }
  .card .k { color: var(--dim); font-size: 12px; }
  .card .v { font-size: 22px; font-weight: 600; font-variant-numeric: tabular-nums; }
  .tabs { display: flex; gap: 6px; margin-bottom: 12px; }
  .tab { padding: 5px 12px; border-radius: 6px; cursor: pointer; color: var(--dim); border: 1px solid transparent; }
  .tab.on { color: var(--fg); background: var(--panel); border-color: var(--line); }
  .cols { display: grid; grid-template-columns: minmax(280px, 400px) 1fr; gap: 14px; align-items: start; }
  .panel { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; overflow: hidden; }
  .panel h2 { font-size: 13px; margin: 0; padding: 9px 12px; border-bottom: 1px solid var(--line); color: var(--dim); font-weight: 600; }
  ul.list { list-style: none; margin: 0; padding: 0; max-height: 62vh; overflow: auto; }
  ul.list li { padding: 9px 12px; border-bottom: 1px solid var(--line); cursor: pointer; }
  ul.list li:hover { background: var(--panel2); }
  ul.list li.on { background: #1b2a44; }
  .row { display: flex; align-items: center; gap: 8px; }
  .mono { font-family: var(--mono); font-size: 12px; }
  .dim { color: var(--dim); }
  .s-ok { color: var(--ok); } .s-bad { color: var(--bad); } .s-warn { color: var(--warn); }
  .steps { padding: 10px 12px; }
  .step { display: flex; align-items: center; gap: 10px; padding: 5px 0; border-bottom: 1px dashed #23283322; }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--dim); flex: none; }
  .dot.ok { background: var(--ok); } .dot.bad { background: var(--bad); } .dot.run { background: var(--accent); }
  pre { margin: 0; padding: 10px 12px; background: #0b0d11; color: #cfd6e4; font-family: var(--mono);
    font-size: 12px; line-height: 1.5; max-height: 40vh; overflow: auto; white-space: pre-wrap; word-break: break-all; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align: left; padding: 6px 10px; border-bottom: 1px solid var(--line); vertical-align: top; }
  th { color: var(--dim); font-weight: 500; }
  .empty { padding: 22px 12px; color: var(--dim); text-align: center; }
  a { color: var(--accent); text-decoration: none; }
  .md { padding: 12px 16px; max-height: 66vh; overflow: auto; }
  .md h1 { font-size: 19px; margin: .2em 0 .5em; } .md h2 { font-size: 15px; margin: 1.1em 0 .4em; padding: 0; border: 0; color: var(--fg); }
  .md h3 { font-size: 13px; margin: .9em 0 .3em; color: var(--dim); }
  .md p, .md li { margin: .35em 0; }
  .md code { background: #0b0d11; padding: 1px 4px; border-radius: 4px; font-family: var(--mono); font-size: 12px; }
  .md pre code { padding: 0; }
  .md blockquote { margin: .5em 0; padding: 4px 10px; border-left: 3px solid var(--line); color: var(--dim); }
  .md hr { border: 0; border-top: 1px solid var(--line); margin: 1.1em 0; }
  .md table { margin: .5em 0; }
</style>
</head>
<body>
<header>
  <h1>部署面板</h1>
  <span class="badge" id="badge">connecting…</span>
  <span class="spacer"></span>
  <button id="refresh">刷新</button>
</header>
<main>
  <div class="cards" id="cards"></div>
  <div class="tabs" id="tabs">
    <div class="tab on" data-tab="jobs">任务</div>
    <div class="tab" data-tab="projects">项目</div>
    <div class="tab" data-tab="reports">部署报告</div>
  </div>
  <div id="view"></div>
</main>
<script>
var state = { tab: 'jobs', jobId: '', reportKey: '' };

function el(tag, cls, text) {
  var node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function statusClass(status) {
  if (status === 'success' || status === 'active') return 's-ok';
  if (status === 'failed' || status === 'rolled_back') return 's-bad';
  if (status === 'running' || status === 'building') return 's-warn';
  return 'dim';
}

function statusText(status) {
  return ({ success: '成功', active: '运行中', failed: '失败', rolled_back: '已回滚', running: '进行中', building: '构建中' })[status] || status || '-';
}

function fmtTime(iso) {
  if (!iso) return '-';
  var d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

function fetchJson(path, done) {
  var request = new XMLHttpRequest();
  request.open('GET', path, true);
  request.onreadystatechange = function () {
    if (request.readyState !== 4) return;
    if (request.status >= 200 && request.status < 300) {
      try { done(null, JSON.parse(request.responseText)); } catch (error) { done(error); }
    } else {
      done(new Error('HTTP ' + request.status));
    }
  };
  request.send();
}

function renderCards(data) {
  var host = document.getElementById('cards');
  host.textContent = '';
  var running = (data.jobs || []).filter(function (job) { return job.status === 'running'; }).length;
  var items = [
    ['服务器', data.counts.servers],
    ['项目', data.counts.projects],
    ['进行中任务', running],
    ['历史任务', data.counts.jobs],
    ['部署报告', data.counts.reports],
  ];
  items.forEach(function (item) {
    var card = el('div', 'card');
    card.appendChild(el('div', 'k', item[0]));
    card.appendChild(el('div', 'v', item[1]));
    host.appendChild(card);
  });
}

function renderJobs(data) {
  var cols = el('div', 'cols');
  var left = el('div', 'panel');
  left.appendChild(el('h2', null, '任务列表（最近 ' + (data.jobs || []).length + ' 次）'));
  var list = el('ul', 'list');
  if (!(data.jobs || []).length) {
    left.appendChild(el('div', 'empty', '还没有部署记录，先在 DSH 会话里执行一次部署。'));
  } else {
    data.jobs.forEach(function (job) {
      var li = el('li', state.jobId === job.releaseId ? 'on' : '');
      var row = el('div', 'row');
      row.appendChild(el('span', statusClass(job.status), statusText(job.status)));
      row.appendChild(el('span', 'mono dim', job.releaseId));
      li.appendChild(row);
      var sub = el('div', 'dim', (job.projectId || '-') + (job.currentStep ? ' · ' + job.currentStep : '') + ' · ' + fmtTime(job.updatedAt));
      sub.style.fontSize = '12px';
      li.appendChild(sub);
      li.onclick = function () { state.jobId = job.releaseId; state.tab = 'jobs'; render(); };
      list.appendChild(li);
    });
    left.appendChild(list);
  }
  cols.appendChild(left);

  var right = el('div', 'panel');
  if (!state.jobId) {
    right.appendChild(el('h2', null, '任务详情'));
    right.appendChild(el('div', 'empty', '选择左侧一个任务查看步骤与日志'));
    cols.appendChild(right);
    return cols;
  }
  right.appendChild(el('h2', null, '任务详情 · ' + state.jobId));
  fetchJson('/api/jobs/' + encodeURIComponent(state.jobId), function (error, detail) {
    if (error) { right.appendChild(el('div', 'empty', '读取任务失败：' + error.message)); return; }
    var summary = detail.summary || null;
    var steps = el('div', 'steps');
    if (!detail.events.length) steps.appendChild(el('div', 'empty', '该任务暂无进度记录'));
    detail.events.forEach(function (event) {
      if (event.type !== 'step') return;
      var line = el('div', 'step');
      line.appendChild(el('span', 'dot ' + (event.ok ? 'ok' : 'bad')));
      line.appendChild(el('span', null, event.step));
      line.appendChild(el('span', 'spacer'));
      line.appendChild(el('span', 'dim mono', Number(event.duration || 0).toFixed(1) + 's'));
      steps.appendChild(line);
    });
    if (summary && summary.status === 'running' && summary.currentStep) {
      var live = el('div', 'step');
      live.appendChild(el('span', 'dot run'));
      live.appendChild(el('span', null, summary.currentStep + ' …'));
      steps.appendChild(live);
    }
    right.appendChild(steps);
    var logs = el('pre');
    logs.textContent = detail.events.filter(function (event) { return event.type === 'log'; })
      .map(function (event) { return event.message; }).join('').slice(-20000) || '(暂无日志输出)';
    right.appendChild(logs);
    if (summary && summary.projectId) {
      var actions = el('div');
      actions.style.cssText = 'padding:10px 12px;border-top:1px solid var(--line)';
      var link = el('a', null, '查看本次部署报告 →');
      link.href = '#';
      link.onclick = function () { state.tab = 'reports'; state.reportKey = summary.projectId + '/' + state.jobId; render(); return false; };
      actions.appendChild(link);
      right.appendChild(actions);
    }
  });
  cols.appendChild(right);
  return cols;
}

function renderProjects(data) {
  var panel = el('div', 'panel');
  panel.appendChild(el('h2', null, '项目配置'));
  if (!(data.projects || []).length) {
    panel.appendChild(el('div', 'empty', '还没有部署项目'));
    return panel;
  }
  var table = el('table');
  var head = el('tr');
  ['项目', '服务器', '部署方式', '构建位置', '远端路径', '端口', '当前版本', '环境变量'].forEach(function (label) {
    head.appendChild(el('th', null, label));
  });
  table.appendChild(head);
  var serverName = {};
  (data.servers || []).forEach(function (server) { serverName[server.id] = (server.alias || server.id) + ' ' + server.host; });
  data.projects.forEach(function (project) {
    var tr = el('tr');
    var name = el('td');
    name.appendChild(el('div', null, project.name));
    name.appendChild(el('div', 'dim mono', project.id));
    tr.appendChild(name);
    tr.appendChild(el('td', 'mono', serverName[project.serverId] || project.serverId));
    tr.appendChild(el('td', null, project.hasRepo ? (project.hasLocalPath ? '本机上传 / Git' : 'Git 拉取') : '本机上传'));
    tr.appendChild(el('td', null, project.buildOn === 'local' ? '本机沙箱' : '服务器'));
    tr.appendChild(el('td', 'mono', project.remotePath));
    tr.appendChild(el('td', 'mono', project.port || '-'));
    tr.appendChild(el('td', 'mono', project.activeRelease ? project.activeRelease.id : '-'));
    tr.appendChild(el('td', 'mono dim', project.envKeys.join(', ') || '-'));
    table.appendChild(tr);
  });
  panel.appendChild(table);
  return panel;
}

function mdToHtml(source) {
  var lines = String(source || '').split(/\\r?\\n/);
  var out = [];
  var inCode = false;
  var inList = false;
  var tableRows = [];

  function inline(text) {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/\\*\\*(.+?)\\*\\*/g, '<strong>$1</strong>')
      .replace(/\`([^\`]+)\`/g, '<code>$1</code>');
  }
  function flushTable() {
    if (!tableRows.length) return;
    var html = '<table>';
    tableRows.forEach(function (row, index) {
      var cells = row.replace(/^\\||\\|$/g, '').split('|');
      if (index === 1) return;
      html += '<tr>';
      cells.forEach(function (cell) {
        html += (index === 0 ? '<th>' : '<td>') + inline(cell.trim()) + (index === 0 ? '</th>' : '</td>');
      });
      html += '</tr>';
    });
    html += '</table>';
    out.push(html);
    tableRows = [];
  }
  for (var i = 0; i < lines.length; i += 1) {
    var line = lines[i];
    if (/^\`\`\`/.test(line)) {
      flushTable();
      if (inList) { out.push('</ul>'); inList = false; }
      if (inCode) { out.push('</code></pre>'); inCode = false; } else { out.push('<pre><code>'); inCode = true; }
      continue;
    }
    if (inCode) { out.push(line.replace(/&/g, '&amp;').replace(/</g, '&lt;')); continue; }
    if (/^\\|/.test(line)) { tableRows.push(line); continue; }
    flushTable();
    var heading = /^(#{1,6})\\s+(.*)$/.exec(line);
    if (heading) {
      if (inList) { out.push('</ul>'); inList = false; }
      out.push('<h' + heading[1].length + '>' + inline(heading[2]) + '</h' + heading[1].length + '>');
      continue;
    }
    if (/^---+$/.test(line.trim())) { out.push('<hr />'); continue; }
    if (/^>\\s?/.test(line)) { out.push('<blockquote>' + inline(line.replace(/^>\\s?/, '')) + '</blockquote>'); continue; }
    if (/^\\s*[-*]\\s+/.test(line)) {
      if (!inList) { out.push('<ul>'); inList = true; }
      out.push('<li>' + inline(line.replace(/^\\s*[-*]\\s+/, '')) + '</li>');
      continue;
    }
    if (inList) { out.push('</ul>'); inList = false; }
    if (!line.trim()) continue;
    out.push('<p>' + inline(line) + '</p>');
  }
  flushTable();
  if (inList) out.push('</ul>');
  if (inCode) out.push('</code></pre>');
  return out.join('\\n');
}

function renderReports(data) {
  var cols = el('div', 'cols');
  var left = el('div', 'panel');
  left.appendChild(el('h2', null, '部署报告（' + (data.reports || []).length + '）'));
  var list = el('ul', 'list');
  if (!(data.reports || []).length) {
    left.appendChild(el('div', 'empty', '部署成功后会自动生成报告'));
  } else {
    data.reports.forEach(function (report) {
      var key = report.projectId + '/' + report.releaseId;
      var li = el('li', state.reportKey === key ? 'on' : '');
      li.appendChild(el('div', 'mono', report.releaseId));
      var sub = el('div', 'dim', report.projectId + ' · ' + fmtTime(report.updatedAt));
      sub.style.fontSize = '12px';
      li.appendChild(sub);
      li.onclick = function () { state.reportKey = key; render(); };
      list.appendChild(li);
    });
    left.appendChild(list);
  }
  cols.appendChild(left);

  var right = el('div', 'panel');
  right.appendChild(el('h2', null, state.reportKey ? '报告 · ' + state.reportKey : '报告内容'));
  if (!state.reportKey) {
    right.appendChild(el('div', 'empty', '选择左侧一份报告查看'));
    cols.appendChild(right);
    return cols;
  }
  fetchJson('/api/reports/' + state.reportKey.split('/').map(encodeURIComponent).join('/'), function (error, detail) {
    if (error) { right.appendChild(el('div', 'empty', '读取报告失败：' + error.message)); return; }
    var body = el('div', 'md');
    body.innerHTML = mdToHtml(detail.markdown);
    right.appendChild(body);
  });
  cols.appendChild(right);
  return cols;
}

function render() {
  fetchJson('/api/state', function (error, data) {
    var badge = document.getElementById('badge');
    if (error) {
      badge.textContent = '连接失败：' + error.message;
      badge.className = 'badge s-bad';
      return;
    }
    badge.textContent = '已连接 · ' + fmtTime(data.generatedAt);
    badge.className = 'badge s-ok';
    renderCards(data);
    var view = document.getElementById('view');
    view.textContent = '';
    if (state.tab === 'projects') view.appendChild(renderProjects(data));
    else if (state.tab === 'reports') view.appendChild(renderReports(data));
    else view.appendChild(renderJobs(data));
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (tab) {
      tab.className = 'tab' + (tab.getAttribute('data-tab') === state.tab ? ' on' : '');
    });
  });
}

Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (tab) {
  tab.onclick = function () { state.tab = tab.getAttribute('data-tab'); render(); };
});
document.getElementById('refresh').onclick = render;
render();
setInterval(render, 2000);
</script>
</body>
</html>`;
}
//# sourceMappingURL=server.js.map