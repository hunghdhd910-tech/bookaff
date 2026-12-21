-- Dot 7 (2026-12-21): dang nhap Google/Facebook + nha ban tu dang san pham de hon.
-- Chi them cot/bang moi, khong xoa du lieu that.
ALTER TABLE users ADD COLUMN auth_provider TEXT DEFAULT '';
ALTER TABLE users ADD COLUMN auth_provider_id TEXT DEFAULT '';
CREATE TABLE IF NOT EXISTS auth_identities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  provider TEXT NOT NULL CHECK (provider IN ('google','facebook')),
  provider_id TEXT NOT NULL,
  email TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(provider, provider_id),
  UNIQUE(user_id, provider)
);
CREATE TABLE IF NOT EXISTS oauth_pending (
  token_hash TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  email TEXT NOT NULL,
  name TEXT DEFAULT '',
  avatar_url TEXT DEFAULT '',
  role_hint TEXT DEFAULT '',
  ref_code TEXT DEFAULT '',
  expires_at INTEGER NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_auth_identities_user ON auth_identities(user_id);
CREATE INDEX IF NOT EXISTS idx_oauth_pending_expires ON oauth_pending(expires_at);
CREATE INDEX IF NOT EXISTS idx_products_seller ON products(seller_id, id);
