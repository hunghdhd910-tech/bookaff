-- Xac nhan con ban moi 2 ngay cho san pham/job live cua nha ban da dang ky.
ALTER TABLE products ADD COLUMN last_confirmed_at TEXT DEFAULT '';
ALTER TABLE products ADD COLUMN confirm_asked_at TEXT DEFAULT '';
ALTER TABLE products ADD COLUMN delete_after_at TEXT DEFAULT '';
ALTER TABLE products ADD COLUMN stop_requested_at TEXT DEFAULT '';
ALTER TABLE products ADD COLUMN auto_hidden_at TEXT DEFAULT '';
ALTER TABLE live_jobs ADD COLUMN last_confirmed_at TEXT DEFAULT '';
ALTER TABLE live_jobs ADD COLUMN confirm_asked_at TEXT DEFAULT '';
ALTER TABLE live_jobs ADD COLUMN delete_after_at TEXT DEFAULT '';
ALTER TABLE live_jobs ADD COLUMN stop_requested_at TEXT DEFAULT '';
ALTER TABLE live_jobs ADD COLUMN auto_hidden_at TEXT DEFAULT '';
UPDATE products SET last_confirmed_at=created_at WHERE COALESCE(last_confirmed_at,'')='';
UPDATE live_jobs SET last_confirmed_at=created_at WHERE COALESCE(last_confirmed_at,'')='';
