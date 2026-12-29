let noticeTimer,
  focusBeforeDialog,
  days = 7
const $ = (s) => document.querySelector(s),
  apps = ['Forms', 'Leads', 'Forge'],
  marks = ['WordPress', 'HubSpot', 'Salesforce', 'Slack', 'Google Sheets', 'Zapier']
const icons = {
  Forms: '<rect x="4" y="3" width="16" height="18" rx="3"/><path d="M8 8h8M8 12h8M8 16h4"/>',
  Leads:
    '<circle cx="9" cy="8" r="3.5"/><path d="M2 20v-1a6 5 0 0 1 6-5h2a6 5 0 0 1 6 5v1M16 5a3.4 3.4 0 0 1 0 6.5M18 14.5q4 1 4 5"/>',
  Forge: '<path d="M13 2 3 14h8l-1 8 11-13h-9Z"/>',
  home: '<path d="m3 10 9-8 9 8v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  search: '<circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/>',
  bell: '<path d="M4 17h16l-2-4V9a6 6 0 0 0-12 0v4zM10 20q2 3 4 0"/>',
  plug: '<path d="m15 7 3-3m-1 5 4-4m-9 8 2-2 3 3-3 3a5 5 0 0 1-7-7l3-3 3 3-2 2M7 17l-4 4" />',
  link: '<path d="m9 15 6-6m-4-3 2-2a5 5 0 0 1 7 7l-2 2m-5 5-2 2a5 5 0 0 1-7-7l2-2"/>',
  gear: '<path d="m9 4 1-2h4l1 2 2 1 2-.1 2 3-1 2v4l1 2-2 3-2-.1-2 1-1 2h-4l-1-2-2-1-2 .1-2-3 1-2v-4L3 8l2-3 2 .1z"/><circle cx="12" cy="12" r="3.4"/>',
  box: '<path d="M3 7l9-5 9 5v10l-9 5-9-5zm0 0 9 5 9-5m-9 5v10"/>',
  building: '<path d="M5 21V3h10v18M3 21h18m-6-11h5v11M9 7h2m-2 4h2m-2 4h2"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  x: '<path d="m6 6 12 12M6 18 18 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  play: '<circle cx="12" cy="12" r="9.5"/><path d="m10 8 6 4-6 4z" fill="currentColor" stroke="none"/>',
  help: '<circle cx="12" cy="12" r="9.5"/><path d="M9 9a3 3 0 1 1 5 2l-2 2v1m0 3v.15"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
  cal: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4m8-4v4"/>',
  globe:
    '<circle cx="12" cy="12" r="9.5"/><ellipse cx="12" cy="12" rx="4" ry="9.5"/><path d="M3 12h18"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6m0 3v.1"/>',
  pane: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M9 3v18"/>',
  chart: '<path d="M4 19V9m6 10V5m6 14v-7m5 7V3"/>',
  cycle: '<path d="M3 11a9 9 0 0 1 16-4l2 3m0-6v6h-6m6 3a9 9 0 0 1-16 4l-2-3m0 6v-6h6"/>',
}
const ic = (s, size = 20) =>
  `<svg width="${size}" height="${size}" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linejoin="round" stroke-linecap="round">${icons[s]}</svg>`
const logo = `<a class="brand" href="/" aria-label="Cleartify homepage"><img src="/logo.svg" width="37" height="37" alt="">Cleartify</a>`
const a = (act, label, cls = '', more = '') =>
  `<button type="button" class="${cls}" data-act="${act}" ${more}>${label}</button>`
const boxIcon = (name) => `<span class="tiny ${name}">${ic(name)}</span>`
const esc = (v) =>
  String(v).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
const appCopy = ['Capture requests', 'Track inquiries', 'Automate follow-ups']
const appMenu = () =>
  apps
    .map((x, i) =>
      a('tour:' + i, boxIcon(x) + `<span><b>${x}</b><small>${appCopy[i]}</small></span>`, 'choice'),
    )
    .join('')
const connectors = () =>
  marks.map((n, i) => a('info:' + i, integrationMark(n) + `<span>${n}</span>`, 'partner')).join('')
