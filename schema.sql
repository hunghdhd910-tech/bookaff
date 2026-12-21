CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  role TEXT NOT NULL CHECK (role IN ('seller','koc')),
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  pass_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  niche TEXT DEFAULT '',
  tiktok TEXT DEFAULT '',
  followers INTEGER DEFAULT 0,
  avg_views INTEGER DEFAULT 0,
  gmv INTEGER DEFAULT 0,
  zalo TEXT DEFAULT '',
  bio TEXT DEFAULT '',
  avatar_key TEXT DEFAULT '',
  cover_key TEXT DEFAULT '',
  credits INTEGER DEFAULT 10,
  accepts_live INTEGER DEFAULT 0,
  source_url TEXT DEFAULT '',
  source_label TEXT DEFAULT '',
  area TEXT DEFAULT '',
  verified INTEGER DEFAULT 0,
  is_admin INTEGER DEFAULT 0,
  hidden INTEGER DEFAULT 0,
  community_source_url TEXT DEFAULT '',
  community_source_label TEXT DEFAULT '',
  claimed_community_id INTEGER,
  referral_code TEXT DEFAULT '',
  referred_by INTEGER,
  auth_provider TEXT DEFAULT '',
  auth_provider_id TEXT DEFAULT '',
  shop_url TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  seller_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  season TEXT NOT NULL DEFAULT 'all',
  category TEXT DEFAULT '',
  price INTEGER,
  commission REAL,
  ads_percent REAL,
  free_sample INTEGER DEFAULT 0,
  spark INTEGER DEFAULT 0,
  koc_needed INTEGER,
  min_followers INTEGER,
  sold INTEGER,
  tiktok_link TEXT DEFAULT '',
  deadline TEXT DEFAULT '',
  requirements TEXT DEFAULT '',
  description TEXT DEFAULT '',
  image_key TEXT DEFAULT '',
  key_message TEXT DEFAULT '',
  dos_donts TEXT DEFAULT '',
  content_rights TEXT DEFAULT '',
  brand_name TEXT DEFAULT '',
  source_url TEXT DEFAULT '',
  source_label TEXT DEFAULT '',
  status TEXT DEFAULT 'open',
  last_confirmed_at TEXT DEFAULT '',
  confirm_asked_at TEXT DEFAULT '',
  delete_after_at TEXT DEFAULT '',
  stop_requested_at TEXT DEFAULT '',
  auto_hidden_at TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id),
  koc_id INTEGER NOT NULL REFERENCES users(id),
  message TEXT DEFAULT '',
  quote_price INTEGER DEFAULT 0,
  concept TEXT DEFAULT '',
  sample_link TEXT DEFAULT '',
  status TEXT DEFAULT 'pending',
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(product_id, koc_id)
);
CREATE TABLE IF NOT EXISTS live_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  seller_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  category TEXT DEFAULT '',
  product_name TEXT DEFAULT '',
  live_at TEXT DEFAULT '',
  duration_min INTEGER,
  location TEXT DEFAULT '',
  online INTEGER DEFAULT 1,
  fee INTEGER,
  commission REAL,
  min_followers INTEGER,
  requirements TEXT DEFAULT '',
  description TEXT DEFAULT '',
  source_url TEXT DEFAULT '',
  source_label TEXT DEFAULT '',
  status TEXT DEFAULT 'open',
  last_confirmed_at TEXT DEFAULT '',
  confirm_asked_at TEXT DEFAULT '',
  delete_after_at TEXT DEFAULT '',
  stop_requested_at TEXT DEFAULT '',
  auto_hidden_at TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS live_applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER NOT NULL REFERENCES live_jobs(id),
  koc_id INTEGER NOT NULL REFERENCES users(id),
  message TEXT DEFAULT '',
  quote_price INTEGER DEFAULT 0,
  concept TEXT DEFAULT '',
  sample_link TEXT DEFAULT '',
  status TEXT DEFAULT 'pending',
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(job_id, koc_id)
);
CREATE TABLE IF NOT EXISTS collaborations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER REFERENCES products(id),
  live_job_id INTEGER REFERENCES live_jobs(id),
  seller_id INTEGER NOT NULL REFERENCES users(id),
  koc_id INTEGER NOT NULL REFERENCES users(id),
  application_id INTEGER UNIQUE REFERENCES applications(id),
  live_application_id INTEGER UNIQUE REFERENCES live_applications(id),
  seller_done INTEGER DEFAULT 0,
  koc_done INTEGER DEFAULT 0,
  pipeline_stage TEXT DEFAULT 'agreed',
  pipeline_note TEXT DEFAULT '',
  content_rights TEXT DEFAULT '',
  updated_at TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS feedbacks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  collab_id INTEGER NOT NULL REFERENCES collaborations(id),
  from_user INTEGER NOT NULL REFERENCES users(id),
  to_user INTEGER NOT NULL REFERENCES users(id),
  ratings TEXT NOT NULL,
  comment TEXT DEFAULT '',
  want_again INTEGER DEFAULT 1,
  reported INTEGER DEFAULT 0,
  hidden INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(collab_id, from_user)
);
CREATE TABLE IF NOT EXISTS contact_unlocks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  target_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(user_id, target_id)
);
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  feedback_id INTEGER NOT NULL REFERENCES feedbacks(id),
  reporter_id INTEGER NOT NULL REFERENCES users(id),
  reason TEXT DEFAULT '',
  status TEXT DEFAULT 'pending',
  admin_note TEXT DEFAULT '',
  reviewed_at TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);

