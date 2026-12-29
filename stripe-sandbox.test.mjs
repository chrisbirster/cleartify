import test from 'node:test'
import assert from 'node:assert/strict'
import { sandbox } from './scripts/stripe-sandbox.mjs'

const key = ['rk', 'test', 'example'].join('_')
function fixture(t) {
  const calls = [],
    prices = [],
    portals = [{ id: 'bpc_default', metadata: {} }]
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    const path = new URL(url).pathname
    const body = new URLSearchParams(opts.body)
    const method = opts.method
    calls.push({ path, method, body, idempotency: new Headers(opts.headers).get('idempotency-key') })
    if (path === '/v1/prices') {
      if (method === 'GET') return Response.json({ data: prices, has_more: false })
      const price = {
        id: 'price_cleartify',
        livemode: false,
        active: true,
        unit_amount: Number(body.get('unit_amount')),
        currency: body.get('currency'),
        billing_scheme: body.get('billing_scheme'),
        type: 'recurring',
        lookup_key: body.get('lookup_key'),
        product: {
          name: body.get('product_data[name]'),
          active: true,
          metadata: { app: body.get('product_data[metadata][app]') },
        },
        recurring: {
          interval: body.get('recurring[interval]'),
          interval_count: Number(body.get('recurring[interval_count]')),
          usage_type: body.get('recurring[usage_type]'),
        },
      }
      prices.push(price)
      return Response.json(price)
    }
    if (path === '/v1/billing_portal/configurations') {
      if (method === 'GET') return Response.json({ data: portals, has_more: false })
      const features = {}
      for (const feature of [
        'invoice_history',
        'payment_method_update',
        'subscription_cancel',
        'subscription_update',
      ])
        features[feature] = { enabled: body.get('features[' + feature + '][enabled]') === 'true' }
      features.subscription_cancel.mode = body.get('features[subscription_cancel][mode]')
      const portal = {
        id: 'bpc_cleartify',
        active: true,
        livemode: false,
        metadata: { cleartify_portal: body.get('metadata[cleartify_portal]') },
        features,
      }
      portals.push(portal)
      return Response.json(portal)
    }
    throw Error('Unexpected Stripe request')
  })
  return { calls, prices, portals }
}

test('sandbox setup rejects live and missing keys before making a request', async (t) => {
  const { calls } = fixture(t)
  for (const k of [undefined, '', 'pk_test_example', 'rk_live_example', 'sk_live_example'])
    await assert.rejects(sandbox(k), /sandbox key/)
  assert.equal(calls.length, 0)
})

test('sandbox setup provisions one monthly price and a dedicated portal and never changes shared settings', async (t) => {
  const { calls, portals } = fixture(t)
  const config = await sandbox(key)
  assert.deepEqual(config, {
    STRIPE_MODE: 'test',
    STRIPE_MONTHLY_CENTS: 4900,
    STRIPE_PRICE_ID: 'price_cleartify',
    STRIPE_PORTAL_CONFIGURATION_ID: 'bpc_cleartify',
  })
  assert.deepEqual(await sandbox(key), config)
  const writes = calls.filter((c) => c.method === 'POST')
  assert.deepEqual(
    writes.map((c) => c.path),
    ['/v1/prices', '/v1/billing_portal/configurations'],
  )
  assert.ok(writes.every((c) => c.idempotency))
  assert.deepEqual(portals[0], { id: 'bpc_default', metadata: {} })
})

test('sandbox setup stops on a conflicting plan or unsafe portal without overwriting it', async (t) => {
  const { calls, prices, portals } = fixture(t)
  await sandbox(key)
  calls.length = 0
  prices[0].unit_amount = 49900
  await assert.rejects(sandbox(key), /conflicting price/)
  prices[0].unit_amount = 4900
  portals[1].features.subscription_update.enabled = true
  await assert.rejects(sandbox(key), /Review the Cleartify/)
  assert.ok(calls.every((c) => c.method === 'GET'))
})
