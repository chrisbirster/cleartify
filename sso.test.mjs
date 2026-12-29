import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import worker from './worker.mjs'

const ORIGIN = 'https://cleartify.com'
const EMAIL = 'owner@company.example'
const SESSION = '__Host-cleartify'
const FLOW = '__Host-cleartify-sso'
const CODE = 'auth_code_not_for_the_browser_redirect'
const PROFILE = {
  object: 'profile',
  id: 'prof_01EK1234567890TESTPROFILE1',
  idp_id: 'employee-273',
  connection_type: 'OktaSAML',
  organization_id: 'org_01EK1234567890TESTCOMPANY1',
  connection_id: 'conn_01EK1234567890TESTCONNECT1',
  email: EMAIL,
}
const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8')

function cookie(response, name = SESSION) {
  const value = response.headers.getSetCookie().find((s) => s.startsWith(name + '='))
  assert.ok(value, 'missing ' + name + ' cookie')
  for (const flag of ['Path=/', 'Secure', 'HttpOnly', 'SameSite=Lax'])
    assert.ok(value.split('; ').includes(flag))
  return value.split(';')[0]
}

async function redirected(response, path) {
  assert.equal(response.status, 303)
  assert.ok(response.headers.get('Location'))
  assert.equal(new URL(response.headers.get('Location'), ORIGIN).href, new URL(path, ORIGIN).href)
  assert.match(response.headers.get('Cache-Control'), /no-store/)
  assert.equal(response.headers.get('Referrer-Policy'), 'no-referrer')
  assert.doesNotMatch(
    JSON.stringify([...response.headers]) + (await response.text()),
    /auth_code_not_for|private_token|sk_test_|private_detail/,
  )
}

function setup(t) {
  const sql = new DatabaseSync(':memory:')
  t.after(() => sql.close())
  sql.exec(schema)
  sql
    .prepare('INSERT INTO sso_domains (domain,organization_id,connection_id,name) VALUES (?,?,?,?)')
    .run('company.example', PROFILE.organization_id, PROFILE.connection_id, 'Company')
  const mail = []
  const env = {
    ORIGIN,
    SENDER: 'login@cleartify.com',
    WORKOS_API_KEY: 'sk_test_local_only',
    WORKOS_CLIENT_ID: 'client_test_only',
    EMAIL: {
      send(message) {
        mail.push(message)
        return { messageId: 'local' }
      },
    },
    DB: {
      prepare(query) {
        const stmt = sql.prepare(query)
        const bind = (...args) => ({
          first: () => stmt.get(...args) ?? null,
          run: () => ({ meta: stmt.run(...args) }),
          all: () =>
            stmt.columns().length ? { results: stmt.all(...args) } : { meta: stmt.run(...args) },
        })
        return { bind, ...bind() }
      },
      batch(statements) {
        sql.exec('BEGIN')
        try {
          const result = statements.map((s) => s.all())
          sql.exec('COMMIT')
          return result
        } catch (err) {
          sql.exec('ROLLBACK')
          throw err
        }
      },
    },
  }

  // Leave the actual WorkOS SDK in the path. Only replace its HTTP transport.
  const provider = { calls: [], profile: { ...PROFILE } }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const request = new Request(url, init)
    provider.calls.push({
      url: request.url,
      method: request.method,
      body: new URLSearchParams(await request.text()),
    })
    provider.onExchange?.()
    if (provider.fail) return Response.json({ message: 'private_detail' }, { status: 400 })
    return Response.json({ access_token: 'private_token', profile: provider.profile })
  })

  function call(path, body, cookies = '', origin = env.ORIGIN) {
    return worker.fetch(
      new Request(env.ORIGIN + '/api/' + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: cookies },
        body: JSON.stringify(body),
      }),
      env,
    )
  }
  async function start(options = {}, session = '') {
    const result = await call('auth/sso/start', { email: EMAIL, returnTo: 'forms', ...options }, session)
    assert.equal(result.status, 200)
    assert.match(result.headers.get('Cache-Control'), /no-store/)
    const { url } = await result.json()
    const target = new URL(url)
    assert.equal(target.origin + target.pathname, 'https://api.workos.com/sso/authorize')
    const state = target.searchParams.get('state')
    assert.ok(state?.length >= 43)
    const browser = cookie(result, FLOW)
    const callback = (
      params = { code: CODE },
      cookies = [browser, session].filter(Boolean).join('; '),
    ) => call('auth/sso/callback?' + new URLSearchParams({ state, ...params }), undefined, cookies)
    return { params: target.searchParams, state, browser, callback }
  }
  async function issue(email = EMAIL) {
    const response = await call('auth/request', { email })
    assert.deepEqual(await response.json(), { ok: true })
    return mail.at(-1).text.match(/#token=([a-f0-9]{64})/)[1]
  }
  async function magic(email = EMAIL) {
    const token = await issue(email)
    const response = await call('auth/verify', { token })
    assert.equal(response.status, 200)
    return cookie(response)
  }
  const me = async (session) => (await (await call('auth/me', undefined, session)).json()).user
  const count = (table) => sql.prepare('SELECT count(*) n FROM ' + table).get().n
  return { env, mail, provider, sql, call, start, issue, magic, me, count }
}