-- Dot tinh nang 2026-12-21: yeu thich, goi gia KOC, moi hop tac, nhan tin, thong bao...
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
  dedupe_key TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS claim_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  community_user_id INTEGER NOT NULL REFERENCES users(id),
  proof TEXT DEFAULT '',
  status TEXT DEFAULT 'pending',
  admin_note TEXT DEFAULT '',
  reviewed_at TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(user_id, community_user_id)
);
CREATE TABLE IF NOT EXISTS refund_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  target_id INTEGER NOT NULL REFERENCES users(id),
  reason TEXT DEFAULT '',
  status TEXT DEFAULT 'pending',
  admin_note TEXT DEFAULT '',
  reviewed_at TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(user_id, target_id)
);
CREATE TABLE IF NOT EXISTS content_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter_id INTEGER NOT NULL REFERENCES users(id),
  target_type TEXT NOT NULL,
  target_id INTEGER NOT NULL,
  reason TEXT DEFAULT '',
  status TEXT DEFAULT 'pending',
  admin_note TEXT DEFAULT '',
  reviewed_at TEXT DEFAULT '',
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
CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_dedupe ON notifications(user_id, dedupe_key) WHERE dedupe_key<>'';
CREATE INDEX IF NOT EXISTS idx_favorites_user ON favorites(user_id);
CREATE INDEX IF NOT EXISTS idx_packages_user ON koc_packages(user_id);

-- Dot 2 (2026-12-21): admin, pipeline, hieu qua, thu vien noi dung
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

-- Dot 3 (2026-12-21): anh bia ho so, chong trung thong bao nhac lich live, index hieu nang.
-- (users.cover_key va notifications.dedupe_key duoc them bang migration khi nang cap DB cu;
--  DB moi tao tu schema nay can chay them migration-2026-12-21-features3.sql)
CREATE INDEX IF NOT EXISTS idx_live_jobs_live_at ON live_jobs(live_at);
CREATE INDEX IF NOT EXISTS idx_live_applications_koc_status ON live_applications(koc_id, status);
CREATE INDEX IF NOT EXISTS idx_collabs_live_job ON collaborations(live_job_id);
CREATE INDEX IF NOT EXISTS idx_users_role_hidden ON users(role, hidden);
CREATE INDEX IF NOT EXISTS idx_products_status ON products(status);
CREATE INDEX IF NOT EXISTS idx_live_jobs_status ON live_jobs(status);

-- Dot 4 (2026-12-21): canh bao phu hop, gioi thieu, lich trong, chong spam.
-- (users.referral_code/referred_by them bang migration-2026-12-21-features4.sql khi nang cap DB cu)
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

-- Dot 6 (2026-12-21): tu update profile toan dien + feedback nang cap.
-- (users.niche_secondary/stats_self_declared/contact_visibility/default_commission/default_ads/
--  policy_note/notify_prefs/profile_updated_at va feedbacks.reply/reply_at/edited_at
--  them bang migration-2026-12-21-features6.sql khi nang cap DB cu)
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

CREATE TABLE IF NOT EXISTS auth_identities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  provider TEXT NOT NULL CHECK (provider IN ('google','facebook')),
  provider_id TEXT NOT NULL,
  email TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(provider, provider_id),
  UNIQUE(user_id, provider)
);
CREATE TABLE IF NOT EXISTS oauth_pending (
  token_hash TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  email TEXT NOT NULL,
  name TEXT DEFAULT '',
  avatar_url TEXT DEFAULT '',
  role_hint TEXT DEFAULT '',
  ref_code TEXT DEFAULT '',
  expires_at INTEGER NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_auth_identities_user ON auth_identities(user_id);
CREATE INDEX IF NOT EXISTS idx_oauth_pending_expires ON oauth_pending(expires_at);
CREATE INDEX IF NOT EXISTS idx_products_seller ON products(seller_id, id);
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
