function activityChart() {
  const data = buckets().map((b) => b.total),
    W = 550,
    H = 154,
    step = Math.ceil(Math.max(1, ...data) / 4 / 2) * 2
  const pts = data.map((v, i) => [(i / (days - 1)) * W, H - (v / (4 * step)) * H])
  let d = 'M' + pts[0].join(',')
  for (let i = 1; i < pts.length; i++) {
    let [x, y] = pts[i],
      [px, py] = pts[i - 1],
      mid = (px + x) / 2
    d += ` C${mid} ${py} ${mid} ${y} ${x} ${y}`
  }
  const date = (i) =>
    new Date(buckets()[i].date + 'T00:00:00Z').toLocaleString('en-US', {
      timeZone: 'UTC',
      month: 'short',
      day: 'numeric',
    })
  let labels = Array.from({ length: days === 7 ? 7 : 6 }, (_, i) =>
    Math.round((i * (days - 1)) / (days === 7 ? 6 : 5)),
  )
  return `<div class="panel graph"><div class="paneltop"><h2>Form activity</h2>${ranges()}</div><div class="total"><strong>${data.reduce((x, y) => x + y, 0)}</strong><span>Submissions · UTC</span></div>
<div class="plot">${[0, 1, 2, 3, 4].map((k) => `<span class="axis" style="bottom:${25 * k}%"><i>${step * k}</i></span>`).join('')}
<svg aria-hidden="true" viewBox="0 0 550 154" preserveAspectRatio="none"><defs><linearGradient id="area" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#5977ff" stop-opacity=".32"/><stop offset="100%" stop-color="#5977ff" stop-opacity=".02"/></linearGradient></defs><path d="${d} L550 154H0Z" fill="url(#area)"/><path d="${d}" fill="none" stroke="#435efa" stroke-width="3.3" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>
${pts.map(([x, y], i) => `<span class="point" tabindex="0" aria-label="${date(i)}, ${data[i]} submissions" style="left:${(x / W) * 100}%;top:${(y / H) * 100}%"><span>${date(i)} · ${data[i]}</span></span>`).join('')}
${labels.map((i, k) => `<span class="date" style="left:${(i / (days - 1)) * 100}%">${date(i)}</span>`).join('')}</div></div>`
}

let me = null,
  list = [],
  stats = [],
  page = '',
  version = 0,
  oldHash = location.hash,
  collapsed = false
