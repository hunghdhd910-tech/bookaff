-- BookAff dot 2 (2026-12-21): admin, pipeline hop tac, bao cao hieu qua, thu vien noi dung.
-- Chi them bang/cot, khong xoa du lieu. Chay tung cau; ALTER trung cot thi bo qua.
ALTER TABLE users ADD COLUMN is_admin INTEGER DEFAULT 0;
ALTER TABLE users ADD COLUMN hidden INTEGER DEFAULT 0;
ALTER TABLE users ADD COLUMN community_source_url TEXT DEFAULT '';
ALTER TABLE users ADD COLUMN community_source_label TEXT DEFAULT '';
ALTER TABLE users ADD COLUMN claimed_community_id INTEGER;
ALTER TABLE collaborations ADD COLUMN pipeline_stage TEXT DEFAULT 'agreed';
ALTER TABLE collaborations ADD COLUMN pipeline_note TEXT DEFAULT '';
ALTER TABLE collaborations ADD COLUMN content_rights TEXT DEFAULT '';
ALTER TABLE collaborations ADD COLUMN updated_at TEXT DEFAULT '';
ALTER TABLE claim_requests ADD COLUMN admin_note TEXT DEFAULT '';
ALTER TABLE claim_requests ADD COLUMN reviewed_at TEXT DEFAULT '';
ALTER TABLE refund_requests ADD COLUMN admin_note TEXT DEFAULT '';
ALTER TABLE refund_requests ADD COLUMN reviewed_at TEXT DEFAULT '';
ALTER TABLE content_reports ADD COLUMN status TEXT DEFAULT 'pending';
ALTER TABLE content_reports ADD COLUMN admin_note TEXT DEFAULT '';
ALTER TABLE content_reports ADD COLUMN reviewed_at TEXT DEFAULT '';
ALTER TABLE reports ADD COLUMN status TEXT DEFAULT 'pending';
ALTER TABLE reports ADD COLUMN admin_note TEXT DEFAULT '';
ALTER TABLE reports ADD COLUMN reviewed_at TEXT DEFAULT '';
ALTER TABLE feedbacks ADD COLUMN hidden INTEGER DEFAULT 0;
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT DEFAULT '',
  updated_at TEXT DEFAULT (datetime('now'))
);
-- Chi luu SHA-256 cua ma kich hoat admin dung 1 lan (ma goc khong nam trong code/GitHub).
INSERT OR IGNORE INTO app_settings (key, value) VALUES ('admin_claim_code_hash', 'e858e2d94d72630d8d284d9c82e27d87167c76b759973cb885320fba22c3e0de');
CREATE TABLE IF NOT EXISTS collaboration_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  collab_id INTEGER NOT NULL REFERENCES collaborations(id),
  actor_id INTEGER NOT NULL REFERENCES users(id),
  stage TEXT NOT NULL,
  note TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS performance_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  collab_id INTEGER NOT NULL REFERENCES collaborations(id),
  koc_id INTEGER NOT NULL REFERENCES users(id),
  seller_id INTEGER NOT NULL REFERENCES users(id),
  video_url TEXT NOT NULL,
  title TEXT DEFAULT '',
  views INTEGER DEFAULT 0,
  orders_count INTEGER DEFAULT 0,
  gmv INTEGER DEFAULT 0,
  note TEXT DEFAULT '',
  content_rights TEXT DEFAULT '',
  status TEXT DEFAULT 'pending',
  reviewed_at TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(collab_id, video_url)
);
CREATE TABLE IF NOT EXISTS koc_contents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT DEFAULT '',
  video_url TEXT NOT NULL,
  product_name TEXT DEFAULT '',
  rights_note TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(user_id, video_url)
);
CREATE INDEX IF NOT EXISTS idx_collab_events_collab ON collaboration_events(collab_id);
CREATE INDEX IF NOT EXISTS idx_perf_koc_status ON performance_reports(koc_id, status);
CREATE INDEX IF NOT EXISTS idx_perf_collab ON performance_reports(collab_id);
CREATE INDEX IF NOT EXISTS idx_contents_user ON koc_contents(user_id);
CREATE INDEX IF NOT EXISTS idx_claims_status ON claim_requests(status);
CREATE INDEX IF NOT EXISTS idx_refunds_status ON refund_requests(status);
CREATE INDEX IF NOT EXISTS idx_content_reports_status ON content_reports(status);