test('SSO starts only from the configured origin for a configured, exact company domain', async (t) => {
  const { call, env, provider, count } = setup(t)
  const path = 'auth/sso/start'
  assert.equal((await call(path)).status, 405)
  assert.equal((await call('auth/sso/callback', {})).status, 405)
  assert.equal((await call(path, { email: EMAIL }, '', 'https://evil.example')).status, 403)
  assert.equal((await call(path, { email: 'not-an-email' })).status, 400)
  for (const email of ['x@sub.company.example', 'x@other.example']) {
    assert.equal((await call(path, { email })).status, 404)
  }
  for (const key of ['WORKOS_API_KEY', 'WORKOS_CLIENT_ID']) {
    const old = env[key]
    delete env[key]
    assert.equal((await call(path, { email: EMAIL })).status, 503)
    env[key] = old
  }
  assert.equal(count('sso_flows'), 0)
  assert.equal(provider.calls.length, 0)
})

test('SAML uses pinned connection, PKCE, private token exchange and one local identity across logins', async (t) => {
  const { sql, start, call, me, env, provider, count } = setup(t)
  const { params, state, browser, callback } = await start({
    email: ' Owner@COMPANY.example ',
    connection: 'conn_evil',
    organization: 'org_evil',
    redirectUri: 'https://evil.example',
  })
  assert.equal(params.get('connection'), PROFILE.connection_id)
  assert.equal(params.get('organization'), null)
  assert.equal(params.get('client_id'), env.WORKOS_CLIENT_ID)
  assert.equal(params.get('redirect_uri'), ORIGIN + '/api/auth/sso/callback')
  assert.equal(params.get('login_hint'), EMAIL)
  assert.equal(params.get('response_type'), 'code')
  const verifier = browser.slice(FLOW.length + 1)
  assert.notEqual(verifier, state)
  assert.equal(params.get('code_challenge_method'), 'S256')
  assert.equal(params.get('code_challenge'), createHash('sha256').update(verifier).digest('base64url'))
  for (const secret of [verifier, env.WORKOS_API_KEY]) assert.ok(!params.toString().includes(secret))
  const row = sql.prepare('SELECT * FROM sso_flows').get()
  for (const secret of [state, verifier, env.WORKOS_API_KEY])
    assert.ok(!JSON.stringify(row).includes(secret))

  const response = await callback()
  await redirected(response, '/#forms')
  const session = cookie(response)
  const { url, method, body } = provider.calls[0]
  assert.equal(url, 'https://api.workos.com/sso/token')
  assert.equal(method, 'POST')
  assert.equal(body.get('client_id'), env.WORKOS_CLIENT_ID)
  assert.equal(body.get('grant_type'), 'authorization_code')
  assert.equal(body.get('client_secret'), env.WORKOS_API_KEY)
  assert.equal(body.get('code'), CODE)
  assert.equal(body.get('code_verifier'), verifier)
  const user = await me(session)
  assert.ok(user.id)
  assert.deepEqual(user, {
    id: user.id,
    email: EMAIL,
    sso: { name: 'Company', required: false, linked: true, authenticated: true },
  })
  assert.equal(sql.prepare('SELECT profile_id FROM sso_identities').get().profile_id, PROFILE.id)
  assert.equal(count('sso_flows'), 0)
  await redirected(await callback(), '/signin?sso=expired')
  assert.equal(provider.calls.length, 1)
  assert.equal((await call('auth/logout', {}, session)).status, 200)
  assert.equal(await me(session), null)
  assert.equal(count('sso_sessions'), 0)
  const repeat = await (await start()).callback()
  assert.deepEqual(await me(cookie(repeat)), user)
  assert.equal(count('auth_users'), 1)
  assert.equal(count('sso_identities'), 1)
})

