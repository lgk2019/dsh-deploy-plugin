/**
 * Loopback HTTP panel: deployment history, live progress, reports, permission documents.
 * Deliberately dependency-free (node:http only) so it works inside the DSH plugin runtime.
 */

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { Server } from 'node:http'
import type { DeployEngine } from './engine.ts'
import type { ProgressLedger } from './progress.ts'
import type { ReportStore } from './report.ts'
import type { ConfigStore } from './store.ts'

export interface DashboardDeps {
  store: ConfigStore
  progress: ProgressLedger
  reports: ReportStore
  engine: DeployEngine
  status: () => Record<string, unknown>
}

export interface DashboardOptions {
  enabled: boolean
  bind: string
  port: number
}

export interface DashboardInfo {
  enabled: boolean
  started: boolean
  url: string
  port: number
  error: string
  bind: string
}

const PAGE = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>部署面板 · dsh-deploy-plugin</title>
<style>
  :root{
    --bg:#0b0e14; --bg2:#11151d; --bg3:#161b25; --line:#232a36; --line2:#2d3644;
    --fg:#e6e9ef; --fg2:#a8b2c1; --fg3:#6d7787; --acc:#4c8dff; --acc2:#2f6bd8;
    --ok:#3ecf8e; --warn:#f5b93b; --err:#f0625d; --info:#8ab4ff;
    --mono:ui-monospace,SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace;
  }
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue","PingFang SC","Microsoft YaHei",sans-serif}
  a{color:var(--acc);text-decoration:none}
  a:hover{text-decoration:underline}
  header{position:sticky;top:0;z-index:20;display:flex;align-items:center;gap:14px;padding:14px 22px;background:rgba(11,14,20,.92);backdrop-filter:blur(8px);border-bottom:1px solid var(--line)}
  h1{font-size:15px;margin:0;font-weight:600;letter-spacing:.2px}
  .dot{width:8px;height:8px;border-radius:50%;background:var(--ok);box-shadow:0 0 0 3px rgba(62,207,142,.15)}
  .muted{color:var(--fg3);font-size:12px}
  .spacer{flex:1}
  button{font:inherit;color:var(--fg);background:var(--bg3);border:1px solid var(--line2);border-radius:7px;padding:6px 12px;cursor:pointer;transition:.15s}
  button:hover{border-color:var(--acc);color:#fff}
  button.primary{background:var(--acc2);border-color:var(--acc2)}
  button.primary:hover{background:var(--acc)}
  button.ghost{background:transparent}
  button.sm{padding:3px 9px;font-size:12px}
  main{padding:20px 22px 60px;max-width:1560px;margin:0 auto}
  .kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:18px}
  .kpi{background:var(--bg2);border:1px solid var(--line);border-radius:11px;padding:13px 15px}
  .kpi .k{font-size:12px;color:var(--fg3);margin-bottom:6px}
  .kpi .v{font-size:23px;font-weight:650;font-variant-numeric:tabular-nums}
  .kpi .s{font-size:11px;color:var(--fg3);margin-top:5px}
  .tabs{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:16px;border-bottom:1px solid var(--line);padding-bottom:0}
  .tab{padding:8px 14px;border:1px solid transparent;border-bottom:none;border-radius:8px 8px 0 0;color:var(--fg2);cursor:pointer;font-size:13px}
  .tab.on{background:var(--bg2);border-color:var(--line);color:#fff}
  .tab .n{display:inline-block;margin-left:6px;padding:0 6px;border-radius:9px;background:var(--bg3);color:var(--fg3);font-size:11px}
  .tab.on .n{background:var(--acc2);color:#fff}
  .panel{display:none}
  .panel.on{display:block}
  .card{background:var(--bg2);border:1px solid var(--line);border-radius:11px;margin-bottom:14px;overflow:hidden}
  .card > h2{margin:0;padding:12px 16px;border-bottom:1px solid var(--line);font-size:13px;font-weight:600;color:var(--fg2);display:flex;align-items:center;gap:8px}
  .card > .body{padding:14px 16px}
  table{width:100%;border-collapse:collapse;font-size:13px}
  th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line);vertical-align:top}
  th{color:var(--fg3);font-weight:500;font-size:12px;white-space:nowrap}
  tr:last-child td{border-bottom:none}
  tbody tr:hover{background:rgba(76,141,255,.05)}
  .mono{font-family:var(--mono);font-size:12px}
  .badge{display:inline-block;padding:1px 8px;border-radius:9px;font-size:11px;border:1px solid transparent;white-space:nowrap}
  .b-active{color:var(--ok);background:rgba(62,207,142,.12);border-color:rgba(62,207,142,.3)}
  .b-success{color:var(--ok);background:rgba(62,207,142,.12);border-color:rgba(62,207,142,.3)}
  .b-awaiting_confirm{color:var(--warn);background:rgba(245,185,59,.12);border-color:rgba(245,185,59,.35)}
  .b-building{color:var(--info);background:rgba(138,180,255,.12);border-color:rgba(138,180,255,.3)}
  .b-failed{color:var(--err);background:rgba(240,98,93,.12);border-color:rgba(240,98,93,.3)}
  .b-rolled_back{color:var(--warn);background:rgba(245,185,59,.1);border-color:rgba(245,185,59,.25)}
  .b-ok{color:var(--ok);background:rgba(62,207,142,.1);border-color:rgba(62,207,142,.25)}
  /* 左右分栏：查看文档时左表格占一半，右内容占一半 */
  .split{display:flex;flex-wrap:nowrap;gap:14px;align-items:flex-start}
  .split>.card{flex:1 1 0;min-width:0}
  .split .doc-name{width:auto;max-width:150px}
  /* 分栏时只剩一半宽度，放开最小宽度并收紧时间/大小，避免表格被撑出卡片 */
  .split td.doc-proj{width:auto;min-width:0;max-width:120px}
  .split td.doc-ver{width:auto;min-width:0;max-width:110px}
  .split td.doc-time{width:auto;max-width:118px;white-space:nowrap}
  .split td.doc-size{width:52px;max-width:52px}
  .split td.doc-acts{white-space:normal}
  .split table{font-size:12px}
  .split .card h2 .sp{flex:1}
  /* 文档表格：名称列允许换行；项目/版本给足最小宽度，时间/大小限制最大宽度 */
  td.doc-name{width:260px;white-space:normal;word-break:break-word;line-height:1.35}
  td.doc-proj{width:180px;min-width:180px;white-space:normal;word-break:break-word;font-size:12px;line-height:1.3}
  td.doc-ver{width:160px;min-width:160px;white-space:normal;word-break:break-all;font-size:12px;line-height:1.3}
  td.doc-time{width:150px;max-width:150px;white-space:normal;font-size:12px;line-height:1.3}
  td.doc-size{width:68px;max-width:68px;white-space:nowrap;text-align:right}
  td.doc-acts{white-space:nowrap;text-align:right}
  td.doc-acts a{margin-left:8px}
  .grid2{display:grid;grid-template-columns:1fr 1fr;gap:14px}
  .grid3{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px}
  @media(max-width:1000px){.grid2{grid-template-columns:1fr}}
  .kv{display:grid;grid-template-columns:120px 1fr;gap:5px 12px;font-size:13px}
  .kv .k{color:var(--fg3)}
  .kv .v{word-break:break-all}
  pre{margin:0;background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:11px 13px;overflow:auto;max-height:420px;font-family:var(--mono);font-size:12px;line-height:1.6;white-space:pre-wrap;word-break:break-word}
  .steps{display:flex;flex-direction:column;gap:2px}
  .step{display:grid;grid-template-columns:26px 1fr 78px 64px;gap:10px;align-items:center;padding:6px 10px;border-radius:7px;font-size:13px}
  .step:hover{background:var(--bg3)}
  .step .i{color:var(--fg3);font-size:11px}
  .step .d{text-align:right;color:var(--fg3);font-family:var(--mono);font-size:11px}
  .empty{padding:26px;text-align:center;color:var(--fg3);font-size:13px}
  .row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
  .cli{background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:2px 7px;font-family:var(--mono);font-size:11.5px;color:var(--fg2)}
  .md{font-size:13.5px;line-height:1.75}
  .md h1{font-size:19px;margin:4px 0 12px}
  .md h2{font-size:15px;margin:20px 0 8px;padding-bottom:6px;border-bottom:1px solid var(--line);color:#fff}
  .md h3{font-size:13.5px;margin:14px 0 6px;color:var(--fg2)}
  .md table{margin:8px 0}
  .md code{background:var(--bg3);border-radius:4px;padding:1px 5px;font-family:var(--mono);font-size:12px}
  .md pre code{background:none;padding:0}
  .md blockquote{margin:8px 0;padding:6px 12px;border-left:3px solid var(--acc2);background:var(--bg3);color:var(--fg2)}
  .md ul,.md ol{padding-left:22px}
  .modal{position:fixed;inset:0;background:rgba(0,0,0,.6);display:none;align-items:center;justify-content:center;z-index:60}
  .modal.on{display:flex}
  .modal .box{background:var(--bg2);border:1px solid var(--line2);border-radius:13px;padding:22px;max-width:520px;width:92%}
  .modal h3{margin:0 0 10px;font-size:15px}
  .modal p{color:var(--fg2);font-size:13px;margin:0 0 16px}
  .modal .acts{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap}
  .toast{position:fixed;right:18px;bottom:18px;background:var(--bg3);border:1px solid var(--line2);border-left:3px solid var(--ok);border-radius:8px;padding:10px 14px;font-size:13px;display:none;z-index:80}
  .toast.on{display:block}
</style>
</head>
<body>
<header>
  <span class="dot" id="dot"></span>
  <h1>部署面板 · dsh-deploy-plugin</h1>
  <span class="muted" id="stamp">连接中…</span>
  <span class="spacer"></span>
  <button class="ghost sm" onclick="load(true)">刷新</button>
</header>
<main>
  <div class="kpis" id="kpis"></div>
  <div class="tabs" id="tabs"></div>
  <div class="panel on" id="p-overview"></div>
  <div class="panel" id="p-history"></div>
  <div class="panel" id="p-jobs"></div>
  <div class="panel" id="p-reports"></div>
  <div class="panel" id="p-perms"></div>
  <div class="panel" id="p-projects"></div>
  <div class="panel" id="p-servers"></div>
</main>
<div class="modal" id="modal"><div class="box">
  <h3 id="m-title">确认部署完成</h3>
  <p id="m-text"></p>
  <div class="acts" id="m-acts"></div>
</div></div>
<div class="toast" id="toast"></div>
<script>
var S = { state:null, tab:'overview', job:null, doc:null, pending:null };
var TABS = [
  ['overview','概览'], ['history','部署历史'], ['jobs','任务进度'],
  ['reports','部署报告'], ['perms','权限文档'], ['projects','项目'], ['servers','服务器']
];
function esc(v){ return String(v==null?'':v).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]}); }
function q(id){ return document.getElementById(id); }
function show(html){ return html; }
function fmt(iso){ if(!iso) return '-'; try{ var d=new Date(iso); return d.toLocaleString('zh-CN',{hour12:false}); }catch(e){ return iso; } }
function dur(sec){ var n=Number(sec||0); return n<60? n.toFixed(1)+'s' : Math.floor(n/60)+'m'+Math.round(n%60)+'s'; }
function badge(status){ var map={active:'已上线',success:'成功',awaiting_confirm:'待确认',building:'部署中',failed:'失败',rolled_back:'已回滚'}; var cls=status==='active'||status==='success'?'ok':status; return '<span class="badge b-'+esc(cls)+'">'+(map[status]||status)+'</span>'; }
function toast(text, ok){ var el=q('toast'); el.textContent=text; el.style.borderLeftColor= ok===false?'var(--err)':'var(--ok)'; el.classList.add('on'); setTimeout(function(){el.classList.remove('on')}, 2600); }
function api(path, opt){ return fetch(path, opt).then(function(r){ return r.json().then(function(j){ if(!r.ok) throw new Error(j.error||('HTTP '+r.status)); return j; }); }); }
function post(path, body){ return api(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body||{})}); }

