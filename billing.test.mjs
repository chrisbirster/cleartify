import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import Stripe from 'stripe'
import { billingApi, isPro } from './billing.mjs'

function fixture(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  for (const file of ['schema.sql', 'migrations/billing.sql']) {
    db.exec(readFileSync(new URL(file, import.meta.url), 'utf8'))
  }
  const owner = { id: 'owner', email: 'owner@example.org' }
  const other = { id: 'other', email: 'other@example.org' }
  for (const user of [owner, other]) {
    db.prepare('INSERT INTO auth_users VALUES(?,?,0)').run(user.id, user.email)
  }
  const env = {
    ORIGIN: 'http://127.0.0.1:8787',
    STRIPE_SECRET_KEY: ['sk', 'test', 'example'].join('_'),
    STRIPE_WEBHOOK_SECRET: 'whsec_example',
    STRIPE_PRICE_ID: 'price_example',
    DB: {
      prepare(sql) {
        const stmt = db.prepare(sql)
        return {
          bind: (...args) => ({
            first: () => stmt.get(...args) ?? null,
            run: () => ({ meta: stmt.run(...args) }),
          }),
        }
      },
      batch(stmts) {
        db.exec('BEGIN')
        try {
          const result = stmts.map((stmt) => stmt.run())
          db.exec('COMMIT')
          return result
        } catch (e) {
          db.exec('ROLLBACK')
          throw e
        }
      },
    },
  }
  const calls = []
  const price = {
    id: env.STRIPE_PRICE_ID,
    active: true,
    livemode: false,
    unit_amount: 4900,
    currency: 'usd',
    type: 'recurring',
    billing_scheme: 'per_unit',
    recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' },
  }
  const subscriptions = []
  const active = {
    id: 'sub_owner',
    customer: 'cus_owner',
    livemode: false,
    status: 'active',
    metadata: { cleartify_owner: owner.id },
    items: { data: [{ price, quantity: 1, current_period_end: Math.floor(Date.now() / 1000) + 5000 }] },
  }
  // Real Stripe SDK and real webhook verification. No network or credentials.
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const path = new URL(url).pathname
    const body = new URLSearchParams(options.body)
    calls.push({ path, body, key: new Headers(options.headers).get('idempotency-key') })
    if (path === '/v1/prices/price_example') return Response.json(price)
    if (path === '/v1/customers') return Response.json({ id: 'cus_owner', livemode: false })
    if (path === '/v1/subscriptions') return Response.json({ data: subscriptions, has_more: false })
    if (path === '/v1/checkout/sessions')
      return Response.json({ url: 'https://checkout.stripe.com/example', livemode: false })
    if (path === '/v1/billing_portal/sessions')
      return Response.json({ url: 'https://billing.stripe.com/example', livemode: false })
    throw new Error('unexpected request')
  })
  function call(path = '', user = owner, origin = env.ORIGIN) {
    const req = new Request(env.ORIGIN + '/api/billing' + path, {
      method: path ? 'POST' : 'GET',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: path
        ? JSON.stringify({
            customer: 'cus_untrusted',
            price: 'price_untrusted',
            configuration: 'bpc_untrusted',
            return_url: 'https://example.org',
          })
        : undefined,
    })
    return billingApi(req, env, user)
  }
  const sdk = new Stripe(env.STRIPE_SECRET_KEY)
  function event(id, patch = {}, tamper = false) {
    const payload = JSON.stringify({
      id,
      livemode: false,
      created: 100,
      type: 'customer.subscription.updated',
      data: { object: active },
      ...patch,
    })
    const sig = sdk.webhooks.generateTestHeaderString({ payload, secret: env.STRIPE_WEBHOOK_SECRET })
    return billingApi(
      new Request(env.ORIGIN + '/api/billing/webhook', {
        method: 'POST',
        headers: { 'stripe-signature': sig },
        body: payload + (tamper ? ' ' : ''),
      }),
      env,
      null,
    )
  }
  return { env, owner, other, db, calls, price, active, subscriptions, call, event }
}

