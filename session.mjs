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

function sessionToken(request, name = COOKIE) {
  const cookies = (request.headers.get('Cookie') || '').split(';').map((s) => s.trim())
  const entries = cookies.filter((s) => s.startsWith(name + '='))
  if (entries.length !== 1) return null
  const token = entries[0].slice(name.length + 1)
  return tokenPattern.test(token) ? token : null
}

const ACCOUNT_BY_SESSION = `
  SELECT u.id, u.email, d.name AS company, d.required, i.user_id AS linked, ss.digest AS authenticated
  FROM auth_sessions s
  JOIN auth_users u ON u.id = s.user_id
  LEFT JOIN sso_domains d ON d.domain = lower(substr(u.email, instr(u.email, '@') + 1))
  LEFT JOIN sso_identities i ON i.user_id = u.id
    AND i.organization_id = d.organization_id AND i.connection_id = d.connection_id
  LEFT JOIN sso_sessions ss ON ss.digest = s.digest
  WHERE s.digest = ? AND s.expires_at > ? AND (
    (ss.digest IS NULL AND coalesce(d.required, 0) = 0) OR
    (ss.profile_id = i.profile_id AND ss.organization_id = i.organization_id
      AND ss.connection_id = i.connection_id)
  )`

function account(row) {
  if (!row) return null
  const user = { id: row.id, email: row.email }
  if (row.company)
    user.sso = {
      name: row.company,
      required: !!row.required,
      linked: !!row.linked,
      authenticated: !!row.authenticated,
    }
  return user
}

async function currentUser(request, env) {
  const session = sessionToken(request)
  if (!session) return null
  return account(
    await env.DB.prepare(ACCOUNT_BY_SESSION)
      .bind(await digest(session), now())
      .first(),
  )
}

export {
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
}