function tabsHtml(){
  var counts = { jobs: (S.state.jobs||[]).length, reports: (S.state.reports||[]).length, history: (S.state.history||[]).length, projects:(S.state.projects||[]).length, servers:(S.state.servers||[]).length };
  return TABS.map(function(t){
    var n = counts[t[0]];
    return '<div class="tab'+(S.tab===t[0]?' on':'')+'" onclick="setTab(\\''+t[0]+'\\')">'+t[1]+(n!=null?'<span class="n">'+n+'</span>':'')+'</div>';
  }).join('');
}
function setTab(name){ S.tab=name; q('tabs').innerHTML=tabsHtml(); TABS.forEach(function(t){ q('p'+'-'+t[0]).classList.toggle('on', t[0]===name); }); }

function kpisHtml(){
  var o = S.state.overview || {};
  var items = [
    ['服务器', o.servers, 'SSH 目标'],
    ['项目', o.projects, '已登记部署配置'],
    ['版本记录', o.releases, '含历史与回滚'],
    ['待确认', o.awaitingConfirm, '等待人工点击确认'],
    ['报告', o.reports, 'Markdown 部署报告'],
    ['权限文档', o.permissions, '系统级变更记录']
  ];
  return items.map(function(it){
    var warn = it[0]==='待确认' && it[1]>0;
    return '<div class="kpi"><div class="k">'+it[0]+'</div><div class="v" style="'+(warn?'color:var(--warn)':'')+'">'+(it[1]==null?'-':it[1])+'</div><div class="s">'+it[2]+'</div></div>';
  }).join('');
}

