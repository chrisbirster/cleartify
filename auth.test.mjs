import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { authApi, cleanupAuth, currentUser } from './auth.mjs'

const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8')

function setup(t) {
  const sql = new DatabaseSync(':memory:')
  sql.exec(schema)
  t.after(() => sql.close())
  const DB = {
    prepare(text) {
      const stmt = sql.prepare(text)
      return {
        bind(...args) {
          return {
            first: () => stmt.get(...args) ?? null,
            run: () => ({ meta: stmt.run(...args) }),
            all: () => ({ results: stmt.all(...args) }),
          }
        },
      }
    },
    batch(stmts) {
      sql.exec('BEGIN')
      try {
        const result = stmts.map((s) => s.all())
        sql.exec('COMMIT')
        return result
      } catch (error) {
        sql.exec('ROLLBACK')
        throw error
      }
    },
  }
  const env = { DB, ORIGIN: 'https://cleartify.com' }
  const inbox = []
  const send = async (email, url) => inbox.push({ email, url, token: new URL(url).hash.slice(7) })
  function req(path, body, cookie = '', type = 'application/json') {
    return new Request('https://untrusted.example/api/auth/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Cookie: cookie, 'Content-Type': type },
      body: JSON.stringify(body),
    })
  }
  const call = (path, body, cookie, type) => authApi(req(path, body, cookie, type), env, send)
  const issue = (email) => call('request', { email })
  const verify = (token) => call('verify', { token })
  const count = (table) => sql.prepare('SELECT COUNT(*) AS n FROM ' + table).get().n
  return { sql, env, inbox, req, call, issue, verify, count }
}

test('sign-in links use the configured domain and only one exchange succeeds', async (t) => {
  const { inbox, issue, sql, count, call, verify, req, env } = setup(t)
  const response = await issue(' Maya+test@Example.COM ')
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { ok: true })
  const { email, url, token } = inbox[0]
  assert.equal(email, 'maya+test@example.com')
  assert.match(url, /^https:\/\/cleartify\.com\/signin#token=[\da-f]{64}$/)
  assert.notEqual(sql.prepare('SELECT digest FROM auth_links').get().digest, token)
  assert.equal(count('auth_users'), 0)
  assert.equal((await call('verify?token=' + token)).status, 405)
  assert.equal((await verify('0'.repeat(64))).status, 400)
  assert.equal(count('auth_sessions'), 0)
  const pair = await Promise.all([verify(token), verify(token)])
  assert.deepEqual(pair.map((r) => r.status).sort(), [200, 400])
  const good = pair.find((r) => r.status === 200)
  const { user } = await good.json()
  assert.equal(user.email, email)
  assert.ok(user.id)
  assert.equal(count('auth_links'), 0)
  assert.equal(count('auth_users'), 1)
  assert.equal(count('auth_sessions'), 1)
  const cookie = good.headers.get('Set-Cookie')
  assert.match(
    cookie,
    /^__Host-cleartify=[a-f0-9]{64}; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=604800$/,
  )
  const value = cookie.split(';')[0]
  const session = value.split('=')[1]
  assert.notEqual(sql.prepare('SELECT digest FROM auth_sessions').get().digest, session)
  assert.equal((await verify(session)).status, 400)
  assert.equal(await currentUser(req('me', undefined, value + '; ' + value), env), null)
  let me = await call('me', undefined, 'another=1; ' + value)
  assert.deepEqual(await me.json(), { user })
  assert.match(me.headers.get('Cache-Control'), /no-store/)
  assert.equal((await call('logout', undefined, value)).status, 405)
  const out = await call('logout', {}, value)
  assert.equal(out.status, 200)
  assert.match(out.headers.get('Set-Cookie'), /Max-Age=0/)
  assert.equal(count('auth_sessions'), 0)
  assert.deepEqual(await (await call('me', undefined, value)).json(), { user: null })
  assert.equal((await verify(token)).status, 400)
})

test('email throttles apply across concurrent requests and honor expiry', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 })
  const { issue, inbox } = setup(t)
  const results = await Promise.all([issue('A@example.com'), issue('a@Example.com')])
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 429])
  for (let i = 0; i < 4; i++) {
    t.mock.timers.tick(60_000)
    assert.equal((await issue('a@example.com')).status, 200)
  }
  t.mock.timers.tick(60_000)
  assert.equal((await issue('a@example.com')).status, 429)
  assert.equal(inbox.length, 5)
  t.mock.timers.tick(55 * 60_000)
  assert.equal((await issue('a@example.com')).status, 200)
})

test('a successful exchange revokes sibling links only, sessions expire even before cleanup', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 })
  const { issue, verify, call, inbox, env, count } = setup(t)
  await issue('a@example.com')
  await issue('b@example.com')
  t.mock.timers.tick(60_000)
  await issue('a@example.com')
  const first = await verify(inbox[2].token)
  const cookie = first.headers.get('Set-Cookie').split(';')[0]
  assert.equal((await verify(inbox[0].token)).status, 400)
  const second = await verify(inbox[1].token)
  assert.equal(second.status, 200)
  const user = (await first.json()).user
  assert.notEqual(user.id, (await second.json()).user.id)
  t.mock.timers.tick(60_000)
  await issue('a@example.com')
  assert.deepEqual(await (await verify(inbox[3].token)).json(), { user })
  await issue('c@example.com')
  t.mock.timers.tick(15 * 60_000)
  assert.equal((await verify(inbox[4].token)).status, 400)
  await cleanupAuth(env)
  assert.equal(count('auth_links'), 0)
  assert.equal(count('auth_sessions'), 3)
  assert.equal(count('auth_throttles'), 3)
  t.mock.timers.tick(7 * 86_400_000)
  assert.deepEqual(await (await call('me', undefined, cookie)).json(), { user: null })
  await cleanupAuth(env)
  assert.equal(count('auth_sessions'), 0)
  assert.equal(count('auth_throttles'), 0)
  assert.equal(count('auth_users'), 2)
})

test('rejects malformed requests and fails closed when the mailer fails', async (t) => {
  const { call, issue, req, env, count, inbox } = setup(t)
  for (const address of [
    'a@b..c',
    'a..b@example.com',
    'A <a@example.com>',
    'a@ex.net\nBcc:b@ex.net',
    {},
    'x'.repeat(5000),
  ]) {
    assert.equal((await issue(address)).status, 400)
  }
  assert.equal((await call('request', { email: 'a@example.com' }, '', 'text/plain')).status, 400)
  assert.equal(inbox.length, 0)
  const result = await authApi(req('request', { email: 'b@example.com' }), env, async (email, url) => {
    throw Error(url)
  })
  assert.equal(result.status, 503)
  assert.doesNotMatch(await result.text(), /token=/)
  assert.equal(count('auth_links'), 0)
})
