import { isLocalTest } from './sso-policy.mjs'
import { ConnectionType, WorkOS } from '@workos-inc/node/worker'
import {
  COOKIE,
  COOKIE_FLAGS,
  currentUser,
  digest,
  normalizeEmail,
  now,
  payload,
  random,
  reply,
  sessionToken,
  tokenPattern,
} from './session.mjs'

const BROWSER = '__Host-cleartify-sso'
const FLOW_SECONDS = 300
const SESSION_SECONDS = 8 * 3600

function destination(value) {
  return typeof value === 'string' &&
    /^(?:dashboard|forms|templates|billing|responses\/[\w-]{1,64}|edit\/(?:new\?template=[\w-]{1,64}|[\w-]{1,64}))$/.test(
      value,
    )
    ? value
    : 'dashboard'
}

function client(env) {
  if (!env.WORKOS_API_KEY?.trim() || !env.WORKOS_CLIENT_ID?.trim()) return null
  return new WorkOS(env.WORKOS_API_KEY, { clientId: env.WORKOS_CLIENT_ID, timeout: 10000 })
}

export async function startSso(request, env) {
  const body = await payload(request)
  const email = normalizeEmail(body?.email)
  if (!email || (body.link !== undefined && typeof body.link !== 'boolean'))
    return reply({ error: 'Enter a valid work email address.' }, 400)
  const domain = await env.DB.prepare(
    'SELECT organization_id, connection_id FROM sso_domains WHERE domain=?',
  )
    .bind(email.split('@')[1])
    .first()
  if (!domain) return reply({ error: 'Company sign-in is not configured for this domain.' }, 404)

  const workos = client(env)
  if (!workos) return reply({ error: 'Company sign-in is unavailable.' }, 503)

  let link = null
  if (body.link) {
    const user = await currentUser(request, env)
    if (!user || user.email !== email || !user.sso || user.sso.linked)
      return reply({ error: 'Sign in with your work email first.' }, 403)
    link = await digest(sessionToken(request))
  }

  // The PKCE verifier stays in the initiating browser. Only digests go to D1.
  const state = random()
  const verifier = random()
  const url = workos.sso.getAuthorizationUrl({
    clientId: env.WORKOS_CLIENT_ID,
    redirectUri: new URL('/api/auth/sso/callback', env.ORIGIN).href,
    connection: domain.connection_id,
    loginHint: email,
    state,
    codeChallenge: await workos.pkce.generateCodeChallenge(verifier),
    codeChallengeMethod: 'S256',
  })
  await env.DB.prepare(
    `INSERT INTO sso_flows
    (digest,browser_digest,email,organization_id,connection_id,link_digest,return_to,expires_at)
    VALUES (?,?,?,?,?,?,?,?)`,
  )
    .bind(
      await digest(state),
      await digest(verifier),
      email,
      domain.organization_id,
      domain.connection_id,
      link,
      destination(body.returnTo),
      now() + FLOW_SECONDS,
    )
    .run()
  return reply({ url }, 200, {
    'Set-Cookie': BROWSER + '=' + verifier + COOKIE_FLAGS + '; Max-Age=' + FLOW_SECONDS,
  })
}

function redirect(path, session) {
  const headers = new Headers({
    Location: path,
    'Cache-Control': 'private, no-store',
    'Referrer-Policy': 'no-referrer',
  })
  headers.append('Set-Cookie', BROWSER + '=' + COOKIE_FLAGS + '; Max-Age=0')
  if (session)
    headers.append('Set-Cookie', COOKIE + '=' + session + COOKIE_FLAGS + '; Max-Age=' + SESSION_SECONDS)
  return new Response(null, { status: 303, headers })
}

const failure = (reason) => redirect('/signin?sso=' + reason)

function allowedProvider(type, flow, env) {
  if (type === 'TestIdp')
    return isLocalTest(env, flow.email.split('@')[1], flow.organization_id, flow.connection_id)
  return Object.values(ConnectionType).includes(type) && /(SAML|OIDC)$/i.test(type)
}

