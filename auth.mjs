import {
  COOKIE,
  COOKIE_FLAGS,
  tokenPattern,
  now,
  random,
  digest,
  reply,
  normalizeEmail,
  payload,
  sessionToken,
  ACCOUNT_BY_SESSION,
  account,
  currentUser,
} from './session.mjs'
import { startSso, finishSso } from './sso.mjs'
export { currentUser }

// The worker enforces the request Origin and per-IP limits before dispatching here.
const LINK_SECONDS = 15 * 60
const SESSION_SECONDS = 7 * 24 * 3600

async function requestLink(request, env, send) {
  const email = normalizeEmail((await payload(request))?.email)
  if (!email) return reply({ error: 'Enter a valid email address.' }, 400)
  const domain = await env.DB.prepare('SELECT required FROM sso_domains WHERE domain=?')
    .bind(email.split('@')[1])
    .first()
  if (domain?.required) return reply({ ssoRequired: true })
  // The configured origin, never a Host or redirect supplied by the requester.
  const origin = new URL(env.ORIGIN)
  if (
    origin.protocol !== 'https:' &&
    !(origin.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname))
  ) {
    return reply({ error: 'Sign-in is unavailable. Try again later.' }, 503)
  }
  const at = now()
  // A single conditional write handles simultaneous requests to the same address.
  const reservation = await env.DB.prepare(
    `
    INSERT INTO auth_throttles(address_hash, attempts, last_sent, window_end)
    VALUES (?, 1, ?, ?)
    ON CONFLICT(address_hash) DO UPDATE SET
      attempts = CASE WHEN window_end <= excluded.last_sent THEN 1 ELSE attempts + 1 END,
      last_sent = excluded.last_sent,
      window_end = CASE WHEN window_end <= excluded.last_sent THEN excluded.window_end ELSE window_end END
    WHERE last_sent <= excluded.last_sent - 60
      AND (window_end <= excluded.last_sent OR attempts < 5)
  `,
  )
    .bind(await digest(email), at, at + 3600)
    .run()
  if (reservation.meta.changes !== 1) {
    return reply(
      { error: 'Please check your inbox or wait a little before requesting another link.' },
      429,
    )
  }
  const token = random()
  const hash = await digest(token)
  await env.DB.prepare('INSERT INTO auth_links(digest, email, expires_at) VALUES (?, ?, ?)')
    .bind(hash, email, at + LINK_SECONDS)
    .run()
  try {
    // Fragments are kept out of HTTP requests. The page asks for confirmation before submitting.
    await send(email, origin.origin + '/signin#token=' + token)
  } catch {
    await env.DB.prepare('DELETE FROM auth_links WHERE digest = ?').bind(hash).run()
    return reply({ error: 'Could not send your sign-in link. Please try again in a minute.' }, 503)
  }
  return reply({ ok: true })
}

async function verify(request, env) {
  const invalid = () =>
    reply({ error: 'This sign-in link is invalid or expired. Request a new one.' }, 400)
  const token = (await payload(request))?.token
  if (typeof token !== 'string' || !tokenPattern.test(token)) return invalid()
  const session = random()
  const [linkHash, sessionHash] = await Promise.all([digest(token), digest(session)])
  const at = now()
  const db = env.DB
  const requiresSso = `EXISTS (SELECT 1 FROM sso_domains d
    WHERE d.domain=lower(substr(l.email,instr(l.email,'@')+1)) AND d.required=1)`
  // D1 batches are transactions. Only an unexpired link can insert a session.
  // A successful exchange consumes every outstanding link for that address.
  const results = await db.batch([
    db
      .prepare(
        `
      INSERT INTO auth_users(id,email,created_at)
      SELECT ?,l.email,? FROM auth_links l WHERE l.digest=? AND l.expires_at>? AND NOT ${requiresSso}
      ON CONFLICT(email) DO NOTHING
    `,
      )
      .bind(crypto.randomUUID(), at, linkHash, at),
    db
      .prepare(
        `
      INSERT INTO auth_sessions(digest,user_id,expires_at)
      SELECT ?,u.id,? FROM auth_links l JOIN auth_users u ON u.email=l.email
      WHERE l.digest=? AND l.expires_at>? AND NOT ${requiresSso}
    `,
      )
      .bind(sessionHash, at + SESSION_SECONDS, linkHash, at),
    db
      .prepare(
        `
      DELETE FROM auth_links WHERE email IN (
        SELECT u.email FROM auth_users u JOIN auth_sessions s ON s.user_id=u.id
        WHERE s.digest=?
      )
    `,
      )
      .bind(sessionHash),
    db.prepare(ACCOUNT_BY_SESSION).bind(sessionHash, at),
    db
      .prepare(`SELECT 1 FROM auth_links l WHERE l.digest=? AND l.expires_at>? AND ${requiresSso}`)
      .bind(linkHash, at),
  ])
  if (results[4].results.length) return reply({ error: 'Your organization requires SSO.' }, 403)
  const user = account(results[3].results[0])
  if (!user) return invalid()
  return reply({ user }, 200, {
    'Set-Cookie': COOKIE + '=' + session + COOKIE_FLAGS + '; Max-Age=' + SESSION_SECONDS,
  })
}

async function logout(request, env) {
  const token = sessionToken(request)
  if (token)
    await env.DB.prepare('DELETE FROM auth_sessions WHERE digest=?')
      .bind(await digest(token))
      .run()
  return reply({ ok: true }, 200, { 'Set-Cookie': COOKIE + '=' + COOKIE_FLAGS + '; Max-Age=0' })
}

export async function authApi(request, env, send) {
  const path = new URL(request.url).pathname
  const method = request.method
  try {
    if (path === '/api/auth/me' && method === 'GET')
      return reply({ user: await currentUser(request, env) })
    if (path === '/api/auth/sso/callback' && method === 'GET') return await finishSso(request, env)
    if (method === 'POST') {
      if (path === '/api/auth/sso/start') return await startSso(request, env)
      if (path === '/api/auth/request') return await requestLink(request, env, send)
      if (path === '/api/auth/verify') return await verify(request, env)
      if (path === '/api/auth/logout') return await logout(request, env)
    }
    if (
      [
        '/api/auth/verify',
        '/api/auth/request',
        '/api/auth/logout',
        '/api/auth/me',
        '/api/auth/sso/start',
        '/api/auth/sso/callback',
      ].includes(path)
    ) {
      return reply({ error: 'Method not allowed.' }, 405, {
        Allow: path.endsWith('/me') || path.endsWith('/callback') ? 'GET' : 'POST',
      })
    }
    return reply({ error: 'Unknown sign-in endpoint.' }, 404)
  } catch {
    return reply({ error: 'Sign-in is temporarily unavailable. Please try again later.' }, 503)
  }
}

// One bounded sweep per table. Expiration checks above remain effective between sweeps.
export async function cleanupAuth(env) {
  const at = now()
  return env.DB.batch(
    [
      ['sso_flows', 'expires_at'],
      ['auth_links', 'expires_at'],
      ['auth_sessions', 'expires_at'],
      ['auth_throttles', 'window_end'],
    ].map(([table, expiry]) =>
      env.DB.prepare(
        `
    DELETE FROM ${table}
    WHERE rowid IN (SELECT rowid FROM ${table} WHERE ${expiry} <= ? ORDER BY ${expiry} LIMIT 1000)
  `,
      ).bind(at),
    ),
  )
}
