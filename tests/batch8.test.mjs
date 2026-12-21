// Batch 8 tests: discovery helpers + payment signatures + ledger idempotency.
// Run: node --test tests/batch8.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const workerSrc = fs.readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
const { __test } = await import('../worker.js');

// Extract pure client helpers between markers and eval them.
const pure = workerSrc.split('// __BATCH8_PURE_START__')[1].split('// __BATCH8_PURE_END__')[0];
const client = new Function('icon', pure + '; return { calcCommission, buildIcsText, groupSearchResults };')(() => '<svg></svg>');

test('commission calculator', () => {
  assert.deepEqual(client.calcCommission(200000, 15, 100), { perOrder: 30000, total: 3000000, orders: 100 });
  assert.equal(client.calcCommission(0, 15, 100), null);       // price Chua ro
  assert.equal(client.calcCommission(200000, 0, 100), null);   // commission Chua ro
  assert.deepEqual(client.calcCommission(100000, 10, 0), { perOrder: 10000, total: 0, orders: 0 });
});

test('ics generation', () => {
  const ics = client.buildIcsText(
    { id: 7, title: 'Live son môi, quà tặng; đặc biệt', live_at: '2026-12-25T20:00', duration_min: 90, online: 1, fee: 500000, commission: 10, seller_name: 'Shop A' },
    'https://bookaff.example');
  assert.match(ics, /BEGIN:VCALENDAR/);
  assert.match(ics, /DTSTART:20261225T130000Z/); // 20:00 VN = 13:00 UTC
  assert.match(ics, /DTEND:20261225T143000Z/);
  assert.match(ics, /SUMMARY:.*Live son môi\\, quà tặng\\; đặc biệt/);
  assert.match(ics, /bookaff\.example\/j\/7/);
  assert.equal(client.buildIcsText({ id: 1, title: 'x', live_at: '' }, ''), ''); // Chua ro gio -> khong tao lich
});

test('search grouping drops empty groups', () => {
  const g = client.groupSearchResults({ kocs: [{ id: 1 }], products: [], jobs: [{ id: 2 }] });
  assert.deepEqual(g.map(x => x.key), ['kocs', 'jobs']);
  assert.deepEqual(client.groupSearchResults({}), []);
});

test('matching score uses only real fields, unknown is neutral', () => {
  const product = { category: 'Mỹ phẩm / làm đẹp', min_followers: 100000 };
  const hit = __test.matchScore(product, { niche: 'Mỹ phẩm', accepts_live: 1, followers: 500000, source_label: 'TikTok' });
  assert.ok(hit.score >= 60, JSON.stringify(hit));
  assert.ok(hit.reasons.some(r => r.includes('Cùng ngành')));
  const unknown = __test.matchScore(product, { niche: '', accepts_live: 0, followers: 0, source_label: 'TikTok' });
  // 2026-12-22: unknown fields hidden on UI, reasons only carry real facts
  assert.ok(!unknown.reasons.some(r => r.includes('Chưa rõ')));
  assert.ok(hit.reasons.some(r => r.includes('Có hoạt động live (theo kênh)')));
  assert.ok(unknown.score < hit.score);
  const miss = __test.matchScore(product, { niche: 'Công nghệ', accepts_live: 0, followers: 10, source_label: '' });
  assert.ok(miss.score < 35);
});

const hmac = (algo, secret, data) => crypto.createHmac(algo, secret).update(data).digest('hex');

test('VNPay sign data: sorted, php-urlencode, excludes hash fields', () => {
  const params = { vnp_TxnRef: 'BA123', vnp_Amount: '5000000', vnp_OrderInfo: 'Nap credit BookAff BA123',
    vnp_SecureHash: 'x', vnp_SecureHashType: 'SHA512', vnp_Empty: '' };
  const data = __test.vnpaySignData(params);
  assert.equal(data, 'vnp_Amount=5000000&vnp_OrderInfo=Nap+credit+BookAff+BA123&vnp_TxnRef=BA123');
  const sig = hmac('sha512', 'secret', data);
  assert.equal(sig.length, 128);
  assert.notEqual(hmac('sha512', 'secret', data.replace('5000000', '100')), sig); // tampered amount
});

test('MoMo raw signatures follow docs field order', () => {
  const create = __test.momoCreateRaw({ accessKey: 'AK', amount: 100000, extraData: '', ipnUrl: 'https://x/ipn',
    orderId: 'BA1', orderInfo: 'Nap credit', partnerCode: 'MOMO', redirectUrl: 'https://x/return', requestId: 'R1', requestType: 'captureWallet' });
  assert.equal(create, 'accessKey=AK&amount=100000&extraData=&ipnUrl=https://x/ipn&orderId=BA1&orderInfo=Nap credit&partnerCode=MOMO&redirectUrl=https://x/return&requestId=R1&requestType=captureWallet');
  const ipn = __test.momoIpnRaw({ accessKey: 'AK', amount: 100000, extraData: '', message: 'Successful.', orderId: 'BA1',
    orderInfo: 'Nap credit', orderType: 'momo_wallet', partnerCode: 'MOMO', payType: 'qr', requestId: 'R1',
    responseTime: 123, resultCode: 0, transId: 999 });
  assert.equal(ipn, 'accessKey=AK&amount=100000&extraData=&message=Successful.&orderId=BA1&orderInfo=Nap credit&orderType=momo_wallet&partnerCode=MOMO&payType=qr&requestId=R1&responseTime=123&resultCode=0&transId=999');
  assert.equal(hmac('sha256', 'SK', ipn).length, 64);
});