test('unbound, expired and declined sign-ins cannot exchange the code or create an account', async (t) => {
  const { start, provider, count, sql, env } = setup(t)
  const first = await start()
  const second = await start()
  await redirected(await first.callback(undefined, ''), '/signin?sso=expired')
  await redirected(await first.callback(undefined, second.browser), '/signin?sso=expired')
  await redirected(
    await first.callback({ error: 'access_denied', error_description: 'private_detail' }),
    '/signin?sso=cancelled',
  )
  await redirected(await first.callback(), '/signin?sso=expired')
  sql.exec('UPDATE sso_flows SET expires_at = 0')
  await redirected(await second.callback(), '/signin?sso=expired')
  assert.equal(provider.calls.length, 0)
  assert.equal(count('auth_users'), 0)
  await worker.scheduled({ cron: '37 * * * *' }, env)
  assert.equal(count('sso_flows'), 0)
})

test('failed exchanges consume state and never redirect with provider details', async (t) => {
  const { start, provider, count } = setup(t)
  provider.fail = true
  const { callback } = await start()
  const failure = await callback()
  const reason = new URL(failure.headers.get('Location'), ORIGIN).searchParams.get('sso')
  assert.ok(['failed', 'unavailable'].includes(reason))
  await redirected(failure, '/signin?sso=' + reason)
  await redirected(await callback(), '/signin?sso=expired')
  assert.equal(provider.calls.length, 1)
  assert.equal(count('auth_sessions'), 0)
})

test('mismatched company, connection, profile or email cannot create or take over an account', async (t) => {
  const { provider, start, count } = setup(t)
  for (const patch of [
    { organization_id: null },
    { organization_id: 'org_other' },
    { connection_id: 'conn_other' },
    { id: '' },
    { connection_type: 'GoogleOAuth' },
    { email: 'other@company.example' },
    { email: 'owner@elsewhere.example' },
  ]) {
    provider.profile = { ...PROFILE, ...patch }
    await redirected(await (await start()).callback(), '/signin?sso=mismatch')
    assert.equal(count('auth_users'), 0)
  }
  provider.profile = { ...PROFILE, connection_type: 'GenericOIDC' }
  const first = await (await start()).callback()
  await redirected(first, '/#forms')
  provider.profile.id = 'prof_another'
  await redirected(await (await start()).callback(), '/signin?sso=mismatch')
  provider.profile = { ...PROFILE, email: 'other@company.example' }
  await redirected(
    await (await start({ email: provider.profile.email })).callback(),
    '/signin?sso=mismatch',
  )
  assert.equal(count('auth_users'), 1)
  assert.equal(count('auth_sessions'), 1)
})

