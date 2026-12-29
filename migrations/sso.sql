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
