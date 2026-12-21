-- Luong dang ky/dang nhap modal + quen mat khau (22/12/2026)
-- Link shop TikTok/Shopee cua nha ban (buoc Hoan thien ho so)
ALTER TABLE users ADD COLUMN shop_url TEXT DEFAULT '';
-- Token dat lai mat khau: chi luu hash SHA-256, dung mot lan, het han 45 phut
CREATE TABLE IF NOT EXISTS password_resets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id, created_at);
