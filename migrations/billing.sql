CREATE TABLE IF NOT EXISTS cf_billing (
  mode TEXT NOT NULL CHECK(mode IN ('test','live')),
  owner_id TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL,
  subscription_id TEXT,
  price_id TEXT,
  status TEXT NOT NULL DEFAULT 'free',
  period_end INTEGER,
  cancel_at_end INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 0,
  last_event TEXT,
  checkout_key TEXT,
  checkout_until INTEGER,
  PRIMARY KEY(mode, owner_id),
  UNIQUE(mode, customer_id)
);

CREATE TABLE IF NOT EXISTS cf_billing_events (
  mode TEXT NOT NULL,
  event_id TEXT NOT NULL,
  processed_at INTEGER NOT NULL,
  PRIMARY KEY(mode, event_id)
);