test('billing requires a session, explicit keys, matching mode and a local sandbox', async (t) => {
  const { call, env, calls, owner } = fixture(t)
  assert.equal((await call('', null)).status, 401)
  assert.equal((await call('/checkout', owner, 'https://other.example')).status, 403)
  assert.equal((await (await call()).json()).mode, 'test')
  env.ORIGIN = 'https://cleartify.com'
  for (const mode of [undefined, 'live', 'bogus']) {
    env.STRIPE_MODE = mode
    const result = await (await call()).json()
    assert.equal(result.configured, false)
    assert.equal(result.pro, false)
    assert.equal((await call('/checkout')).status, 503)
    assert.equal((await call('/portal')).status, 503)
  }
  assert.equal(calls.length, 0)
})

test('specific subscription price and interval required before opening Checkout', async (t) => {
  const { call, price, calls } = fixture(t)
  price.unit_amount = 100
  assert.equal((await call('/checkout')).status, 503)
  price.unit_amount = 4900
  price.currency = 'eur'
  assert.equal((await call('/checkout')).status, 503)
  price.currency = 'usd'
  price.recurring.interval = 'year'
  assert.equal((await call('/checkout')).status, 503)
  assert.ok(calls.every((c) => c.path.startsWith('/v1/prices/')))
})

test('checkout is retry-safe, customer-bound, fixed-price and isolated from other owners', async (t) => {
  const { call, other, calls } = fixture(t)
  for (let i = 0; i < 2; i++) {
    const checkout = await call('/checkout')
    assert.equal(checkout.status, 200)
    assert.equal((await checkout.json()).url, 'https://checkout.stripe.com/example')
  }
  const orders = calls.filter((c) => c.path === '/v1/checkout/sessions')
  assert.equal(orders.length, 2)
  assert.ok(orders[0].key)
  assert.equal(orders[0].key, orders[1].key)
  assert.equal(orders[0].body.get('customer'), 'cus_owner')
  assert.equal(orders[0].body.get('line_items[0][price]'), 'price_example')
  assert.equal(orders[0].body.get('mode'), 'subscription')
  assert.equal(orders[0].body.get('subscription_data[metadata][cleartify_owner]'), 'owner')
  assert.equal(orders[0].body.get('success_url'), 'http://127.0.0.1:8787/#billing')
  assert.equal((await call('/portal', other)).status, 404)
  assert.equal((await call('/portal')).status, 200)
  assert.equal(calls.at(-1).body.get('customer'), 'cus_owner')
  assert.equal(calls.at(-1).body.has('configuration'), false)
  assert.equal((await (await call()).json()).pro, false)
})

test('the billing portal uses only the server-selected Stripe configuration', async (t) => {
  const { env, call, calls } = fixture(t)
  env.STRIPE_PORTAL_CONFIGURATION_ID = 'bpc_Cleartify123'
  await call('/checkout')
  const plan = await (await call()).json()
  assert.equal(plan.portal, true)
  assert.equal(JSON.stringify(plan).includes(env.STRIPE_PORTAL_CONFIGURATION_ID), false)
  assert.equal((await call('/portal')).status, 200)
  const request = calls.at(-1)
  assert.equal(request.path, '/v1/billing_portal/sessions')
  assert.equal(request.body.get('configuration'), env.STRIPE_PORTAL_CONFIGURATION_ID)
  assert.equal(request.body.get('customer'), 'cus_owner')
  assert.equal(request.body.get('return_url'), env.ORIGIN + '/#billing')
})

test('invalid portal settings prevent default fallback while preserving paid access', async (t) => {
  const { env, owner, call, calls, active, subscriptions, event } = fixture(t)
  env.STRIPE_PORTAL_CONFIGURATION_ID = 'invalid'
  assert.equal((await call('/checkout')).status, 200)
  subscriptions.push(active)
  assert.equal((await event('evt_paid')).status, 200)
  const before = calls.length
  for (const id of [null, '', 'bpc_', 'price_example', 'bpc_bad/extra', ' bpc_id', ['bpc_id']]) {
    env.STRIPE_PORTAL_CONFIGURATION_ID = id
    const plan = await (await call()).json()
    assert.equal(plan.configured, true)
    assert.equal(plan.portal, false)
    assert.equal(plan.pro, true)
    assert.equal(await isPro(env, owner.id), true)
    assert.equal((await call('/portal')).status, 503)
  }
  assert.equal(calls.length, before)
})

