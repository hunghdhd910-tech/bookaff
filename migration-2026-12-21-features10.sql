-- Dot 8: vi credit, don nap tien, so giao dich (ledger). Chay lai an toan (IF NOT EXISTS).
CREATE TABLE IF NOT EXISTS payment_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  package_id TEXT NOT NULL DEFAULT '',
  amount_vnd INTEGER NOT NULL,
  credits INTEGER NOT NULL,
  bonus_credits INTEGER NOT NULL DEFAULT 0,
  method TEXT NOT NULL DEFAULT 'bank',
  status TEXT NOT NULL DEFAULT 'pending',
  provider_ref TEXT DEFAULT '',
  note TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now')),
  expires_at TEXT DEFAULT '',
  paid_at TEXT DEFAULT '',
  reviewed_by INTEGER,
  reviewed_at TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_payment_orders_user ON payment_orders(user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_payment_orders_status ON payment_orders(status, id DESC);
CREATE TABLE IF NOT EXISTS credit_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  delta INTEGER NOT NULL,
  balance_after INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL,
  ref_type TEXT NOT NULL DEFAULT '',
  ref_id TEXT NOT NULL DEFAULT '',
  note TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(kind, ref_type, ref_id)
);
CREATE INDEX IF NOT EXISTS idx_credit_ledger_user ON credit_ledger(user_id, id DESC);
-- So du mo dau cho tai khoan da co credit truoc dot vi (chi ghi 1 lan).
INSERT OR IGNORE INTO credit_ledger (user_id, delta, balance_after, kind, ref_type, ref_id, note)
SELECT id, credits, credits, 'opening', 'user', CAST(id AS TEXT), 'Số dư đầu kỳ khi mở ví BookAff'
FROM users WHERE COALESCE(credits,0) <> 0;
