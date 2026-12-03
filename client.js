/**
 * dsh-deploy-plugin —— DSH 客户端页面（Web）。
 *
 * 注册成会话视图标签页（`conversation.view` 列表槽，id=`deploy`），与「对话 / 轨迹 /
 * 上下文」并排出现在对话页面顶部，点击即切换到本视图，不需要额外按钮或侧边栏入口。
 * 页面布局与本地面板（lib/server.ts 生成的 HTML）保持一致：同一套 KPI 卡片、
 * 标签页与表格结构，只是数据通过 loopback HTTP API 取回。
 */
window.__ModuleLoader__.load({
  id: 'dsh-deploy-plugin',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const DEFAULT_API = 'http://127.0.0.1:7317'
    const STORAGE_KEY = 'dsh-deploy-dashboard'
    const PANEL_ID = 'deploy'

    const TEXT = {
      zh: {
        panel: '部署',
        title: '部署面板',
        refresh: '刷新',
        openInBrowser: '在浏览器打开',
        updated: '最后更新',
        connecting: '连接中…',
        servers: '服务器',
        projects: '项目',
        releases: '版本记录',
        pending: '待确认',
        reports: '报告',
        perms: '权限文档',
        tabOverview: '概览',
        tabHistory: '部署历史',
        tabTasks: '任务进度',
        tabReports: '部署报告',
        tabPerms: '权限文档',
        tabProjects: '项目',
        tabServers: '服务器',
        awaiting: '待确认的部署',
        confirm: '确认部署完成',
        later: '稍后',
        keepSandbox: '保留沙箱',
        removeSandbox: '清除并确认',
        confirmed: '已确认部署完成',
        confirmFailed: '确认失败',
        recent: '最近部署',
        docs: '文档',
        content: '内容',
        cancelView: '取消查看',
        docName: '文档名称',
        time: '时间',
        project: '项目',
        version: '版本',
        size: '大小',
        actions: '操作',
        view: '查看',
        raw: '原文',
        pick: '点击“查看”渲染 Markdown',
        emptyJobs: '还没有部署记录，先在会话里执行一次部署。',
        emptyPick: '选择左侧一个任务查看步骤与日志',
        noDocs: '还没有文档。',
        steps: '步骤',
        logs: '日志',
        status: '状态',
        path: '部署路径',
        port: '端口',
        services: '服务单元',
        health: '健康检查',
        source: '源码方式',
        buildOn: '构建位置',
        sandbox: '沙箱'
      },
      en: {
        panel: 'Deploy',
        title: 'Deploy panel',
        refresh: 'Refresh',
        openInBrowser: 'Open in browser',
        updated: 'Updated',
        connecting: 'Connecting…',
        servers: 'Servers',
        projects: 'Projects',
        releases: 'Releases',
        pending: 'Pending',
        reports: 'Reports',
        perms: 'Permissions',
        tabOverview: 'Overview',
        tabHistory: 'History',
        tabTasks: 'Progress',
        tabReports: 'Reports',
        tabPerms: 'Permissions',
        tabProjects: 'Projects',
        tabServers: 'Servers',
        awaiting: 'Waiting for confirmation',
        confirm: 'Confirm deploy',
        later: 'Later',
        keepSandbox: 'Keep sandbox',
        removeSandbox: 'Remove & confirm',
        confirmed: 'Deploy confirmed',
        confirmFailed: 'Confirm failed',
        recent: 'Recent deploys',
        docs: 'Documents',
        content: 'Content',
        cancelView: 'Close preview',
        docName: 'Document',
        time: 'Time',
        project: 'Project',
        version: 'Version',
        size: 'Size',
        actions: 'Actions',
        view: 'View',
        raw: 'Raw',
        pick: 'Click “View” to render the Markdown',
        emptyJobs: 'No deploy yet. Run one from the conversation.',
        emptyPick: 'Pick a task to see its steps and logs',
        noDocs: 'No document yet.',
        steps: 'Steps',
        logs: 'Logs',
        status: 'Status',
        path: 'Path',
        port: 'Port',
        services: 'Services',
        health: 'Health',
        source: 'Source',
        buildOn: 'Build',
        sandbox: 'Sandbox'
      }
    }

    function apiBase() {
      try {
        const stored = window.localStorage.getItem(STORAGE_KEY)
        if (stored) return stored.replace(/\/$/, '')
      } catch { /* ignore */ }
      return DEFAULT_API
    }

    /**
     * 优先用 DSH 内置浏览器（右侧边栏的 browser tab）打开；没有该能力才退回系统浏览器。
     * 服务名 `sidebarRight` 由 @deepseek-ai/dsh-client-ui-sidebar-right 提供，
     * tab 种类 `browser` 由 @deepseek-ai/dsh-client-ui-sidebar-browser 提供。
     */
    let hostCtx = null
    function sidebarRight() {
      const ctx = hostCtx
      if (!ctx) return null
      try {
        if (typeof ctx.get === 'function') {
          const service = ctx.get('sidebarRight')
          if (service) return service
        }
      } catch { /* fall through */ }
      try { return ctx.sidebarRight || null } catch { return null }
    }

    function openInBrowser(url) {
      const service = sidebarRight()
      try {
        if (service && typeof service.openTab === 'function') {
          service.openTab('browser', { params: { url }, revealIfOpened: true })
          return true
        }
      } catch { /* fall through to the system browser */ }
      try {
        window.open(url, '_blank', 'noopener,noreferrer')
        return false
      } catch {
        return false
      }
    }

    function ensureStyle() {
      const id = 'dsh-deploy-style'
      const version = '1.6.0'
      const existing = document.getElementById(id)
      if (existing && existing.getAttribute('data-v') === version) return
      if (existing) existing.parentNode.removeChild(existing)
      const style = document.createElement('style')
      style.id = id
      style.setAttribute('data-v', version)
      style.textContent = `
.dp{--bg:var(--dsw-alias-bg-base,#0b0d12);--card:var(--dsw-alias-bg-elevated,#12151c);--line:var(--dsw-alias-border-subtle,#232833);--fg:var(--dsw-alias-text-primary,#e6e9f0);--dim:var(--dsw-alias-text-secondary,#8b93a7);--acc:var(--dsw-alias-accent,#4c8dff);
  position:relative;min-height:100%;max-height:100%;overflow:auto;background:var(--bg);color:var(--fg);font:13px/1.55 -apple-system,"Segoe UI",system-ui,sans-serif;padding:16px 18px 28px}
.dp *{box-sizing:border-box}
.dp h1{font-size:15px;margin:0;font-weight:600}
.dp h2{font-size:13px;margin:0;padding:10px 14px;border-bottom:1px solid var(--line);font-weight:600;color:var(--fg)}
.dp .hdr{display:flex;align-items:center;gap:10px;margin-bottom:14px}
.dp .dot{width:7px;height:7px;border-radius:50%;background:#28c76f;display:inline-block;margin:0 6px 0 10px}
.dp .ts{color:var(--dim);font-size:12px}
.dp .grow{flex:1}
.dp button{font:inherit;cursor:pointer;border-radius:6px;border:1px solid var(--line);background:var(--card);color:var(--fg);padding:4px 10px}
.dp button:hover{border-color:var(--acc)}
.dp button.primary{background:var(--acc);border-color:var(--acc);color:#fff}
.dp button.sm{padding:2px 8px;font-size:12px}
.dp .kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:14px}
.dp .kpi{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:10px 12px}
.dp .kpi .k{color:var(--dim);font-size:12px}
.dp .kpi .v{font-size:22px;font-weight:600;line-height:1.2}
.dp .kpi .s{color:var(--dim);font-size:11px}
.dp .tabs{display:flex;gap:2px;border-bottom:1px solid var(--line);margin-bottom:14px;flex-wrap:wrap}
.dp .tab{padding:7px 12px;color:var(--dim);cursor:pointer;border-bottom:2px solid transparent;border-radius:6px 6px 0 0;display:flex;align-items:center;gap:6px}
.dp .tab:hover{color:var(--fg)}
.dp .tab.on{color:var(--fg);border-bottom-color:var(--acc)}
.dp .tab .n{background:var(--line);border-radius:10px;padding:0 6px;font-size:11px}
.dp .card{background:var(--card);border:1px solid var(--line);border-radius:8px;overflow:hidden;margin-bottom:14px}
.dp .body{padding:12px 14px}
.dp table{width:100%;border-collapse:collapse;font-size:12px}
.dp th{text-align:left;color:var(--dim);font-weight:500;padding:8px 14px;border-bottom:1px solid var(--line);white-space:nowrap}
.dp td{padding:7px 14px;border-bottom:1px solid var(--line);vertical-align:top}
.dp tr:last-child td{border-bottom:0}
.dp td.mono,.dp .mono{font-family:Consolas,ui-monospace,monospace;font-size:11.5px;color:var(--dim)}
.dp td.doc-name{width:260px;white-space:normal;word-break:break-word;line-height:1.35}
/* 项目 / 版本内容长，给足最小宽度避免被挤成一列字；时间 / 大小限制最大宽度，不让它们撑表格 */
.dp td.doc-proj{width:180px;min-width:180px;white-space:normal;word-break:break-word;font-size:11.5px;line-height:1.3}
.dp td.doc-ver{width:160px;min-width:160px;white-space:normal;word-break:break-all;font-size:11.5px;line-height:1.3}
.dp td.doc-time{width:150px;max-width:150px;white-space:normal;font-size:11.5px;line-height:1.3}
.dp td.doc-size{width:68px;max-width:68px;white-space:nowrap;text-align:right}
.dp td.doc-acts{white-space:nowrap;text-align:right}
.dp td.doc-acts a{margin-left:8px;color:var(--acc);text-decoration:none}
.dp .badge{display:inline-block;border-radius:10px;padding:0 8px;font-size:11px;border:1px solid var(--line)}
.dp .badge.ok{color:#28c76f;border-color:#28c76f}.dp .badge.wait{color:#f0a30a;border-color:#f0a30a}
.dp .badge.bad{color:#ff5c5c;border-color:#ff5c5c}
.dp .card h2{display:flex;align-items:center;gap:8px}
.dp .card h2 .sp{flex:1}
.dp .split{display:flex;flex-wrap:nowrap;gap:14px;align-items:flex-start}
.dp .split>.card{flex:1 1 0;min-width:0;margin-bottom:0}
.dp .split-cell{flex:1 1 0%;min-width:0;width:0;overflow:hidden}
.dp .split-cell>.card{margin-bottom:0}
.dp .split table{font-size:11.5px}
.dp .split td.doc-name{width:auto;max-width:150px}
/* 分栏时可用宽度只剩一半，列的最小宽度要放开，否则表格会被撑出卡片 */
.dp .split td.doc-proj{width:auto;min-width:0;max-width:120px}
.dp .split td.doc-ver{width:auto;min-width:0;max-width:110px}
.dp .split td.doc-time{width:auto;max-width:118px;white-space:nowrap}
.dp .split td.doc-size{width:52px;max-width:52px}
.dp .split td.doc-acts{white-space:normal}
.dp .health{text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:3px;font-family:Consolas,ui-monospace,monospace;font-size:11.5px;word-break:break-all}
.dp .health.ok{color:#28c76f;text-decoration-color:#28c76f}
.dp .health.wait{color:#f0a30a;text-decoration-color:#f0a30a}
.dp .health.bad{color:#ff5c5c;text-decoration-color:#ff5c5c}
.dp .empty{color:var(--dim);text-align:center;padding:22px}
.dp .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:14px}
.dp .kv{display:grid;grid-template-columns:96px 1fr;gap:4px 10px;font-size:12px}
.dp .kv .k{color:var(--dim)}
.dp pre{background:#0a0c11;border:1px solid var(--line);border-radius:6px;padding:10px;overflow:auto;font-size:11.5px;max-height:320px;margin:0}
.dp .md{font-size:12.5px}
.dp .md h1{font-size:15px;margin:16px 0 8px}
.dp .md h2{font-size:13.5px;margin:14px 0 8px;border:0;padding:0;color:var(--fg)}
.dp .md table{margin:8px 0}
.dp .md code{background:#0a0c11;padding:1px 4px;border-radius:4px;font-size:11.5px}
.dp .md pre code{background:0 0;padding:0}
.dp .md blockquote{margin:8px 0;padding:6px 10px;border-left:2px solid var(--acc);color:var(--dim)}
.dp .toast{position:fixed;right:18px;bottom:18px;background:var(--card);border:1px solid var(--line);border-radius:8px;padding:8px 12px;font-size:12px}
.dp .err{background:#2a1418;border:1px solid #6b2630;color:#ffb3ba;border-radius:8px;padding:10px 12px;margin-bottom:12px;font-size:12px}
`
      document.head.appendChild(style)
    }

    function useJson(path) {
      const [state, setState] = React.useState({ loading: true, data: null, error: '' })
      React.useEffect(() => {
        let alive = true
        const tick = () => {
          fetch(apiBase() + path)
            .then(r => (r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))))
            .then(data => { if (alive) setState({ loading: false, data, error: '' }) })
            .catch(error => { if (alive) setState({ loading: false, data: null, error: String(error.message || error) }) })
        }
        tick()
        const timer = setInterval(tick, 2500)
        return () => { alive = false; clearInterval(timer) }
      }, [path])
      return state
    }

    function esc(value) {
      return String(value == null ? '' : value)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
    }

    function mdToHtml(markdown) {
      const lines = String(markdown || '').split(/\r?\n/)
      const out = []
      let inCode = false
      let inTable = false
      let list = null
      const inline = text => esc(text)
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      const closeList = () => { if (list) { out.push('</' + list + '>'); list = null } }
      const closeTable = () => { if (inTable) { out.push('</table>'); inTable = false } }
      for (const raw of lines) {
        if (/^```/.test(raw)) {
          if (inCode) { out.push('</code></pre>'); inCode = false } else { closeList(); closeTable(); out.push('<pre><code>'); inCode = true }
          continue
        }
        if (inCode) { out.push(esc(raw) + '\n'); continue }
        if (/^\s*$/.test(raw)) { closeList(); closeTable(); continue }
        const heading = raw.match(/^(#{1,4})\s+(.*)$/)
        if (heading) { closeList(); closeTable(); const level = heading[1].length; out.push('<h' + level + '>' + inline(heading[2]) + '</h' + level + '>'); continue }
        if (/^\s*\|/.test(raw)) {
          const cells = raw.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim())
          if (cells.every(c => /^:?-{2,}:?$/.test(c))) continue
          if (!inTable) { closeList(); out.push('<table>'); inTable = true }
          const tag = cells.some(c => c === '') && out.filter(l => l.startsWith('<tr')).length === 0 ? 'th' : 'td'
          out.push('<tr>' + cells.map(c => '<' + tag + '>' + inline(c) + '</' + tag + '>').join('') + '</tr>')
          continue
        }
        closeTable()
        const item = raw.match(/^\s*[-*]\s+(.*)$/)
        if (item) {
          if (list !== 'ul') { closeList(); out.push('<ul>'); list = 'ul' }
          out.push('<li>' + inline(item[1]) + '</li>')
          continue
        }
        const ordered = raw.match(/^\s*\d+[.)]\s+(.*)$/)
        if (ordered) {
          if (list !== 'ol') { closeList(); out.push('<ol>'); list = 'ol' }
          out.push('<li>' + inline(ordered[1]) + '</li>')
          continue
        }
        closeList()
        if (/^>\s?/.test(raw)) { out.push('<blockquote>' + inline(raw.replace(/^>\s?/, '')) + '</blockquote>'); continue }
        out.push('<p>' + inline(raw) + '</p>')
      }
      closeList(); closeTable()
      if (inCode) out.push('</code></pre>')
      return out.join('\n')
    }

    // 与 Web 面板同一套时间显示：服务端是本地时区，客户端直接按本地时区格式化 ISO 串
    function fmtTime(iso) {
      if (!iso) return '—'
      const date = new Date(iso)
      if (isNaN(date.getTime())) return String(iso)
      const pad = n => String(n).padStart(2, '0')
      return date.getFullYear() + '/' + (date.getMonth() + 1) + '/' + date.getDate() + ' ' +
        pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds())
    }

    // 绿色=已上线/成功，黄色=待确认/进行中/已回滚，红色=失败
    function statusClass(status) {
      if (status === 'active' || status === 'success' || status === 'ok') return 'ok'
      if (status === 'awaiting_confirm' || status === 'building' || status === 'running' || status === 'rolled_back') return 'wait'
      return 'bad'
    }

    function badge(status) {
      // 任务状态用 success，发布状态用 active；两者都算“绿色成功”
      const cls = statusClass(status)
      const label = status === 'active' ? '已上线'
        : status === 'success' ? '成功'
          : status === 'awaiting_confirm' ? '待确认'
            : status === 'building' ? '部署中'
              : status === 'running' ? '执行中'
                : status === 'rolled_back' ? '已回滚'
                  : status === 'failed' ? '失败' : status
      return h('span', { className: 'badge ' + cls }, label)
    }

    function Kpis(props) {
      const ov = props.overview || {}
      const cells = [
        [props.t.servers, ov.servers, 'SSH 目标'],
        [props.t.projects, ov.projects, '已登记部署配置'],
        [props.t.releases, ov.releases, '含历史与回滚'],
        [props.t.pending, ov.awaitingConfirm, '等待人工点击确认'],
        [props.t.reports, ov.reports, 'Markdown 部署报告'],
        [props.t.perms, ov.permissions, '系统级变更记录']
      ]
      return h('div', { className: 'kpis' }, cells.map(([label, value, sub], index) =>
        h('div', { className: 'kpi', key: index },
          h('div', { className: 'k' }, label),
          h('div', { className: 'v' }, String(value == null ? 0 : value)),
          h('div', { className: 's' }, sub))))
    }

    function Tabs(props) {
      const tabs = props.items
      return h('div', { className: 'tabs' }, tabs.map(([id, label, count]) =>
        h('div', {
          key: id,
          className: 'tab' + (props.active === id ? ' on' : ''),
          onClick: () => props.onChange(id)
        }, label, count != null ? h('span', { className: 'n' }, String(count)) : null)))
    }

    function Card(props) {
      return h('div', { className: 'card' },
        props.title
          ? h('h2', null, h('span', null, props.title), props.actions ? h('span', { className: 'sp' }) : null, props.actions || null)
          : null,
        h('div', { className: 'body', style: props.flush ? { padding: 0 } : undefined }, props.children))
    }

    // 文档列表 + 内容：未查看时表格占满整行；点“查看”后左右各一半，右栏右上角「取消查看」收起。
    // 这里用内联 flex 而不是只靠 class，避免外层容器（会话视图 / 面板）的样式把两栏压成上下排列。
    const SPLIT_STYLE = { display: 'flex', flexDirection: 'row', flexWrap: 'nowrap', alignItems: 'flex-start', gap: 14 }
    const SPLIT_CELL = { flex: '1 1 0%', minWidth: 0, width: 0 }

    function DocPane(props) {
      const table = h(DocTable, { t: props.t, title: props.title, rows: props.rows, onView: props.onView, nameOf: props.nameOf })
      if (!props.doc) return h('div', { style: { display: 'block', width: '100%' } }, table)
      const detail = h(Card, {
        title: props.t.content,
        actions: h('button', { className: 'sm', onClick: props.onClose }, props.t.cancelView)
      }, h('div', { className: 'md', dangerouslySetInnerHTML: { __html: mdToHtml(props.doc) } }))
      return h('div', { className: 'split', style: SPLIT_STYLE },
        h('div', { className: 'split-cell', style: SPLIT_CELL }, table),
        h('div', { className: 'split-cell', style: SPLIT_CELL }, detail))
    }

    function DocTable(props) {
      const rows = props.rows
      const nameOf = props.nameOf || (id => id)
      if (!rows.length) return h(Card, { title: props.title }, h('div', { className: 'empty' }, props.t.noDocs))
      return h(Card, { title: props.title + '（' + rows.length + '）', flush: true },
        h('table', null,
          h('thead', null, h('tr', null,
            h('th', null, props.t.docName), h('th', null, props.t.time), h('th', null, props.t.project),
            h('th', null, props.t.version), h('th', null, props.t.size), h('th', null, ''))),
          h('tbody', null, rows.map((row, index) => h('tr', { key: index },
            h('td', { className: 'doc-name', title: row.title || row.releaseId },
              (row.title || row.releaseId) + (row.kind === 'permissions' ? ' 权限' : '')),
            h('td', { className: 'doc-time mono' }, fmtTime(row.updatedAt)),
            h('td', { className: 'doc-proj' }, nameOf(row.projectId)),
            h('td', { className: 'doc-ver mono' }, row.releaseId),
            h('td', { className: 'doc-size muted' }, Math.max(1, Math.round((row.size || 0) / 1024)) + ' KB'),
            h('td', { className: 'doc-acts' },
              h('button', { className: 'sm', onClick: () => props.onView(row) }, props.t.view),
              h('a', {
                href: apiBase() + (row.kind === 'permissions' ? '/api/permissions/' : '/api/reports/') +
                  encodeURIComponent(row.projectId) + '/' + encodeURIComponent(row.releaseId) + '?format=md',
                target: '_blank',
                rel: 'noreferrer'
              }, props.t.raw)))))))
    }

    function Overview(props) {
      const rows = props.history.slice(0, 8)
      const nameOf = props.nameOf || (id => id)
      return h('div', null,
        props.pending.length ? h(Card, { title: props.t.awaiting + '（' + props.pending.length + '）' },
          h('div', null, props.pending.map((row, index) => h('div', {
            key: index,
            style: { display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0', borderBottom: '1px solid var(--line)' }
          },
            h('div', { style: { flex: 1 } },
              h('div', null, nameOf(row.projectId) + ' @ ' + (row.host || '') + ' · ' + row.releaseId),
              h('div', { className: 'mono' }, String(row.remotePath || '') + ' :' + String(row.port || ''))),
            h('button', { className: 'primary sm', onClick: () => props.onConfirm(row) }, props.t.confirm))))) : null,
        h(Card, { title: props.t.recent, flush: true },
          rows.length ? h('table', null,
            h('thead', null, h('tr', null,
              h('th', null, props.t.time), h('th', null, props.t.project), h('th', null, props.t.status), h('th', null, props.t.version))),
            h('tbody', null, rows.map((row, index) => h('tr', { key: index },
              h('td', { className: 'mono' }, fmtTime(row.createdAt)),
              h('td', { className: 'doc-proj' }, nameOf(row.projectId) + ' @ ' + (row.host || '')),
              h('td', null, badge(row.status)),
              h('td', { className: 'mono' }, row.releaseId))))) :
            h('div', { className: 'empty' }, props.t.emptyJobs)))
    }

    function History(props) {
      const rows = props.history
      const nameOf = props.nameOf || (id => id)
      return h(Card, { title: props.t.tabHistory + '（' + rows.length + '）', flush: true },
        rows.length ? h('table', null,
          h('thead', null, h('tr', null,
            h('th', null, props.t.time), h('th', null, props.t.project), h('th', null, '服务器'),
            h('th', null, props.t.path), h('th', null, props.t.port), h('th', null, props.t.version),
            h('th', null, props.t.status))),
          h('tbody', null, rows.map((row, index) => h('tr', { key: index },
            h('td', { className: 'mono' }, fmtTime(row.createdAt)),
            h('td', { className: 'doc-proj' }, nameOf(row.projectId)),
            h('td', null, row.host || ''),
            h('td', { className: 'mono' }, row.remotePath || ''),
            h('td', null, String(row.port || '')),
            h('td', { className: 'mono' }, row.releaseId),
            h('td', null, badge(row.status)))))) :
          h('div', { className: 'empty' }, props.t.emptyJobs))
    }

    function Tasks(props) {
      const jobs = props.jobs
      if (!jobs.length) return h(Card, { title: props.t.tabTasks }, h('div', { className: 'empty' }, props.t.emptyJobs))
      // /api/jobs/<id> 只返回 {releaseId, events, summary}，状态与步骤都在 summary 里
      const detail = props.detail || null
      const sum = (detail && (detail.summary || detail)) || {}
      const status = sum.status || (detail && detail.status) || ''
      const steps = sum.steps || sum.summarySteps || (detail && detail.steps) || []
      const events = (detail && detail.events) || []
      return h('div', { className: 'grid' },
        h(Card, { title: props.t.tabTasks + '（' + jobs.length + '）', flush: true },
          h('table', null, h('tbody', null, jobs.map((job, index) => h('tr', {
            key: job.releaseId || index,
            style: { cursor: 'pointer', background: props.activeId === job.releaseId ? 'rgba(76,141,255,.10)' : undefined },
            onClick: () => props.onPick(job.releaseId)
          },
            h('td', null, h('div', null, badge(job.status || job.summaryStatus || ''), ' ', h('span', { className: 'mono' }, job.releaseId)),
              h('div', { className: 'mono' }, fmtTime(job.updatedAt)))))))),
        h(Card, { title: props.t.logs },
          detail
            ? h('div', null,
              h('div', { className: 'kv', style: { marginBottom: 10 } },
                h('div', { className: 'k' }, props.t.status), h('div', null, badge(status)),
                h('div', { className: 'k' }, props.t.steps), h('div', null, String(steps.length)),
                h('div', { className: 'k' }, '当前步骤'), h('div', null, sum.currentStep || '—'),
                h('div', { className: 'k' }, '最后消息'), h('div', null, sum.lastMessage || '—')),
              h('pre', null, events.map(e =>
                fmtTime(e.ts).slice(11) + ' [' + e.type + '] ' + (e.step || '') + ' ' + (e.message || '')).join('\n')))
            : h('div', { className: 'empty' }, props.t.emptyPick)))
    }

    function Projects(props) {
      const rows = props.projects
      if (!rows.length) return h(Card, { title: props.t.tabProjects }, h('div', { className: 'empty' }, '还没有项目。'))
      return h('div', { className: 'grid' }, rows.map((p, index) => {
        const health = (p.healthCheck && p.healthCheck.path) || '—'
        const status = p.lastStatus || ''
        return h(Card, { key: index, title: p.name || p.id },
          h('div', { className: 'kv' },
            h('div', { className: 'k' }, props.t.status), h('div', null, status ? badge(status) : '—'),
            h('div', { className: 'k' }, '项目 id'), h('div', { className: 'mono' }, p.id),
            h('div', { className: 'k' }, props.t.source), h('div', null, p.codeSource || ''),
            h('div', { className: 'k' }, props.t.buildOn), h('div', null, p.buildOn || 'server'),
            h('div', { className: 'k' }, props.t.path), h('div', { className: 'mono' }, p.remotePath || ''),
            h('div', { className: 'k' }, props.t.port), h('div', null, String(p.port || '')),
            h('div', { className: 'k' }, props.t.services), h('div', null, (p.services || []).join(', ') || '—'),
            // 健康检查那一行：下划线颜色跟随项目状态（绿=已上线/成功，黄=待确认/进行中/已回滚，红=失败）
            h('div', { className: 'k' }, props.t.health),
            h('div', { className: 'health ' + statusClass(status), title: health }, health),
            h('div', { className: 'k' }, '环境变量'), h('div', null, (p.envKeys || []).length + ' 个（值已加密）'),
            h('div', { className: 'k' }, '保留版本'), h('div', null, String(p.keepReleases || '')),
            h('div', { className: 'k' }, '确认门'), h('div', null, p.confirmAfterDeploy ? '开' : '关')))
      }))
    }

    function Servers(props) {
      const rows = props.servers
      if (!rows.length) return h(Card, { title: props.t.tabServers }, h('div', { className: 'empty' }, '还没有服务器。'))
      return h(Card, { title: props.t.tabServers + '（' + rows.length + '）', flush: true },
        h('table', null,
          h('thead', null, h('tr', null,
            h('th', null, 'ID'), h('th', null, '主机'), h('th', null, '账户'), h('th', null, '端口'), h('th', null, '备注'))),
          h('tbody', null, rows.map((s, index) => h('tr', { key: index },
            h('td', { className: 'mono' }, s.id),
            h('td', null, s.host),
            h('td', null, s.username),
            h('td', null, String(s.port || 22)),
            h('td', null, s.description || s.alias || ''))))))
    }

    function DeployPage(props) {
      const t = props.t || TEXT.zh
      ensureStyle()
      const [tab, setTab] = React.useState('overview')
      const [jobId, setJobId] = React.useState('')
      const [doc, setDoc] = React.useState('')
      const [docKind, setDocKind] = React.useState(null)
      const [note, setNote] = React.useState('')
      const state = useJson('/api/state')
      const jobState = useJson(jobId ? '/api/jobs/' + encodeURIComponent(jobId) : '/api/jobs?limit=1')

      const data = state.data || {}
      const ov = data.overview || {}
      const history = data.history || []
      const reports = (data.reports || []).filter(r => r.kind !== 'permissions')
      const perms = (data.reports || []).filter(r => r.kind === 'permissions')
      const pending = history.filter(row => row.status === 'awaiting_confirm')
      // 列表里只显示项目名称：优先用项目配置里的 name；项目名里若带了 “@ 主机” 或末尾的 -<主机号>，先剥掉
      const shortName = value => String(value || '').replace(/\s*@\s*.*$/, '').replace(/-\d{1,3}$/, '').trim()
      const names = {}
      for (const p of (data.projects || [])) names[p.id] = shortName(p.name) || shortName(p.id) || p.id
      const nameOf = id => names[id] || shortName(id) || id

      const flash = message => {
        setNote(message)
        window.setTimeout(() => setNote(''), 2600)
      }

      const confirm = row => {
        fetch(apiBase() + '/api/confirm', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ projectId: row.projectId, releaseId: row.releaseId, sandbox: '' })
        })
          .then(r => (r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))))
          .then(() => flash(t.confirmed))
          .catch(error => flash(t.confirmFailed + '：' + error.message))
      }

      const viewDoc = row => {
        const url = apiBase() + (row.kind === 'permissions' ? '/api/permissions/' : '/api/reports/') +
          encodeURIComponent(row.projectId) + '/' + encodeURIComponent(row.releaseId) + '?format=md'
        fetch(url)
          .then(r => r.text())
          .then(text => {
            const kind = row.kind === 'permissions' ? 'perms' : 'reports'
            setDoc(text)
            setDocKind(kind)
            setTab(kind)
          })
          .catch(error => flash(error.message))
      }

      const tabs = [
        ['overview', t.tabOverview, null],
        ['history', t.tabHistory, history.length],
        ['tasks', t.tabTasks, (data.jobs || []).length],
        ['reports', t.tabReports, reports.length],
        ['perms', t.tabPerms, perms.length],
        ['projects', t.tabProjects, (data.projects || []).length],
        ['servers', t.tabServers, (data.servers || []).length]
      ]

      let body = null
      if (state.error) body = h('div', { className: 'err' }, state.error)
      else if (!state.data) body = h('div', { className: 'empty' }, t.connecting)
      else if (tab === 'overview') body = h(Overview, { t, history, pending, nameOf, onConfirm: confirm })
      else if (tab === 'history') body = h(History, { t, history, nameOf })
      else if (tab === 'tasks') body = h(Tasks, {
        t,
        jobs: data.jobs || [],
        activeId: jobId,
        detail: jobId ? jobState.data : null,
        onPick: id => setJobId(id)
      })
      else if (tab === 'reports') {
        body = h(DocPane, {
          t, title: t.docs, rows: reports, onView: viewDoc, nameOf,
          doc: docKind === 'reports' ? doc : null,
          onClose: () => { setDoc(null); setDocKind(null) }
        })
      } else if (tab === 'perms') {
        body = h(DocPane, {
          t, title: t.docs, rows: perms, onView: viewDoc, nameOf,
          doc: docKind === 'perms' ? doc : null,
          onClose: () => { setDoc(null); setDocKind(null) }
        })
      } else if (tab === 'projects') body = h(Projects, { t, projects: data.projects || [] })
      else body = h(Servers, { t, servers: data.servers || [] })

      return h('div', { className: 'dp' },
        h('div', { className: 'hdr' },
          h('h1', null, t.title + ' · dsh-deploy-plugin'),
          h('span', { className: 'dot' }),
          h('span', { className: 'ts' }, t.updated + ' ' + new Date().toLocaleTimeString()),
          h('span', { className: 'grow' }),
          h('button', { className: 'sm', onClick: () => openInBrowser(apiBase() + '/') }, t.openInBrowser)),
        h(Kpis, { t, overview: ov }),
        h(Tabs, { items: tabs, active: tab, onChange: setTab }),
        body,
        note ? h('div', { className: 'toast' }, note) : null)
    }

    function ErrorBoundary(props) {
      const [error, setError] = React.useState('')
      if (error) {
        return h('div', { className: 'dp' },
          h('div', { className: 'err' }, '部署页面渲染失败：' + error),
          h('button', { onClick: () => setError('') }, '重试'))
      }
      try {
        return props.children()
      } catch (caught) {
        setError(String((caught && caught.message) || caught))
        return null
      }
    }

    return {
      inject: ['slots', 'layout'],
      apply(ctx) {
        hostCtx = ctx
        ensureStyle()
        // 注册成会话视图标签页：与「对话 / 轨迹 / 上下文」同一排（conversation.view 列表槽），
        // 由宿主按 id 作为 tab key、按 order 排序、点击后切到本视图。
        ctx.slots.inject('conversation.view', () => ctx.slots.register({
          name: 'conversation.view',
          id: PANEL_ID,
          order: 50,
          label: () => TEXT.zh.panel,
          locale: 'dsh-deploy-plugin'
        }, () => h(ErrorBoundary, null, () => h(DeployPage, { t: TEXT.zh }))))
      }
    }
  }
})
