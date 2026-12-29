import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import worker from './worker.mjs'

const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8')
const ORIGIN = 'https://cleartify.com'
const SENDER = 'login@cleartify.com'
const definition = {
  title: 'Roof repair quote',
  description: 'Tell us where to contact you.',
  fields: [{ id: 'contact', type: 'email', label: 'Email', required: true }],
  published: false,
}

// Exercise the Worker boundary with real SQL, request parsing and response cookies.
// The three binding doubles keep the test suite offline.
function fixture(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(schema)
  const mail = []
  const env = {
    ORIGIN,
    SENDER,
    ASSETS: {
      fetch(req) {
        if (new URL(req.url).pathname !== '/') return new Response('', { status: 404 })
        return new Response('<main>Cleartify</main>', { headers: { 'Content-Type': 'text/html' } })
      },
    },
    EMAIL: {
      async send(message) {
        mail.push(message)
        return { messageId: 'test-' + mail.length }
      },
    },
    DB: {
      prepare(sql) {
        const stmt = db.prepare(sql)
        const bind = (...args) => ({
          first: () => stmt.get(...args) ?? null,
          run: () => ({ meta: stmt.run(...args) }),
          all: () => ({ results: stmt.all(...args) }),
        })
        return { bind, ...bind() }
      },
      batch(queries) {
        db.exec('BEGIN')
        try {
          const results = queries.map((q) => q.all())
          db.exec('COMMIT')
          return results
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
      },
    },
  }

  async function call(path, { body, cookie, method, origin = ORIGIN, ip = '192.0.2.1' } = {}) {
    const headers = new Headers({ 'CF-Connecting-IP': ip })
    if (body !== undefined) headers.set('Content-Type', 'application/json')
    if (origin) headers.set('Origin', origin)
    if (cookie) headers.set('Cookie', cookie)
    const request = new Request(new URL(path, ORIGIN), {
      method: method || (body === undefined ? 'GET' : 'POST'),
      headers,
      body: JSON.stringify(body),
    })
    return worker.fetch(request, env)
  }

  async function signIn(email) {
    const requested = await call('/api/auth/request', { body: { email } })
    assert.equal(requested.status, 200)
    assert.deepEqual(await requested.json(), { ok: true })
    const sent = mail.at(-1)
    assert.equal(sent.to, email)
    assert.equal(sent.from, SENDER)
    assert.match(sent.subject, /Cleartify/)
    const link = new URL(sent.text.match(/https:\/\/\S+/)[0])
    assert.equal(link.origin, ORIGIN)
    assert.equal(link.pathname, '/signin')
    assert.equal(link.search, '')
    assert.ok(sent.html.includes('href="' + link.href + '"'))
    const token = new URLSearchParams(link.hash.slice(1)).get('token')
    assert.match(token, /^[a-f0-9]{64}$/)

    // Simulate a link scanner. The URL fragment stays in the browser.
    const landing = await call(link.pathname)
    assert.equal(landing.status, 200)
    assert.equal(landing.headers.get('Set-Cookie'), null)
    assert.match(await landing.text(), /Cleartify/)
    assert.deepEqual(await (await call('/api/auth/me')).json(), { user: null })
    assert.equal((await call('/api/auth/verify')).status, 405)

    const verify = () => call('/api/auth/verify', { body: { token } })
    const result = await verify()
    assert.equal(result.status, 200)
    const { user } = await result.json()
    assert.equal(user.email, email)
    const cookie = result.headers.get('Set-Cookie').split(';')[0]
    assert.deepEqual(await (await call('/api/auth/me', { cookie })).json(), { user })
    assert.equal((await verify()).status, 400)
    return cookie
  }

  return { db, env, call, mail, signIn }
}

test('magic link to draft, publication, anonymous submission, private responses and logout', async (t) => {
  const { call, signIn } = fixture(t)
  const owner = await signIn('agency@example.com')
  const other = await signIn('other@example.com')
  const draft = await call('/api/forms', { cookie: owner, body: definition })
  assert.equal(draft.status, 201)
  const { form } = await draft.json()
  const edit = '/api/forms/' + form.id
  const responses = edit + '/submissions'
  const publicAPI = '/api/public/' + form.id
  const publish = (cookie) =>
    call(edit, { cookie, method: 'PUT', body: { ...definition, published: true } })
  assert.equal((await call(publicAPI)).status, 404)
  assert.equal((await publish(other)).status, 404)
  assert.equal((await publish(owner)).status, 200)
  assert.equal((await call('/f/' + form.id)).status, 200)
  const shared = await (await call(publicAPI)).json()
  assert.deepEqual(shared.form, {
    id: form.id,
    title: form.title,
    description: form.description,
    fields: form.fields,
  })

  const answers = { contact: 'customer@example.com' }
  const submitted = await call(publicAPI, { body: { answers, website: '' } })
  assert.equal(submitted.status, 200)
  assert.deepEqual(await submitted.json(), { ok: true })
  const { submissions } = await (await call(responses, { cookie: owner })).json()
  assert.equal(submissions.length, 1)
  assert.deepEqual(submissions[0].answers, answers)
  assert.deepEqual(submissions[0].fields, definition.fields)
  const activity = (cookie) => call('/api/activity', { cookie })
  assert.deepEqual(await (await activity(owner)).json(), {
    days: [{ day: submissions[0].createdAt.slice(0, 10), total: 1 }],
  })
  assert.equal((await call(responses)).status, 401)
  assert.equal((await call(responses, { cookie: other })).status, 404)
  assert.equal((await call(edit, { cookie: other })).status, 404)
  assert.deepEqual(await (await call('/api/forms', { cookie: other })).json(), { forms: [] })
  assert.equal((await activity()).status, 401)
  assert.deepEqual(await (await activity(other)).json(), { days: [] })
  assert.equal((await call('/api/auth/logout', { cookie: owner, body: {} })).status, 200)
  assert.equal((await call(responses, { cookie: owner })).status, 401)
})

test('HTTP and www links open on the secure root and only that origin accepts data', async (t) => {
  const { call, mail } = fixture(t)
  for (const host of ['http://cleartify.com', 'https://www.cleartify.com', 'http://www.cleartify.com']) {
    for (const method of ['GET', 'HEAD']) {
      const response = await call(host + '/f/quote?source=site', { method })
      assert.equal(response.status, 308)
      assert.equal(response.headers.get('Location'), ORIGIN + '/f/quote?source=site')
    }
    const result = await call(host + '/api/auth/request', { body: { email: 'owner@example.org' } })
    assert.equal(result.status, 403)
  }
  assert.equal(mail.length, 0)
  assert.equal((await call('/')).status, 200)
})

test('security headers, readiness, and schema checks', async (t) => {
  const { db, call } = fixture(t)
  for (const path of ['/', '/signin', '/api/health', '/api/forms']) {
    const res = await call(path)
    assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff')
    assert.equal(res.headers.get('Referrer-Policy'), 'no-referrer')
    assert.match(res.headers.get('Cache-Control'), /no-store/)
    assert.match(res.headers.get('Permissions-Policy'), /camera=\(\)/)
    assert.match(res.headers.get('Content-Security-Policy'), /script-src 'self'/)
    assert.match(res.headers.get('Content-Security-Policy'), /frame-ancestors 'none'/)
  }
  const healthy = await call('/api/health')
  assert.equal(healthy.status, 200)
  assert.equal((await healthy.json()).ready, true)
  db.exec('DROP TABLE cf_submissions')
  const unhealthy = await call('/api/health')
  assert.equal(unhealthy.status, 503)
  assert.equal((await unhealthy.json()).ready, false)
})

test('other origins and missing origins cannot trigger writes or email delivery', async (t) => {
  const { call, mail, signIn } = fixture(t)
  const body = { email: 'visitor@example.com' }
  for (const origin of ['https://example.com', null, 'null']) {
    assert.equal((await call('/api/auth/request', { origin, body })).status, 403)
  }
  assert.equal((await call('https://preview.example.com/api/auth/request', { body })).status, 403)
  assert.equal(mail.length, 0)
  const cookie = await signIn('owner@example.com')
  const origin = 'https://example.com'
  assert.equal((await call('/api/forms', { cookie, origin, body: definition })).status, 403)
  assert.equal((await call('/api/auth/logout', { cookie, origin, body: {} })).status, 403)
  assert.deepEqual(await (await call('/api/forms', { cookie })).json(), { forms: [] })
})

test('per-address and IP limits bound delivery and reset after the time window', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 })
  const { call, mail, env, db } = fixture(t)
  const request = (i, ip) =>
    call('/api/auth/request', { body: { email: 'user' + i + '@example.org' }, ip })
  for (let i = 0; i < 10; i++) assert.equal((await request(i)).status, 200)
  assert.equal((await request(10)).status, 429)
  assert.equal((await request(0, '192.0.2.2')).status, 429)
  assert.equal(mail.length, 10)
  assert.equal((await request(10, '192.0.2.2')).status, 200)
  t.mock.timers.tick(3600_000)
  await worker.scheduled({}, env)
  assert.equal(db.prepare('SELECT count(*) AS n FROM request_limits').get().n, 0)
  assert.equal((await request(0)).status, 200)
})

test('a mail provider failure returns no login credentials and invalidates the pending link', async (t) => {
  const { call, env, db } = fixture(t)
  env.EMAIL.send = async () => {
    throw new Error('offline')
  }
  const result = await call('/api/auth/request', { body: { email: 'owner@example.org' } })
  assert.equal(result.status, 503)
  assert.equal(result.headers.get('Set-Cookie'), null)
  assert.doesNotMatch(await result.text(), /token=|offline/)
  assert.equal(db.prepare('SELECT count(*) AS n FROM auth_links').get().n, 0)
})
