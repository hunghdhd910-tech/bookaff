-- Dot 6 (2026-12-21): KOC/shop tu update profile toan dien + feedback nang cap.
-- Chi them cot/bang moi, khong xoa du lieu that.
ALTER TABLE users ADD COLUMN niche_secondary TEXT DEFAULT '';
ALTER TABLE users ADD COLUMN stats_self_declared INTEGER DEFAULT 0;
ALTER TABLE users ADD COLUMN contact_visibility TEXT DEFAULT 'hidden';
ALTER TABLE users ADD COLUMN default_commission REAL DEFAULT 0;
ALTER TABLE users ADD COLUMN default_ads REAL DEFAULT 0;
ALTER TABLE users ADD COLUMN policy_note TEXT DEFAULT '';
ALTER TABLE users ADD COLUMN notify_prefs TEXT DEFAULT '{}';
ALTER TABLE users ADD COLUMN profile_updated_at TEXT DEFAULT '';
ALTER TABLE feedbacks ADD COLUMN reply TEXT DEFAULT '';
ALTER TABLE feedbacks ADD COLUMN reply_at TEXT DEFAULT '';
ALTER TABLE feedbacks ADD COLUMN edited_at TEXT DEFAULT '';
CREATE TABLE IF NOT EXISTS profile_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  changes TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS feedback_helpful (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  feedback_id INTEGER NOT NULL REFERENCES feedbacks(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(feedback_id, user_id)
);
CREATE TABLE IF NOT EXISTS saved_searches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  label TEXT DEFAULT '',
  tab TEXT DEFAULT 'koc',
  query TEXT DEFAULT '{}',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_profile_history_user ON profile_history(user_id, id);
CREATE INDEX IF NOT EXISTS idx_feedback_helpful_fb ON feedback_helpful(feedback_id);
CREATE INDEX IF NOT EXISTS idx_saved_searches_user ON saved_searches(user_id, id);
CREATE INDEX IF NOT EXISTS idx_feedbacks_collab ON feedbacks(collab_id);
