import { authApi, currentUser, cleanupAuth } from './auth.mjs'
import { sendAlerts } from './alerts.mjs'
import { billingApi } from './billing.mjs'
import { formsApi } from './forms.mjs'

const error = (status, message) => Response.json({ error: message }, { status })
const enc = new TextEncoder()
async function allowed(db, kind, value, limit, seconds) {
  const at = Math.floor(Date.now() / 1000)
  const reset = at + seconds - (at % seconds)
  const digest = await crypto.subtle.digest('SHA-256', enc.encode([kind, value, reset].join('|')))
  const key = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('')
  const write = await db
    .prepare(
      `INSERT INTO request_limits(bucket,total,reset_at) VALUES (?,1,?)
      ON CONFLICT(bucket) DO UPDATE SET total=total+1 WHERE total<?`,
    )
    .bind(key, reset, limit)
    .run()
  return write.meta.changes === 1
}

export async function deliver(env, to, url) {
  // Cloudflare's native sending binding never exposes a sending credential to the browser.
  const subject = 'Sign in to Cleartify'
  const text =
    'Open this one-time link to sign in to Cleartify. It expires in 15 minutes.\n\n' +
    url +
    '\n\nIf you did not request this email, ignore it.'
  const html = `<div style="font:16px/1.55 Arial,sans-serif;color:#101529;max-width:480px;margin:30px auto;padding:20px">
  <b style="font-size:24px;color:#3555ef">Cleartify</b><h1 style="font-size:26px">Sign in to your workspace</h1>
  <p>This link works once and expires in 15 minutes.</p>
  <p style="margin:28px 0"><a href="${url}" style="display:inline-block;background:#3555ef;color:white;font-weight:bold;text-decoration:none;padding:12px 22px;border-radius:9px">Continue to Cleartify</a></p>
  <p>If you didn’t request this link, you can ignore this email. Keep the link private.</p></div>`
  const result = await env.EMAIL.send({ from: env.SENDER, to, subject, text, html })
  if (!result?.messageId) throw new Error('Email delivery unavailable')
}

async function route(req, env, ctx) {
  const url = new URL(req.url)
  const p = url.pathname
  const root = new URL(env.ORIGIN)
  const alternateHost = url.hostname === 'www.' + root.hostname
  const plainHttp =
    url.hostname === root.hostname && url.protocol === 'http:' && root.protocol === 'https:'
  if ((alternateHost || plainHttp) && (req.method === 'GET' || req.method === 'HEAD'))
    return Response.redirect(root.origin + p + url.search, 308)
  if (!p.startsWith('/api/')) {
    if (!['GET', 'HEAD'].includes(req.method)) return error(405, 'Method not allowed.')
    if (/^\/(?:signin|demo|(?:f|embed)\/[\w-]{1,64})\/?$/.test(p)) url.pathname = '/'
    return env.ASSETS.fetch(new Request(url, req))
  }
  if (p === '/api/health' && req.method === 'GET') {
    const { n } = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('auth_users','auth_sessions','auth_links','auth_throttles','request_limits','cf_forms','cf_submissions','cf_form_alerts','cf_billing','cf_billing_events','sso_domains','sso_identities','sso_sessions','sso_flows')",
    ).first()
    return Response.json({ ready: n === 14 }, { status: n === 14 ? 200 : 503 })
  }
  if (!['GET', 'PUT', 'POST'].includes(req.method)) return error(405, 'Method not allowed.')
  // Only the explicitly configured origin may use the production database.
  if (url.origin !== root.origin)
    return error(403, 'Open Cleartify on ' + root.hostname + ' to use your account.')
  // The signed Stripe endpoint uses the raw body and no browser session.
  if (p === '/api/billing/webhook') return billingApi(req, env, null)
  if (req.method !== 'GET') {
    if (req.headers.get('Origin') !== root.origin)
      return error(403, 'Please reopen the page and try again.')
    const ip = req.headers.get('CF-Connecting-IP') || 'local'
    const kind =
      p === '/api/auth/request'
        ? 'email'
        : p.startsWith('/api/auth/')
          ? 'auth'
          : p.startsWith('/api/public/')
            ? 'submit'
            : 'write'
    if (
      !(await allowed(
        env.DB,
        kind,
        ip,
        { email: 10, auth: 40, submit: 30, write: 90 }[kind],
        kind === 'email' ? 900 : 60,
      ))
    )
      return error(429, 'Too many requests. Please try again later.')
  }
  if (p.startsWith('/api/auth/'))
    return authApi(req, env, async (email, link) => {
      if (!(await allowed(env.DB, 'mail', 'all', 100, 3600))) throw new Error('Mail budget exhausted')
      return deliver(env, email, link)
    })
  const user = p.startsWith('/api/public/') ? null : await currentUser(req, env)
  if (p === '/api/billing' || p.startsWith('/api/billing/')) return billingApi(req, env, user)
  if (p === '/api/activity' && req.method === 'GET') {
    if (!user) return error(401, 'Please sign in.')
    const { results } = await env.DB.prepare(
      `SELECT substr(s.created_at,1,10) AS day, count(*) AS total
      FROM cf_forms f JOIN cf_submissions s ON s.form_id=f.id
      WHERE f.owner_id=? AND s.created_at>=? GROUP BY day ORDER BY day`,
    )
      .bind(user.id, new Date(Date.now() - 30 * 86400000).toISOString())
      .all()
    return Response.json({ days: results })
  }
  return formsApi(req, env, user, (id) => {
    // A mail outage cannot turn a stored submission into a failed request.
    ctx?.waitUntil(sendAlerts(env, allowed, id).catch(() => console.warn('Alerts pending retry')))
  })
}
export default {
  async fetch(request, env, ctx) {
    let response
    try {
      response = await route(request, env, ctx)
    } catch {
      response = error(503, 'This service is temporarily unavailable. Please try again.')
    }
    const headers = new Headers(response.headers)
    headers.set('X-Content-Type-Options', 'nosniff')
    headers.set('Referrer-Policy', 'no-referrer')
    headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
    const target = new URL(request.url)
    const embed =
      target.origin === new URL(env.ORIGIN).origin &&
      /^\/embed\/[\w-]{1,64}\/?$/.test(target.pathname) &&
      response.ok &&
      headers.get('Content-Type')?.includes('text/html')
    headers.set(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors " +
        (embed ? 'https: http:' : "'none'"),
    )
    if (
      new URL(request.url).pathname.startsWith('/api/') ||
      headers.get('Content-Type')?.includes('text/html')
    )
      headers.set('Cache-Control', 'private, no-store')
    return new Response(response.body, { status: response.status, headers })
  },
  async scheduled(_event, env) {
    if (_event.cron === '*/5 * * * *') return sendAlerts(env, allowed)
    await cleanupAuth(env)
    await env.DB.prepare('DELETE FROM cf_billing_events WHERE processed_at<?')
      .bind(Math.floor(Date.now() / 1000) - 90 * 86400)
      .run()
    await env.DB.prepare('DELETE FROM request_limits WHERE reset_at<=?')
      .bind(Math.floor(Date.now() / 1000))
      .run()
  },
}
