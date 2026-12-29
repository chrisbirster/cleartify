import Stripe from 'stripe'

const lookupKey = 'cleartify_pro_monthly_usd_4900'
const portalTag = 'cleartify_pro_v1'
const productName = 'Cleartify Pro'
const monthly = 4900

class SetupError extends Error {}

function requireTest(condition, message) {
  if (!condition) throw new SetupError(message)
}

function verifyPrice(p) {
  requireTest(
    p?.livemode === false &&
      p.active &&
      /^price_[A-Za-z0-9]+$/.test(p.id) &&
      p.lookup_key === lookupKey &&
      p.currency === 'usd' &&
      p.unit_amount === monthly &&
      p.type === 'recurring' &&
      p.billing_scheme === 'per_unit' &&
      !p.transform_quantity &&
      p.recurring?.interval === 'month' &&
      p.recurring.interval_count === 1 &&
      p.recurring.usage_type === 'licensed' &&
      p.product?.active &&
      p.product.name === productName &&
      p.product.metadata?.app === 'cleartify',
    'A conflicting price exists. Check the Cleartify Pro sandbox price and product before continuing.',
  )
}

function verifyPortal(p) {
  const f = p?.features
  requireTest(
    p?.livemode === false &&
      p.active &&
      /^bpc_[A-Za-z0-9]+$/.test(p.id) &&
      p.metadata?.cleartify_portal === portalTag &&
      f?.invoice_history?.enabled &&
      f.payment_method_update?.enabled &&
      f.subscription_cancel?.enabled &&
      f.subscription_cancel.mode === 'at_period_end' &&
      !f.subscription_update?.enabled &&
      !f.subscription_pause?.enabled,
    'Review the Cleartify sandbox portal. It must support invoices, payment changes and cancellation at period end without plan changes.',
  )
}

// Do not accept live credentials. Existing objects are checked and never modified.
export async function sandbox(key) {
  requireTest(
    /^[rs]k_test_[A-Za-z0-9]+$/.test(key || ''),
    'Set STRIPE_SETUP_KEY to a Stripe sandbox key for this command. Live keys are rejected.',
  )
  const stripe = new Stripe(key, {
    httpClient: Stripe.createFetchHttpClient(),
    timeout: 12000,
    maxNetworkRetries: 1,
  })
  const prices = await stripe.prices.list({
    lookup_keys: [lookupKey],
    expand: ['data.product'],
    limit: 2,
  })
  requireTest(!prices.has_more && prices.data.length <= 1, 'Check for conflicting sandbox prices.')
  let price = prices.data[0]
  if (price) verifyPrice(price)
  // Never replace an account-wide portal or one of another app's configurations.
  let portal
  for await (const config of stripe.billingPortal.configurations.list({ limit: 100 })) {
    if (config.metadata?.cleartify_portal !== portalTag) continue
    requireTest(!portal, 'More than one Cleartify sandbox portal exists. Review these in Stripe.')
    verifyPortal(config)
    portal = config
  }
  if (!price) {
    price = await stripe.prices.create(
      {
        currency: 'usd',
        unit_amount: monthly,
        billing_scheme: 'per_unit',
        recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' },
        lookup_key: lookupKey,
        product_data: { name: productName, metadata: { app: 'cleartify' } },
        expand: ['product'],
      },
      { idempotencyKey: 'cleartify-sandbox-price-v1' },
    )
    verifyPrice(price)
  }
  if (!portal) {
    portal = await stripe.billingPortal.configurations.create(
      {
        name: 'Cleartify Pro',
        metadata: { cleartify_portal: portalTag },
        business_profile: { headline: 'Manage your Cleartify subscription' },
        features: {
          invoice_history: { enabled: true },
          payment_method_update: { enabled: true },
          subscription_cancel: { enabled: true, mode: 'at_period_end' },
          subscription_update: { enabled: false },
        },
      },
      { idempotencyKey: 'cleartify-sandbox-portal-v1' },
    )
    verifyPortal(portal)
  }
  return {
    STRIPE_MODE: 'test',
    STRIPE_MONTHLY_CENTS: monthly,
    STRIPE_PRICE_ID: price.id,
    STRIPE_PORTAL_CONFIGURATION_ID: portal.id,
  }
}

if (import.meta.main) {
  try {
    const config = await sandbox(process.env.STRIPE_SETUP_KEY)
    console.log(
      Object.entries(config)
        .map(([k, v]) => k + '=' + v)
        .join('\n'),
    )
  } catch (error) {
    // Stripe errors may contain request details. Do not echo them or the key.
    console.error(
      error instanceof SetupError
        ? error.message
        : 'Stripe sandbox setup failed. Check sandbox permissions for products, prices and portal configurations.',
    )
    process.exitCode = 1
  }
}
