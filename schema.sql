-- Times are UTC Unix seconds. SSO identities are kept separately from email accounts.
CREATE TABLE IF NOT EXISTS auth_users (
  id TEXT NOT NULL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_links (
  digest TEXT NOT NULL PRIMARY KEY,
  email TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_links_expiry ON auth_links(expires_at);
CREATE INDEX IF NOT EXISTS auth_links_email ON auth_links(email);

CREATE TABLE IF NOT EXISTS auth_sessions (
  digest TEXT NOT NULL PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_sessions_expiry ON auth_sessions(expires_at);
CREATE INDEX IF NOT EXISTS auth_sessions_user ON auth_sessions(user_id);

CREATE TABLE IF NOT EXISTS auth_throttles (
  address_hash TEXT NOT NULL PRIMARY KEY,
  attempts INTEGER NOT NULL,
  last_sent INTEGER NOT NULL,
  window_end INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_throttles_expiry ON auth_throttles(window_end);
CREATE TABLE IF NOT EXISTS cf_forms (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  fields TEXT NOT NULL CHECK(json_valid(fields)),
  published INTEGER NOT NULL CHECK(published IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS cf_forms_owner
  ON cf_forms(owner_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS cf_submissions (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  form_id TEXT NOT NULL REFERENCES cf_forms(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  answers TEXT NOT NULL CHECK(json_valid(answers)),
  fields TEXT NOT NULL CHECK(json_valid(fields))
);
CREATE INDEX IF NOT EXISTS cf_submissions_form
  ON cf_submissions(form_id, seq DESC);
CREATE TABLE IF NOT EXISTS request_limits (
  bucket TEXT PRIMARY KEY NOT NULL,
  total INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS request_limits_expiry ON request_limits(reset_at);
CREATE TABLE IF NOT EXISTS cf_form_alerts (
  form_id TEXT PRIMARY KEY NOT NULL REFERENCES cf_forms(id) ON DELETE CASCADE,
  seen_seq INTEGER NOT NULL DEFAULT 0,
  retry_at INTEGER NOT NULL DEFAULT 0
);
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

CREATE TABLE IF NOT EXISTS sso_domains (
  domain TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT NOT NULL,
  connection_id TEXT NOT NULL,
  name TEXT NOT NULL,
  required INTEGER NOT NULL DEFAULT 0 CHECK (required IN (0,1))
);

CREATE TABLE IF NOT EXISTS sso_identities (
  user_id TEXT NOT NULL PRIMARY KEY REFERENCES auth_users(id) ON DELETE CASCADE,
  organization_id TEXT NOT NULL,
  connection_id TEXT NOT NULL,
  profile_id TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sso_sessions (
  digest TEXT NOT NULL PRIMARY KEY REFERENCES auth_sessions(digest) ON DELETE CASCADE,
  organization_id TEXT NOT NULL,
  connection_id TEXT NOT NULL,
  profile_id TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sso_flows (
  digest TEXT NOT NULL PRIMARY KEY,
  browser_digest TEXT NOT NULL,
  email TEXT NOT NULL,
  organization_id TEXT NOT NULL,
  connection_id TEXT NOT NULL,
  link_digest TEXT,
  return_to TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sso_flows_expiry ON sso_flows(expires_at);