function overviewHtml(){
  var pending = (S.state.history||[]).filter(function(r){ return r.status==='awaiting_confirm'; });
  var html = '';
  if(pending.length){
    html += '<div class="card"><h2>待确认的部署 <span class="badge b-awaiting_confirm">'+pending.length+'</span></h2><div class="body" style="display:flex;flex-direction:column;gap:10px">';
    pending.forEach(function(r){
      html += '<div class="row" style="justify-content:space-between;border:1px solid var(--warn);border-radius:9px;padding:10px 13px;background:rgba(245,185,59,.06)">'+
        '<div><b>'+esc(r.projectName)+'</b> <span class="muted">'+esc(r.releaseId)+'</span><br>'+
        '<span class="muted">'+esc(r.server)+' · '+esc(r.remotePath)+'</span></div>'+
        '<button class="primary" onclick="askConfirm(\\''+esc(r.projectId)+'\\',\\''+esc(r.releaseId)+'\\',\\''+esc(r.sandboxPath||'')+'\\')">确认部署完成</button></div>';
    });
    html += '</div></div>';
  }
  html += '<div class="grid2">';
  var recent = (S.state.history||[]).slice(0,8);
  html += '<div class="card"><h2>最近部署</h2><div class="body" style="padding:0">'+
    (recent.length? '<table><thead><tr><th>时间</th><th>项目</th><th>状态</th><th>版本</th></tr></thead><tbody>'+
      recent.map(function(r){ return '<tr><td class="mono">'+fmt(r.createdAt)+'</td><td>'+esc(r.projectName)+'</td><td>'+badge(r.status)+'</td><td class="mono muted">'+esc(r.releaseId)+'</td></tr>'; }).join('')+
      '</tbody></table>' : '<div class="empty">还没有部署记录，先在 DSH 会话里执行一次部署。</div>')+
    '</div></div>';
  html += '<div class="card"><h2>本机与插件</h2><div class="body"><div class="kv">'+
    '<span class="k">数据目录</span><span class="v mono">'+esc(S.state.dataDir||'')+'</span>'+
    '<span class="k">加密后端</span><span class="v">'+esc(S.state.crypto||'')+'</span>'+
    '<span class="k">面板地址</span><span class="v mono">'+esc(S.state.dashboard&&S.state.dashboard.url||'')+'</span>'+
    '<span class="k">报告目录</span><span class="v mono">'+esc(S.state.reportsDir||'')+'</span>'+
    '<span class="k">更新时间</span><span class="v mono">'+esc(fmt(S.state.generatedAt))+'</span>'+
    '</div></div></div>';
  html += '</div>';
  return html;
}