const isDemo = location.pathname.replace(/\/$/, '') === '/demo'
const emailLogin = /^\/signin\/?$/.test(location.pathname)
const publicPath = location.pathname.match(/^\/(?:f|embed)\/([\w-]{1,64})\/?$/)
const ssoMessages = {
  failed: 'Company sign-in failed. Try again or contact your IT team.',
  cancelled: 'Company sign-in was cancelled. You can try again.',
  expired: 'Company sign-in expired. Start again in this browser.',
  mismatch: 'Your company account didn’t match. Use the same work email here and at your company.',
  unavailable: 'Company sign-in is temporarily unavailable. Please try again later.',
  link: 'Sign in with an email link first. Then open Account and choose “Link company sign-in”.',
}
const ssoResult = emailLogin ? new URLSearchParams(location.search).get('sso') : null
const ssoNote = Object.hasOwn(ssoMessages, ssoResult) ? ssoMessages[ssoResult] : ''
let token = emailLogin ? new URLSearchParams(location.hash.slice(1)).get('token') : ''
let pendingDestination = ''
if (emailLogin) history.replaceState(null, '', '/signin')
async function api(path, opts = {}) {
  const response = await fetch(path, {
    method: opts.method || 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    ...(opts.body !== undefined
      ? { body: JSON.stringify(opts.body), headers: { 'Content-Type': 'application/json' } }
      : {}),
  })
  const json = await response
    .json()
    .catch(() => ({ error: 'Unexpected server response. Please try again.' }))
  if (!response.ok || json.error) {
    if (response.status === 401 && me) {
      me = null
      list = []
      stats = []
      closeModal()
      signin('Your session ended. Sign in again to continue.')
    }
    throw Object.assign(new Error(json.error || 'Please try again.'), { status: response.status })
  }
  return json
}
function go(route) {
  closeModal()
  if (emailLogin || publicPath) {
    location.assign('/#' + route)
    return
  }
  if (location.hash === '#' + route) {
    if (!editorDirty()) render()
    return
  }
  location.hash = route
}
function signin(note = '', preferSSO = false) {
  document.title = 'Sign in | Cleartify'
  const verify = Boolean(token)
  const choices = [
    ['email', 'Email me a sign-in link'],
    ['sso', ic('building', 18) + 'Continue with SSO'],
  ]
  if (preferSSO) choices.reverse()
  const body = verify
    ? `<p>Continue only if you requested this link. This will sign you in on this device.</p>
 <form id="confirmLogin"><button class="btn primary block">Confirm sign-in</button></form>`
    : `<p>Get a secure email link or use your work email for company single sign-on (SSO).</p>
 <form id="requestLogin"><label class="field">Email address<input name="email" type="email" placeholder="you@company.com" autocomplete="email" required maxlength="254" aria-describedby="loginError"></label>
 ${choices.map(([value, label], i) => `<button type="submit" value="${value}" class="btn block ${i ? 'light' : 'primary'}">${label}</button>`).join('')}</form>`
  $('#app').innerHTML = `<main class="authpage">${logo}<section class="panel login">${boxIcon('Forms')}
 <h1>${verify ? 'Open your workspace' : 'Sign in to Cleartify'}</h1>
 ${body}<p role="alert" id="loginError">${esc(note)}</p>
 <p class="loginhint">Email links expire in 15 minutes and work once.</p>
 ${verify ? a('restart', 'Request a new link', 'textbtn') : a('demo:dashboard', 'Explore the demo', 'textbtn')}</section></main>`
}
function loginDestination() {
  if (pendingDestination) return pendingDestination
  const key = starterId()
  if (page === 'edit' && key) return startFrom(key)
  if (['forms', 'billing', 'templates'].includes(page)) return page
  if (/^#responses\/[\w-]{1,64}$/.test(location.hash)) return location.hash.slice(1)
  return 'dashboard'
}
// A magic link may open in another tab. Keep only an allowlisted destination
// on this device for the lifetime of the link. Never store an address or token.
function rememberDestination() {
  try {
    const route = loginDestination()
    localStorage.setItem('cleartify.destination', JSON.stringify({ route, until: Date.now() + 900000 }))
  } catch {}
}
function afterSignIn() {
  try {
    const data = JSON.parse(localStorage.getItem('cleartify.destination'))
    localStorage.removeItem('cleartify.destination')
    if (
      data &&
      data.until >= Date.now() &&
      typeof data.route === 'string' &&
      (/^(forms|billing|templates|responses\/[\w-]{1,64})$/.test(data.route) ||
        Object.keys(formStarters).some((key) => data.route === startFrom(key)))
    )
      return data.route
  } catch {}
  return 'dashboard'
}
async function startSSO(email, btn, link = false) {
  btn.textContent = 'Opening company sign-in…'
  const body = { email, returnTo: loginDestination() }
  if (link) body.link = true
  const { url } = await api('/api/auth/sso/start', { method: 'POST', body }).catch((err) => {
    if (err.status === 404)
      throw new Error(
        'SSO isn’t set up for this email. Try an email link or ask your IT team about access.',
      )
    if (err.status === 503) throw new Error(ssoMessages.unavailable)
    throw err
  })
  if (!btn.isConnected) return
  let target
  try {
    target = new URL(url)
  } catch {
    throw new Error(ssoMessages.failed)
  }
  if (
    target.origin !== 'https://api.workos.com' ||
    target.pathname !== '/sso/authorize' ||
    target.username ||
    target.password ||
    target.hash
  )
    throw new Error(ssoMessages.failed)
  location.assign(target.href)
}
async function login(e) {
  const form = e.target
  if (!['requestLogin', 'confirmLogin'].includes(form.id)) return
  e.preventDefault()
  const btn = e.submitter || form.querySelector('button')
  if (btn.disabled) return
  const verify = form.id === 'confirmLogin',
    label = btn.innerHTML
  const address = verify ? null : form.elements.email.value.trim()
  const msg = $('#loginError')
  for (const el of form.elements) el.disabled = true
  btn.textContent = verify ? 'Signing in…' : 'Sending…'
  msg.textContent = ''
  try {
    if (btn.value === 'sso') return await startSSO(address, btn)
    const result = await api(verify ? '/api/auth/verify' : '/api/auth/request', {
      method: 'POST',
      body: verify ? { token } : { email: address },
    })
    if (!form.isConnected) return
    if (verify) {
      token = ''
      location.replace('/#' + afterSignIn())
      return
    }
    if (result.ssoRequired) return await startSSO(address, btn)
    rememberDestination()
    $('.login').innerHTML = `<span class="tiny Forms">${ic('check')}</span><h1>Check your inbox</h1>
  <p>We sent a sign-in link to <b>${esc(address)}</b>. Open it within 15 minutes and select Confirm sign-in.</p>
  <p class="loginhint">If it’s missing, check your spam folder. Wait a minute before requesting another link.</p>
  ${a('restart', 'Try again or change email', 'textbtn')}`
  } catch (err) {
    if (!form.isConnected) return
    if (verify && err.status === 403 && err.message === 'Your organization requires SSO.') {
      token = ''
      pendingDestination = afterSignIn()
      signin(err.message, true)
      $('#requestLogin input').focus()
      return
    }
    msg.textContent = err.message
    for (const el of form.elements) el.disabled = false
    btn.innerHTML = label
    form.elements.email?.focus()
  }
}
const stamp = (iso) =>
  new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
function buckets() {
  const now = Date.now()
  return Array.from({ length: days }, (_, i) => {
    const date = new Date(now - (days - i - 1) * 86400000).toISOString().slice(0, 10)
    return { date, total: stats.find((x) => x.day === date)?.total || 0 }
  })
}
function item(route, label, ico, on = false) {
  return a(route, ic(ico) + label, 'sidebtn' + (on ? ' on' : ''), on ? 'aria-current="page"' : '')
}
function shell() {
  const section =
    page === 'templates'
      ? 'Templates'
      : page === 'billing'
        ? 'Billing'
        : page === 'dashboard'
          ? 'Overview'
          : page === 'responses'
            ? 'Submissions'
            : page === 'edit'
              ? 'Form editor'
              : 'Forms'
  return `<div class="workspace ${collapsed ? 'collapsed' : ''}"><div class="curtain" data-act="pane"></div>
 <aside><div class="brandrow">${logo}${a('pane', ic('x'), 'plain mob', 'aria-label="Close sidebar"')}</div>
 <div class="client"><div class="selector">${ic('building')}<span>My workspace</span></div></div>
 <div class="sidesection">${item('go:dashboard', 'Overview', 'grid', page === 'dashboard')}</div>
 <div class="sidesection"><h2>Apps</h2>${item('go:forms', 'Forms', 'Forms', ['forms', 'edit', 'responses'].includes(page))}
 ${item('demo:leads', 'Leads <small class="demo-tag">Demo</small>', 'Leads')}
 ${item('demo:forge', 'Forge <small class="demo-tag">Demo</small>', 'Forge')}</div>
 <div class="sidesection"><h2>Workspace</h2>${item('go:templates', 'Templates', 'box', page === 'templates')}${item('integrations', 'Integrations', 'link')}${item('go:billing', 'Billing', 'chart', page === 'billing')}${item('settings', 'Account', 'gear')}</div>
 <div class="bottom">${item('help', 'Forms guide', 'help')}${item('go:home', 'View website', 'globe')}</div></aside>
 <div class="desk"><header class="topbar">${a('pane', ic('pane', 21), 'plain', 'aria-label="Toggle sidebar"')}<b>${section}</b>
 <div class="actions">${a('search', ic('search', 18) + '<span>Search forms</span><kbd>⌘ K</kbd>', 'search', 'aria-label="Search forms"')}
 <div class="dd">${a('menu:user', '<span class="avatar me">' + esc(me.email.slice(0, 2).toUpperCase()) + '</span>' + ic('down', 15), 'user', 'aria-label="Account menu" aria-expanded="false"')}<div id="user" class="popup" hidden><b>${esc(me.email)}</b><small>My workspace</small><hr>${a('logout', 'Sign out', 'choice')}</div></div></div></header>
 <main class="content" id="content"><p role="status">Loading…</p></main></div></div>`
}
function status(f) {
  return `<span class="status ${f.published ? '' : 'unpublished'}">${f.published ? 'Published' : 'Draft'}</span>`
}
function emptyState() {
  return `<section class="panel welcome">${miniArt('Forms')}<h2>Create your first form</h2><p>Start with a contact form or choose a template for your business. Publish to collect responses here.</p><div class="st-actions">${a('go:edit/new', ic('plus') + 'Contact form', 'btn light')}${a('go:templates', 'Browse templates', 'btn primary')}</div></section>`
}
function formRows(forms) {
  return `<div class="formgrid">${forms
    .map(
      (f) => `<article class="panel formcard"><div class="row">${boxIcon('Forms')}${status(f)}</div>
 <h2>${esc(f.title)}</h2><p>${countText(f.fields.length, 'field')} · Updated ${stamp(f.updatedAt)}</p>
 <div class="fmeta">${a('go:responses/' + f.id, countText(f.submissionCount, 'submission'), 'textbtn')}${a('go:edit/' + f.id, 'Edit form', 'textbtn')}</div></article>`,
    )
    .join('')}</div>`
}
function dashboard() {
  const active = list.filter((f) => f.published).length
  const caps = [countText(active, 'live form'), 'Demo', 'Demo']
  const recent = list
    .slice()
    .sort((x, y) => y.updatedAt.localeCompare(x.updatedAt))
    .slice(0, 4)
  return (
    heading(
      list.length ? 'Welcome back' : 'Your workspace',
      'Create forms and track incoming submissions.',
      primary('go:templates', 'New form'),
    ) +
    `<section class="launchers">${apps.map((x, i) => a(['go:forms', 'demo:leads', 'demo:forge'][i], `<span><b>${x}</b><span>${caps[i]}</span><strong>${i ? 'Try' : 'Open'} ${x}</strong></span>${miniArt(x)}`, 'launch ' + x)).join('')}</section>
 ${
   !list.length
     ? emptyState()
     : `<div class="midgrid">${activityChart()}
 <section class="panel attention"><div class="paneltop"><h2>Recent forms</h2>${a('go:forms', 'View all', 'textbtn')}</div>
 ${recent.map((f) => a('go:responses/' + f.id, boxIcon('Forms') + '<span class="rowtext"><b>' + esc(f.title) + '</b><small>' + countText(f.submissionCount, 'submission') + '</small></span>' + status(f), 'reviewrow')).join('')}</section></div>`
 }`
  )
}
function dismiss() {
  document.querySelectorAll('.popup').forEach((p) => (p.hidden = true))
  document.querySelectorAll('[aria-expanded]').forEach((p) => p.setAttribute('aria-expanded', 'false'))
}
function matches(q) {
  return (
    list
      .filter((f) => f.title.toLowerCase().includes(q.toLowerCase()))
      .map((f) => a('go:edit/' + f.id, boxIcon('Forms') + esc(f.title), 'choice'))
      .join('') || '<p>No matching forms.</p>'
  )
}
function account(note = '') {
  const sso = me.sso
  const company = sso
    ? `<section class="company-login"><h3>${ic('building')}${esc(sso.name)}</h3>
    <p>${sso.required ? 'SSO required' : 'SSO optional'} · ${sso.authenticated ? 'Signed in with SSO' : sso.linked ? 'Company sign-in linked' : 'Signed in by email'}</p>
    ${sso.linked || sso.authenticated ? '' : a('linkSSO', 'Link company sign-in', 'btn primary')}</section>`
    : ''
  modal(
    'Your account',
    `<p>Signed in as <b>${esc(me.email)}</b></p><p>Only this account can manage your forms and see submitted answers.</p>
    ${company}<p role="alert" id="linkError">${esc(note)}</p>${a('logout', 'Sign out', 'btn light')}`,
  )
}
async function action(code, el) {
  const [k, s] = code.split(':')
  if (k === 'menu') {
    const target = $('#' + s),
      open = target.hidden
    dismiss()
    target.hidden = !open
    el.setAttribute('aria-expanded', String(open))
    return
  }
  dismiss()
  switch (k) {
    case 'preview':
      return viewStarter(s)
    case 'stripe':
      return stripeAction(s, el)
    case 'go':
      return go(s)
    case 'demo':
      location.assign('/demo#' + s)
      return
    case 'signin':
    case 'start':
      return go('dashboard')
    case 'restart':
      token = ''
      signin()
      return
    case 'logout':
      if (editorDirty() && !confirm('Sign out and discard unsaved changes?')) return
      await api('/api/auth/logout', { method: 'POST', body: {} })
      me = null
      list = []
      stats = []
      $('#app').replaceChildren()
      location.replace('/')
      return
    case 'settings':
      return account()
    case 'linkSSO': {
      const msg = $('#linkError')
      if (editorDirty()) {
        msg.textContent = 'Save your form before continuing to company sign-in.'
        return
      }
      msg.textContent = ''
      el.disabled = true
      try {
        await startSSO(me.email, el, true)
      } catch (err) {
        msg.textContent = err.message
        el.disabled = false
        el.textContent = 'Link company sign-in'
      }
      return
    }
    case 'search':
      modal(
        'Find a form',
        `<input type="search" id="query" placeholder="Search titles" aria-label="Search titles"><div class="results">${matches('')}</div>`,
      )
      return
    case 'close':
      closeModal()
      return
    case 'pane':
      if (matchMedia('(max-width:900px)').matches) $('.workspace').classList.toggle('drawer')
      else {
        collapsed = !collapsed
        $('.workspace').classList.toggle('collapsed', collapsed)
      }
      return
    case 'help':
      modal(
        'Getting started with Forms',
        '<p>Choose a template or start from scratch. Drag questions into place or use the arrow buttons. Add a dropdown to show later questions based on an answer. Test your rules in the preview.</p><p>Turn on email alerts to hear about new responses. Publish to copy the link or embed your form in WordPress.</p><p>Open Submissions to review answers or export a CSV. Unpublish to stop accepting responses while keeping your history. Avoid collecting passwords, payment details or sensitive information.</p>' +
          a('go:forms', 'My forms', 'btn primary'),
      )
      return
    case 'tour':
      tour(+s)
      return
    case 'work':
      tour(0)
      return
    case 'pricing':
      modal(
        'Cleartify Forms is free to try',
        '<p>Use up to 20 fields per form for free. Templates, conditional questions, email alerts, WordPress embeds and CSV exports are included.</p><p>Pro supports up to 50 fields per form. Sign in to check availability under Billing.</p>' +
          a('start', 'Get started free', 'btn primary'),
      )
      return
    case 'integrations':
      modal(
        'Integrations',
        `<p>Embed a form in WordPress today. Select another tool to see what’s planned.</p><div class="directory">${connectors()}</div>`,
      )
      return
    case 'info':
      if (s === '0') {
        modal(
          'WordPress',
          '<p>Publish your form and choose Embed. Install the Cleartify Forms plugin and paste the shortcode into a WordPress page. You can also copy an HTML iframe.</p><a class="btn primary st-wp" href="/cleartify-forms.zip" download>Download plugin</a>' +
            actions(
              a('go:templates', 'Browse templates', 'textbtn'),
              a('go:forms', 'My forms', 'textbtn'),
            ),
        )
        return
      }
      modal(
        marks[s],
        `<div class="integration-detail">${integrationMark(marks[s])}<b>Planned integration</b></div><p>${descriptions[s]}</p>${a('integrations', 'All integrations', 'btn light')}`,
      )
      return
  }
}
async function render() {
  const serial = ++version
  closeModal()
  window.scrollTo(0, 0)
  if (publicPath) return renderPublicForm(publicPath[1])
  if (emailLogin && token) return signin()
  const [route, id] = location.hash.slice(1).split('?')[0].split('/')
  page = ['dashboard', 'forms', 'edit', 'responses', 'templates', 'billing'].includes(route)
    ? route
    : emailLogin
      ? 'dashboard'
      : 'home'
  if (page === 'home') {
    document.title = 'Cleartify | Forms, Leads & Forge'
    $('#app').innerHTML = landing()
    tour(0, false)
    return
  }
  $('#app').innerHTML = '<main class="authpage" role="status">Opening workspace…</main>'
  try {
    const info = await api('/api/auth/me')
    if (serial !== version) return
    me = info.user
    list = []
    stats = []
    currentPlan = null
    if (page === 'templates' && !me) {
      document.title = 'Form templates | Cleartify'
      $('#app').innerHTML =
        `<div class="st-site"><header><div class="wrap st-nav">${logo}${a('signin', 'Sign in', 'btn light')}</div></header><main class="content">${starterGallery()}</main></div>`
      return
    }
    if (!me) return signin(ssoNote, Boolean(ssoNote && ssoResult !== 'link'))
    if (emailLogin && !ssoNote) return go('dashboard')
    document.title = page === 'dashboard' ? 'Dashboard | Cleartify' : 'Cleartify Forms'
    $('#app').innerHTML = shell()
    if (page === 'edit' || page === 'billing') {
      const plan = await api('/api/billing').catch((err) => {
        if (page === 'billing' || !me) throw err
        return { pro: false }
      })
      if (serial !== version) return
      currentPlan = plan
    }
    if (page === 'edit' || page === 'responses' || page === 'templates' || page === 'billing') {
      api('/api/forms')
        .then((r) => {
          if (serial === version) list = r.forms
        })
        .catch(() => {})
      if (page === 'templates') {
        $('#content').innerHTML = starterGallery()
        return
      }
      if (page === 'billing') {
        $('#content').innerHTML = billingView(currentPlan)
        return
      }
      return page === 'edit' ? renderEditor(id) : renderResponses(id)
    }
    const [forms, activity] = await Promise.all([
      api('/api/forms'),
      page === 'dashboard' ? api('/api/activity') : { days: [] },
    ])
    if (serial !== version) return
    list = forms.forms
    stats = activity.days
    $('#content').innerHTML =
      page === 'forms'
        ? heading(
            'Forms',
            'Build, publish, and manage your forms.',
            primary('go:templates', 'New form'),
          ) + (list.length ? formRows(list) : emptyState())
        : dashboard()
    if (ssoNote) account(ssoNote)
  } catch (err) {
    if (serial !== version) return
    $('#app').innerHTML =
      `<main class="authpage">${logo}<section class="panel login"><h1>Can’t open workspace</h1><p>${esc(err.message)}</p>${a('go:dashboard', 'Try again', 'btn primary')}</section></main>`
  }
}
if (!isDemo) {
  document.addEventListener('submit', login)
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]')
    if (!el) return dismiss()
    action(el.dataset.act, el).catch((err) => {
      closeModal()
      toast(err.message)
    })
  })
  document.addEventListener('input', (e) => {
    if (e.target.id === 'query') $('.results').innerHTML = matches(e.target.value)
  })
  document.addEventListener('change', (e) => {
    if (e.target.id === 'days') {
      days = +e.target.value
      $('.graph').outerHTML = activityChart()
      $('#days').focus({ preventScroll: true })
    }
  })
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      dismiss()
      $('.workspace')?.classList.remove('drawer')
    }
    if ($('.workspace') && !$('dialog') && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      action('search')
    }
  })
  window.addEventListener('beforeunload', (e) => {
    if (editorDirty()) {
      e.preventDefault()
      e.returnValue = true
    }
  })
  window.addEventListener('hashchange', () => {
    if (editorDirty() && !confirm('Leave the editor and discard unsaved changes?')) {
      history.replaceState(null, '', location.pathname + oldHash)
      return
    }
    oldHash = location.hash
    render()
  })
  window.addEventListener('pageshow', (e) => {
    if (e.persisted && !editorDirty()) render()
  })
  render()
}
