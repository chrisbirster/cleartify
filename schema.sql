-- Times are UTC Unix seconds. The only durable account data is id and normalized email.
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