function historyHtml(){
  var rows = S.state.history||[];
  if(!rows.length) return '<div class="card"><div class="empty">暂无部署记录。</div></div>';
  var head = '<thead><tr><th>时间</th><th>项目</th><th>服务器</th><th>部署路径</th><th>端口</th><th>服务</th><th>状态</th><th>确认</th><th>文档 / 脚本</th></tr></thead>';
  var body = rows.map(function(r){
    var docs = '';
    if(r.reportPath) docs += '<a href="#" onclick="openDoc(\\'reports\\',\\''+esc(r.projectId)+'\\',\\''+esc(r.releaseId)+'\\');return false">报告</a> ';
    if(r.permissionsPath) docs += '<a href="#" onclick="openDoc(\\'perms\\',\\''+esc(r.projectId)+'\\',\\''+esc(r.releaseId)+'\\');return false">权限</a> ';
    if(r.scriptsPath) docs += '<span class="cli">'+esc(r.scriptsPath)+'</span>';
    var svc = (r.services||[]).length? (r.services||[]).join(', ') : (r.serviceManager||'');
    return '<tr><td class="mono">'+fmt(r.createdAt)+'</td><td>'+esc(r.projectName)+'<div class="muted mono">'+esc(r.releaseId)+'</div></td>'+
      '<td>'+esc(r.server)+'</td><td class="mono">'+esc(r.remotePath)+'</td><td class="mono">'+esc(r.port||'-')+'</td>'+
      '<td class="mono" style="max-width:220px">'+esc(svc)+'</td><td>'+badge(r.status)+'</td>'+
      '<td class="muted">'+esc(r.confirmedAt? fmt(r.confirmedAt):'')+'</td><td>'+docs+'</td></tr>';
  }).join('');
  return '<div class="card"><h2>全部部署记录（'+rows.length+'）</h2><div class="body" style="padding:0"><table>'+head+'<tbody>'+body+'</tbody></table></div></div>';
}

function jobsHtml(){
  var jobs = S.state.jobs||[];
  var left = '<div class="card"><h2>任务（最近 '+jobs.length+'）</h2><div class="body" style="padding:0">'+
    (jobs.length? '<table><tbody>'+jobs.map(function(j){
      return '<tr style="cursor:pointer" onclick="openJob(\\''+esc(j.releaseId)+'\\')"><td><div>'+badge(j.status)+' <span class="mono">'+esc(j.releaseId)+'</span></div>'+
        '<div class="muted">'+esc(j.projectId)+' · '+fmt(j.updatedAt)+' · 当前步骤 '+esc(j.currentStep||'-')+'</div></td></tr>';
    }).join('')+'</tbody></table>' : '<div class="empty">还没有部署任务。</div>')+'</div></div>';
  var detail = '<div class="card"><h2>任务详情</h2><div class="body" id="job-detail">'+
    (S.job? renderJob(S.job) : '<div class="empty">选择左侧一个任务查看步骤与日志</div>')+'</div></div>';
  return '<div class="grid2">'+left+detail+'</div>';
}

function renderJob(job){
  var sum = job.summary||{}; var ev = job.events||[];
  var steps = (sum.steps||[]);
  var stepsHtml = steps.length? '<div class="steps">'+steps.map(function(s,i){
      return '<div class="step"><span class="i">'+(i+1)+'</span><span>'+esc(s.step)+'</span><span>'+(s.ok?'<span class="badge b-ok">OK</span>':'<span class="badge b-failed">FAIL</span>')+'</span><span class="d">'+dur(s.duration)+'</span></div>';
    }).join('')+'</div>' : '<div class="empty">暂无步骤</div>';
  var logs = ev.filter(function(e){ return e.type==='log'; }).map(function(e){ return e.message; }).join('');
  return '<div class="row" style="margin-bottom:10px"><b>'+esc(sum.releaseId||'')+'</b>'+badge(sum.status||'building')+
      '<span class="muted">'+esc(sum.projectId||'')+' · 开始 '+fmt(sum.startedAt)+'</span></div>'+
    '<div class="kv" style="margin-bottom:12px"><span class="k">当前步骤</span><span class="v">'+esc(sum.currentStep||'-')+'</span>'+
      '<span class="k">最后消息</span><span class="v">'+esc(sum.lastMessage||'-')+'</span></div>'+
    stepsHtml+
    (logs? '<h3 style="font-size:13px;margin:16px 0 8px;color:var(--fg2)">日志</h3><pre>'+esc(logs.slice(-16000))+'</pre>' : '');
}

