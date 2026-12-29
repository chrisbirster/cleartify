import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { readFileSync } from 'node:fs'
import { Script } from 'node:vm'
import { setImmediate as flush } from 'node:timers/promises'

const html = readFileSync(new URL('./public/index.html', import.meta.url), 'utf8')
function visit(t, route, user = null, plan = { pro: false, configured: false }) {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://cleartify.com/' + route })
  const w = dom.window
  const d = w.document
  const errors = []
  w.addEventListener('error', (e) => errors.push(e.message))
  w.scrollTo = () => {}
  w.matchMedia = () => ({ matches: false })
  w.HTMLElement.prototype.scrollIntoView = () => {}
  w.HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  w.HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
  const calls = []
  w.fetch = async (path, opts) => {
    calls.push([path, opts.method])
    const response = {
      '/api/auth/me': { user },
      '/api/billing': plan,
      '/api/forms': { forms: [] },
      '/api/auth/request': { ok: true },
      '/api/public/example': { form: w.formTemplate('event') },
    }[path]
    if (!response) throw Error('Unexpected path ' + path)
    return Response.json(response)
  }
  for (const el of d.querySelectorAll('script[src]')) {
    const filename = 'public' + el.getAttribute('src')
    new Script(readFileSync(new URL(filename, import.meta.url), 'utf8'), { filename }).runInContext(
      dom.getInternalVMContext(),
    )
  }
  t.after(() => {
    w.close()
    assert.deepEqual(errors, [])
  })
  return { w, d, calls }
}
const owner = { email: 'studio@example.org' }
test('public gallery previews nested RSVP questions locally and preserves the starter through sign-in', async (t) => {
  const { d, w, calls } = visit(t, '#templates')
  await flush()
  assert.equal(d.querySelectorAll('.st-card').length, 9)
  d.querySelector('[data-act="preview:event"]').click()
  const fields = d.querySelectorAll('dialog .fe-entry')
  assert.equal(fields[3].hidden, true)
  assert.equal(fields[4].hidden, true)
  for (const i of [2, 3]) {
    const selector = fields[i].querySelector('select')
    selector.value = 'Yes'
    selector.dispatchEvent(new w.Event('change', { bubbles: true }))
    assert.equal(fields[i + 1].hidden, false)
  }
  assert.deepEqual(calls, [['/api/auth/me', 'GET']])
  const form = w.formTemplate('event')
  form.fields[2].options.pop()
  assert.equal(w.formTemplate('event').fields[2].options.length, 2)
  d.querySelector('dialog [data-act^="go:edit"]').click()
  await new Promise((resolve) => w.addEventListener('hashchange', resolve, { once: true }))
  await flush()
  const request = d.querySelector('#requestLogin')
  request.elements.email.value = owner.email
  request.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }))
  await flush()
  assert.match(d.querySelector('h1').textContent, /inbox/)
  assert.equal(w.afterSignIn(), 'edit/new?template=event')
  assert.equal(w.afterSignIn(), 'dashboard')
})
test('each template is an independent draft, and an authenticated link opens the real builder', async (t) => {
  const { d, w } = visit(t, '#edit/new?template=quote', owner)
  await flush()
  assert.equal(d.querySelector('[data-fe-key="title"]').value, 'Request a quote')
  assert.equal(d.querySelectorAll('.fe-row').length, 8)
  assert.equal(d.querySelector('[data-fe-key=notify]').checked, false)
  for (const key of [
    'contact',
    'quote',
    'appointment',
    'intake',
    'support',
    'feedback',
    'event',
    'callback',
    'waitlist',
    'blank',
  ]) {
    const form = w.formTemplate(key)
    assert.equal(form.published, false)
    assert.equal(form.notify, false)
    const seen = new Map()
    for (const field of form.fields) {
      assert.ok(!seen.has(field.id))
      if (field.showIf) assert.ok(seen.get(field.showIf.fieldId).options.includes(field.showIf.equals))
      seen.set(field.id, field)
    }
  }
})
test('embedded page requests only the published form, never owner information', async (t) => {
  const { d, calls } = visit(t, 'embed/example')
  await flush()
  assert.ok(d.documentElement.classList.contains('cf-embedded'))
  assert.ok(d.querySelector('.fe-live'))
  assert.deepEqual(calls, [['/api/public/example', 'GET']])
})
test('billing UI distinguishes closed enrollment, checkout and portal management', async (t) => {
  const closed = visit(t, '#billing', owner)
  const open = visit(t, '#billing', owner, {
    configured: true,
    mode: 'live',
    amount: 4900,
    status: 'free',
  })
  const pro = visit(t, '#billing', owner, {
    configured: true,
    mode: 'live',
    amount: 4900,
    status: 'active',
    pro: true,
    portal: true,
  })
  await flush()
  assert.match(closed.d.body.textContent, /sign-ups are closed/)
  assert.equal(closed.d.querySelector('[data-act^="stripe:"]'), null)
  assert.match(open.d.body.textContent, /\$49 USD \/ month/)
  assert.ok(open.d.querySelector('[data-act="stripe:checkout"]'))
  assert.ok(pro.d.querySelector('[data-act="stripe:portal"]'))
  assert.equal(pro.d.querySelector('[data-act="stripe:checkout"]'), null)
  assert.equal(pro.w.formFieldLimit(), 50)
})
