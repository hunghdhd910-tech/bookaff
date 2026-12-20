-- Dot 4 (2026-12-21): canh bao viec/KOC phu hop, gioi thieu ban be, lich trong KOC, chong spam.
-- Chi them bang/cot, khong dung du lieu that hien co. Chay tung cau, ALTER trung cot thi bo qua.
ALTER TABLE users ADD COLUMN referral_code TEXT DEFAULT '';
ALTER TABLE users ADD COLUMN referred_by INTEGER;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_referral_code ON users(referral_code) WHERE referral_code<>'';
CREATE TABLE IF NOT EXISTS match_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('koc_wants_work','seller_wants_koc')),
  niche TEXT DEFAULT '',
  follower_threshold INTEGER DEFAULT 0,
  accepts_live INTEGER DEFAULT 0,
  min_commission REAL DEFAULT 0,
  active INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS referrals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  referrer_id INTEGER NOT NULL REFERENCES users(id),
  referee_id INTEGER NOT NULL UNIQUE REFERENCES users(id),
  code TEXT DEFAULT '',
  reward_each INTEGER DEFAULT 5,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS availability_slots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  date TEXT NOT NULL,
  slot TEXT NOT NULL,
  note TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(user_id, date, slot)
);
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER DEFAULT 0,
  window_start INTEGER DEFAULT 0,
  blocked_until INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_alerts_user ON match_alerts(user_id);
CREATE INDEX IF NOT EXISTS idx_alerts_kind_active ON match_alerts(kind, active);
CREATE INDEX IF NOT EXISTS idx_referrals_referrer ON referrals(referrer_id);
CREATE INDEX IF NOT EXISTS idx_availability_user_date ON availability_slots(user_id, date);
CREATE INDEX IF NOT EXISTS idx_availability_date ON availability_slots(date);
