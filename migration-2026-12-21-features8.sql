-- Dot 8 (2026-12-21): index tang toc danh sach cong khai tren dien thoai.
CREATE INDEX IF NOT EXISTS idx_users_role_hidden_followers ON users(role, hidden, followers);
CREATE INDEX IF NOT EXISTS idx_users_role_hidden_id ON users(role, hidden, id);
CREATE INDEX IF NOT EXISTS idx_products_status_season ON products(status, season, id);
CREATE INDEX IF NOT EXISTS idx_products_status_category ON products(status, category, id);
CREATE INDEX IF NOT EXISTS idx_products_commission ON products(commission);
CREATE INDEX IF NOT EXISTS idx_live_jobs_status_liveat ON live_jobs(status, live_at, id);
CREATE INDEX IF NOT EXISTS idx_live_jobs_category ON live_jobs(category, id);
CREATE INDEX IF NOT EXISTS idx_applications_product ON applications(product_id);
CREATE INDEX IF NOT EXISTS idx_live_applications_job ON live_applications(job_id);
CREATE INDEX IF NOT EXISTS idx_feedbacks_to_user ON feedbacks(to_user, hidden);
CREATE INDEX IF NOT EXISTS idx_favorites_user_type ON favorites(user_id, target_type);
CREATE INDEX IF NOT EXISTS idx_koc_packages_user ON koc_packages(user_id);
CREATE INDEX IF NOT EXISTS idx_availability_user_date ON availability_slots(user_id, date);
