if (location.pathname.replace(/\/$/, '') === '/demo') {
  ;(() => {
    const go = (path) => {
      if (location.hash === '#' + path) render()
      else location.hash = path
    }
    const formData = [
      ['Roof repair quote', 'Northside Roofing', 136, 'WordPress'],
      ['Book a consultation', 'Juniper Studio', 82, 'Cleartify'],
      ['Request an estimate', 'Clearwater HVAC', 58, 'WordPress'],
      ['Contact our team', 'Northside Roofing', 38, 'Cleartify'],
    ]
    let people = [
      ['Maya Chen', 0, 'Owner mismatch', '5 min ago', 'East team', 'West team'],
      ['Liam Parker', 1, 'Unassigned', '22 min ago', 'Studio team', 'No owner'],
      ['Sofia Rivera', 2, 'Missing in CRM', '1 hr ago', 'Service team', 'No match'],
      ['Owen Brooks', 0, 'Verified', '2 hrs ago', 'East team', 'East team'],
      ['Amelia Ellis', 3, 'Verified', '3 hrs ago', 'Office team', 'Office team'],
      ['Jordan Kim', 1, 'Verified', '4 hrs ago', 'Studio team', 'Studio team'],
    ]
    let rules = [
      ['Check quote assignments', 0, 'Owner mismatch', 'Create review task', true, 124],
      ['Assign a consultation', 1, 'Unassigned', 'Notify team', true, 75],
      ['Flag a missing estimate', 2, 'Missing in CRM', 'Create review task', true, 54],
    ]
    const workspaces = ['All clients', 'Northside Roofing', 'Juniper Studio', 'Clearwater HVAC']
    let ws = 0,
      view = '',
      filter = 'All',
      noted = false,
      events = [],
      collapsed = false,
      openMenu = ''
    const within = (i) => ws === 0 || formData[i][1] === workspaces[ws]
    const flagged = (p) => p[2] !== 'Verified'
    const review = () => people.filter((p) => within(p[1]) && flagged(p))
    const ava = (n) =>
      `<span class="avatar c${n.charCodeAt(0) % 5}">${esc(
        n
          .split(' ')
          .map((p) => p[0])
          .slice(0, 2)
          .join(''),
      )}</span>`
    const item = (route, name, ico) =>
      a(
        'go:' + route,
        ic(ico) + name,
        'sidebtn ' + (view === route ? 'on' : ''),
        view === route ? 'aria-current="page"' : '',
      )
    function shell() {
      let name = {
        dashboard: 'Overview',
        forms: 'Forms',
        leads: 'Leads',
        forge: 'Forge',
        integrations: 'Integrations',
      }[view]
      let body = {
        dashboard: overview,
        forms: forms,
        leads: leads,
        forge: forge,
        integrations: connections,
      }[view]()
      return `<div class="workspace ${collapsed ? 'collapsed' : ''}"><div class="curtain" data-act="pane"></div>
<aside><div class="brandrow">${logo}${a('pane', ic('x'), 'plain mob', 'aria-label="Close sidebar"')}</div>
<div class="dd client">${a('menu:clients', ic('building') + '<span>' + workspaces[ws] + '</span>' + ic('down', 16), 'selector', 'aria-expanded="false"')}<div id="clients" class="popup" hidden>${workspaces.map((w, i) => a('ws:' + i, w + (i === ws ? ic('check', 16) : ''), 'choice')).join('')}</div></div>
<div class="sidesection">${item('dashboard', 'Overview', 'grid')}</div>
<div class="sidesection"><h2>Apps</h2>${apps.map((n) => item(n.toLowerCase(), n, n)).join('')}</div>
<div class="sidesection"><h2>Workspace</h2>${item('integrations', 'Integrations', 'link')}${a('settings', ic('gear') + 'Settings', 'sidebtn')}</div>
<div class="bottom">${a('help', ic('help') + 'Help & support', 'sidebtn')}${a('go:home', ic('globe') + 'Exit demo', 'sidebtn')}</div>
</aside>
<div class="desk"><header class="topbar">${a('pane', ic('pane', 21), 'plain', 'aria-label="Toggle sidebar"')}<b>${name} <small class="demo-tag">Demo</small></b>
<div class="actions">${a('search', ic('search', 18) + '<span>Search workspace</span><kbd>⌘ K</kbd>', 'search', 'aria-label="Search workspace"')}
${a('alerts', ic('bell', 21) + (noted || !review().length ? '' : '<em></em>'), 'plain alerts', 'aria-label="Notifications"')}
<div class="dd">${a('menu:user', '<span class="avatar me">AR</span>' + ic('down', 15), 'user', 'aria-label="Alex Rivera account" aria-expanded="false"')}<div id="user" class="popup" hidden><b>Alex Rivera</b><small>Demo workspace</small><hr>${a('settings', 'Settings', 'choice')}${a('go:home', 'Leave demo', 'choice')}</div></div></div></header>
<main class="content" id="content">${body}</main></div></div>`
    }

    function volume() {
      const all = [
        6, 4, 8, 7, 3, 9, 6, 4, 7, 8, 10, 5, 7, 6, 8, 11, 6, 9, 14, 7, 10, 15, 11, 13, 21, 18, 27, 20,
        32, 24,
      ].slice(-days)
      return all.map((n, i) => {
        let one = Math.round(n * 0.52),
          two = Math.round(n * 0.27)
        return (
          [n, one, two, n - one - two][ws] +
          (i === days - 1 ? people.filter((p) => within(p[1]) && p[3] === 'Just now').length : 0)
        )
      })
    }
    function chart() {
      const data = volume(),
        W = 550,
        H = 154,
        step = Math.ceil(Math.max(...data) / 4 / 2) * 2
      const pts = data.map((v, i) => [(i / (days - 1)) * W, H - (v / (4 * step)) * H])
      let d = 'M' + pts[0].join(',')
      for (let i = 1; i < pts.length; i++) {
        let [x, y] = pts[i],
          [px, py] = pts[i - 1],
          mid = (px + x) / 2
        d += ` C${mid} ${py} ${mid} ${y} ${x} ${y}`
      }
      const date = (i) =>
        new Date(2026, 11, 29 - days + i).toLocaleString('en-US', { month: 'short', day: 'numeric' })
      let labels = Array.from({ length: days === 7 ? 7 : 6 }, (_, i) =>
        Math.round((i * (days - 1)) / (days === 7 ? 6 : 5)),
      )
      return `<div class="panel graph"><div class="paneltop"><h2>Lead activity</h2>${ranges()}</div><div class="total"><strong>${data.reduce((x, y) => x + y, 0)}</strong><span>New leads</span></div>
<div class="plot">${[0, 1, 2, 3, 4].map((k) => `<span class="axis" style="bottom:${25 * k}%"><i>${step * k}</i></span>`).join('')}
<svg aria-hidden="true" viewBox="0 0 550 154" preserveAspectRatio="none"><defs><linearGradient id="area" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#5977ff" stop-opacity=".32"/><stop offset="100%" stop-color="#5977ff" stop-opacity=".02"/></linearGradient></defs><path d="${d} L550 154H0Z" fill="url(#area)"/><path d="${d}" fill="none" stroke="#435efa" stroke-width="3.3" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>
${pts.map(([x, y], i) => `<span class="point" tabindex="0" aria-label="${date(i)}, ${data[i]} leads" style="left:${(x / W) * 100}%;top:${(y / H) * 100}%"><span>${date(i)} · ${data[i]}</span></span>`).join('')}
${labels.map((i, k) => `<span class="date" style="left:${(i / (days - 1)) * 100}%">${date(i)}</span>`).join('')}</div></div>`
    }
    function reviewRows() {
      return (
        review()
          .map((p) =>
            a(
              'lead:' + people.indexOf(p),
              ava(p[0]) +
                `<span class="rowtext"><b>${esc(p[0])}</b><small>${p[2]}</small></span><small class="time">${p[3]}</small>`,
              'reviewrow',
            ),
          )
          .join('') || `<div class="empty">${ic('check')} No leads need review.</div>`
      )
    }
    function overview() {
      const n = review().length
      let cap = [
        countText(formData.filter((_, i) => within(i)).length, 'active form'),
        n + ' to review',
        countText(rules.filter((r) => r[4] && within(r[1])).length, 'active workflow'),
      ]
      const rec = [
        ...events,
        ['Forge', 'Review task opened for Maya Chen', 0, 'lead:0', '5 min ago'],
        ['Forms', 'New roof repair quote from Maya Chen', 0, 'form:0', '10 min ago'],
        ['Leads', 'Liam Parker needs an owner', 1, 'lead:1', '22 min ago'],
        ['Forms', 'New estimate request from Sofia Rivera', 2, 'form:2', '1 hr ago'],
        ['Leads', 'Owen Brooks assigned to East team', 0, 'lead:3', '2 hrs ago'],
      ].filter((t) => within(t[2]))
      return (
        heading(
          'Welcome back, Alex',
          ws ? workspaces[ws] + ' · Demo workspace' : 'Demo workspace · All records are examples.',
          `<div class="dd">${a('menu:create', ic('plus', 18) + 'Create ' + ic('down', 16), 'btn primary', 'aria-expanded="false"')}<div id="create" class="popup" hidden>${apps.map((x, i) => a(['newform', 'newlead', 'newrule'][i], boxIcon(x) + ['New form', 'New lead', 'New workflow'][i], 'choice')).join('')}</div></div>`,
        ) +
        `<section class="launchers">${apps.map((x, i) => a('go:' + x.toLowerCase(), `<span><b>${x}</b><span>${cap[i].replace('active workflow', '<i class="longstat">active </i>workflow')}</span><strong>Open ${x}</strong></span>${miniArt(x)}`, 'launch ' + x)).join('')}</section>
<div class="midgrid">${chart()}<section class="panel attention"><div class="paneltop"><h2>Needs review <span class="count">${n}</span></h2>${a('review', 'View all', 'textbtn')}</div>${reviewRows()}</section></div>
<section class="panel history"><div class="paneltop"><h2>Recent activity</h2><small>Demo data</small></div>
${rec
  .slice(0, 6)
  .map(([prod, title, id, act, time]) =>
    a(
      act,
      boxIcon(prod) +
        `<span>${esc(title)}</span><small>${formData[id][1]}</small><small>${time}</small>`,
      'historyrow',
    ),
  )
  .join('')}</section>`
      )
    }
    function forms() {
      return (
        heading(
          'Forms',
          'Collect inquiries from your website or a hosted form.',
          primary('newform', 'New form'),
        ) +
        `<section class="formgrid">${formData.map(([name, client, n, host], i) => (within(i) ? a('form:' + i, `<span class="row">${boxIcon('Forms')}<span class="status">Active</span></span><h2>${esc(name)}</h2><p>${client}</p><div class="fmeta"><b>${countText(n, 'submission')}</b><span>${host}</span></div>`, 'panel formcard') : '')).join('')}</section>`
      )
    }
    const state = (s) => `<span class="status ${s === 'Verified' ? '' : 'warn'}">${s}</span>`
    function leads() {
      const arr = people
        .map((p, i) => [p, i])
        .filter(
          ([p, i]) => within(p[1]) && (filter === 'All' || flagged(p) === (filter === 'Needs review')),
        )
        .sort((a, b) => (b[0][3] === 'Just now') - (a[0][3] === 'Just now'))
      return (
        heading(
          'Leads',
          'Check each inquiry against its assignment in the CRM.',
          primary('newlead', 'New lead'),
        ) +
        `<div class="filters">${['All', 'Needs review', 'Verified'].map((f) => a('filter:' + f, f, filter === f ? 'active' : '')).join('')}</div>
<section class="panel table"><div class="trow headings"><span>Lead</span><span>Form</span><span>CRM status</span><span>Received</span></div>
${arr.map(([[name, id, s, time], i]) => a('lead:' + i, `<span class="row">${ava(name)}<span class="rowtext"><b>${esc(name)}</b><small>${formData[id][1]}</small></span></span><span>${esc(formData[id][0])}</span><span>${state(s)}</span><small>${time}</small>`, 'trow')).join('') || '<div class="empty">No leads match this filter.</div>'}</section>`
      )
    }
    function forge() {
      return (
        heading(
          'Forge',
          'Build rules for the handoffs between forms and your CRM.',
          primary('newrule', 'New workflow'),
        ) +
        `<div class="rulelist">${rules.map(([name, id, cond, act, enabled, runs], i) => (within(id) ? `<article class="panel rule"><div class="paneltop"><div class="row">${boxIcon('Forge')}<div><h2>${esc(name)}</h2><small>${formData[id][1]} · ${countText(runs, 'run')}</small></div></div>${a('toggle:' + i, (enabled ? 'Active' : 'Paused') + '<span></span>', 'toggle', 'role="switch" aria-label="Enable ' + esc(name) + '" aria-checked="' + enabled + '"')}</div>${a('rule:' + i, `<span>${ic('Forms')}${esc(formData[id][0])}</span><i></i><span>${ic('Leads')}${cond}</span><i></i><span>${ic('Forge')}${act}</span>`, 'pipeline')}<div class="rulefoot">${a('rule:' + i, 'Edit workflow', 'textbtn')}${a('test:' + i, ic('play', 17) + 'Test rule', 'textbtn')}</div></article>` : '')).join('')}</div>`
      )
    }
    function connections() {
      return (
        heading('Integrations', 'Explore how Cleartify would work with your tools.') +
        `<section class="formgrid">${marks.map((x, i) => a('info:' + i, `<div class="row">${integrationMark(x)}<h2>${x}</h2></div><p>${descriptions[i]}</p><div class="fmeta">${i < 2 ? 'In this demo' : 'Planned integration'}</div>`, 'panel formcard')).join('')}</section>`
      )
    }

    const field = (label, html) => `<label class="field">${label}${html}</label>`
    const inp = (key, v = '', ph = '') =>
      `<input name="${key}" placeholder="${ph}" required maxlength="55" pattern=".*[^ ].*" value="${esc(v)}" autocomplete="off">`
    const opts = (key, arr, sel) =>
      `<span class="sel"><select name="${key}">${arr.map((v) => `<option ${v === sel ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>${ic('down', 17)}</span>`
    const formPick = (sel = -1) =>
      field(
        'Source form',
        `<span class="sel"><select name="id">${formData.map(([name, cl], i) => (within(i) ? `<option value="${i}" ${sel === i ? 'selected' : ''}>${esc(name)} · ${cl}</option>` : '')).join('')}</select>${ic('down', 17)}</span>`,
      )
    const editor = (kind, body, cta) =>
      `<form data-kind="${kind}">${body}<small>Demo only. Changes last until the page reloads.</small>${actions(a('close', 'Cancel', 'btn light'), `<button class="btn primary">${cta}</button>`)}</form>`
    function showLead(i) {
      const [name, id, status, time, expected, actual] = people[i]
      const rule = rules.findIndex((x) => x[1] === id && x[2] === status)
      modal(
        name,
        `<div class="paneltop">${state(status)}<small>Request #${String(i + 421).padStart(4, '0')}</small></div>
<p>${formData[id][1]} · ${time}</p>
<div class="detail">${a('form:' + id, boxIcon('Forms') + '<span class="rowtext"><b>' + esc(formData[id][0]) + '</b><small>Received through ' + formData[id][3] + '</small></span>', 'choice')}
<div class="choice">${boxIcon('Leads')}<span class="rowtext"><b>${actual} in HubSpot</b><small>Expected owner · ${expected}</small></span></div>
${rule >= 0 ? a('rule:' + rule, boxIcon('Forge') + '<span class="rowtext"><b>' + esc(rules[rule][0]) + '</b><small>' + rules[rule][3] + ' · ' + (rules[rule][4] ? 'Active' : 'Paused') + '</small></span>', 'choice') : ''}</div>
<p>${status === 'Verified' ? 'The assigned team matches the form’s routing rule.' : 'Simulate updating the contact in HubSpot and checking again. This won’t change a real CRM.'}</p>
${actions(a('go:leads', 'All leads', 'btn light'), status === 'Verified' ? a('close', 'Done', 'btn primary') : a('fix:' + i, 'Simulate fix & recheck', 'btn primary'))}`,
      )
    }
    function editRule(i) {
      let r = rules[i] || ['', -1, 'Owner mismatch', 'Create review task']
      modal(
        rules[i] ? 'Edit workflow' : 'New workflow',
        editor(
          'rule:' + i,
          field('Workflow name', inp('name', r[0], 'Check new inquiries')) +
            formPick(r[1]) +
            field(
              'If, after five minutes, the status is',
              opts('when', ['Owner mismatch', 'Unassigned', 'Missing in CRM'], r[2]),
            ) +
            field(
              'Then',
              opts('then', ['Create review task', 'Notify team', 'Flag for follow-up'], r[3]),
            ),
          rules[i] ? 'Save workflow' : 'Create workflow',
        ),
      )
    }
    function searchResults(v = '') {
      const results = [
        ...apps.map((x) => ['go:' + x.toLowerCase(), x, x]),
        ...formData.flatMap((f, i) => (within(i) ? [['form:' + i, 'Forms', f[0]]] : [])),
        ...people.flatMap((p, i) => (within(p[1]) ? [['lead:' + i, 'Leads', p[0]]] : [])),
        ...rules.flatMap((r, i) => (within(r[1]) ? [['rule:' + i, 'Forge', r[0]]] : [])),
      ]
      return (
        results
          .filter((t) => t[2].toLowerCase().includes(v.toLowerCase()))
          .map(([act, app, n]) => a(act, boxIcon(app) + esc(n), 'choice'))
          .join('') || '<p>No matching items.</p>'
      )
    }
    function dismiss() {
      document.querySelectorAll('.popup').forEach((p) => (p.hidden = true))
      document
        .querySelectorAll('[aria-expanded]')
        .forEach((p) => p.setAttribute('aria-expanded', 'false'))
      openMenu = ''
    }
    function act(code, el) {
      const [kind, s] = code.split(':'),
        i = Number(s)
      if (kind === 'menu') {
        const was = openMenu
        dismiss()
        if (was !== s) {
          $('#' + s).hidden = false
          el.setAttribute('aria-expanded', 'true')
          openMenu = s
        }
        return
      }
      dismiss()
      switch (kind) {
        case 'go':
          if (s === 'home') {
            location.assign('/')
            break
          }
          filter = 'All'
          closeModal()
          go(s)
          break
        case 'info':
          modal(
            marks[i],
            `<div class="integration-detail">${integrationMark(marks[i])}<b>${i < 2 ? 'Simulated connection' : 'Proposed integration'}</b></div><p>${descriptions[i]}</p><small>No external accounts are connected in this demo.</small>${actions(a('go:' + ['forms', 'leads', 'leads', 'forge', 'forge', 'forge'][i], 'Explore ' + (i === 0 ? 'Forms' : i < 3 ? 'Leads' : 'Forge'), 'btn primary'))}`,
          )
          break
        case 'close':
          closeModal()
          break
        case 'pane':
          if (matchMedia('(max-width:900px)').matches) $('.workspace').classList.toggle('drawer')
          else {
            collapsed = !collapsed
            $('.workspace').classList.toggle('collapsed', collapsed)
          }
          break
        case 'ws':
          ws = i
          filter = 'All'
          render()
          break
        case 'alerts':
          noted = true
          $('.alerts em')?.remove()
          modal('Notifications', reviewRows())
          break
        case 'settings':
          modal(
            'Workspace settings',
            `<div class="choice">${ava('Alex Rivera')}<div><b>Alex Rivera</b><small>Owner · Demo workspace</small></div></div>${editor('settings', field('Show data for', opts('client', workspaces, workspaces[ws])) + field('Lead activity period', opts('days', ['7 days', '14 days', '30 days'], days + ' days')), 'Save settings')}`,
          )
          break
        case 'help':
          modal(
            'Explore your workspace',
            '<p>Open Forms to send a sample quote request. In Leads, select Maya Chen to inspect a routing error and simulate fixing it. In Forge, test the rule behind the review task.</p><p>This preview uses fictional records. Reload to restore the original examples.</p>' +
              actions(a('go:forms', 'Open Forms', 'btn primary')),
          )
          break
        case 'search':
          modal(
            'Search workspace',
            '<input type="search" id="query" aria-label="Search workspace" placeholder="Find apps, forms, leads or workflows"><div class="results">' +
              searchResults() +
              '</div>',
          )
          break
        case 'form': {
          let [name, cl, n, src] = formData[i]
          modal(
            name,
            `<p>${cl} · ${src} · ${countText(n, 'submission')}</p>${people.some((p) => p[1] === i) ? '<h3>Recent inquiries</h3>' : ''}<div class="detail">${people
              .slice()
              .sort((p, q) => (q[3] === 'Just now') - (p[3] === 'Just now'))
              .map((p) =>
                p[1] === i
                  ? a(
                      'lead:' + people.indexOf(p),
                      ava(p[0]) +
                        `<span class="rowtext"><b>${esc(p[0])}</b><small>${p[2]}</small></span>`,
                      'choice',
                    )
                  : '',
              )
              .filter(Boolean)
              .slice(0, 4)
              .join('')}</div>${actions(a('sample:' + i, 'Send sample inquiry', 'btn primary'))}`,
          )
          break
        }
        case 'sample':
          newInquiry(i, 'Alex Morgan', 'Owner mismatch')
          break
        case 'newform':
          modal(
            'New form',
            editor(
              'form',
              field('Form name', inp('name', '', 'Request a quote')) +
                field(
                  'Client',
                  opts('client', ws ? [workspaces[ws]] : workspaces.slice(1), workspaces[ws]),
                ) +
                field('Source', opts('src', ['Cleartify', 'WordPress'])),
              'Create form',
            ),
          )
          break
        case 'newlead':
          modal(
            'New lead',
            editor(
              'lead',
              field('Sample name', inp('name', '', 'Alex Morgan')) +
                formPick() +
                field(
                  'Simulated CRM status',
                  opts('status', ['Verified', 'Owner mismatch', 'Unassigned', 'Missing in CRM']),
                ),
              'Add lead',
            ),
          )
          break
        case 'filter':
          filter = s
          render(false)
          break
        case 'review':
          filter = 'Needs review'
          go('leads')
          break
        case 'lead':
          showLead(i)
          break
        case 'fix': {
          const p = people[i]
          p[2] = 'Verified'
          p[5] = p[4]
          events.unshift(['Leads', p[0] + ' assigned to ' + p[4], p[1], 'lead:' + i, 'Just now'])
          closeModal()
          render(false)
          showLead(i)
          break
        }
        case 'newrule':
          editRule(-1)
          break
        case 'rule':
          editRule(i)
          break
        case 'toggle':
          rules[i][4] = !rules[i][4]
          render(false)
          toast(rules[i][4] ? 'Workflow enabled' : 'Workflow paused')
          break
        case 'test': {
          const [n, id, when, then, enabled] = rules[i],
            matches = people.filter((p) => p[1] === id && p[2] === when)
          modal(
            'Workflow preview',
            `<p>${esc(n)} · ${enabled ? 'Active' : 'Paused'}</p><h3>${countText(matches.length, 'matching lead')}</h3>${matches.map((p) => a('lead:' + people.indexOf(p), ava(p[0]) + esc(p[0]), 'choice')).join('')}<p>${matches.length ? 'Proposed action · ' + then : 'No sample inquiry from this form has the status “' + when + '”.'}</p><small>Preview only. No tasks or messages were sent.</small>${actions(a('rule:' + i, 'Edit workflow', 'btn light'), a('close', 'Done', 'btn primary'))}`,
          )
          break
        }
      }
    }
    function newInquiry(id, n, s) {
      let expected = ['East team', 'Studio team', 'Service team', 'Office team'][id] || 'Sales team',
        actual = {
          Verified: expected,
          Unassigned: 'No owner',
          'Missing in CRM': 'No match',
          'Owner mismatch': 'West team',
        }[s]
      let i = people.push([n, id, s, 'Just now', expected, actual]) - 1
      formData[id][2]++
      events.unshift(['Forms', 'New inquiry from ' + n, id, 'lead:' + i, 'Just now'])
      rules.forEach((r) => {
        if (r[1] === id && r[4]) {
          r[5]++
          if (r[2] === s) events.unshift(['Forge', r[3] + ' · ' + n, id, 'lead:' + i, 'Just now'])
        }
      })
      filter = 'All'
      closeModal()
      render(false)
      showLead(i)
    }
    document.addEventListener('submit', (e) => {
      e.preventDefault()
      const f = e.target,
        [k, i] = f.dataset.kind.split(':'),
        v = Object.fromEntries(new FormData(f)),
        id = +v.id
      if (v.name) v.name = v.name.trim()
      if (k === 'lead') return newInquiry(id, v.name, v.status)
      let msg = 'Settings saved',
        target = ''
      if (k === 'settings') {
        ws = workspaces.indexOf(v.client)
        days = parseInt(v.days)
        filter = 'All'
      }
      if (k === 'form') {
        formData.push([v.name, v.client, 0, v.src])
        msg = 'Form created'
        target = 'forms'
      }
      if (k === 'rule') {
        const r = [v.name, id, v.when, v.then, rules[i]?.[4] ?? true, rules[i]?.[5] || 0]
        if (i < 0) rules.push(r)
        else rules[i] = r
        msg = 'Workflow saved'
        target = 'forge'
      }
      closeModal()
      if (target && target !== view) go(target)
      else render(false)
      toast(msg)
    })
    document.addEventListener('click', (e) => {
      const el = e.target.closest('[data-act]')
      if (el) act(el.dataset.act, el)
      else dismiss()
    })
    document.addEventListener('input', (e) => {
      if (e.target.id === 'query') $('.results').innerHTML = searchResults(e.target.value)
    })
    document.addEventListener('change', (e) => {
      if (e.target.id === 'days') {
        days = +e.target.value
        $('.graph').outerHTML = chart()
        $('#days').focus({ preventScroll: true })
      }
    })
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        dismiss()
        $('.workspace')?.classList.remove('drawer')
      }
      if (view !== 'home' && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        act('search')
      }
    })
    function render(scroll = true) {
      closeModal()
      openMenu = ''
      view = location.hash.slice(1).toLowerCase()
      if (!['dashboard', 'forms', 'leads', 'forge', 'integrations'].includes(view)) view = 'dashboard'
      document.title = view.charAt(0).toUpperCase() + view.slice(1) + ' | Cleartify'
      $('#app').innerHTML = shell()

      if (scroll) window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', () => render())
    render()
  })()
}
