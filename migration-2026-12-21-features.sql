-- Migration dot tinh nang 2026-12-21 (chay tung cau, ALTER loi trung cot thi bo qua)
ALTER TABLE users ADD COLUMN area TEXT DEFAULT '';
ALTER TABLE users ADD COLUMN verified INTEGER DEFAULT 0;
ALTER TABLE products ADD COLUMN key_message TEXT DEFAULT '';
ALTER TABLE products ADD COLUMN dos_donts TEXT DEFAULT '';
ALTER TABLE products ADD COLUMN content_rights TEXT DEFAULT '';
ALTER TABLE products ADD COLUMN status TEXT DEFAULT 'open';
ALTER TABLE applications ADD COLUMN quote_price INTEGER DEFAULT 0;
ALTER TABLE applications ADD COLUMN concept TEXT DEFAULT '';
ALTER TABLE applications ADD COLUMN sample_link TEXT DEFAULT '';
ALTER TABLE live_applications ADD COLUMN quote_price INTEGER DEFAULT 0;
ALTER TABLE live_applications ADD COLUMN concept TEXT DEFAULT '';
ALTER TABLE live_applications ADD COLUMN sample_link TEXT DEFAULT '';
CREATE TABLE IF NOT EXISTS favorites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  target_type TEXT NOT NULL CHECK (target_type IN ('user','product','live_job')),
  target_id INTEGER NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(user_id, target_type, target_id)
);
CREATE TABLE IF NOT EXISTS koc_packages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  kind TEXT DEFAULT 'video',
  price INTEGER DEFAULT 0,
  description TEXT DEFAULT '',
  delivery_days INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS invites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  seller_id INTEGER NOT NULL REFERENCES users(id),
  koc_id INTEGER NOT NULL REFERENCES users(id),
  product_id INTEGER REFERENCES products(id),
  live_job_id INTEGER REFERENCES live_jobs(id),
  message TEXT DEFAULT '',
  status TEXT DEFAULT 'pending',
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(seller_id, koc_id, product_id, live_job_id)
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_user INTEGER NOT NULL REFERENCES users(id),
  to_user INTEGER NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  read_at TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  type TEXT DEFAULT '',
  text TEXT NOT NULL,
  tab TEXT DEFAULT 'dashboard',
  read_at TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS claim_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  community_user_id INTEGER NOT NULL REFERENCES users(id),
  proof TEXT DEFAULT '',
  status TEXT DEFAULT 'pending',
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(user_id, community_user_id)
);
CREATE TABLE IF NOT EXISTS refund_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  target_id INTEGER NOT NULL REFERENCES users(id),
  reason TEXT DEFAULT '',
  status TEXT DEFAULT 'pending',
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(user_id, target_id)
);
CREATE TABLE IF NOT EXISTS content_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter_id INTEGER NOT NULL REFERENCES users(id),
  target_type TEXT NOT NULL,
  target_id INTEGER NOT NULL,
  reason TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_products_seller ON products(seller_id);
CREATE INDEX IF NOT EXISTS idx_live_jobs_seller ON live_jobs(seller_id);
CREATE INDEX IF NOT EXISTS idx_applications_product ON applications(product_id);
CREATE INDEX IF NOT EXISTS idx_live_applications_job ON live_applications(job_id);
CREATE INDEX IF NOT EXISTS idx_feedbacks_to ON feedbacks(to_user);
CREATE INDEX IF NOT EXISTS idx_collabs_seller ON collaborations(seller_id);
CREATE INDEX IF NOT EXISTS idx_collabs_koc ON collaborations(koc_id);
CREATE INDEX IF NOT EXISTS idx_messages_pair ON messages(from_user, to_user);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read_at);
CREATE INDEX IF NOT EXISTS idx_favorites_user ON favorites(user_id);
CREATE INDEX IF NOT EXISTS idx_packages_user ON koc_packages(user_id);
