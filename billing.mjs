import Stripe from 'stripe'

const now = () => Math.floor(Date.now() / 1000)
const json = (value, status = 200) =>
  Response.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } })
const fail = (error, status = 503) => json({ error }, status)
const unavailable = () => fail('Billing is unavailable. Please try again later.')
// Only an omitted configuration may use the Stripe account's default portal.
const validPortal = (id) => id === undefined || (typeof id === 'string' && /^bpc_[A-Za-z0-9]+$/.test(id))
const check = (ok) => {
  if (!ok) throw new Error('Billing provider mismatch')
}
function config(env) {
  const mode = env.STRIPE_MODE || 'test'
  const live = mode === 'live'
  const origin = URL.canParse(env.ORIGIN) ? new URL(env.ORIGIN) : new URL('https://invalid.invalid')
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)
  const price = env.STRIPE_PRICE_ID || ''
  const amount = Number(env.STRIPE_MONTHLY_CENTS ?? 4900)
  const configured =
    (live ? origin.origin === 'https://cleartify.com' : mode === 'test' && local) &&
    new RegExp('^[rs]k_' + (live ? 'live' : 'test') + '_[a-zA-Z0-9]+$').test(
      env.STRIPE_SECRET_KEY || '',
    ) &&
    /^whsec_[A-Za-z0-9]+$/.test(env.STRIPE_WEBHOOK_SECRET || '') &&
    /^price_[A-Za-z0-9]+$/.test(price) &&
    Number.isSafeInteger(amount) &&
    amount >= 50 &&
    amount <= 99999999
  return { mode, live, price, amount, configured, returnUrl: origin.origin + '/#billing' }
}

const lookup = (db, cfg, owner) =>
  db.prepare('SELECT * FROM cf_billing WHERE mode=? AND owner_id=?').bind(cfg.mode, owner).first()
const entitled = (cfg, row) =>
  Boolean(
    row?.subscription_id &&
    row.price_id === cfg.price &&
    ['active', 'trialing'].includes(row.status) &&
    row.period_end > now(),
  )

export async function isPro(env, ownerId) {
  const cfg = config(env)
  return cfg.configured && entitled(cfg, await lookup(env.DB, cfg, ownerId))
}

function matches(price, cfg) {
  return (
    price?.id === cfg.price &&
    price.livemode === cfg.live &&
    price.currency === 'usd' &&
    price.unit_amount === cfg.amount &&
    price.type === 'recurring' &&
    price.billing_scheme === 'per_unit' &&
    !price.transform_quantity &&
    price.recurring?.interval === 'month' &&
    price.recurring.interval_count === 1 &&
    price.recurring.usage_type === 'licensed'
  )
}

async function customer(db, stripe, cfg, user) {
  const found = await lookup(db, cfg, user.id)
  if (found) return found
  // Never match on customer email. Other apps may share this Stripe account.
  const created = await stripe.customers.create(
    { email: user.email, metadata: { cleartify_owner: user.id } },
    { idempotencyKey: 'cleartify-customer-' + cfg.mode + '-' + user.id },
  )
  check(created.livemode === cfg.live && created.id?.startsWith('cus_'))
  await db
    .prepare(
      'INSERT INTO cf_billing(mode,owner_id,customer_id) VALUES(?,?,?) ON CONFLICT(mode,owner_id) DO NOTHING',
    )
    .bind(cfg.mode, user.id, created.id)
    .run()
  return lookup(db, cfg, user.id)
}

async function subscriptions(stripe, cfg, row) {
  const list = await stripe.subscriptions.list({ customer: row.customer_id, limit: 100 })
  check(
    !list.has_more && list.data.every((s) => s.customer === row.customer_id && s.livemode === cfg.live),
  )
  return list.data.filter((s) => !['canceled', 'incomplete_expired'].includes(s.status))
}

function redirect(session, host, cfg) {
  check(session.livemode === cfg.live && new URL(session.url).origin === 'https://' + host)
  return json({ url: session.url })
}