test('ZaloPay mac data formats', () => {
  assert.equal(__test.zaloCreateData({ app_id: 123, app_trans_id: '261221_BA1', app_user: 'bookaff_1', amount: 50000,
    app_time: 123456, embed_data: '{"redirecturl":"https://x"}', item: '[]' }),
    '123|261221_BA1|bookaff_1|50000|123456|{"redirecturl":"https://x"}|[]');
  assert.equal(__test.zaloQueryData(123, '261221_BA1', 'KEY1'), '123|261221_BA1|KEY1');
  const data = JSON.stringify({ app_trans_id: '261221_BA1', amount: 50000 });
  assert.notEqual(hmac('sha256', 'KEY2', data), hmac('sha256', 'KEY2', data.replace('50000', '1000')));
});

test('default packages: bonus grows with size', () => {
  const p = __test.DEFAULT_PACKAGES;
  assert.equal(p.length, 5);
  assert.equal(p[0].amount_vnd, 50000);
  for (let i = 1; i < p.length; i++) assert.ok(p[i].bonus_credits / p[i].credits >= p[i - 1].bonus_credits / p[i - 1].credits);
});

// --- Ledger idempotency with a real SQLite mock of D1 ---
function mockEnv() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, credits INTEGER DEFAULT 0);
    CREATE TABLE payment_orders (id INTEGER PRIMARY KEY, code TEXT UNIQUE, user_id INTEGER, package_id TEXT,
      amount_vnd INTEGER, credits INTEGER, bonus_credits INTEGER, method TEXT, status TEXT, provider_ref TEXT DEFAULT '',
      created_at TEXT, expires_at TEXT, paid_at TEXT, reviewed_by INTEGER, reviewed_at TEXT, note TEXT);
    CREATE TABLE credit_ledger (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, delta INTEGER,
      balance_after INTEGER, kind TEXT, ref_type TEXT, ref_id TEXT, note TEXT, created_at TEXT DEFAULT (datetime('now')),
      UNIQUE(kind, ref_type, ref_id));
    CREATE TABLE audit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, action TEXT, target TEXT, detail TEXT);
    CREATE TABLE notifications (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, type TEXT, text TEXT, tab TEXT, dedupe_key TEXT);
    INSERT INTO users (id, credits) VALUES (1, 10);
    INSERT INTO payment_orders (id, code, user_id, package_id, amount_vnd, credits, bonus_credits, method, status)
      VALUES (1, 'BA-TEST1', 1, 'p100', 100000, 100, 5, 'bank', 'awaiting_review');`);
  const wrap = (sql, binds = []) => ({
    bind: (...b) => wrap(sql, b),
    run: async () => {
      const r = db.prepare(sql).run(...binds);
      return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
    },
    first: async () => db.prepare(sql).get(...binds) || null,
    all: async () => ({ results: db.prepare(sql).all(...binds) }),
  });
  const env = { DB: {
    prepare: sql => wrap(sql),
    batch: async stmts => { db.exec('BEGIN'); try { const out = []; for (const st of stmts) out.push(await st.run()); db.exec('COMMIT'); return out; }
      catch (e) { db.exec('ROLLBACK'); throw e; } },
  } };
  return { db, env };
}

test('settlePaidOrder credits exactly once (approve + callback repeat)', async () => {
  const { db, env } = mockEnv();
  const order = db.prepare('SELECT * FROM payment_orders WHERE id=1').get();
  assert.equal(await __test.settlePaidOrder(env, order, '', 'admin_approve'), true);
  assert.equal(db.prepare('SELECT credits FROM users WHERE id=1').get().credits, 115);
  // repeat: admin approve again + gateway IPN again
  assert.equal(await __test.settlePaidOrder(env, order, 'txn9', 'vnpay_ipn'), false);
  assert.equal(await __test.settlePaidOrder(env, order, '', 'admin_approve'), false);
  assert.equal(db.prepare('SELECT credits FROM users WHERE id=1').get().credits, 115);
  const led = db.prepare("SELECT * FROM credit_ledger WHERE kind='topup'").all();
  assert.equal(led.length, 1);
  assert.equal(led[0].delta, 105);
  assert.equal(led[0].balance_after, 115);
  assert.equal(db.prepare('SELECT status FROM payment_orders WHERE id=1').get().status, 'paid');
});

test('rejected/failed order never credits', async () => {
  const { db, env } = mockEnv();
  const order = db.prepare('SELECT * FROM payment_orders WHERE id=1').get();
  assert.equal(await __test.failOrder(env, order, 'rejected', 'admin'), true);
  assert.equal(db.prepare('SELECT credits FROM users WHERE id=1').get().credits, 10);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM credit_ledger').get().n, 0);
});

test('dark mode + wallet + vietqr present in page, no alert() left', () => {
  assert.match(workerSrc, /data-theme="dark"/);
  assert.match(workerSrc, /bookaff_theme/);
  assert.match(workerSrc, /prefers-color-scheme: dark/);
  assert.match(workerSrc, /Ví & Nạp tiền/);
  assert.match(workerSrc, /img\.vietqr\.io/);
  assert.doesNotMatch(workerSrc, /\balert\(/);
});

test('community source phone: guest/KOC hidden, seller/admin visible, no credit', async () => {
  const { db, env } = mockEnv();
  db.exec(`ALTER TABLE users ADD COLUMN role TEXT DEFAULT 'koc';
    ALTER TABLE users ADD COLUMN name TEXT; ALTER TABLE users ADD COLUMN niche TEXT DEFAULT '';
    ALTER TABLE users ADD COLUMN niche_secondary TEXT DEFAULT ''; ALTER TABLE users ADD COLUMN tiktok TEXT DEFAULT '';
    ALTER TABLE users ADD COLUMN followers INTEGER DEFAULT 0; ALTER TABLE users ADD COLUMN avg_views INTEGER DEFAULT 0;
    ALTER TABLE users ADD COLUMN gmv INTEGER DEFAULT 0; ALTER TABLE users ADD COLUMN bio TEXT DEFAULT '';
    ALTER TABLE users ADD COLUMN accepts_live INTEGER DEFAULT 0; ALTER TABLE users ADD COLUMN source_url TEXT DEFAULT '';
    ALTER TABLE users ADD COLUMN source_label TEXT DEFAULT ''; ALTER TABLE users ADD COLUMN area TEXT DEFAULT '';
    ALTER TABLE users ADD COLUMN verified INTEGER DEFAULT 0; ALTER TABLE users ADD COLUMN stats_self_declared INTEGER DEFAULT 0;
    ALTER TABLE users ADD COLUMN contact_visibility TEXT DEFAULT 'seller';
    ALTER TABLE users ADD COLUMN default_commission REAL DEFAULT 0; ALTER TABLE users ADD COLUMN default_ads REAL DEFAULT 0;
    ALTER TABLE users ADD COLUMN policy_note TEXT DEFAULT ''; ALTER TABLE users ADD COLUMN profile_updated_at TEXT DEFAULT '';
    ALTER TABLE users ADD COLUMN community_source_url TEXT DEFAULT ''; ALTER TABLE users ADD COLUMN community_source_label TEXT DEFAULT '';
    ALTER TABLE users ADD COLUMN claimed_community_id INTEGER; ALTER TABLE users ADD COLUMN created_at TEXT DEFAULT '';
    ALTER TABLE users ADD COLUMN avatar_key TEXT DEFAULT ''; ALTER TABLE users ADD COLUMN cover_key TEXT DEFAULT '';
    ALTER TABLE users ADD COLUMN zalo TEXT DEFAULT ''; ALTER TABLE users ADD COLUMN email TEXT DEFAULT '';
    ALTER TABLE users ADD COLUMN is_admin INTEGER DEFAULT 0;
    CREATE TABLE feedbacks (id INTEGER, to_user INTEGER, ratings TEXT, want_again INTEGER, hidden INTEGER, collab_id INTEGER);
    CREATE TABLE koc_packages (id INTEGER, user_id INTEGER);
    CREATE TABLE performance_reports (koc_id INTEGER, views INTEGER, orders_count INTEGER, gmv INTEGER, status TEXT);
    CREATE TABLE availability_slots (user_id INTEGER, date TEXT, slot TEXT);
    CREATE TABLE koc_contents (user_id INTEGER);
    CREATE TABLE contact_unlocks (id INTEGER, user_id INTEGER, target_id INTEGER);
    CREATE TABLE collaborations (id INTEGER, seller_id INTEGER, koc_id INTEGER);
    INSERT INTO users (id, credits, role, name, source_label, zalo, contact_visibility)
      VALUES (2, 0, 'koc', 'KOC Test', 'Từ group Facebook · Chưa xác thực', '0900000000', 'seller');`);
  const target = db.prepare('SELECT * FROM users WHERE id=2').get();
  const guest = await __test.decorateUser(env, null, target);
  assert.equal(guest.has_source_contact, true);
  assert.equal(guest.zalo, '');
  const kocViewer = await __test.decorateUser(env, { id: 3, role: 'koc', email: 'k@x.vn' }, target);
  assert.equal(kocViewer.zalo, '');
  const sellerViewer = await __test.decorateUser(env, { id: 4, role: 'seller', email: 's@x.vn' }, target);
  assert.equal(sellerViewer.zalo, '0900000000');
  assert.equal(sellerViewer.source_contact_visible, true);
});
