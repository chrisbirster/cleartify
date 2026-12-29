// The worker enforces the request Origin and per-IP limits before dispatching here.
const LINK_SECONDS = 15 * 60
const SESSION_SECONDS = 7 * 24 * 3600
const COOKIE = '__Host-cleartify'
const COOKIE_FLAGS = '; Path=/; Secure; HttpOnly; SameSite=Lax'
const MAX_BODY = 4096
const tokenPattern = /^[a-f0-9]{64}$/
const now = () => Math.floor(Date.now() / 1000)
const hex = (bytes) => Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('')
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)))

async function digest(value) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))))
}

function reply(data, status = 200, extra = {}) {
  return Response.json(data, {
    status,
    headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', ...extra },
  })
}

function normalizeEmail(value) {
  if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) return null
  const email = value.trim().toLowerCase()
  const [local, domain, extra] = email.split('@')
  if (!local || !domain || extra !== undefined || email.length > 254 || local.length > 64) return null
  if (
    !/^[a-z0-9!#$%&'*+/=?^_`{|}~.-]+$/.test(local) ||
    local.startsWith('.') ||
    local.endsWith('.') ||
    local.includes('..')
  )
    return null
  if (
    !domain.includes('.') ||
    domain.split('.').some((s) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s))
  )
    return null
  return email
}

async function payload(request) {
  if (
    request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json' ||
    Number(request.headers.get('Content-Length')) > MAX_BODY ||
    !request.body
  )
    return null
  const reader = request.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let bytes = 0
  let text = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > MAX_BODY) {
        await reader.cancel()
        return null
      }
      text += decoder.decode(value, { stream: true })
    }
    return JSON.parse(text + decoder.decode())
  } catch {
    return null
  } finally {
    reader.releaseLock()
  }
}

function sessionToken(request) {
  const cookies = (request.headers.get('Cookie') || '').split(';').map((s) => s.trim())
  const entries = cookies.filter((s) => s.startsWith(COOKIE + '='))
  if (entries.length !== 1) return null
  const token = entries[0].slice(COOKIE.length + 1)
  return tokenPattern.test(token) ? token : null
}

const ACCOUNT_BY_SESSION = `
  SELECT u.id, u.email FROM auth_sessions s
  JOIN auth_users u ON u.id = s.user_id
  WHERE s.digest = ? AND s.expires_at > ?`

export async function currentUser(request, env) {
  const session = sessionToken(request)
  if (!session) return null
  return env.DB.prepare(ACCOUNT_BY_SESSION)
    .bind(await digest(session), now())
    .first()
}

async function requestLink(request, env, send) {
  const email = normalizeEmail((await payload(request))?.email)
  if (!email) return reply({ error: 'Enter a valid email address.' }, 400)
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
  // D1 batches are transactions. Only an unexpired link can insert a session.
  // A successful exchange consumes every outstanding link for that address.
  const results = await db.batch([
    db
      .prepare(
        `
      INSERT INTO auth_users(id,email,created_at)
      SELECT ?,email,? FROM auth_links WHERE digest=? AND expires_at>?
      ON CONFLICT(email) DO NOTHING
    `,
      )
      .bind(crypto.randomUUID(), at, linkHash, at),
    db
      .prepare(
        `
      INSERT INTO auth_sessions(digest,user_id,expires_at)
      SELECT ?,u.id,? FROM auth_links l JOIN auth_users u ON u.email=l.email
      WHERE l.digest=? AND l.expires_at>?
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
  ])
  const user = results[3].results[0]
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
    if (method === 'POST') {
      if (path === '/api/auth/request') return await requestLink(request, env, send)
      if (path === '/api/auth/verify') return await verify(request, env)
      if (path === '/api/auth/logout') return await logout(request, env)
    }
    if (['/api/auth/verify', '/api/auth/request', '/api/auth/logout', '/api/auth/me'].includes(path)) {
      return reply({ error: 'Method not allowed.' }, 405, {
        Allow: path.endsWith('/me') ? 'GET' : 'POST',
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