function openJob(id){ api('/api/jobs/'+encodeURIComponent(id)).then(function(job){ S.job=job; q('p-jobs').innerHTML=jobsHtml(); }).catch(function(e){ toast(e.message,false); }); }

function docsHtml(kind){
  // “项目”列显示 项目名 @ 主机，便于一眼看出这份文档属于哪台机器。
  // 注意项目名本身可能已经带了 “@ 主机”（早期保存时把主机写进了名称），这里先剥掉再拼。
  var shortName = function(value){
    return String(value || '').replace(/\s*@\s*.*$/, '').trim();
  };
  var projLabel = function(id){
    var hit = (S.state.projects||[]).filter(function(p){ return p.id===id; })[0];
    if(!hit) return id;
    var name = shortName(hit.name) || shortName(id) || id;
    return hit.host ? name+' @ '+hit.host : name;
  };
  var reports = (S.state.reports||[]).filter(function(r){
    var isPerm = r.kind ? r.kind==='permissions' : /permissions\\.md$/.test(r.path);
    return kind==='perms' ? isPerm : !isPerm;
  });
  if(!reports.length) return '<div class="card"><div class="empty">还没有'+(kind==='perms'?'权限文档':'部署报告')+'。</div></div>';
  var list = '<div class="card"><h2>文档（'+reports.length+'）</h2><div class="body" style="padding:0"><table><thead><tr><th>文档名称</th><th>时间</th><th>项目</th><th>版本</th><th>大小</th><th></th></tr></thead><tbody>'+
    reports.map(function(r){
      var title = r.title || r.releaseId;
      var isPerm = r.kind==='permissions' || /permissions\.md$/.test(r.path);
      return '<tr><td class="doc-name" title="'+esc(title)+'">'+esc(title)+(isPerm?' <span class="muted">权限</span>':'')+'</td><td class="mono doc-time">'+fmt(r.updatedAt)+'</td><td class="doc-proj">'+esc(projLabel(r.projectId))+'</td><td class="doc-ver mono">'+esc(r.releaseId)+'</td><td class="doc-size muted">'+Math.round(r.size/1024)+' KB</td>'+
      '<td class="doc-acts"><button class="sm" onclick="openDoc(\\''+kind+'\\',\\''+esc(r.projectId)+'\\',\\''+esc(r.releaseId)+'\\')">查看</button><a href="/api/'+(kind==='perms'?'permissions':'reports')+'/'+encodeURIComponent(r.projectId)+'/'+encodeURIComponent(r.releaseId)+'?format=md" target="_blank" rel="noreferrer">原文</a></td></tr>'; }).join('')+
    '</tbody></table></div></div>';
  var detail = '<div class="card"><h2>内容<span class="sp"></span><button class="sm" onclick="closeDoc()">取消查看</button></h2><div class="body">'+(S.doc? '<div class="md">'+mdToHtml(S.doc)+'</div>' : '<div class="empty">点击“查看”渲染 Markdown</div>')+'</div></div>';
  // 未查看时表格占满整行；点“查看”后左右各占一半，右栏右上角「取消查看」收起并恢复全宽
  if (S.doc && S.docKind === kind) return '<div class="split">'+list+detail+'</div>';
  return '<div style="display:flex;flex-direction:column;gap:14px">'+list+'</div>';
}

function closeDoc(){
  var tab = S.tab==='perms' ? 'perms' : 'reports';
  S.doc = null;
  S.docKind = null;
  q('p-'+tab).innerHTML = docsHtml(tab);
}

function openDoc(kind, projectId, releaseId){
  var url = (kind==='perms'? '/api/permissions/' : '/api/reports/')+encodeURIComponent(projectId)+'/'+encodeURIComponent(releaseId)+'?format=md';
  fetch(url).then(function(r){ return r.text(); }).then(function(text){ S.doc=text; S.docKind=kind; setTab(kind==='perms'?'perms':'reports'); q('p-'+ (kind==='perms'?'perms':'reports')).innerHTML=docsHtml(kind); }).catch(function(e){ toast(e.message,false); });
}