test('an existing email account must link explicitly from a still valid matching session', async (t) => {
  const { start, magic, call, me, count } = setup(t)
  const owner = await magic()
  const user = await me(owner)
  const saved = await call(
    'forms',
    {
      title: 'Company contacts',
      description: '',
      published: false,
      fields: [{ id: 'name', type: 'text', label: 'Name', required: true }],
    },
    owner,
  )
  assert.equal(saved.status, 201)
  const { form } = await saved.json()
  assert.deepEqual(user.sso, { name: 'Company', required: false, linked: false, authenticated: false })
  await redirected(await (await start({}, owner)).callback(), '/signin?sso=link')
  assert.equal(count('sso_identities'), 0)
  const link = { email: EMAIL, link: true }
  assert.equal((await call('auth/sso/start', link)).status, 403)
  assert.equal(
    (await call('auth/sso/start', { ...link, email: 'other@company.example' }, owner)).status,
    403,
  )
  const lost = await start(link, owner)
  await redirected(await lost.callback(undefined, lost.browser), '/signin?sso=mismatch')
  assert.equal(count('sso_identities'), 0)
  const flow = await start(link, owner)
  const linked = await flow.callback()
  await redirected(linked, '/#forms')
  const session = cookie(linked)
  const updated = await me(session)
  assert.equal((await call('forms/' + form.id, undefined, session)).status, 200)
  assert.equal(updated.id, user.id)
  assert.equal(updated.sso.linked, true)
  assert.equal(updated.sso.authenticated, true)
  assert.equal(await me(owner), null)
  assert.equal(count('auth_users'), 1)
})

test('revocation during a WorkOS exchange prevents linking or granting a session', async (t) => {
  const { start, magic, provider, sql, count } = setup(t)
  const flow = await start({ link: true }, await magic())
  provider.onExchange = () => sql.exec('DELETE FROM auth_sessions')
  const result = await flow.callback()
  await redirected(result, '/signin?sso=mismatch')
  assert.equal(count('auth_sessions'), 0)
  assert.equal(count('sso_identities'), 0)
})

test('required SSO blocks existing email sessions, outstanding links and new magic requests during an outage', async (t) => {
  const { env, call, mail, sql, issue, magic, start, me } = setup(t)
  const company = cookie(await (await start()).callback())
  const owner = await magic()
  const other = await magic('owner@personal.example')
  sql.exec('DELETE FROM auth_throttles')
  const stale = await issue()
  const initial = mail.length
  sql.exec('UPDATE sso_domains SET required=1')
  delete env.WORKOS_API_KEY
  assert.equal(await me(owner), null)
  assert.equal((await call('forms', undefined, owner)).status, 401)
  assert.equal((await me(company)).sso.required, true)
  assert.equal((await me(other)).email, 'owner@personal.example')
  assert.deepEqual(await (await call('auth/request', { email: EMAIL })).json(), { ssoRequired: true })
  assert.equal(mail.length, initial)
  const blocked = await call('auth/verify', { token: stale })
  assert.equal(blocked.status, 403)
  assert.deepEqual(await blocked.json(), { error: 'Your organization requires SSO.' })
  assert.equal(blocked.headers.has('Set-Cookie'), false)
  assert.equal((await call('auth/sso/start', { email: EMAIL })).status, 503)
  sql.exec("UPDATE sso_domains SET connection_id='conn_replaced'")
  assert.equal(await me(company), null)
})

test('callbacks only return to known local workspace routes and never forward redirect parameters', async (t) => {
  const { start } = setup(t)
  for (const [returnTo, expected] of [
    ['https://evil.example', 'dashboard'],
    ['//evil.example', 'dashboard'],
    ['forms?token=private_detail', 'dashboard'],
    ['edit/new?template=quote', 'edit/new?template=quote'],
  ]) {
    const { callback } = await start({ returnTo })
    await redirected(await callback({ code: CODE, returnTo: 'https://evil.example' }), '/#' + expected)
  }
})

