// Each template creates independent, editable fields. Nothing is saved until
// the owner requests a draft or publishes.
const formStarters = (() => {
  const text = (id, label, type = 'text', required = true) => ({ id, label, type, required })
  const dropdown = (id, label, ...options) => ({ ...text(id, label, 'select'), options })
  const branch = (field, fieldId, equals) => ({ ...field, showIf: { fieldId, equals } })
  const name = text('name', 'Full name')
  const email = text('email', 'Email address', 'email')
  const phone = text('phone', 'Phone number', 'phone')
  const details = text('details', 'What else should we know?', 'textarea', false)
  const when = dropdown('time', 'Best time to reach you', 'Morning', 'Afternoon', 'Evening')
  const pref = dropdown('contact', 'How should we follow up?', 'Email', 'Phone')
  const contact = [pref, branch(phone, 'contact', 'Phone'), branch(email, 'contact', 'Email')]
  return {
    quote: {
      title: 'Request a quote',
      category: 'Sales',
      icon: 'home',
      description: 'Tell us about the job so we can prepare an estimate.',
      fields: [
        name,
        dropdown('service', 'What do you need?', 'Repair', 'New installation', 'Maintenance', 'Other'),
        branch(text('other', 'Which service do you need?'), 'service', 'Other'),
        text('zip', 'Service ZIP code'),
        text('job', 'Describe your project', 'textarea'),
        ...contact,
      ],
    },
    appointment: {
      title: 'Book a consultation',
      category: 'Scheduling',
      icon: 'cal',
      description: 'Share your availability. We’ll get in touch to confirm a time.',
      fields: [
        name,
        email,
        dropdown('meeting', 'Meeting type', 'Video call', 'Phone call', 'In person'),
        branch(phone, 'meeting', 'Phone call'),
        text('day', 'Preferred day'),
        when,
        details,
      ],
    },
    contact: {
      title: 'Contact us',
      category: 'General',
      icon: 'Leads',
      description: 'Send us a question and we’ll reply by email.',
      fields: [name, email, text('message', 'How can we help?', 'textarea')],
    },
    intake: {
      title: 'New client intake',
      category: 'Onboarding',
      icon: 'building',
      description: 'Help us understand where you are and what you want to achieve.',
      fields: [
        name,
        email,
        text('company', 'Business name'),
        dropdown('stage', 'Do you already have a website?', 'Yes', 'No'),
        branch(text('url', 'Current website'), 'stage', 'Yes'),
        text('goals', 'What would a successful project look like?', 'textarea'),
        dropdown(
          'start',
          'When would you like to start?',
          'This month',
          'Next month',
          'Later',
          'Not sure yet',
        ),
      ],
    },
    support: {
      title: 'Support request',
      category: 'Support',
      icon: 'help',
      description: 'Describe the problem and include any steps that help us reproduce it.',
      fields: [
        name,
        email,
        dropdown(
          'topic',
          'What is this about?',
          'Account access',
          'A technical issue',
          'Billing',
          'Other',
        ),
        branch(text('device', 'Which device and browser are you using?'), 'topic', 'A technical issue'),
        text('issue', 'What happened?', 'textarea'),
      ],
    },
    feedback: {
      title: 'Customer feedback',
      category: 'Research',
      icon: 'chart',
      description: 'How was your experience? Share your thoughts in a minute.',
      fields: [
        dropdown(
          'rating',
          'How satisfied are you?',
          'Very satisfied',
          'Satisfied',
          'Neutral',
          'Dissatisfied',
          'Very dissatisfied',
        ),
        text('comments', 'What could we do better?', 'textarea', false),
        dropdown('reply', 'Would you like us to follow up?', 'Yes', 'No'),
        branch(email, 'reply', 'Yes'),
      ],
    },
    event: {
      title: 'Event RSVP',
      category: 'Events',
      icon: 'clock',
      description: 'Let us know whether you can make it and who’s coming with you.',
      fields: [
        name,
        email,
        dropdown('attend', 'Can you join us?', 'Yes', 'No'),
        branch(dropdown('group', 'Bringing a guest?', 'Yes', 'No'), 'attend', 'Yes'),
        branch(text('guest', 'Guest name'), 'group', 'Yes'),
        details,
      ],
    },
    callback: {
      title: 'Request a callback',
      category: 'Sales',
      icon: 'bell',
      description: 'Leave a number and tell us when it’s convenient to call.',
      fields: [name, phone, when, text('reason', 'What would you like to discuss?', 'textarea')],
    },
    waitlist: {
      title: 'Join the waitlist',
      category: 'Launch',
      icon: 'Forge',
      description: 'Join our early access list to get an invitation when we open.',
      fields: [
        name,
        email,
        dropdown(
          'size',
          'How big is your team?',
          'Just me',
          '2–10 people',
          '11–50 people',
          'More than 50 people',
        ),
        text('interest', 'What are you hoping to use it for?', 'textarea', false),
      ],
    },
    blank: { title: 'Untitled form', description: '', fields: [text('question', 'Your question')] },
  }
})()