function projectsHtml(){
  var ps = S.state.projects||[];
  if(!ps.length) return '<div class="card"><div class="empty">还没有项目配置。</div></div>';
  return '<div class="grid3">'+ps.map(function(p){
    var env = (p.envKeys||[]).map(function(k){ return '<span class="cli">'+esc(k)+'</span>'; }).join(' ');
    var svc = (p.services||[]).join(' ') || p.serviceName || '-';
    return '<div class="card"><h2>'+esc(p.name||p.id)+' '+badge(p.lastStatus||'')+'</h2><div class="body"><div class="kv">'+
      '<span class="k">项目 id</span><span class="v mono">'+esc(p.id)+'</span>'+
      '<span class="k">服务器</span><span class="v">'+esc(p.server||p.serverId)+'</span>'+
      '<span class="k">部署路径</span><span class="v mono">'+esc(p.remotePath)+'</span>'+
      '<span class="k">端口</span><span class="v mono">'+esc(p.port||'-')+'</span>'+
      '<span class="k">源码方式</span><span class="v">'+esc(p.codeSource)+'</span>'+
      '<span class="k">构建位置</span><span class="v">'+esc(p.buildOn)+'</span>'+
      '<span class="k">服务管理</span><span class="v">'+esc(p.serviceManager)+' · '+esc(svc)+'</span>'+
      '<span class="k">健康检查</span><span class="v mono">'+esc(p.healthUrl||'-')+'</span>'+
      '<span class="k">保留版本</span><span class="v">'+esc(p.keepReleases)+'</span>'+
      '<span class="k">版本数</span><span class="v">'+esc(p.releases||0)+'</span>'+
      '<span class="k">脚本目录</span><span class="v mono">'+esc(p.scriptsPath||'-')+'</span>'+
      '<span class="k">环境变量</span><span class="v">'+(env||'<span class="muted">无</span>')+'</span>'+
      '</div></div></div>';
  }).join('')+'</div>';
}

function serversHtml(){
  var ss = S.state.servers||[];
  if(!ss.length) return '<div class="card"><div class="empty">还没有服务器。</div></div>';
  return '<div class="card"><h2>服务器（'+ss.length+'）</h2><div class="body" style="padding:0"><table><thead><tr><th>标识</th><th>地址</th><th>账号</th><th>项目数</th><th>说明</th></tr></thead><tbody>'+
    ss.map(function(s){ return '<tr><td>'+esc(s.alias||s.id)+'<div class="muted mono">'+esc(s.id)+'</div></td><td class="mono">'+esc(s.host)+':'+esc(s.port)+'</td><td class="mono">'+esc(s.username)+'</td><td>'+esc(s.projects||0)+'</td><td class="muted">'+esc(s.description||'')+'</td></tr>'; }).join('')+
    '</tbody></table></div></div>';
}

function askConfirm(projectId, releaseId, sandboxPath){
  S.pending = {projectId:projectId, releaseId:releaseId, sandboxPath:sandboxPath};
  q('m-title').textContent = '确认部署完成';
  if(sandboxPath){
    q('m-text').innerHTML = '版本 <span class="mono">'+esc(releaseId)+'</span> 已部署并通过健康检查。<br><br>本机构建沙箱仍保留在：<br><span class="mono">'+esc(sandboxPath)+'</span><br><br>是否清除该沙箱？<b>清除</b>可释放磁盘，<b>保留</b>可让下次构建复用依赖缓存。';
    q('m-acts').innerHTML = '<button class="ghost" onclick="closeModal()">稍后</button>'+
      '<button onclick="doConfirm(\\'keep\\')">保留沙箱</button>'+
      '<button class="primary" onclick="doConfirm(\\'remove\\')">清除并确认</button>';
  } else {
    q('m-text').innerHTML = '版本 <span class="mono">'+esc(releaseId)+'</span> 已部署并通过健康检查。确认标记为“已上线”？';
    q('m-acts').innerHTML = '<button class="ghost" onclick="closeModal()">稍后</button><button class="primary" onclick="doConfirm(\\'\\')">确认部署完成</button>';
  }
  q('modal').classList.add('on');
}
function closeModal(){ q('modal').classList.remove('on'); }
function doConfirm(sandbox){
  var p = S.pending; if(!p) return;
  post('/api/confirm', {projectId:p.projectId, releaseId:p.releaseId, sandbox:sandbox}).then(function(res){
    closeModal(); toast(res.confirmed? '已确认部署完成' : '已记录，但该版本不在待确认状态');
    load(true);
  }).catch(function(e){ toast(e.message,false); });
}