async function checkout(db, stripe, cfg, user) {
  const price = await stripe.prices.retrieve(cfg.price)
  check(price.active && matches(price, cfg))
  const row = await customer(db, stripe, cfg, user)
  if ((await subscriptions(stripe, cfg, row)).length)
    return fail('A subscription already exists. Open the billing portal to manage it.', 409)

  // Retrying after a timeout or double-click must return the same hosted session.
  // The SQL reservation outlives Stripe's session by one minute.
  const at = now()
  await db
    .prepare(
      'UPDATE cf_billing SET checkout_key=?,checkout_until=? WHERE mode=? AND owner_id=? ' +
        'AND (checkout_until IS NULL OR checkout_until<=?) AND revision=?',
    )
    .bind(crypto.randomUUID(), at + 3660, cfg.mode, user.id, at, row.revision)
    .run()
  const order = await lookup(db, cfg, user.id)
  if (row.revision !== order.revision || !order.checkout_key || order.checkout_until - 60 <= at)
    return fail('Your billing status changed. Refresh and try again in a minute.', 409)
  const session = await stripe.checkout.sessions.create(
    {
      mode: 'subscription',
      customer: order.customer_id,
      client_reference_id: user.id,
      line_items: [{ price: cfg.price, quantity: 1 }],
      subscription_data: { metadata: { cleartify_owner: user.id } },
      adaptive_pricing: { enabled: false },
      success_url: cfg.returnUrl,
      cancel_url: cfg.returnUrl,
      expires_at: order.checkout_until - 60,
    },
    { idempotencyKey: order.checkout_key },
  )
  return redirect(session, 'checkout.stripe.com', cfg)
}

const events = new Set([
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'customer.subscription.paused',
  'customer.subscription.resumed',
  'checkout.session.completed',
  'invoice.paid',
  'invoice.payment_failed',
])
async function webhook(request, env, cfg, stripe) {
  const signature = request.headers.get('stripe-signature')
  if (!signature || !request.body) return fail('Missing signature or body.', 400)
  const max = 1024 * 1024
  if (Number(request.headers.get('content-length')) > max) return fail('Payload too large.', 413)
  let raw = ''
  let size = 0
  let event
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true })
    for await (const bytes of request.body) {
      size += bytes.length
      if (size > max) return fail('Payload too large.', 413)
      raw += decoder.decode(bytes, { stream: true })
    }
    event = await stripe.webhooks.constructEventAsync(
      raw + decoder.decode(),
      signature,
      env.STRIPE_WEBHOOK_SECRET,
      300,
      Stripe.createSubtleCryptoProvider(),
    )
  } catch {
    return fail('Invalid webhook.', 400)
  }
  if (event.livemode !== cfg.live || !event.id?.startsWith('evt_')) return fail('Invalid event.', 400)
  const ok = () => json({ received: true })
  const id = event.data?.object?.customer
  if (!events.has(event.type) || typeof id !== 'string' || event.account) return ok()
  const db = env.DB
  const row = await db
    .prepare('SELECT * FROM cf_billing WHERE mode=? AND customer_id=?')
    .bind(cfg.mode, id)
    .first()
  if (
    !row ||
    (await db
      .prepare('SELECT 1 FROM cf_billing_events WHERE mode=? AND event_id=?')
      .bind(cfg.mode, event.id)
      .first())
  )
    return ok()

  // Signed snapshots can arrive out of order, including in the same second.
  // Read current state directly from Stripe. A concurrent refresh forces retry.
  const all = await subscriptions(stripe, cfg, row)
  const eligible = all.filter(
    (s) =>
      s.metadata?.cleartify_owner === row.owner_id &&
      s.items?.data.length === 1 &&
      s.items.data[0].quantity === 1 &&
      matches(s.items.data[0].price, cfg),
  )
  const sub = eligible.find((s) => ['active', 'trialing'].includes(s.status)) || eligible[0]
  const end = sub?.items.data[0].current_period_end
  const periodEnd = end ? Math.min(end, sub.cancel_at || end) : null
  const status =
    sub?.status ||
    (all.length
      ? 'unrecognized'
      : row.subscription_id || row.status === 'canceled'
        ? 'canceled'
        : 'free')
  const [write] = await db.batch([
    db
      .prepare(
        `UPDATE cf_billing SET subscription_id=?, price_id=?, status=?, period_end=?,
        cancel_at_end=?, revision=revision+1, last_event=?,
        checkout_key=CASE WHEN ?=1 THEN NULL ELSE checkout_key END,
        checkout_until=CASE WHEN ?=1 THEN NULL ELSE checkout_until END
      WHERE mode=? AND customer_id=? AND revision=?
        AND NOT EXISTS (SELECT 1 FROM cf_billing_events WHERE mode=? AND event_id=?)`,
      )
      .bind(
        sub?.id || null,
        sub ? cfg.price : null,
        status,
        periodEnd,
        Number(Boolean(sub?.cancel_at_period_end || sub?.cancel_at)),
        event.id,
        Number(Boolean(sub)),
        Number(Boolean(sub)),
        cfg.mode,
        id,
        row.revision,
        cfg.mode,
        event.id,
      ),
    db
      .prepare(
        `INSERT OR IGNORE INTO cf_billing_events(mode,event_id,processed_at)
      SELECT mode,last_event,? FROM cf_billing WHERE mode=? AND customer_id=? AND last_event=?`,
      )
      .bind(now(), cfg.mode, id, event.id),
  ])
  if (
    !write.meta.changes &&
    !(await db
      .prepare('SELECT 1 FROM cf_billing_events WHERE mode=? AND event_id=?')
      .bind(cfg.mode, event.id)
      .first())
  )
    return fail('Retry this event.', 409)
  return ok()
}