function starterId() {
  const key = new URLSearchParams(location.hash.split('?')[1] || '').get('template')
  return key && Object.hasOwn(formStarters, key) ? key : null
}
window.formTemplate = (key = starterId()) => {
  if (!key || !Object.hasOwn(formStarters, key)) return null
  const { title, description, fields } = formStarters[key]
  return {
    title,
    description,
    fields: JSON.parse(JSON.stringify(fields)),
    notify: false,
    published: false,
    submissionCount: 0,
  }
}
const startFrom = (key) => 'edit/new?template=' + key
function starterGallery() {
  const cards = Object.entries(formStarters)
    .filter(([key]) => key !== 'blank')
    .map(([key, t], i) => {
      const rules = t.fields.filter((f) => f.showIf).length
      return `<article class="panel st-card">
      <div class="st-top"><span class="st-icon st-color-${i % 4}">${ic(t.icon, 23)}</span><span>${esc(t.category)}</span></div>
      <h2>${esc(t.title)}</h2><p>${esc(t.description)}</p>
      <small>${countText(t.fields.length, 'field')}${rules ? ' · ' + countText(rules, 'rule') : ''}</small>
      <div class="st-buttons">${a('go:' + startFrom(key), 'Use template', 'btn light')}${a('preview:' + key, 'Preview', 'textbtn', 'aria-label="Preview ' + esc(t.title) + '"')}</div>
      </article>`
    })
  return (
    heading(
      'Form templates',
      'Choose a starting point. Every question is editable.',
      primary('go:' + startFrom('blank'), 'Start from scratch'),
    ) +
    '<div class="st-grid">' +
    cards.join('') +
    '</div>'
  )
}
function viewStarter(key) {
  const starter = window.formTemplate(key)
  if (!starter) return
  modal(
    'Template preview',
    `<div class="st-preview fe"></div>
    <div class="st-foot"><small>Preview only. Answers aren’t saved.</small>${a('go:' + startFrom(key), 'Use template', 'btn primary')}</div>`,
  )
  const dlg = document.querySelector('dialog')
  dlg.classList.add('st-dialog')
  window.previewStarterFields(dlg.querySelector('.st-preview'), starter)
}

let currentPlan
window.formFieldLimit = () => (currentPlan?.pro ? 50 : 20)
const amountLabel = (cents) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100)
function billingView(plan) {
  const paid = plan.pro
  const available = plan.configured
  const price = available ? amountLabel(plan.amount) + ' USD / month' : 'Coming soon'
  const canStart = available && !paid && ['free', 'canceled', 'incomplete_expired'].includes(plan.status)
  const activeUntil = plan.currentPeriodEnd ? stamp(new Date(plan.currentPeriodEnd * 1000)) : ''
  const planStatus =
    plan.status && plan.status !== 'free'
      ? `<p>Subscription status <strong>${esc(plan.status.replaceAll('_', ' '))}</strong>${paid && activeUntil ? ' · ' + (plan.cancelAtPeriodEnd ? 'Access ends ' : 'Current period ends ') + esc(activeUntil) : ''}</p>`
      : ''
  const features = (items) =>
    '<ul>' + items.map((x) => '<li>' + ic('check', 18) + x + '</li>').join('') + '</ul>'
  return (
    heading(
      'Plans & billing',
      'Manage the plan for your workspace.',
      a('go:billing', ic('cycle', 16) + 'Refresh status', 'btn light'),
    ) +
    `<div class="st-billing">
      <article class="panel st-plan"><div class="st-top"><h2>Free</h2>${!paid ? '<small>Current plan</small>' : ''}</div>
      <strong>$0</strong>${features(['Up to 20 fields per form', 'Templates and conditional questions', 'Email alerts and CSV exports', 'WordPress and HTML embeds'])}
      ${a('go:forms', 'Open Forms', 'btn light')}</article>
      <article class="panel st-plan pro"><div class="st-top"><h2>Pro</h2>${paid ? '<small>Current plan</small>' : ''}</div>
      <strong>${price}</strong>${features(['Everything in Free', 'Up to 50 fields per form'])}
      ${available ? '<p>Recurring monthly subscription. Manage or cancel through Stripe.</p>' : '<p>Paid sign-ups are closed. You can keep using the free features.</p>'}
      ${canStart ? a('stripe:checkout', plan.mode === 'test' ? 'Open test checkout' : 'Continue to Stripe', 'btn primary') : ''}
      </article></div>
      <div class="st-details">${available && plan.mode === 'test' ? '<p>Test mode. No real payments.</p>' : ''}${planStatus}
      ${available && plan.portal ? a('stripe:portal', 'Manage billing in Stripe', 'btn light') : ''}
      <p id="paymentError" role="alert"></p></div>`
  )
}
async function stripeAction(kind, button) {
  if (!['checkout', 'portal'].includes(kind) || !currentPlan?.configured || button.disabled) return
  const message = $('#paymentError')
  message.textContent = ''
  button.disabled = true
  try {
    const res = await api('/api/billing/' + kind, { method: 'POST', body: {} })
    if (!button.isConnected) return
    const url = new URL(res.url)
    const host = kind === 'checkout' ? 'https://checkout.stripe.com' : 'https://billing.stripe.com'
    if (url.origin !== host || url.username || url.password)
      throw new Error('Could not verify the Stripe page.')
    location.assign(url.href)
  } catch (err) {
    message.textContent = err.message
    button.disabled = false
  }
}