test('signed events reconcile current state, ignore replay, and cannot restore canceled access', async (t) => {
  const { call, env, event, owner, other, active, subscriptions, calls } = fixture(t)
  await call('/checkout')
  subscriptions.push(active)
  assert.equal((await event('evt_bad', {}, true)).status, 400)
  assert.equal((await event('evt_badmode', { livemode: true })).status, 400)
  assert.equal((await event('evt_skip', { data: { object: { customer: 'cus_unknown' } } })).status, 200)
  assert.equal(await isPro(env, owner.id), false)
  assert.equal((await event('evt_new')).status, 200)
  assert.equal(await isPro(env, owner.id), true)
  assert.equal(await isPro(env, other.id), false)
  assert.equal((await call('/checkout')).status, 409)
  const before = calls.length
  assert.equal((await event('evt_new')).status, 200)
  assert.equal(calls.length, before)
  active.cancel_at_period_end = true
  assert.equal((await event('evt_ending')).status, 200)
  assert.equal((await (await call()).json()).cancelAtPeriodEnd, true)
  active.status = 'past_due'
  assert.equal((await event('evt_fail', { type: 'invoice.payment_failed' })).status, 200)
  assert.equal(await isPro(env, owner.id), false)
  subscriptions.length = 0
  assert.equal((await event('evt_deleted', { type: 'customer.subscription.deleted' })).status, 200)
  assert.equal(
    (await event('evt_stale', { created: 30, data: { object: { ...active, status: 'active' } } }))
      .status,
    200,
  )
  assert.equal(await isPro(env, owner.id), false)
})

test('wrong metadata, expired periods and mismatched prices cannot grant Pro', async (t) => {
  const { call, event, env, owner, active, subscriptions, price } = fixture(t)
  await call('/checkout')
  subscriptions.push(active)
  active.metadata.cleartify_owner = 'other'
  assert.equal((await event('evt_wrong')).status, 200)
  assert.equal(await isPro(env, owner.id), false)
  active.metadata.cleartify_owner = owner.id
  price.id = 'price_elsewhere'
  assert.equal((await event('evt_price')).status, 200)
  assert.equal(await isPro(env, owner.id), false)
  price.id = env.STRIPE_PRICE_ID
  active.items.data[0].current_period_end = 123
  assert.equal((await event('evt_expired')).status, 200)
  assert.equal(await isPro(env, owner.id), false)
})

test('free Forms can check plan without secrets, origin or billing tables', async () => {
  assert.equal(await isPro({}, 'owner'), false)
  assert.equal(await isPro({ ORIGIN: 'not a URL' }, 'owner'), false)
})

test('overlapping refreshes cannot overwrite newer state, and failed events can retry', async (t) => {
  const { call, event, env, owner, active, subscriptions, db } = fixture(t)
  await call('/checkout')
  subscriptions.push(active)
  const batch = env.DB.batch
  env.DB.batch = (statements) => {
    db.prepare("UPDATE cf_billing SET revision=revision+1,status='canceled'").run()
    return batch(statements)
  }
  assert.equal((await event('evt_race')).status, 409)
  assert.equal(db.prepare('SELECT count(*) AS n FROM cf_billing_events').get().n, 0)
  assert.equal(await isPro(env, owner.id), false)
  env.DB.batch = batch
  assert.equal((await event('evt_race')).status, 200)
  assert.equal(await isPro(env, owner.id), true)
})

test('switching credentials to live mode never reuses test checkout or entitlements', async (t) => {
  const { call, event, env, owner, active, subscriptions } = fixture(t)
  await call('/checkout')
  subscriptions.push(active)
  assert.equal((await event('evt_grant')).status, 200)
  assert.equal(await isPro(env, owner.id), true)
  env.ORIGIN = 'https://cleartify.com'
  env.STRIPE_SECRET_KEY = ['rk', 'live', 'fixture'].join('_')
  env.STRIPE_MODE = 'live'
  const plan = await (await call()).json()
  assert.equal(plan.configured, true)
  assert.equal(plan.pro, false)
  assert.equal(plan.portal, false)
  assert.equal(await isPro(env, owner.id), false)
})
