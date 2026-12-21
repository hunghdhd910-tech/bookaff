-- Dot 9: audit log bao mat (credit, mo lien he, duyet, doi quyen)
CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  action TEXT NOT NULL,
  target TEXT DEFAULT '',
  detail TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_logs(user_id, id);
CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_logs(action, id);
