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
          all: () =>
            stmt.columns().length ? { results: stmt.all(...args) } : { meta: stmt.run(...args) },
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
    const pending = []
    const response = await worker.fetch(request, env, { waitUntil: (task) => pending.push(task) })
    await Promise.all(pending)
    return response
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

test('only canonical public embed documents accept third-party frames', async (t) => {
  const { call } = fixture(t)
  for (const path of ['/embed/demo-id', '/embed/demo-id/']) {
    const res = await call(path)
    assert.equal(res.status, 200)
    assert.match(res.headers.get('content-security-policy'), /frame-ancestors https: http:$/)
  }
  for (const path of [
    '/embed/',
    '/embed/a/b',
    '/f/test',
    '/api/public/test',
    '/signin',
    '#forms',
    'https://preview.example.org/embed/test',
  ]) {
    assert.match((await call(path)).headers.get('content-security-policy'), /frame-ancestors 'none'/)
  }
})

test('notification settings are private and only verified owners receive alerts', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 })
  const { call, signIn, env, mail, db } = fixture(t)
  const cookie = await signIn('owner@example.org')
  const stranger = await signIn('other@example.org')
  mail.length = 0
  const create = { ...definition, published: true }
  const { form } = await (await call('/api/forms', { cookie, body: create })).json()
  const path = '/api/forms/' + form.id
  const pub = '/api/public/' + form.id
  const edit = async (notify, c = cookie) =>
    call(path, { cookie: c, method: 'PUT', body: { ...create, notify } })
  const send = async (extra = {}) =>
    call(pub, { body: { answers: { contact: 'private@example.org' }, ...extra } })
  const sweep = () => worker.scheduled({ cron: '*/5 * * * *' }, env)
  assert.equal(form.notify, false)
  assert.equal((await send({ notify: true })).status, 200)
  assert.equal((await edit(true, stranger)).status, 404)
  assert.equal((await edit('other@example.org')).status, 400)
  assert.equal((await edit(true)).status, 200)
  assert.equal((await (await call(path, { cookie })).json()).form.notify, true)
  assert.equal('notify' in (await (await call(pub)).json()).form, false)
  await sweep()
  await send({ website: 'spam.invalid' })
  assert.equal(mail.length, 0)
  assert.equal((await send({ to: 'other@example.org' })).status, 200)
  assert.equal(mail.length, 1)
  assert.equal(mail[0].to, 'owner@example.org')
  assert.ok(mail[0].text.includes(ORIGIN + '/#responses/' + form.id))
  assert.doesNotMatch(JSON.stringify(mail), /private@example|other@example|token=/)
  await send()
  await edit(true)
  assert.equal(mail.length, 1)
  t.mock.timers.tick(61000)
  await Promise.all([sweep(), sweep()])
  assert.equal(mail.length, 2)
  t.mock.timers.tick(61000)
  const provider = env.EMAIL.send
  env.EMAIL.send = async () => {
    throw new Error('offline')
  }
  assert.equal((await send()).status, 200)
  assert.equal(db.prepare('SELECT count(*) n FROM cf_submissions').get().n, 4)
  env.EMAIL.send = provider
  t.mock.timers.tick(301000)
  await sweep()
  await sweep()
  assert.equal(mail.length, 3)
  assert.equal((await edit(false)).status, 200)
  await send()
  t.mock.timers.tick(301000)
  await sweep()
  assert.equal(mail.length, 3)
})

test('the Pro field allowance is enforced by the server, with existing forms preserved after downgrade', async (t) => {
  const { call, signIn, env, db } = fixture(t)
  const cookie = await signIn('premium@example.com')
  const plan = await (await call('/api/billing', { cookie })).json()
  assert.equal(plan.configured, false)
  assert.equal((await call('/api/billing')).status, 401)
  assert.equal((await call('/api/billing/checkout', { cookie, body: {} })).status, 503)
  assert.equal((await call('/api/billing/webhook', { origin: null, body: {} })).status, 503)
  const build = (n) => ({
    ...definition,
    pro: true,
    fields: Array.from({ length: n }, (_, i) => ({ ...definition.fields[0], id: 'field' + i })),
  })
  const create = (n) => call('/api/forms', { cookie, body: build(n) })
  assert.equal((await create(21)).status, 400)
  // Placeholders satisfy the local configuration check. These requests never call Stripe.
  Object.assign(env, {
    STRIPE_MODE: 'live',
    STRIPE_PRICE_ID: 'price_example',
    STRIPE_SECRET_KEY: 'sk_' + 'live_placeholder',
    STRIPE_WEBHOOK_SECRET: 'whsec_placeholder',
  })
  db.prepare(
    "INSERT INTO cf_billing(mode,owner_id,customer_id,subscription_id,price_id,status,period_end) SELECT 'live',id,'cus_sample','sub_sample','price_example','active',? FROM auth_users WHERE email=?",
  ).run(Math.floor(Date.now() / 1000) + 3600, 'premium@example.com')
  assert.equal((await create(51)).status, 400)
  const response = await create(50)
  assert.equal(response.status, 201)
  const { form } = await response.json()
  db.exec("UPDATE cf_billing SET status='canceled'")
  assert.equal((await create(21)).status, 400)
  assert.equal(
    (
      await call('/api/forms/' + form.id, {
        cookie,
        method: 'PUT',
        body: { ...build(50), published: true },
      })
    ).status,
    200,
  )
})