function landing() {
  return `<header class="mast"><div class="wrap nav">${logo}
<nav><div class="dd">${a('menu:products', 'Products ' + ic('down', 16), 'navlink', 'aria-expanded="false"')}<div class="popup" id="products" hidden>${appMenu()}</div></div>
${a('go:templates', 'Templates', 'navlink')}${a('work', 'How it works', 'navlink')}${a('integrations', 'Integrations', 'navlink')}${a('pricing', 'Pricing', 'navlink')}</nav>
<div class="auth">${a('signin', 'Sign in', 'navlink')}${a('start', 'Get started free', 'btn primary')}${a('menu:mobile', ic('menu', 24), 'mob plain', 'aria-label="Open menu" aria-expanded="false"')}</div>
<div id="mobile" class="popup" hidden>${appMenu()}<hr>${a('go:templates', 'Templates', 'choice')}${a('work', 'How it works', 'choice')}${a('integrations', 'Integrations', 'choice')}${a('pricing', 'Pricing', 'choice')}${a('signin', 'Sign in', 'choice')}</div></div></header>
<main><section class="wrap hero"><div class="hero-text">
<h1>From first click<br><span>to follow-up.<svg class="swish" viewBox="0 0 400 24" preserveAspectRatio="none" aria-hidden="true"><path d="M2 19Q175 -9 388 10Q409 12 395 16Q211 5 5 23Q-1 23 2 19" fill="#ffca3a"/></svg></span></h1>
<p>Build a form, embed it in WordPress, and get an email when someone responds. Start with a template or create your own.</p>
<div class="ctas">${a('start', 'Get started free', 'btn primary')}${a('demo:dashboard', ic('play', 22) + 'Explore demo', 'btn light')}</div>
</div><div class="art">${machine()}</div></section>
<section id="partners" class="wrap"><div class="partner-bar"><h2>Integrations & roadmap</h2><div class="partners">${connectors()}</div></div></section>
<section class="walk" id="workflow"><div class="wrap"><h2>Three apps. One workflow.</h2><div class="tabs">${apps.map((x, i) => a('tour:' + i, ic(x) + x, 'tab ' + x)).join('')}</div><div id="step"></div></div></section>
</main><footer class="wrap">${logo}<div>${a('pricing', 'Pricing', 'navlink')}${a('signin', 'Sign in', 'navlink')}</div></footer>`
}
const steps = [
  [
    'Collect a quote request',
    'Build a form, publish it with a shareable link, and review every submission in your private workspace.',
    'Roof repair quote',
    'Maya Chen submitted your quote form.',
    'Request #0421 received',
  ],
  [
    'Make sure it reaches the right person',
    'In the Leads demo, compare the owner in your CRM with the team responsible for that form. See missing or misrouted leads across your clients in one place.',
    'Maya Chen',
    'The East team handles these quotes. HubSpot assigned this one to West.',
    'Owner mismatch',
  ],
  [
    'Turn a missed handoff into a rule',
    'Try a sample rule in the Forge demo. When the assigned team is wrong, Forge can open a review task and flag it for your team.',
    'Check quote assignments',
    'Wait five minutes. If the owner still differs, create a review task.',
    'Review task created',
  ],
]
function tour(i, scroll = true) {
  const [title, desc, note, detail, status] = steps[i],
    name = apps[i]
  document.querySelectorAll('.tab').forEach((t, k) => t.setAttribute('aria-pressed', i === k))
  $('#step').innerHTML =
    `<div><h3>${title}</h3><p>${desc}</p>${a('demo:' + name.toLowerCase(), 'Explore ' + name, 'btn primary')}</div>
<div class="example ${name}"><div class="ticket"><div class="row">${boxIcon(name)}<b>Northside Roofing</b><small>Sample</small></div><h4>${note}</h4><p>${detail}</p><b class="row">${ic(i === 1 ? 'alert' : 'check')} ${status}</b></div></div>`
  if (scroll) $('#workflow').scrollIntoView({ behavior: motion(), block: 'start' })
}
const motion = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth')
const heading = (h, sub, action = '') =>
  `<div class="heading"><div><h1>${h}</h1><p>${sub}</p></div>${action}</div>`
const primary = (act, label) => a(act, ic('plus', 19) + label, 'btn primary')
const countText = (n, s, t = s + 's') => n + ' ' + (n === 1 ? s : t)
const ranges = () =>
  `<label class="range">${ic('cal', 17)}<select aria-label="Activity period" id="days">${[7, 14, 30].map((n) => `<option value="${n}" ${n === days ? 'selected' : ''}>Last ${n} days</option>`).join('')}</select>${ic('down', 14)}</label>`
const descriptions = [
  'Collect responses directly from your WordPress site with a Cleartify form.',
  'Check the owner of a contact in HubSpot and flag missing assignments.',
  'Match a quote request to a Salesforce Lead or Contact and check the owner.',
  'Notify a team channel when a new inquiry needs attention.',
  'Add a row to a shared sheet for each verified inquiry.',
  'Send a workflow event to other tools through a Zap.',
]
function toast(text) {
  const t = $('#toast')
  t.textContent = text
  t.classList.add('visible')
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => t.classList.remove('visible'), 3000)
}
function closeModal() {
  const el = $('dialog')
  if (!el) return
  el.close()
  $('#layer').replaceChildren()
  focusBeforeDialog?.focus?.({ preventScroll: true })
}
function modal(title, body, wide = false) {
  if (!$('dialog')) focusBeforeDialog = document.activeElement
  $('#layer').innerHTML =
    `<dialog aria-labelledby="modalname" class="${wide ? 'wide' : ''}"><div class="modalhead"><h2 id="modalname">${esc(title)}</h2>${a('close', ic('x', 23), 'plain', 'aria-label="Close"')}</div>${body}</dialog>`
  let el = $('dialog')
  el.addEventListener('cancel', (e) => {
    e.preventDefault()
    closeModal()
  })
  el.addEventListener('click', (e) => {
    if (e.target === el && e.clientX && document.elementFromPoint(e.clientX, e.clientY) === el) {
      let r = el.getBoundingClientRect()
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
        closeModal()
    }
  })
  el.showModal()
  ;(el.querySelector('input') || el.querySelector('[data-act=close]')).focus()
}
const actions = (...labels) => `<div class="dialogbuttons">${labels.join('')}</div>`
