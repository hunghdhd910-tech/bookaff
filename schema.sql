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
  credits INTEGER DEFAULT 10,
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
  price INTEGER DEFAULT 0,
  commission REAL DEFAULT 0,
  free_sample INTEGER DEFAULT 0,
  spark INTEGER DEFAULT 0,
  koc_needed INTEGER DEFAULT 1,
  min_followers INTEGER DEFAULT 0,
  sold INTEGER DEFAULT 0,
  tiktok_link TEXT DEFAULT '',
  deadline TEXT DEFAULT '',
  requirements TEXT DEFAULT '',
  description TEXT DEFAULT '',
  image_key TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id),
  koc_id INTEGER NOT NULL REFERENCES users(id),
  message TEXT DEFAULT '',
  status TEXT DEFAULT 'pending',
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(product_id, koc_id)
);
CREATE TABLE IF NOT EXISTS collaborations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id),
  seller_id INTEGER NOT NULL REFERENCES users(id),
  koc_id INTEGER NOT NULL REFERENCES users(id),
  application_id INTEGER UNIQUE REFERENCES applications(id),
  seller_done INTEGER DEFAULT 0,
  koc_done INTEGER DEFAULT 0,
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
  created_at TEXT DEFAULT (datetime('now'))
);
