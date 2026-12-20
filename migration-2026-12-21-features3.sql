-- Dot 3 (2026-12-21): landing ho so + anh bia, nhac lich live, xuat CSV admin, hieu nang.
-- Chi them cot/index, khong xoa/sua du lieu that hien co. Chay tung cau, trung cot thi bo qua.
ALTER TABLE users ADD COLUMN cover_key TEXT DEFAULT '';
ALTER TABLE notifications ADD COLUMN dedupe_key TEXT DEFAULT '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_dedupe ON notifications(user_id, dedupe_key) WHERE dedupe_key<>'';
CREATE INDEX IF NOT EXISTS idx_live_jobs_live_at ON live_jobs(live_at);
CREATE INDEX IF NOT EXISTS idx_live_applications_koc_status ON live_applications(koc_id, status);
CREATE INDEX IF NOT EXISTS idx_collabs_live_job ON collaborations(live_job_id);
CREATE INDEX IF NOT EXISTS idx_users_role_hidden ON users(role, hidden);
CREATE INDEX IF NOT EXISTS idx_products_status ON products(status);
CREATE INDEX IF NOT EXISTS idx_live_jobs_status ON live_jobs(status);
