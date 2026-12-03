/**
 * DSH Web GUI half of dsh-deploy-plugin.
 *
 * Plain JS in the lazy-CJS factory form: it registers a full page into the
 * `main` slot plus its sidebar button, and reads the plugin's loopback
 * dashboard API. No bundler is involved, so this file is shipped as-is.
 */

window.__ModuleLoader__.load({
  id: 'dsh-deploy-plugin',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'dsh-deploy-plugin'
    const PANEL_ID = 'deploy'
    const DEFAULT_API = 'http://127.0.0.1:7317'
    /** The Client context, so the page can reach other sidebar services. */
    let hostCtx = null

    const TEXT = {
      'zh': {
        panel: '部署',
        title: '部署面板',
        refresh: '刷新',
        openInSidebar: '在侧边栏浏览器中打开',
        docName: '文档名称',
        connected: '已连接',
        offline: '面板未启动',
        jobs: '任务',
        projects: '项目',
        reports: '部署报告',
        servers: '服务器',
        running: '进行中',
        history: '历史任务',
        emptyJobs: '还没有部署记录。',
        emptyReports: '部署成功后会自动生成报告。',
        selectJob: '选择左侧一个任务查看步骤与日志',
        selectReport: '选择左侧一份报告查看',
        steps: '步骤',
        logs: '日志',
        current: '当前版本',
        mode: '源码方式',
        buildOn: '构建位置',
        remotePath: '远端路径',
        envKeys: '环境变量键',
        hint: '面板地址可在插件的 dashboardPort 配置中修改。',
      },
      'en': {
        panel: 'Deploy',
        title: 'Deployment',
        refresh: 'Refresh',
        openInSidebar: 'Open in sidebar browser',
        docName: 'Document',
        connected: 'connected',
        offline: 'dashboard offline',
        jobs: 'Jobs',
        projects: 'Projects',
        reports: 'Reports',
        servers: 'Servers',
        running: 'running',
        history: 'history',
        emptyJobs: 'No deployments yet.',
        emptyReports: 'A report is written after each deploy.',
        selectJob: 'Pick a job to see steps and logs',
        selectReport: 'Pick a report to read it',
        steps: 'Steps',
        logs: 'Logs',
        current: 'Active release',
        mode: 'Source',
        buildOn: 'Build',
        remotePath: 'Remote path',
        envKeys: 'Env keys',
        hint: 'Change the port in the plugin dashboardPort setting.',
      },
    }

    function pickLocale(ctx) {
      try {
        const locale = ctx?.locale?.get?.() ?? ctx?.locale?.current
        if (typeof locale === 'string' && TEXT[locale]) return TEXT[locale]
      } catch { /* fall through */ }
      return TEXT.zh
    }

    const CSS = `
      .dp-root { display: flex; flex-direction: column; gap: 12px; padding: 16px 20px 40px; height: 100%; overflow: auto;
        color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base); box-sizing: border-box; }
      .dp-head { display: flex; align-items: center; gap: 10px; }
      .dp-title { font-size: 15px; font-weight: 600; }
      .dp-badge { font-size: 12px; padding: 1px 8px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l3);
        color: var(--dsw-alias-label-tertiary); white-space: nowrap; }
      .dp-spacer { flex: 1; }
      .dp-btn { background: transparent; color: var(--dsw-alias-label-secondary); border: 1px solid var(--dsw-alias-border-l3);
        border-radius: 6px; padding: 3px 10px; font-size: 12px; cursor: pointer; }
      .dp-btn:hover { background: var(--dsw-alias-interactive-bg-hover); }
      .dp-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 8px; }
      .dp-card { border: 1px solid var(--dsw-alias-border-l3); border-radius: 8px; padding: 8px 10px; }
      .dp-card .k { font-size: 12px; color: var(--dsw-alias-label-tertiary); }
      .dp-card .v { font-size: 20px; font-weight: 600; font-variant-numeric: tabular-nums; }
      .dp-tabs { display: flex; gap: 4px; }
      .dp-tab { padding: 4px 10px; border-radius: 6px; font-size: 13px; cursor: pointer; color: var(--dsw-alias-label-tertiary); }
      .dp-tab.on { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-interactive-bg-active); }
      .dp-cols { display: grid; grid-template-columns: minmax(240px, 340px) 1fr; gap: 12px; min-height: 0; }
      .dp-panel { border: 1px solid var(--dsw-alias-border-l3); border-radius: 8px; overflow: hidden; display: flex; flex-direction: column; min-height: 0; }
      .dp-panel > h2 { margin: 0; padding: 8px 10px; font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-tertiary);
        border-bottom: 1px solid var(--dsw-alias-border-l3); }
      .dp-list { list-style: none; margin: 0; padding: 0; overflow: auto; max-height: 56vh; }
      .dp-list li { padding: 8px 10px; border-bottom: 1px solid var(--dsw-alias-border-l3); cursor: pointer; }
      .dp-list li:hover { background: var(--dsw-alias-interactive-bg-hover); }
      .dp-list li.on { background: var(--dsw-alias-interactive-bg-active); }
      .dp-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; }
      .dp-dim { color: var(--dsw-alias-label-tertiary); }
      .dp-ok { color: var(--dsw-alias-state-business-primary); }
      .dp-bad { color: var(--dsw-alias-state-error-primary); }
      .dp-steps { padding: 6px 10px; overflow: auto; max-height: 30vh; }
      .dp-step { display: flex; align-items: center; gap: 8px; padding: 3px 0; font-size: 13px; }
      .dp-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--dsw-alias-label-tertiary); flex: none; }
      .dp-dot.ok { background: var(--dsw-alias-state-business-primary); }
      .dp-dot.bad { background: var(--dsw-alias-state-error-primary); }
      .dp-pre { margin: 0; padding: 8px 10px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 12px; line-height: 1.5; white-space: pre-wrap; word-break: break-all; overflow: auto; max-height: 32vh;
        color: var(--dsw-alias-label-secondary); }
      .dp-empty { padding: 18px 10px; text-align: center; color: var(--dsw-alias-label-tertiary); font-size: 13px; }
      .dp-table { width: 100%; border-collapse: collapse; font-size: 13px; }
      .dp-table th, .dp-table td { text-align: left; padding: 5px 10px; border-bottom: 1px solid var(--dsw-alias-border-l3); vertical-align: top; }
      .dp-table th { color: var(--dsw-alias-label-tertiary); font-weight: 500; }
      .dp-md { padding: 10px 14px; overflow: auto; max-height: 56vh; font-size: 13px; line-height: 1.6; }
      .dp-md h1 { font-size: 17px; margin: 6px 0 10px; }
      .dp-md h2 { font-size: 14px; margin: 14px 0 6px; color: var(--dsw-alias-label-secondary); }
      .dp-md code { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 12px; }
      .dp-md pre { overflow: auto; padding: 8px; border-radius: 6px; background: var(--dsw-alias-bg-skeleton); }
      .dp-md table { border-collapse: collapse; }
      .dp-md th, .dp-md td { border: 1px solid var(--dsw-alias-border-l3); padding: 4px 8px; }
      .dp-err { padding: 10px; color: var(--dsw-alias-state-error-primary); font-size: 13px; }
    `

    let styleInjected = false
    function ensureStyle() {
      if (styleInjected) return
      styleInjected = true
      try {
        const style = document.createElement('style')
        style.setAttribute('data-dsh-deploy-plugin', '1')
        style.textContent = CSS
        document.head.appendChild(style)
      } catch { /* headless render */ }
    }

    function fmtTime(value) {
      if (!value) return '-'
      const date = new Date(value)
      return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString()
    }

    function statusClass(status) {
      if (status === 'success' || status === 'active') return 'dp-ok'
      if (status === 'failed' || status === 'rolled_back') return 'dp-bad'
      return 'dp-dim'
    }

    function statusText(status, t) {
      const map = { success: '✓', active: '●', failed: '✗', rolled_back: '↩', running: '…', building: '…' }
      return map[status] ? map[status] + ' ' + status : (status || '-')
    }

    /** Minimal Markdown → HTML for the report view (headings, tables, fences, lists). */
    function mdToHtml(source) {
      const lines = String(source || '').split(/\r?\n/)
      const out = []
      let inCode = false
      let inList = false
      let table = []

      const inline = (text) => text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/`([^`]+)`/g, '<code>$1</code>')

      const flushTable = () => {
        if (!table.length) return
        let html = '<table>'
        table.forEach((row, index) => {
          if (index === 1) return
          const cells = row.replace(/^\||\|$/g, '').split('|')
          html += '<tr>'
          cells.forEach((cell) => {
            const tag = index === 0 ? 'th' : 'td'
            html += '<' + tag + '>' + inline(cell.trim()) + '</' + tag + '>'
          })
          html += '</tr>'
        })
        html += '</table>'
        out.push(html)
        table = []
      }

      for (const line of lines) {
        if (/^```/.test(line)) {
          flushTable()
          if (inList) { out.push('</ul>'); inList = false }
          out.push(inCode ? '</code></pre>' : '<pre><code>')
          inCode = !inCode
          continue
        }
        if (inCode) { out.push(line.replace(/&/g, '&amp;').replace(/</g, '&lt;')); continue }
        if (/^\|/.test(line)) { table.push(line); continue }
        flushTable()
        const heading = /^(#{1,6})\s+(.*)$/.exec(line)
        if (heading) {
          if (inList) { out.push('</ul>'); inList = false }
          const level = heading[1].length
          out.push('<h' + level + '>' + inline(heading[2]) + '</h' + level + '>')
          continue
        }
        if (/^---+$/.test(line.trim())) { out.push('<hr />'); continue }
        if (/^>\s?/.test(line)) { out.push('<blockquote>' + inline(line.replace(/^>\s?/, '')) + '</blockquote>'); continue }
        if (/^\s*[-*]\s+/.test(line)) {
          if (!inList) { out.push('<ul>'); inList = true }
          out.push('<li>' + inline(line.replace(/^\s*[-*]\s+/, '')) + '</li>')
          continue
        }
        if (inList) { out.push('</ul>'); inList = false }
        if (!line.trim()) continue
        out.push('<p>' + inline(line) + '</p>')
      }
      flushTable()
      if (inList) out.push('</ul>')
      if (inCode) out.push('</code></pre>')
      return out.join('')
    }

    function apiBase() {
      try {
        const stored = window.localStorage.getItem('dsh-deploy-dashboard')
        if (stored) return stored.replace(/\/$/, '')
      } catch { /* ignore */ }
      return DEFAULT_API
    }

    /**
     * \u4f18\u5148\u5728 DSH \u53f3\u4fa7\u8fb9\u680f\u7684\u5185\u7f6e\u6d4f\u89c8\u5668 tab \u91cc\u6253\u5f00\u9875\u9762\uff1b
     * \u6ca1\u6709\u8be5\u670d\u52a1\u65f6\u624d\u9000\u56de\u65b0\u7a97\u53e3\u3002
     * \u670d\u52a1\u540d\u662f `sidebarRight`\uff08@deepseek-ai/dsh-client-ui-sidebar-right\uff09\uff0c
     * tab \u79cd\u7c7b `browser` \u7531 @deepseek-ai/dsh-client-ui-sidebar-browser \u63d0\u4f9b\u3002
     */
    function sidebarRight() {
      const ctx = hostCtx
      if (!ctx) return null
      try {
        if (typeof ctx.get === 'function') {
          const service = ctx.get('sidebarRight')
          if (service) return service
        }
      } catch { /* fall through */ }
      try {
        return ctx.sidebarRight || null
      } catch {
        return null
      }
    }

    function openInSidebar(url) {
      const service = sidebarRight()
      try {
        if (service && typeof service.openTab === 'function') {
          service.openTab('browser', { params: { url }, revealIfOpened: true })
          return true
        }
      } catch { /* fall through to a normal window */ }
      try {
        window.open(url, '_blank', 'noopener,noreferrer')
        return false
      } catch {
        return false
      }
    }

    function useJson(path, deps) {
      const [state, setState] = React.useState({ loading: true, data: null, error: '' })
      React.useEffect(() => {
        let alive = true
        const tick = () => {
          fetch(apiBase() + path)
            .then(response => (response.ok ? response.json() : Promise.reject(new Error('HTTP ' + response.status))))
            .then(data => { if (alive) setState({ loading: false, data, error: '' }) })
            .catch(error => { if (alive) setState({ loading: false, data: null, error: String(error.message || error) }) })
        }
        tick()
        const timer = setInterval(tick, 2000)
        return () => { alive = false; clearInterval(timer) }
      }, deps || [path])
      return state
    }

    function ErrorBoundary(props) {
      const [error, setError] = React.useState('')
      if (error) {
        return h('div', { className: 'dp-root' },
          h('div', { className: 'dp-err' }, '\u90e8\u7f72\u9762\u677f\u6e32\u67d3\u5931\u8d25\uff1a', error),
          h('button', { className: 'dp-btn', onClick: () => setError('') }, '\u91cd\u8bd5'))
      }
      try {
        return props.children()
      } catch (caught) {
        setError(String(caught && caught.message || caught))
        return null
      }
    }

    function DeployPage(props) {
      const t = props.t || TEXT.zh
      ensureStyle()
      const [tab, setTab] = React.useState('jobs')
      const [jobId, setJobId] = React.useState('')
      const [reportKey, setReportKey] = React.useState('')
      const state = useJson('/api/state')

      // \u9ed8\u8ba4\u884c\u4e3a\uff1a\u9996\u6b21\u6253\u5f00\u9762\u677f\u65f6\uff0c\u628a\u5b8c\u6574\u9762\u677f\u9875\u9762\u653e\u8fdb\u4fa7\u8fb9\u680f\u6d4f\u89c8\u5668 tab\uff08\u6bcf\u4e2a\u4f1a\u8bdd\u53ea\u5f00\u4e00\u6b21\uff09\u3002
      React.useEffect(() => {
        const key = 'dsh-deploy-sidebar-opened'
        try {
          if (window.sessionStorage.getItem(key)) return
          window.sessionStorage.setItem(key, '1')
        } catch { /* ignore */ }
        openInSidebar(apiBase() + '/')
      }, [])

      const data = state.data || { overview: {}, jobs: [], projects: [], servers: [], history: [], reports: [] }
      const ov = data.overview || data.counts || {}
      const pending = (data.history || []).filter(row => row.status === 'awaiting_confirm')
      const [busy, setBusy] = React.useState('')
      const [note, setNote] = React.useState('')
      const confirmDeploy = (row, sandbox) => {
        setBusy(row.releaseId)
        setNote('')
        fetch(apiBase() + '/api/confirm', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ projectId: row.projectId, releaseId: row.releaseId, sandbox: sandbox || '' }),
        })
          .then(response => (response.ok ? response.json() : Promise.reject(new Error('HTTP ' + response.status))))
          .then(result => {
            setNote((result.notes || []).join(' ') || t.confirmed)
            setBusy('')
          })
          .catch(error => { setNote(String(error.message || error)); setBusy('') })
      }
      const jobDetail = useJson(jobId ? '/api/jobs/' + encodeURIComponent(jobId) : '/api/state', [jobId])
      const reportDetail = useJson(
        reportKey ? '/api/reports/' + reportKey.split('/').map(encodeURIComponent).join('/') : '/api/state',
        [reportKey],
      )

      const cards = [
        [t.servers, ov.servers || 0],
        [t.projects, ov.projects || 0],
        [t.running, (data.jobs || []).filter(job => job.status === 'running').length],
        [t.awaiting || '\u5f85\u786e\u8ba4', ov.awaitingConfirm || 0],
        [t.history, ov.releases || 0],
        [t.reports, ov.reports || 0],
      ]

      const head = h('div', { className: 'dp-head' },
        h('div', { className: 'dp-title' }, t.title),
        h('div', { className: 'dp-badge ' + (state.error ? 'dp-bad' : 'dp-dim') },
          state.error ? t.offline : t.connected + ' · ' + fmtTime(data.generatedAt)),
        h('div', { className: 'dp-spacer' }),
        h('button', { className: 'dp-btn', onClick: () => openInSidebar(apiBase() + '/') },
          t.openInSidebar || '\u5728\u4fa7\u8fb9\u680f\u6d4f\u89c8\u5668\u4e2d\u6253\u5f00'),
        h('button', { className: 'dp-btn', onClick: () => window.location.reload() }, t.refresh))

      const cardRow = h('div', { className: 'dp-cards' },
        cards.map(([key, value]) => h('div', { className: 'dp-card', key },
          h('div', { className: 'k' }, key),
          h('div', { className: 'v' }, value))))

      const tabs = h('div', { className: 'dp-tabs' },
        [['jobs', t.jobs], ['projects', t.projects], ['reports', t.reports]].map(([key, label]) =>
          h('div', {
            key,
            className: 'dp-tab' + (tab === key ? ' on' : ''),
            onClick: () => setTab(key),
          }, label)))

      let body = null
      if (tab === 'jobs') body = renderJobs()
      else if (tab === 'projects') body = renderProjects()
      else body = renderReports()

      function renderJobs() {
        const list = (data.jobs || []).length
          ? h('ul', { className: 'dp-list' }, data.jobs.map(job => h('li', {
              key: job.releaseId,
              className: jobId === job.releaseId ? 'on' : '',
              onClick: () => setJobId(job.releaseId),
            },
              h('div', { className: statusClass(job.status) + ' dp-mono' },
                (job.projectId || '-') + ' · ' + statusText(job.status, t)),
              h('div', { className: 'dp-dim dp-mono' }, job.releaseId),
              h('div', { className: 'dp-dim dp-mono' },
                (job.currentStep || '') + ' · ' + fmtTime(job.updatedAt)))))
          : h('div', { className: 'dp-empty' }, t.emptyJobs)

        const detail = jobDetail.data && jobDetail.data.events
          ? h('div', null,
              h('div', { className: 'dp-steps' },
                jobDetail.data.events.filter(event => event.type === 'step').map((event, index) =>
                  h('div', { className: 'dp-step', key: index },
                    h('span', { className: 'dp-dot ' + (event.ok ? 'ok' : 'bad') }),
                    h('span', null, event.step),
                    h('span', { className: 'dp-spacer', style: { flex: 1 } }),
                    h('span', { className: 'dp-dim dp-mono' }, Number(event.duration || 0).toFixed(1) + 's')))),
              h('pre', { className: 'dp-pre' },
                jobDetail.data.events.filter(event => event.type === 'log')
                  .map(event => event.message).join('').slice(-20000) || '(no log output)'))
          : h('div', { className: 'dp-empty' }, t.selectJob)

        return h('div', { className: 'dp-cols' },
          h('div', { className: 'dp-panel' }, h('h2', null, t.jobs), list),
          h('div', { className: 'dp-panel' },
            h('h2', null, jobId ? jobId : t.steps),
            detail))
      }

      function renderProjects() {
        if (!(data.projects || []).length) return h('div', { className: 'dp-empty' }, '—')
        return h('div', { className: 'dp-panel' },
          h('table', { className: 'dp-table' },
            h('thead', null, h('tr', null,
              ['id', t.mode, t.buildOn, t.remotePath, t.current, t.envKeys].map(key => h('th', { key }, key)))),
            h('tbody', null, data.projects.map(project => h('tr', { key: project.id },
              h('td', { className: 'dp-mono' }, project.name || project.id),
              h('td', { className: 'dp-mono' }, project.hasRepo ? (project.hasLocalPath ? 'upload | git' : 'git') : 'upload'),
              h('td', null, project.buildOn === 'local' ? 'local sandbox' : 'server'),
              h('td', { className: 'dp-mono' }, project.remotePath),
              h('td', { className: 'dp-mono' }, project.activeRelease ? project.activeRelease.id : '-'),
              h('td', { className: 'dp-mono dp-dim' }, (project.envKeys || []).join(', ')))))))
      }

      function renderReports() {
        const list = (data.reports || []).length
          ? h('ul', { className: 'dp-list' }, data.reports.map(report => {
              const key = report.projectId + '/' + report.releaseId
              return h('li', {
                key,
                className: reportKey === key ? 'on' : '',
                onClick: () => setReportKey(key),
              },
                h('div', { className: 'dp-mono' }, report.title || report.releaseId),
                h('div', { className: 'dp-dim dp-mono' }, report.releaseId + ' · ' + report.projectId + ' · ' + fmtTime(report.updatedAt)),
                h('div', { className: 'dp-dim dp-mono' },
                  ['report', 'permissions'].map(kind => h('a', {
                    key: kind,
                    href: apiBase() + (kind === 'permissions' ? '/api/permissions/' : '/api/reports/') +
                      encodeURIComponent(report.projectId) + '/' + encodeURIComponent(report.releaseId) + '?format=md',
                    rel: 'noreferrer',
                    style: { marginRight: '8px' },
                    onClick: event => {
                      // \u70b9\u201c\u539f\u6587\u201d\u4e5f\u8d70\u4fa7\u8fb9\u680f\u6d4f\u89c8\u5668\uff0c\u4e0d\u518d\u5f39\u65b0\u7a97\u53e3\u3002
                      if (event) event.preventDefault()
                      openInSidebar(apiBase() + (kind === 'permissions' ? '/api/permissions/' : '/api/reports/') +
                        encodeURIComponent(report.projectId) + '/' + encodeURIComponent(report.releaseId) + '?format=md')
                    },
                  }, kind === 'permissions' ? '\u6743\u9650' : '\u62a5\u544a'))))
            }))
          : h('div', { className: 'dp-empty' }, t.emptyReports)

        const markdown = reportDetail.data && reportDetail.data.markdown
        const view = markdown
          ? h('div', { className: 'dp-md', dangerouslySetInnerHTML: { __html: mdToHtml(markdown) } })
          : h('div', { className: 'dp-empty' }, t.selectReport)

        return h('div', { className: 'dp-cols' },
          h('div', { className: 'dp-panel' }, h('h2', null, t.reports), list),
          h('div', { className: 'dp-panel' }, h('h2', null, reportKey || t.reports), view))
      }

      const pendingCard = pending.length
        ? h('div', { className: 'dp-panel', style: { borderColor: 'var(--dsw-alias-border-warning, #b7791f)' } },
            h('h2', null, (t.awaiting || '\u5f85\u786e\u8ba4') + ' (' + pending.length + ')'),
            h('div', { className: 'dp-dim' }, t.confirmHint || ''),
            pending.map(row => h('div', { key: row.releaseId, className: 'dp-row', style: { display: 'flex', gap: '8px', alignItems: 'center', padding: '4px 0' } },
              h('span', { className: 'dp-mono' }, (row.projectName || row.projectId) + ' · ' + row.releaseId),
              h('span', { className: 'dp-spacer', style: { flex: 1 } }),
              h('button', { className: 'dp-btn', disabled: busy === row.releaseId, onClick: () => confirmDeploy(row, '') }, t.confirm || '\u786e\u8ba4\u90e8\u7f72\u5b8c\u6210'),
              row.sandboxPath
                ? h('button', { className: 'dp-btn', disabled: busy === row.releaseId, onClick: () => confirmDeploy(row, 'remove') }, t.dropSandbox || '\u6e05\u9664\u6c99\u7bb1')
                : null,
              row.sandboxPath
                ? h('button', { className: 'dp-btn', disabled: busy === row.releaseId, onClick: () => confirmDeploy(row, 'keep') }, t.keepSandbox || '\u4fdd\u7559\u6c99\u7bb1')
                : null)),
            note ? h('div', { className: 'dp-dim' }, note) : null)
        : null

      return h('div', { className: 'dp-root' }, head, cardRow, pendingCard, tabs, body,
        h('div', { className: 'dp-dim', style: { fontSize: '12px' } },
          t.hint + ' · ' + apiBase()))
    }

    function PanelIcon() {
      return h('svg', { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8 },
        h('path', { d: 'M4 7h16M4 12h10M4 17h7' }),
        h('circle', { cx: 18.5, cy: 17.5, r: 2.5 }))
    }

    function DeployPageSlot(props) {
      const t = props.t || TEXT.zh
      return h(ErrorBoundary, null, () => h(DeployPage, { ...props, t }))
    }

    return {
      inject: ['slots', 'layout'],
      apply(ctx) {
        hostCtx = ctx
        const t = pickLocale(ctx)
        const store = typeof ctx.slots.createStore === 'function' ? ctx.slots.createStore({}) : undefined

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NS,
          store,
        }, DeployPageSlot))

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 40,
          label: () => t.panel,
          locale: NS,
        }, PanelIcon))
      },
    }
  },
})