export async function billingApi(request, env, user) {
  try {
    const cfg = config(env)
    const { pathname, origin } = new URL(request.url)
    const hook = pathname === '/api/billing/webhook'
    const method = request.method
    if (
      origin !== new URL(env.ORIGIN).origin ||
      (!hook && method !== 'GET' && request.headers.get('origin') !== origin)
    )
      return fail('Invalid origin.', 403)
    if (!hook && !user?.id) return fail('Please sign in.', 401)
    if (pathname === '/api/billing' && method === 'GET') {
      const row = cfg.configured ? await lookup(env.DB, cfg, user.id) : null
      return json({
        configured: cfg.configured,
        mode: cfg.live ? 'live' : 'test',
        amount: cfg.amount,
        currency: 'usd',
        interval: 'month',
        pro: entitled(cfg, row),
        portal: Boolean(row?.customer_id) && validPortal(env.STRIPE_PORTAL_CONFIGURATION_ID),
        status: row?.status || 'free',
        cancelAtPeriodEnd: Boolean(row?.cancel_at_end),
        currentPeriodEnd: row?.period_end ?? null,
      })
    }
    if (method !== 'POST') return fail('Method not allowed.', 405)
    if (!cfg.configured) return unavailable()
    const stripe = new Stripe(env.STRIPE_SECRET_KEY, {
      httpClient: Stripe.createFetchHttpClient(),
      timeout: 8000,
      maxNetworkRetries: 0,
    })
    if (hook) return await webhook(request, env, cfg, stripe)
    if (pathname === '/api/billing/checkout') return await checkout(env.DB, stripe, cfg, user)
    if (pathname === '/api/billing/portal') {
      const configuration = env.STRIPE_PORTAL_CONFIGURATION_ID
      if (!validPortal(configuration)) return unavailable()
      const row = await lookup(env.DB, cfg, user.id)
      if (!row) return fail('No billing account found.', 404)
      const session = await stripe.billingPortal.sessions.create({
        customer: row.customer_id,
        ...(configuration === undefined ? {} : { configuration }),
        return_url: cfg.returnUrl,
      })
      return redirect(session, 'billing.stripe.com', cfg)
    }
    return fail('Not found.', 404)
  } catch {
    return unavailable()
  }
}