export async function finishSso(request, env) {
  try {
    const params = new URL(request.url).searchParams
    const state = params.get('state')
    const verifier = sessionToken(request, BROWSER)
    if (!verifier || params.getAll('state').length !== 1 || !tokenPattern.test(state))
      return failure('expired')
    // A callback can be used once. Consume even if the IdP cancelled or the exchange fails.
    const flow = await env.DB.prepare(
      `DELETE FROM sso_flows
      WHERE digest=? AND browser_digest=? AND expires_at>? RETURNING *`,
    )
      .bind(await digest(state), await digest(verifier), now())
      .first()
    if (!flow) return failure('expired')
    if (params.has('error'))
      return failure(
        ['access_denied', 'signin_consent_denied'].includes(params.get('error'))
          ? 'cancelled'
          : 'failed',
      )
    const code = params.get('code')
    if (params.getAll('code').length !== 1 || !code || code.length > 2048) return failure('failed')
    const old = sessionToken(request)
    const previous = old ? await digest(old) : null
    if (flow.link_digest && flow.link_digest !== previous) return failure('mismatch')
    const workos = client(env)
    if (!workos) return failure('unavailable')
    const { profile } = await workos.sso.getProfileAndToken({
      clientId: env.WORKOS_CLIENT_ID,
      code,
      codeVerifier: verifier,
    })
    if (
      !profile ||
      typeof profile.id !== 'string' ||
      !profile.id.trim() ||
      profile.id.length > 256 ||
      profile.organizationId !== flow.organization_id ||
      profile.connectionId !== flow.connection_id ||
      !allowedProvider(profile.connectionType, flow, env) ||
      normalizeEmail(profile.email) !== flow.email
    )
      return failure('mismatch')
    return await establishSession(env.DB, flow, profile.id, previous)
  } catch (error) {
    // Do not log or return provider responses, token data or any part of the callback URL.
    return failure(error?.status === 400 ? 'failed' : 'unavailable')
  }
}

async function establishSession(db, flow, profile, previous) {
  const { email, organization_id: org, connection_id: conn, link_digest: link } = flow
  const domain = email.split('@')[1]
  const owner = await db
    .prepare(
      `SELECT u.id,i.profile_id FROM auth_users u
    LEFT JOIN sso_identities i ON i.user_id=u.id WHERE u.email=?`,
    )
    .bind(email)
    .first()
  if (owner && !owner.profile_id && !link) return failure('link')
  if (owner?.profile_id && owner.profile_id !== profile) return failure('mismatch')
  if (link && (!owner || owner.profile_id)) return failure('mismatch')

  const at = now()
  const session = random()
  const hash = await digest(session)
  // A pre-existing account cannot be claimed by matching its email. Only a fresh
  // random user ID or the same live, explicitly linking session can add an identity.
  const id = owner?.id ?? crypto.randomUUID()
  const queries = []
  if (!owner) {
    queries.push(
      db
        .prepare(
          `INSERT INTO auth_users(id,email,created_at)
      SELECT ?,?,? FROM sso_domains WHERE domain=? AND organization_id=? AND connection_id=?
      AND NOT EXISTS (SELECT 1 FROM sso_identities WHERE profile_id=?)
      ON CONFLICT(email) DO NOTHING`,
        )
        .bind(id, email, at, domain, org, conn, profile),
    )
  }
  if (!owner || link) {
    queries.push(
      db
        .prepare(
          `INSERT INTO sso_identities(user_id,organization_id,connection_id,profile_id,created_at)
      SELECT u.id,d.organization_id,d.connection_id,?,? FROM auth_users u
      JOIN sso_domains d ON d.domain=? AND d.organization_id=? AND d.connection_id=?
      WHERE u.id=? AND u.email=? AND (? IS NULL OR (d.required=0 AND EXISTS (
        SELECT 1 FROM auth_sessions s LEFT JOIN sso_sessions ss ON ss.digest=s.digest
        WHERE s.digest=? AND s.user_id=u.id AND s.expires_at>? AND ss.digest IS NULL
      ))) ON CONFLICT DO NOTHING`,
        )
        .bind(profile, at, domain, org, conn, id, email, link, link, at),
    )
  }

  // Recheck the current domain and stable identity inside the transaction. A change
  // while WorkOS was authenticating must never grant a session on the old connection.
  queries.push(
    db
      .prepare(
        `INSERT INTO auth_sessions(digest,user_id,expires_at)
      SELECT ?,u.id,? FROM auth_users u JOIN sso_identities i ON i.user_id=u.id
      JOIN sso_domains d ON d.domain=? AND d.organization_id=i.organization_id AND d.connection_id=i.connection_id
      WHERE u.id=? AND u.email=? AND i.organization_id=? AND i.connection_id=? AND i.profile_id=?
      AND (? IS NULL OR EXISTS (SELECT 1 FROM auth_sessions WHERE digest=? AND user_id=u.id AND expires_at>?))`,
      )
      .bind(hash, at + SESSION_SECONDS, domain, id, email, org, conn, profile, link, link, at),
    db
      .prepare(
        `INSERT INTO sso_sessions(digest,organization_id,connection_id,profile_id)
      SELECT digest,?,?,? FROM auth_sessions WHERE digest=?`,
      )
      .bind(org, conn, profile, hash),
    db
      .prepare(
        'DELETE FROM auth_links WHERE email=? AND EXISTS (SELECT 1 FROM sso_sessions WHERE digest=?)',
      )
      .bind(email, hash),
    db
      .prepare(
        'DELETE FROM auth_sessions WHERE digest=? AND EXISTS (SELECT 1 FROM sso_sessions WHERE digest=?)',
      )
      .bind(previous, hash),
    db.prepare('SELECT 1 FROM sso_sessions WHERE digest=?').bind(hash),
  )
  const results = await db.batch(queries)
  if (!results.at(-1).results.length) return failure('mismatch')
  return redirect('/#' + destination(flow.return_to), session)
}