test('a company connection changed during the identity provider round trip cannot issue a session', async (t) => {
  const { start, sql, provider, count } = setup(t)
  const flow = await start()
  provider.onExchange = () =>
    sql.exec("UPDATE sso_domains SET organization_id='org_new',connection_id='conn_new'")
  await redirected(await flow.callback(), '/signin?sso=mismatch')
  for (const table of ['auth_users', 'auth_sessions', 'sso_sessions', 'sso_identities'])
    assert.equal(count(table), 0)
})

test('required SSO applies to mixed-case domains in older sessions and links', async (t) => {
  const { sql, magic, issue, call, me } = setup(t)
  const session = await magic()
  sql.exec('DELETE FROM auth_throttles')
  const token = await issue()
  sql.exec(`UPDATE auth_users SET email='owner@COMPANY.EXAMPLE';
            UPDATE auth_links SET email='owner@COMPANY.EXAMPLE';
            UPDATE sso_domains SET required=1`)
  assert.equal(await me(session), null)
  assert.equal((await call('auth/verify', { token })).status, 403)
})

test('a missing provider does not suggest an outage for a company that never enrolled', async (t) => {
  const { env, call } = setup(t)
  delete env.WORKOS_API_KEY
  assert.equal((await call('auth/sso/start', { email: 'owner@unenrolled.example' })).status, 404)
})

test('running the SSO migration twice leaves the base schema and prior sessions usable', async (t) => {
  const { sql, magic, me } = setup(t)
  const session = await magic()
  const migration = readFileSync(new URL('./migrations/sso.sql', import.meta.url), 'utf8')
  assert.ok(schema.endsWith(migration))
  sql.exec(migration)
  sql.exec(migration)
  assert.equal((await me(session)).email, EMAIL)
})

test('the WorkOS TestIdp is confined to loopback, test credentials and the pinned example.com fixture', async (t) => {
  const { env, provider, sql, start, me } = setup(t)
  const email = 'pilot@example.com'
  provider.profile = { ...PROFILE, connection_type: 'TestIdp', email }
  sql.exec("UPDATE sso_domains SET domain='example.com'")
  const config = {
    ORIGIN: 'http://127.0.0.1:8787',
    WORKOS_API_KEY: 'sk_test_mock',
    WORKOS_TEST_ORGANIZATION: PROFILE.organization_id,
    WORKOS_TEST_CONNECTION: PROFILE.connection_id,
  }
  for (const patch of [
    { ORIGIN },
    { WORKOS_API_KEY: 'sk_live_mock' },
    { WORKOS_TEST_ORGANIZATION: 'org_other' },
    { WORKOS_TEST_CONNECTION: 'conn_other' },
  ]) {
    Object.assign(env, config, patch)
    await redirected(await (await start({ email })).callback(), '/signin?sso=mismatch')
  }
  Object.assign(env, config)
  sql.exec("UPDATE sso_domains SET domain='company.example'")
  provider.profile.email = EMAIL
  await redirected(await (await start()).callback(), '/signin?sso=mismatch')
  sql.exec("UPDATE sso_domains SET domain='example.com'")
  provider.profile.email = email
  const flow = await start({ email })
  assert.equal(flow.params.get('redirect_uri'), config.ORIGIN + '/api/auth/sso/callback')
  const response = await flow.callback()
  await redirected(response, '/#forms')
  assert.equal((await me(cookie(response))).sso.authenticated, true)
})

test('WorkOS consent cancellation consumes state without contacting the token service', async (t) => {
  const { start, provider } = setup(t)
  const { callback } = await start()
  await redirected(await callback({ error: 'signin_consent_denied' }), '/signin?sso=cancelled')
  await redirected(await callback(), '/signin?sso=expired')
  assert.equal(provider.calls.length, 0)
})