function mdToHtml(md){
  var lines = String(md||'').split('\\n'); var out=[]; var inCode=false; var inTable=false; var inList=false;
  function inline(t){ return esc(t)
    .replace(/\\*\\*([^*]+)\\*\\*/g,'<b>$1</b>')
    .replace(/\`([^\`]+)\`/g,'<code>$1</code>')
    .replace(/\\[([^\\]]+)\\]\\(([^)]+)\\)/g,'<a href="$2" target="_blank">$1</a>'); }
  function closeList(){ if(inList){ out.push('</ul>'); inList=false; } }
  for(var i=0;i<lines.length;i++){
    var line=lines[i];
    if(/^\`\`\`/.test(line)){ closeList(); if(inCode){ out.push('</code></pre>'); inCode=false; } else { out.push('<pre><code>'); inCode=true; } continue; }
    if(inCode){ out.push(esc(line)); continue; }
    if(/^\\s*\\|/.test(line)){
      var cells=line.trim().replace(/^\\|/,'').replace(/\\|$/,'').split('|').map(function(c){ return c.trim(); });
      if(/^[-: |]+$/.test(line.replace(/\\|/g,''))) continue;
      if(!inTable){ out.push('<table>'); inTable=true; out.push('<thead><tr>'+cells.map(function(c){return '<th>'+inline(c)+'</th>';}).join('')+'</tr></thead><tbody>'); }
      else out.push('<tr>'+cells.map(function(c){return '<td>'+inline(c)+'</td>';}).join('')+'</tr>');
      continue;
    }
    if(inTable){ out.push('</tbody></table>'); inTable=false; }
    var h=/^(#{1,4})\\s+(.*)$/.exec(line);
    if(h){ closeList(); out.push('<h'+h[1].length+'>'+inline(h[2])+'</h'+h[1].length+'>'); continue; }
    if(/^\\s*[-*]\\s+/.test(line)){ if(!inList){ out.push('<ul>'); inList=true; } out.push('<li>'+inline(line.replace(/^\\s*[-*]\\s+/,''))+'</li>'); continue; }
    if(/^\\s*>\\s?/.test(line)){ closeList(); out.push('<blockquote>'+inline(line.replace(/^\\s*>\\s?/,''))+'</blockquote>'); continue; }
    if(!line.trim()){ closeList(); continue; }
    closeList(); out.push('<p>'+inline(line)+'</p>');
  }
  if(inTable) out.push('</tbody></table>');
  if(inCode) out.push('</code></pre>');
  return out.join('\\n');
}

function render(){
  q('kpis').innerHTML = kpisHtml();
  q('tabs').innerHTML = tabsHtml();
  q('p-overview').innerHTML = overviewHtml();
  q('p-history').innerHTML = historyHtml();
  q('p-jobs').innerHTML = jobsHtml();
  q('p-reports').innerHTML = docsHtml('reports');
  q('p-perms').innerHTML = docsHtml('perms');
  q('p-projects').innerHTML = projectsHtml();
  q('p-servers').innerHTML = serversHtml();
  setTab(S.tab);
  q('stamp').textContent = '最后更新 ' + fmt(S.state.generatedAt);
}

function load(full){
  api('/api/state').then(function(state){
    S.state = state;
    q('dot').style.background='var(--ok)'; q('stamp').className='muted';
    render();
  }).catch(function(e){
    q('dot').style.background='var(--err)';
    q('stamp').textContent='连接失败：'+e.message;
  });
}
load(true);
setInterval(function(){ if(!document.hidden) load(false); }, 2500);
</script>
</body>
</html>`

export class Dashboard {
  private readonly deps: DashboardDeps
  private readonly options: DashboardOptions
  private server: Server | null = null
  private info: DashboardInfo

  constructor(deps: DashboardDeps, options: DashboardOptions) {
    this.deps = deps
    this.options = options
    this.info = { enabled: options.enabled, started: false, url: '', port: 0, error: '', bind: options.bind }
  }

  current(): DashboardInfo {
    return { ...this.info }
  }

  async start(): Promise<DashboardInfo> {
    if (!this.options.enabled) {
      this.info = { ...this.info, enabled: false, started: false, error: 'disabled by config' }
      return this.current()
    }
    const base = Math.max(1024, Math.min(this.options.port || 7317, 65535))
    let lastError = ''
    for (let offset = 0; offset < 12; offset += 1) {
      const port = base + offset
      try {
        await this.listen(port)
        this.info = { enabled: true, started: true, url: `http://${this.options.bind}:${port}`, port, error: '', bind: this.options.bind }
        return this.current()
      } catch (error) {
        lastError = (error as Error).message
      }
    }
    this.info = { ...this.info, started: false, error: lastError || 'port unavailable' }
    return this.current()
  }

  private async listen(port: number): Promise<void> {
    const server = createServer((req, res) => {
      void this.handle(req, res).catch((error: unknown) => {
        this.json(res, 500, { error: (error as Error).message })
      })
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, this.options.bind, () => resolve())
    })
    this.server = server
  }

  async stop(): Promise<void> {
    const server = this.server
    this.server = null
    if (!server) return
    await new Promise<void>(resolve => server.close(() => resolve()))
    this.info = { ...this.info, started: false }
  }

  private cors(res: ServerResponse): void {
    res.setHeader('access-control-allow-origin', '*')
    res.setHeader('access-control-allow-headers', 'content-type')
    res.setHeader('access-control-allow-methods', 'GET,POST,OPTIONS')
    res.setHeader('cache-control', 'no-store')
  }

  private json(res: ServerResponse, status: number, body: unknown): void {
    this.cors(res)
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(body))
  }

  private text(res: ServerResponse, status: number, body: string, type = 'text/plain; charset=utf-8'): void {
    this.cors(res)
    res.writeHead(status, { 'content-type': type })
    res.end(body)
  }

  private async state(): Promise<Record<string, unknown>> {
    const { store, progress, reports, engine } = this.deps
    const history = await engine.history(120)
    const overview = (this.deps.status().counts ?? {}) as Record<string, number>
    const items = (history.items ?? []) as Record<string, unknown>[]
    const docs = (history.reports ?? []) as { path: string }[]
    const servers = store.listServers().map(server => ({
      id: server.id, alias: server.alias, host: server.host, port: server.port,
      username: server.username, description: server.description, tags: server.tags,
      projects: store.listProjects().filter(project => project.serverId === server.id).length,
    }))
    const projects = store.listProjects().map(project => {
      const releases = store.listReleases(project.id)
      const latest = releases[0]
      return {
        id: project.id, name: project.name, serverId: project.serverId,
        server: servers.find(server => server.id === project.serverId)
          ? `${servers.find(server => server.id === project.serverId)!.alias || project.serverId}`
          : project.serverId,
        remotePath: project.remotePath, port: project.port, codeSource: project.codeSource,
        buildOn: project.buildOn, serviceManager: project.serviceManager,
        serviceName: project.serviceName, services: project.services,
        healthUrl: engine.healthUrl(project), keepReleases: project.keepReleases,
        envKeys: Object.keys(project.env).sort(),
        releases: releases.length, lastStatus: latest?.status ?? '',
        scriptsPath: latest?.scriptsPath ?? '',
        // 文档表格里要显示 “项目名 @ 主机”，所以把服务器地址一并带出来
        host: servers.find(server => server.id === project.serverId)?.host ?? '',
      }
    })
    const jobs = await progress.recent(30)
    return {
      generatedAt: new Date().toISOString(),
      dataDir: this.deps.status().dataDir,
      crypto: this.deps.status().crypto,
      reportsDir: (this.deps.status().reportsDir as string) ?? '',
      dashboard: this.current(),
      overview: {
        servers: overview.servers ?? servers.length,
        projects: overview.projects ?? projects.length,
        releases: items.length,
        awaitingConfirm: items.filter(row => row.status === 'awaiting_confirm').length,
        reports: docs.filter(row => !/-permissions\.md$/.test(row.path)).length,
        permissions: docs.filter(row => /-permissions\.md$/.test(row.path)).length,
      },
      servers,
      projects,
      history: items,
      jobs,
      reports: docs,
    }
  }

  private async readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of req) {
      const buffer = chunk as Buffer
      size += buffer.length
      if (size > 262144) throw new Error('request body too large')
      chunks.push(buffer)
    }
    const raw = Buffer.concat(chunks).toString('utf8').trim()
    if (!raw) return {}
    try {
      return JSON.parse(raw) as Record<string, unknown>
    } catch {
      throw new Error('invalid JSON body')
    }
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const path = url.pathname.replace(/\/+$/, '') || '/'
    const { store, progress, reports, engine } = this.deps

    if (req.method === 'OPTIONS') {
      this.cors(res)
      res.writeHead(204)
      res.end()
      return
    }

    if (req.method === 'POST' && path === '/api/confirm') {
      const body = await this.readBody(req)
      const projectId = String(body.projectId ?? '')
      const releaseId = String(body.releaseId ?? '')
      const sandbox = body.sandbox === 'keep' || body.sandbox === 'remove' ? body.sandbox : ''
      if (!projectId) {
        this.json(res, 400, { error: 'projectId is required' })
        return
      }
      try {
        const result = await engine.confirmRelease(projectId, releaseId, sandbox)
        this.json(res, 200, result)
      } catch (error) {
        this.json(res, 400, { error: (error as Error).message })
      }
      return
    }

    if (req.method !== 'GET') {
      this.json(res, 405, { error: 'method not allowed' })
      return
    }

    if (path === '/') {
      this.text(res, 200, PAGE, 'text/html; charset=utf-8')
      return
    }
    if (path === '/api/health') {
      this.json(res, 200, { ok: true, started: this.info.started, port: this.info.port, time: new Date().toISOString() })
      return
    }
    if (path === '/api/state') {
      this.json(res, 200, await this.state())
      return
    }
    if (path === '/api/jobs') {
      this.json(res, 200, { jobs: await progress.recent(40) })
      return
    }
    if (path.startsWith('/api/jobs/')) {
      const releaseId = decodeURIComponent(path.slice('/api/jobs/'.length))
      const events = await progress.read(releaseId)
      if (!events.length) {
        this.json(res, 404, { error: 'release not found', releaseId })
        return
      }
      this.json(res, 200, { releaseId, events, summary: await progress.summarize(releaseId) })
      return
    }
    if (path === '/api/history') {
      this.json(res, 200, await engine.history(120))
      return
    }
    if (path === '/api/reports') {
      this.json(res, 200, { reports: await reports.list() })
      return
    }

    const match = /^\/api\/(reports|permissions)\/([^/]+)\/([^/]+)$/.exec(path)
    if (match) {
      const kind = match[1]
      const projectId = decodeURIComponent(match[2])
      const releaseId = decodeURIComponent(match[3])
      const markdown = kind === 'permissions'
        ? await reports.readPermissions(projectId, releaseId)
        : await reports.read(projectId, releaseId)
      if (markdown === null) {
        this.json(res, 404, { error: 'document not found', projectId, releaseId, kind })
        return
      }
      if (url.searchParams.get('format') === 'md') {
        this.text(res, 200, markdown, 'text/markdown; charset=utf-8')
        return
      }
      this.json(res, 200, { projectId, releaseId, kind, markdown })
      return
    }

    if (path === '/api/status') {
      this.json(res, 200, { ...store.snapshot(), dashboard: this.current() })
      return
    }

    this.json(res, 404, { error: 'not found', path })
  }
}
