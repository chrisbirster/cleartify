import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM, VirtualConsole } from 'jsdom'
import { readFileSync } from 'node:fs'
import { Script } from 'node:vm'
import { setImmediate as flush } from 'node:timers/promises'

const html = readFileSync(new URL('./public/index.html', import.meta.url), 'utf8')
const email = 'alex@example.org'
const authorize = 'https://api.workos.com/sso/authorize?state=example'
const start = '/api/auth/sso/start'

async function visit(t, route, user = null) {
  const virtualConsole = new VirtualConsole()
  const errors = [],
    navigations = [],
    posts = []
  virtualConsole.on('jsdomError', (err) => {
    // jsdom reports cross-document navigations instead of following them.
    if (err.type === 'not-implemented' && /navigation/.test(err.message)) navigations.push(err)
    else errors.push(err)
  })
  const dom = new JSDOM(html, {
    runScripts: 'outside-only',
    url: 'https://cleartify.com/' + route,
    virtualConsole,
  })
  const w = dom.window
  const d = w.document
  const responses = {
    '/api/auth/me': [{ user }],
    '/api/forms': [{ forms: [] }],
    '/api/activity': [{ days: [] }],
    [start]: [{ url: authorize }],
  }
  w.scrollTo = () => {}
  w.matchMedia = () => ({ matches: false })
  w.HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  w.HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
  w.fetch = async (path, opts) => {
    if (opts.method === 'POST') posts.push([path, JSON.parse(opts.body)])
    if (!responses[path]) throw new Error('Unexpected path ' + path)
    const [json, status = 200] = responses[path]
    return Response.json(json, { status })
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
  await flush()
  return { w, $: (sel) => d.querySelector(sel), responses, posts, navigations }
}

test('company sign-in shares email validation and keeps the selected starter', async (t) => {
  const { $, posts, navigations, w } = await visit(t, '#edit/new?template=quote')
  const btn = $('button[value=sso]')
  assert.equal(btn.textContent, 'Continue with SSO')
  btn.click()
  assert.equal(posts.length, 0)
  $('#requestLogin input').value = email
  btn.click()
  btn.click()
  await flush()
  assert.deepEqual(posts, [[start, { email, returnTo: 'edit/new?template=quote' }]])
  assert.equal(navigations.length, 1)
  assert.equal(w.localStorage.length, 0)
})

test('mandatory SSO redirects email sign-in without claiming to have sent a link', async (t) => {
  const { $, posts, responses, navigations } = await visit(t, '#responses/answers')
  responses['/api/auth/request'] = [{ ssoRequired: true }]
  $('#requestLogin input').value = email
  $('button[value=email]').click()
  await flush()
  assert.deepEqual(posts, [
    ['/api/auth/request', { email }],
    [start, { email, returnTo: 'responses/answers' }],
  ])
  assert.doesNotMatch($('h1').textContent, /inbox/)
  assert.equal(navigations.length, 1)
})

test('a link rejected by company policy presents SSO and removes the token', async (t) => {
  const { $, w, posts, responses } = await visit(t, 'signin#token=test')
  w.localStorage.setItem(
    'cleartify.destination',
    JSON.stringify({ route: 'edit/new?template=event', until: Date.now() + 15000 }),
  )
  responses['/api/auth/verify'] = [{ error: 'Your organization requires SSO.' }, 403]
  $('#confirmLogin button').click()
  await flush()
  assert.equal(w.location.hash, '')
  assert.match($('#loginError').textContent, /requires SSO/)
  assert.equal($('#requestLogin button').value, 'sso')
  assert.equal($('#requestLogin input'), w.document.activeElement)
  $('#requestLogin input').value = email
  $('button[value=sso]').click()
  await flush()
  assert.deepEqual(posts.at(-1), [start, { email, returnTo: 'edit/new?template=event' }])
})

test('unavailable SSO allows retry or email sign-in for unenrolled addresses', async (t) => {
  const { $, posts, responses, navigations } = await visit(t, 'signin')
  $('#requestLogin input').value = email
  for (const [status, message] of [
    [503, /temporarily unavailable/],
    [404, /IT team/],
  ]) {
    responses[start] = [{ error: 'SSO unavailable' }, status]
    $('button[value=sso]').click()
    await flush()
    assert.match($('#loginError').textContent, message)
    assert.equal($('button[value=sso]').disabled, false)
    assert.equal($('#requestLogin input').value, email)
  }
  responses['/api/auth/request'] = [{ ok: true }]
  $('button[value=email]').click()
  await flush()
  assert.equal(navigations.length, 0)
  assert.deepEqual(posts.at(-1), ['/api/auth/request', { email }])
  assert.match($('h1').textContent, /inbox/)
})

test('only a WorkOS authorization URL can start navigation', async (t) => {
  const { $, responses, navigations, posts } = await visit(t, '#edit/new?template=other')
  $('#requestLogin input').value = email
  for (const url of [
    'invalid',
    'https://api.workos.com.example.org/sso/authorize',
    'http://api.workos.com/sso/authorize',
    'https://api.workos.com/other',
    'https://user@api.workos.com/sso/authorize',
  ]) {
    responses[start] = [{ url }]
    $('button[value=sso]').click()
    await flush()
    assert.match($('#loginError').textContent, /failed/)
  }
  assert.equal(posts[0][1].returnTo, 'dashboard')
  assert.equal(navigations.length, 0)
})

test('callback errors use fixed copy, are removed from the address bar, and explain account linking', async (t) => {
  for (const code of [
    'failed',
    'cancelled',
    'expired',
    'unavailable',
    'mismatch',
    'link',
    'constructor',
  ]) {
    const { w, $ } = await visit(t, 'signin?sso=' + code)
    assert.equal(w.location.search, '')
    const note = $('#loginError').textContent
    if (code === 'constructor') assert.equal(note, '')
    else if (code === 'link') assert.match(note, /Account.*Link company sign-in/)
    else assert.ok(note)
  }
})

test('Account links only the current company identity and displays callback errors on retry', async (t) => {
  const user = {
    email,
    sso: { name: 'Acme <IT>', required: false, linked: false, authenticated: false },
  }
  const { $, posts, navigations } = await visit(t, 'signin?sso=mismatch', user)
  assert.match($('#linkError').textContent, /didn’t match/)
  assert.equal($('.company-login h3').textContent, 'Acme <IT>')
  assert.match($('.company-login p').textContent, /SSO optional/)
  $('[data-act=linkSSO]').click()
  await flush()
  assert.deepEqual(posts, [[start, { email, returnTo: 'dashboard', link: true }]])
  assert.equal(navigations.length, 1)
})

test('SSO sessions show company policy without a link action', async (t) => {
  const user = { email, sso: { name: 'Acme', required: true, linked: true, authenticated: true } }
  const { $ } = await visit(t, '#forms', user)
  $('[data-act=settings]').click()
  assert.match($('.company-login p').textContent, /SSO required.*Signed in with SSO/)
  assert.equal($('[data-act=linkSSO]'), null)
})
