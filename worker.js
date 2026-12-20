// BookAff — sàn kết nối Nhà bán hàng <-> KOC TikTok Affiliate
// 1 Worker phục vụ giao diện tiếng Việt + API, dữ liệu lưu ở D1 (binding DB).

const SEASONS = { winter: 'Mùa đông', summer: 'Mùa hè', spring: 'Mùa xuân', autumn: 'Mùa thu', all: 'Quanh năm' };
const CRITERIA = {
  seller: { dung_hen: 'Đăng video đúng hẹn', chat_luong: 'Chất lượng video', ra_don: 'Khả năng ra đơn', giao_tiep: 'Giao tiếp' },
  koc: { gui_mau: 'Gửi mẫu đúng hẹn', dung_mo_ta: 'Sản phẩm đúng mô tả', hoa_hong: 'Hoa hồng đúng cam kết', ho_tro: 'Hỗ trợ & giao tiếp' },
};
const UNLOCK_COST = 2;
const REFERRAL_REWARD = 5; // credit test thuong gioi thieu cho moi ben
const AVAIL_SLOTS = { sang: 'Sáng 8h–12h', chieu: 'Chiều 12h–17h', toi: 'Tối 17h–22h', dem: 'Đêm 22h–24h' };
const PIPELINE = [
  { key: 'agreed', label: 'Đã chốt hợp tác' },
  { key: 'sample_sent', label: 'Đã gửi mẫu' },
  { key: 'draft_submitted', label: 'KOC nộp draft' },
  { key: 'revision', label: 'Shop góp ý / sửa' },
  { key: 'published', label: 'Đã đăng video/live' },
  { key: 'completed', label: 'Hoàn thành' },
];
const PIPELINE_KEYS = PIPELINE.map(x => x.key);

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', ...extraHeaders } });
}
function err(message, status = 400) { return json({ error: message }, status); }
function hex(buf) { return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join(''); }
function randHex(n) { const a = new Uint8Array(n); crypto.getRandomValues(a); return hex(a.buffer); }
async function hashPassword(password, saltHex) {
  const salt = Uint8Array.from(saltHex.match(/../g).map(h => parseInt(h, 16)));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, key, 256);
  return hex(bits);
}
async function currentUser(req, env) {
  const cookie = req.headers.get('cookie') || '';
  const m = cookie.match(/session=([a-f0-9]+)/);
  if (!m) return null;
  const row = await env.DB.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?').bind(m[1]).first();
  return row || null;
}
function publicUser(u, extra = {}) {
  if (!u) return null;
  // Whitelist: khong bao gio lo email/credits/pass_hash/salt cua nguoi khac
  const out = {};
  for (const k of ['id','role','name','niche','tiktok','followers','avg_views','gmv','bio','accepts_live','source_url','source_label','created_at','area','verified']) out[k] = u[k] ?? '';
  return { ...out, ...extra };
}
function escHtml(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function safeUrl(u) { const v = String(u || '').trim(); return /^https?:\/\//i.test(v) ? v : ''; }
function clamp(v, min, max) { const n = +v || 0; return Math.min(Math.max(n, min), max); }
async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return hex(buf);
}
function isAdminUser(env, u) {
  if (!u) return false;
  if (u.is_admin) return true;
  const list = String(env.ADMIN_EMAILS || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
  return list.includes(String(u.email || '').toLowerCase());
}
async function performanceStats(env, userId) {
  const r = await env.DB.prepare(`SELECT COUNT(*) AS videos, COALESCE(SUM(views),0) AS views,
    COALESCE(SUM(orders_count),0) AS orders_count, COALESCE(SUM(gmv),0) AS gmv
    FROM performance_reports WHERE koc_id=? AND status='confirmed'`).bind(userId).first();
  const manual = await env.DB.prepare('SELECT COUNT(*) AS n FROM koc_contents WHERE user_id=?').bind(userId).first();
  return { confirmed_videos: r.videos || 0, confirmed_views: r.views || 0, confirmed_orders: r.orders_count || 0,
    confirmed_gmv: r.gmv || 0, library_videos: (r.videos || 0) + (manual.n || 0) };
}
async function contentLibrary(env, userId) {
  const manual = await env.DB.prepare('SELECT * FROM koc_contents WHERE user_id=? ORDER BY id DESC').bind(userId).all();
  const perf = await env.DB.prepare(`SELECT pr.*, COALESCE(p.name, 'Job Live: ' || j.title) AS product_name
    FROM performance_reports pr JOIN collaborations c ON c.id=pr.collab_id
    LEFT JOIN products p ON p.id=c.product_id LEFT JOIN live_jobs j ON j.id=c.live_job_id
    WHERE pr.koc_id=? AND pr.status='confirmed' ORDER BY pr.id DESC`).bind(userId).all();
  return [
    ...perf.results.map(r => ({ id: 'perf-' + r.id, title: r.title || r.product_name || 'Video hợp tác', video_url: r.video_url,
      product_name: r.product_name || '', rights_note: r.content_rights || '', views: r.views, orders_count: r.orders_count,
      gmv: r.gmv, source: 'Hợp tác đã xác nhận', created_at: r.created_at })),
    ...manual.results.map(r => ({ id: 'manual-' + r.id, title: r.title || 'Video của KOC', video_url: r.video_url,
      product_name: r.product_name || '', rights_note: r.rights_note || '', source: 'KOC tự thêm', created_at: r.created_at })),
  ];
}
async function notify(env, userId, type, text, tab, dedupeKey) {
  try {
    await env.DB.prepare('INSERT OR IGNORE INTO notifications (user_id,type,text,tab,dedupe_key) VALUES (?,?,?,?,?)')
      .bind(userId, type, text, tab || 'dashboard', dedupeKey || '').run();
  } catch (e) {
    // Cot dedupe_key chua migrate (ban cu) thi van gui thong bao thuong
    try { await env.DB.prepare('INSERT INTO notifications (user_id,type,text,tab) VALUES (?,?,?,?)').bind(userId, type, text, tab || 'dashboard').run(); } catch (e2) {}
  }
}

// ---------- Dot 4: canh bao viec phu hop, gioi thieu, onboarding, lich trong, chong spam ----------
function vnDateStr(offsetDays = 0) {
  const d = new Date(Date.now() + 7 * 3600 * 1000 + offsetDays * 86400000);
  return d.toISOString().slice(0, 10);
}
function nicheMatch(want, actual) {
  const w = String(want || '').trim().toLowerCase();
  if (!w) return true;
  const a = String(actual || '').trim().toLowerCase();
  if (!a) return false;
  return w.split(/[,;/]/).map(x => x.trim()).filter(Boolean)
    .some(t => a.includes(t) || t.includes(a));
}
async function ensureReferralCode(env, user) {
  if (user.referral_code) return user.referral_code;
  for (let i = 0; i < 8; i++) {
    const code = 'BA' + randHex(3).toUpperCase();
    try {
      const r = await env.DB.prepare("UPDATE users SET referral_code=? WHERE id=? AND COALESCE(referral_code,'')=''").bind(code, user.id).run();
      if (r.meta.changes) { user.referral_code = code; return code; }
      const cur = await env.DB.prepare('SELECT referral_code FROM users WHERE id=?').bind(user.id).first();
      if (cur && cur.referral_code) { user.referral_code = cur.referral_code; return cur.referral_code; }
    } catch (e) { /* trung ma, thu ma khac */ }
  }
  return '';
}
async function referralInfo(env, me) {
  const code = await ensureReferralCode(env, me);
  const rows = await env.DB.prepare(`SELECT r.reward_each, r.created_at, u.name, u.role FROM referrals r
    JOIN users u ON u.id=r.referee_id WHERE r.referrer_id=? ORDER BY r.id DESC`).bind(me.id).all();
  return { code, link_path: '/?ref=' + code, reward_each: REFERRAL_REWARD,
    total: rows.results.length,
    credits_earned: rows.results.reduce((a, r) => a + (+r.reward_each || 0), 0),
    referees: rows.results };
}
async function onboardingInfo(env, me) {
  const items = [];
  const add = (key, label, done, hint) => items.push({ key, label, done: !!done, hint });
  add('avatar', 'Ảnh đại diện', me.avatar_key, 'Thêm ảnh đại diện trong Hồ sơ của tôi để đối tác nhận diện.');
  add('cover', 'Ảnh bìa hồ sơ', me.cover_key, 'Thêm ảnh bìa cho trang hồ sơ chia sẻ /u/' + me.id + '.');
  add('niche', 'Ngành hàng', String(me.niche || '').trim(), 'Khai ngành hàng chính để được gợi ý/cảnh báo việc phù hợp.');
  add('area', 'Khu vực', String(me.area || '').trim(), 'Khai khu vực (Hà Nội, TP.HCM, online toàn quốc...).');
  add('tiktok', 'Kênh TikTok', String(me.tiktok || '').trim(), 'Gắn handle TikTok để đối tác xem kênh.');
  add('bio', 'Giới thiệu', String(me.bio || '').trim(), 'Viết 1–2 câu giới thiệu thế mạnh.');
  add('zalo', 'Zalo liên hệ (ẩn)', String(me.zalo || '').trim(), 'Zalo chỉ hiện khi đối tác mở liên hệ hoặc chốt hợp tác.');
  if (me.role === 'koc') {
    const pk = await env.DB.prepare('SELECT COUNT(*) AS n FROM koc_packages WHERE user_id=?').bind(me.id).first();
    add('package', 'Gói dịch vụ đầu tiên', pk.n > 0, 'Tạo gói giá video/live rõ ràng trong Hồ sơ của tôi.');
    const ct = await env.DB.prepare('SELECT COUNT(*) AS n FROM koc_contents WHERE user_id=?').bind(me.id).first();
    add('content', 'Video trong thư viện', ct.n > 0, 'Thêm video mẫu vào thư viện nội dung.');
    const av = await env.DB.prepare('SELECT COUNT(*) AS n FROM availability_slots WHERE user_id=? AND date>=?').bind(me.id, vnDateStr()).first();
    add('availability', 'Lịch trống nhận live', av.n > 0, 'Đánh dấu ngày/khung giờ trống trong 30 ngày tới ở Khu vực của tôi.');
    const al = await env.DB.prepare('SELECT COUNT(*) AS n FROM match_alerts WHERE user_id=?').bind(me.id).first();
    add('alert', 'Cảnh báo việc phù hợp', al.n > 0, 'Lưu tiêu chí để nhận thông báo khi có sản phẩm/job live khớp.');
  } else {
    const pr = await env.DB.prepare('SELECT COUNT(*) AS n FROM products WHERE seller_id=?').bind(me.id).first();
    add('product', 'Sản phẩm đầu tiên', pr.n > 0, 'Đăng sản phẩm kèm % hoa hồng và % ads để tuyển KOC.');
    const jb = await env.DB.prepare('SELECT COUNT(*) AS n FROM live_jobs WHERE seller_id=?').bind(me.id).first();
    add('live_job', 'Job live đầu tiên', jb.n > 0, 'Đăng job livestream để KOC nhận live ứng tuyển.');
    const al = await env.DB.prepare('SELECT COUNT(*) AS n FROM match_alerts WHERE user_id=?').bind(me.id).first();
    add('alert', 'Cảnh báo KOC phù hợp', al.n > 0, 'Lưu tiêu chí KOC để nhận thông báo khi có KOC mới khớp.');
  }
  const done = items.filter(i => i.done).length;
  const next = items.find(i => !i.done) || null;
  return { items, done, total: items.length, percent: Math.round(done / items.length * 100), next_step: next };
}
async function availabilityFor(env, userId, limit = 30) {
  const rows = await env.DB.prepare(
    'SELECT * FROM availability_slots WHERE user_id=? AND date>=? AND date<=? ORDER BY date, slot LIMIT ?')
    .bind(userId, vnDateStr(), vnDateStr(30), limit).all();
  return rows.results.map(r => ({ ...r, slot_label: AVAIL_SLOTS[r.slot] || r.slot }));
}
async function alertProductMatches(env, product, seller) {
  try {
    const rows = await env.DB.prepare(`SELECT a.*, u.followers AS koc_followers FROM match_alerts a
      JOIN users u ON u.id=a.user_id WHERE a.kind='koc_wants_work' AND a.active=1 AND a.user_id<>?`).bind(seller.id).all();
    for (const a of rows.results) {
      if (!nicheMatch(a.niche, product.category)) continue;
      if ((+product.commission || 0) < (+a.min_commission || 0)) continue;
      if ((+product.min_followers || 0) > (+a.follower_threshold || 0) && (+a.follower_threshold || 0) > 0) continue;
      await notify(env, a.user_id, 'match_alert',
        '🎯 Việc phù hợp: sản phẩm mới "' + product.name + '" (' + (product.category || 'chưa rõ ngành') + ', hoa hồng ' + product.commission + '%, ads ' + (product.ads_percent || 0) + '%) của ' + seller.name + ' khớp cảnh báo của bạn. Vào mục Sản phẩm để đăng ký review.',
        'products', 'alert:' + a.id + ':product:' + product.id);
    }
  } catch (e) {}
}
async function alertJobMatches(env, job, seller) {
  try {
    const rows = await env.DB.prepare(`SELECT a.* FROM match_alerts a JOIN users u ON u.id=a.user_id
      WHERE a.kind='koc_wants_work' AND a.active=1 AND a.user_id<>? AND u.accepts_live=1`).bind(seller.id).all();
    for (const a of rows.results) {
      if (!a.accepts_live) continue; // chi bao job live cho KOC da chon nhan live trong canh bao
      if (!nicheMatch(a.niche, job.category)) continue;
      if ((+job.commission || 0) < (+a.min_commission || 0)) continue;
      if ((+job.min_followers || 0) > (+a.follower_threshold || 0) && (+a.follower_threshold || 0) > 0) continue;
      await notify(env, a.user_id, 'match_alert',
        '🎯 Job live phù hợp: "' + job.title + '" (' + (job.category || 'chưa rõ ngành') + (job.fee ? ', cát-xê ' + (+job.fee).toLocaleString('vi-VN') + 'đ' : '') + (job.commission ? ', hoa hồng live ' + job.commission + '%' : '') + ') của ' + seller.name + ' khớp cảnh báo của bạn. Vào mục Job Live để ứng tuyển.',
        'live', 'alert:' + a.id + ':job:' + job.id);
    }
  } catch (e) {}
}
async function alertKocMatches(env, koc) {
  try {
    if (!koc || koc.role !== 'koc' || koc.source_label || koc.hidden) return;
    const rows = await env.DB.prepare(`SELECT a.* FROM match_alerts a
      WHERE a.kind='seller_wants_koc' AND a.active=1 AND a.user_id<>?`).bind(koc.id).all();
    for (const a of rows.results) {
      if (!nicheMatch(a.niche, koc.niche)) continue;
      if ((+koc.followers || 0) < (+a.follower_threshold || 0)) continue;
      if (a.accepts_live && !koc.accepts_live) continue;
      await notify(env, a.user_id, 'match_alert',
        '🎯 KOC phù hợp mới: ' + koc.name + ' (' + (koc.niche || 'chưa rõ ngành') + ', ' + (+koc.followers || 0).toLocaleString('vi-VN') + ' follower' + (koc.accepts_live ? ', nhận live' : '') + ') khớp tiêu chí của bạn. Vào mục KOC để xem hồ sơ.',
        'koc', 'alert:' + a.id + ':koc:' + koc.id);
    }
  } catch (e) {}
}
// Chong spam: gioi han tan suat theo tai khoan + IP (IP chi luu ban bam SHA-256), khoa tam khi vuot.
const RATE_LIMITS = {
  register: { ip: [10, 3600, 1800] },
  login: { ip: [30, 900, 900] },
  post: { user: [20, 86400, 3600], ip: [40, 86400, 3600] },
  message: { user: [60, 3600, 1800], ip: [120, 3600, 1800] },
  apply: { user: [30, 86400, 3600], ip: [60, 86400, 3600] },
  invite: { user: [30, 86400, 3600], ip: [60, 86400, 3600] },
};
function clientIp(req) {
  return req.headers.get('cf-connecting-ip') || (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
}
async function rateCheck(env, req, me, action) {
  const cfg = RATE_LIMITS[action];
  if (!cfg) return null;
  try {
    const now = Math.floor(Date.now() / 1000);
    const keys = [];
    if (cfg.ip) keys.push({ key: action + ':ip:' + (await sha256Hex(clientIp(req))).slice(0, 32), lim: cfg.ip });
    if (cfg.user && me) keys.push({ key: action + ':user:' + me.id, lim: cfg.user });
    for (const { key, lim } of keys) {
      const [max, windowSec, blockSec] = lim;
      const row = await env.DB.prepare('SELECT * FROM rate_limits WHERE key=?').bind(key).first();
      if (row && row.blocked_until > now) {
        return err('Bạn thao tác quá nhanh, tạm khóa ' + Math.ceil((row.blocked_until - now) / 60) + ' phút để chống spam. Hãy thử lại sau.', 429);
      }
      if (!row || now - row.window_start >= windowSec) {
        await env.DB.prepare(`INSERT INTO rate_limits (key,count,window_start,blocked_until) VALUES (?,1,?,0)
          ON CONFLICT(key) DO UPDATE SET count=1, window_start=excluded.window_start, blocked_until=0`).bind(key, now).run();
      } else if (row.count + 1 > max) {
        await env.DB.prepare('UPDATE rate_limits SET count=count+1, blocked_until=? WHERE key=?').bind(now + blockSec, key).run();
        return err('Bạn thao tác quá nhanh, tạm khóa ' + Math.ceil(blockSec / 60) + ' phút để chống spam. Hãy thử lại sau.', 429);
      } else {
        await env.DB.prepare('UPDATE rate_limits SET count=count+1 WHERE key=?').bind(key).run();
      }
    }
  } catch (e) { /* bang chua migrate thi khong chan nguoi dung */ }
  return null;
}
// live_at luu dang gio Viet Nam (datetime-local). Doi sang epoch ms.
function parseLiveAt(v) {
  const t = String(v || '').trim();
  if (!t) return null;
  if (/Z$|[+-]\d{2}:?\d{2}$/.test(t)) { const ms = Date.parse(t); return isNaN(ms) ? null : ms; }
  const m = t.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (!m) return null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 7, +m[5]);
}
function fmtLiveAt(v) {
  const ms = parseLiveAt(v);
  if (!ms) return String(v || '');
  const d = new Date(ms + 7 * 3600 * 1000);
  const pad = n => String(n).padStart(2, '0');
  return pad(d.getUTCDate()) + '/' + pad(d.getUTCMonth() + 1) + '/' + d.getUTCFullYear() + ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes());
}
// Lich live cua toi: hop tac job live da chot + ung tuyen da duyet + job shop tu dang co KOC duoc duyet
async function myLiveSchedule(env, me) {
  const rows = await env.DB.prepare(
    `SELECT j.*, u.name AS partner_name, c.id AS collab_id, c.pipeline_stage
     FROM collaborations c JOIN live_jobs j ON j.id=c.live_job_id
     JOIN users u ON u.id = CASE WHEN c.seller_id=? THEN c.koc_id ELSE c.seller_id END
     WHERE (c.seller_id=? OR c.koc_id=?) AND j.live_at<>''`).bind(me.id, me.id, me.id).all();
  const byJob = new Map();
  for (const j of rows.results) byJob.set(j.id, { ...j, my_role: me.role, source: 'collaboration' });
  if (me.role === 'koc') {
    const apps = await env.DB.prepare(
      `SELECT j.*, u.name AS partner_name FROM live_applications a JOIN live_jobs j ON j.id=a.job_id
       JOIN users u ON u.id=j.seller_id WHERE a.koc_id=? AND a.status='approved' AND j.live_at<>''`).bind(me.id).all();
    for (const j of apps.results) if (!byJob.has(j.id)) byJob.set(j.id, { ...j, my_role: 'koc', source: 'approved_application' });
  } else {
    const own = await env.DB.prepare(
      `SELECT j.*, (SELECT GROUP_CONCAT(u.name, ', ') FROM live_applications a JOIN users u ON u.id=a.koc_id
         WHERE a.job_id=j.id AND a.status='approved') AS partner_name
       FROM live_jobs j WHERE j.seller_id=? AND j.live_at<>'' AND COALESCE(j.status,'open')<>'closed'`).bind(me.id).all();
    for (const j of own.results) if (!byJob.has(j.id)) byJob.set(j.id, { ...j, partner_name: j.partner_name || '', my_role: 'seller', source: 'my_job' });
  }
  const now = Date.now();
  return [...byJob.values()]
    .map(j => ({ ...j, live_at_ms: parseLiveAt(j.live_at), live_at_label: fmtLiveAt(j.live_at) }))
    .filter(j => j.live_at_ms && j.live_at_ms + (+j.duration_min || 60) * 60000 > now - 3600 * 1000)
    .sort((a, b) => a.live_at_ms - b.live_at_ms);
}
// Nhac lich live: kiem tra khi user mo web/API (khong can cron). Nhac truoc 24h va 2h, chong trung bang dedupe_key.
async function checkLiveReminders(env, me) {
  if (!me) return;
  try {
    const now = Date.now();
    for (const j of await myLiveSchedule(env, me)) {
      const diff = j.live_at_ms - now;
      let windowKey = '', whenText = '';
      if (diff <= 2 * 3600 * 1000 && diff > -((+j.duration_min || 60) * 60000)) {
        windowKey = '2h'; whenText = diff > 0 ? 'sắp bắt đầu trong vòng 2 giờ nữa' : 'đang diễn ra';
      } else if (diff <= 24 * 3600 * 1000 && diff > 2 * 3600 * 1000) {
        windowKey = '24h'; whenText = 'diễn ra trong vòng 24 giờ tới';
      }
      if (!windowKey) continue;
      const partner = j.partner_name ? ' Đối tác: ' + j.partner_name + '.' : '';
      await notify(env, me.id, 'live_reminder',
        '🔴 Nhắc lịch live: "' + j.title + '" ' + whenText + ' (' + j.live_at_label + (j.online ? ', online' : (j.location ? ', ' + j.location : '')) + ').' + partner,
        'dashboard', 'live:' + j.id + ':' + windowKey);
    }
  } catch (e) {}
}
function csvCell(v) {
  let t = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; // chong CSV injection khi mo Excel
  return '"' + t.replace(/"/g, '""') + '"';
}
function csvResponse(filename, headers, rows) {
  const body = '\ufeff' + [headers, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n');
  return new Response(body, { headers: {
    'content-type': 'text/csv; charset=utf-8',
    'content-disposition': 'attachment; filename="' + filename + '"',
    'cache-control': 'no-store',
  } });
}
async function isConnected(env, a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const u = await env.DB.prepare('SELECT id FROM contact_unlocks WHERE (user_id=? AND target_id=?) OR (user_id=? AND target_id=?)').bind(a, b, b, a).first();
  if (u) return true;
  const c = await env.DB.prepare('SELECT id FROM collaborations WHERE (seller_id=? AND koc_id=?) OR (seller_id=? AND koc_id=?)').bind(a, b, b, a).first();
  return !!c;
}
async function favoriteIds(env, viewer, type) {
  if (!viewer) return new Set();
  const rows = await env.DB.prepare('SELECT target_id FROM favorites WHERE user_id=? AND target_type=?').bind(viewer.id, type).all();
  return new Set(rows.results.map(r => r.target_id));
}
async function ratingStats(env, userId) {
  const rows = await env.DB.prepare(
    `SELECT f.ratings, f.want_again FROM feedbacks f
     WHERE f.to_user=? AND COALESCE(f.hidden,0)=0 AND (SELECT COUNT(*) FROM feedbacks f2 WHERE f2.collab_id=f.collab_id AND COALESCE(f2.hidden,0)=0) >= 2`
  ).bind(userId).all();
  const list = rows.results || [];
  if (!list.length) return { rating: null, feedback_count: 0, want_again_pct: null };
  let sum = 0, again = 0;
  for (const r of list) {
    const vals = Object.values(JSON.parse(r.ratings));
    sum += vals.reduce((a, b) => a + b, 0) / vals.length;
    if (r.want_again) again++;
  }
  return { rating: Math.round((sum / list.length) * 10) / 10, feedback_count: list.length, want_again_pct: Math.round((again / list.length) * 100) };
}
async function canSeeContact(env, viewer, targetId) {
  if (!viewer) return false;
  if (viewer.id === targetId) return true;
  const unlock = await env.DB.prepare('SELECT id FROM contact_unlocks WHERE user_id=? AND target_id=?').bind(viewer.id, targetId).first();
  if (unlock) return true;
  const collab = await env.DB.prepare(
    'SELECT id FROM collaborations WHERE (seller_id=? AND koc_id=?) OR (seller_id=? AND koc_id=?)'
  ).bind(viewer.id, targetId, targetId, viewer.id).first();
  return !!collab;
}
async function decorateUser(env, viewer, u, bulk = null) {
  const stats = bulk ? (bulk.ratings.get(u.id) || { rating: null, feedback_count: 0, want_again_pct: null }) : await ratingStats(env, u.id);
  const see = bulk ? bulk.contact.has(u.id) : await canSeeContact(env, viewer, u.id);
  const out = publicUser(u, { ...stats, contact_unlocked: see, avatar_url: u.avatar_key ? '/img/' + u.avatar_key : '', cover_url: u.cover_key ? '/img/' + u.cover_key : '', zalo: '' });
  if (see && !u.source_label) out.zalo = u.zalo || '';
  if (viewer && viewer.id === u.id) { out.email = u.email; out.credits = u.credits; out.zalo = u.zalo || ''; out.is_admin = isAdminUser(env, u) ? 1 : 0; out.referral_code = u.referral_code || ''; }
  out.connected = bulk ? bulk.connected.has(u.id) : (viewer ? await isConnected(env, viewer.id, u.id) : false);
  if (u.role === 'koc') {
    if (bulk) { out.packages = bulk.packages.get(u.id) || []; out.performance = bulk.performance.get(u.id) || { confirmed_videos: 0, confirmed_views: 0, confirmed_orders: 0, confirmed_gmv: 0, library_videos: 0 }; out.availability = bulk.availability ? (bulk.availability.get(u.id) || []) : []; }
    else {
      const pk = await env.DB.prepare('SELECT * FROM koc_packages WHERE user_id=? ORDER BY id').bind(u.id).all();
      out.packages = pk.results;
      out.performance = await performanceStats(env, u.id);
      try { out.availability = await availabilityFor(env, u.id, 12); } catch (e) { out.availability = []; }
    }
  }
  if (u.role === 'seller') {
    if (bulk) out.product_count = bulk.productCounts.get(u.id) || 0;
    else { const c = await env.DB.prepare('SELECT COUNT(*) AS n FROM products WHERE seller_id=?').bind(u.id).first(); out.product_count = c.n; }
  }
  return out;
}
async function makeSession(env, userId) {
  const token = randHex(32);
  await env.DB.prepare('INSERT INTO sessions (token, user_id) VALUES (?,?)').bind(token, userId).run();
  return `session=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${30 * 24 * 3600}`;
}

const IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
async function handleUpload(req, env, url, me) {
  if (!me) return err('Chưa đăng nhập', 401);
  if (!env.IMAGES) return err('Kho ảnh R2 chưa được bật/kết nối. Hãy bật R2 trong Cloudflare Dashboard rồi deploy lại kèm binding IMAGES.', 503);
  const kind = url.searchParams.get('kind');
  const contentType = (req.headers.get('content-type') || '').split(';')[0].trim();
  const ext = IMAGE_TYPES[contentType];
  if (!ext) return err('Chỉ nhận ảnh JPG, PNG, WebP hoặc GIF');
  const buf = await req.arrayBuffer();
  if (!buf.byteLength) return err('File ảnh trống');
  if (buf.byteLength > 5 * 1024 * 1024) return err('Ảnh tối đa 5MB');
  let key;
  if (kind === 'avatar' || kind === 'cover') {
    key = `${kind === 'cover' ? 'covers' : 'avatars'}/${me.id}/${randHex(8)}.${ext}`;
    await env.IMAGES.put(key, buf, { httpMetadata: { contentType } });
    await env.DB.prepare(kind === 'cover' ? 'UPDATE users SET cover_key=? WHERE id=?' : 'UPDATE users SET avatar_key=? WHERE id=?').bind(key, me.id).run();
  } else if (kind === 'product') {
    if (me.role !== 'seller') return err('Chỉ nhà bán hàng mới upload ảnh sản phẩm', 403);
    const productId = +url.searchParams.get('product_id');
    const product = await env.DB.prepare('SELECT * FROM products WHERE id=?').bind(productId).first();
    if (!product || product.seller_id !== me.id) return err('Không tìm thấy sản phẩm của bạn', 404);
    key = `products/${productId}/${randHex(8)}.${ext}`;
    await env.IMAGES.put(key, buf, { httpMetadata: { contentType } });
    await env.DB.prepare('UPDATE products SET image_key=? WHERE id=?').bind(key, productId).run();
  } else return err('kind không hợp lệ (avatar|cover|product)');
  return json({ ok: true, key, url: '/img/' + key });
}

async function api(req, env, url) {
  const path = url.pathname;
  const method = req.method;
  const me = await currentUser(req, env);
  if (path === '/api/upload' && method === 'POST') return handleUpload(req, env, url, me);
  const body = method === 'GET' ? {} : await req.json().catch(() => ({}));

  if (path === '/api/me' && method === 'GET') {
    if (me) await checkLiveReminders(env, me);
    return json({ user: me ? await decorateUser(env, me, me) : null, seasons: SEASONS, criteria: CRITERIA, unlock_cost: UNLOCK_COST, pipeline: PIPELINE });
  }
  if (path === '/api/my-live-schedule' && method === 'GET') {
    if (!me) return err('Chưa đăng nhập', 401);
    await checkLiveReminders(env, me);
    return json({ schedule: await myLiveSchedule(env, me) });
  }
  if (path === '/api/register' && method === 'POST') {
    const limited = await rateCheck(env, req, null, 'register');
    if (limited) return limited;
    const { role, name, email, password } = body;
    if (!['seller', 'koc'].includes(role)) return err('Vai trò không hợp lệ');
    if (!name || !email || !password || password.length < 6) return err('Cần tên, email và mật khẩu từ 6 ký tự');
    const exists = await env.DB.prepare('SELECT id FROM users WHERE email=?').bind(email.toLowerCase()).first();
    if (exists) return err('Email đã được đăng ký');
    const salt = randHex(16);
    const hash = await hashPassword(password, salt);
    const r = await env.DB.prepare(
      `INSERT INTO users (role,name,email,pass_hash,salt,niche,tiktok,followers,avg_views,gmv,zalo,bio,credits,accepts_live,area)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,10,?,?)`
    ).bind(role, name, email.toLowerCase(), hash, salt, body.niche || '', body.tiktok || '',
      +body.followers || 0, +body.avg_views || 0, +body.gmv || 0, body.zalo || '', body.bio || '',
      role === 'koc' && body.accepts_live ? 1 : 0, String(body.area || '').slice(0, 80)).run();
    const newId = r.meta.last_row_id;
    // Gioi thieu ban be: ca hai nhan credit test thuong, chong tu gioi thieu/trung
    let referralApplied = false;
    const refCode = String(body.ref || body.referral_code || '').trim().toUpperCase();
    if (refCode) {
      try {
        const referrer = await env.DB.prepare("SELECT * FROM users WHERE referral_code=? AND COALESCE(source_label,'')='' AND COALESCE(hidden,0)=0").bind(refCode).first();
        if (referrer && referrer.id !== newId && String(referrer.email).toLowerCase() !== email.toLowerCase()) {
          await env.DB.batch([
            env.DB.prepare('INSERT INTO referrals (referrer_id,referee_id,code,reward_each) VALUES (?,?,?,?)').bind(referrer.id, newId, refCode, REFERRAL_REWARD),
            env.DB.prepare('UPDATE users SET credits=credits+?, referred_by=? WHERE id=?').bind(REFERRAL_REWARD, referrer.id, newId),
            env.DB.prepare('UPDATE users SET credits=credits+? WHERE id=?').bind(REFERRAL_REWARD, referrer.id),
          ]);
          referralApplied = true;
          await notify(env, referrer.id, 'referral', name + ' đã đăng ký BookAff qua link giới thiệu của bạn. Cả hai được thưởng ' + REFERRAL_REWARD + ' credit test.', 'dashboard');
        }
      } catch (e) { referralApplied = false; }
    }
    const cookie = await makeSession(env, newId);
    let user = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(newId).first();
    try { await ensureReferralCode(env, user); user = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(newId).first(); } catch (e) {}
    if (user.role === 'koc') await alertKocMatches(env, user);
    return json({ user: await decorateUser(env, user, user), referral_applied: referralApplied,
      referral_reward: referralApplied ? REFERRAL_REWARD : 0 }, 200, { 'set-cookie': cookie });
  }
  if (path === '/api/login' && method === 'POST') {
    const limited = await rateCheck(env, req, null, 'login');
    if (limited) return limited;
    const user = await env.DB.prepare('SELECT * FROM users WHERE email=?').bind((body.email || '').toLowerCase()).first();
    if (!user) return err('Email hoặc mật khẩu không đúng', 401);
    const hash = await hashPassword(body.password || '', user.salt);
    if (hash !== user.pass_hash) return err('Email hoặc mật khẩu không đúng', 401);
    const cookie = await makeSession(env, user.id);
    return json({ user: await decorateUser(env, user, user) }, 200, { 'set-cookie': cookie });
  }
  if (path === '/api/logout' && method === 'POST') {
    const m = (req.headers.get('cookie') || '').match(/session=([a-f0-9]+)/);
    if (m) await env.DB.prepare('DELETE FROM sessions WHERE token=?').bind(m[1]).run();
    return json({ ok: true }, 200, { 'set-cookie': 'session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0' });
  }
  if (path === '/api/profile' && method === 'PUT') {
    if (!me) return err('Chưa đăng nhập', 401);
    await env.DB.prepare(
      'UPDATE users SET name=?,niche=?,tiktok=?,followers=?,avg_views=?,gmv=?,zalo=?,bio=?,accepts_live=?,area=? WHERE id=?'
    ).bind(body.name || me.name, body.niche ?? me.niche, body.tiktok ?? me.tiktok,
      +body.followers || 0, +body.avg_views || 0, +body.gmv || 0, body.zalo ?? me.zalo, body.bio ?? me.bio,
      me.role === 'koc' ? (body.accepts_live ? 1 : 0) : (me.accepts_live || 0), String(body.area ?? me.area ?? '').slice(0, 80), me.id).run();
    const user = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(me.id).first();
    if (user.role === 'koc') await alertKocMatches(env, user);
    return json({ user: await decorateUser(env, user, user) });
  }
  if (path === '/api/users' && method === 'GET') {
    const role = url.searchParams.get('role');
    if (!['seller', 'koc'].includes(role)) return err('Thiếu vai trò');
    let sql = 'SELECT * FROM users WHERE role=? AND COALESCE(hidden,0)=0';
    const binds = [role];
    if (url.searchParams.get('accepts_live') === '1') sql += ' AND accepts_live=1';
    const q = (url.searchParams.get('q') || '').trim();
    if (q) { sql += ' AND (name LIKE ? OR tiktok LIKE ? OR niche LIKE ?)'; binds.push('%' + q + '%', '%' + q + '%', '%' + q + '%'); }
    const niche = (url.searchParams.get('niche') || '').trim();
    if (niche) { sql += ' AND niche LIKE ?'; binds.push('%' + niche + '%'); }
    const area = (url.searchParams.get('area') || '').trim();
    if (area) { sql += ' AND area LIKE ?'; binds.push('%' + area + '%'); }
    const minF = +url.searchParams.get('min_followers') || 0;
    if (minF) { sql += ' AND followers>=?'; binds.push(minF); }
    const availDate = (url.searchParams.get('available_date') || '').trim();
    if (role === 'koc' && /^\d{4}-\d{2}-\d{2}$/.test(availDate)) {
      sql += ' AND id IN (SELECT user_id FROM availability_slots WHERE date=?)'; binds.push(availDate);
    }
    const sort = url.searchParams.get('sort') || 'newest';
    sql += { followers: ' ORDER BY followers DESC', gmv: ' ORDER BY gmv DESC', views: ' ORDER BY avg_views DESC' }[sort] || ' ORDER BY id DESC';
    sql += ' LIMIT 500';
    const rows = await env.DB.prepare(sql).bind(...binds).all();
    const favs = await favoriteIds(env, me, 'user');
    // Truy van gop cho ca danh sach (tranh N+1 lam cham trang KOC)
    const ids = rows.results.map(u => u.id);
    const bulk = { ratings: new Map(), packages: new Map(), performance: new Map(), productCounts: new Map(), contact: new Set(), connected: new Set(), availability: new Map() };
    if (ids.length) {
      const ph = ids.map(() => '?').join(',');
      const fbRows = await env.DB.prepare(`SELECT f.to_user, f.ratings, f.want_again FROM feedbacks f
        WHERE f.to_user IN (SELECT id FROM users WHERE role=?) AND COALESCE(f.hidden,0)=0
        AND (SELECT COUNT(*) FROM feedbacks f2 WHERE f2.collab_id=f.collab_id AND COALESCE(f2.hidden,0)=0) >= 2`).bind(role).all();
      const agg = new Map();
      for (const f of fbRows.results) {
        const vals = Object.values(JSON.parse(f.ratings));
        const a = agg.get(f.to_user) || { sum: 0, n: 0, again: 0 };
        a.sum += vals.reduce((x, y) => x + y, 0) / vals.length; a.n++; if (f.want_again) a.again++;
        agg.set(f.to_user, a);
      }
      for (const [uid, a] of agg) bulk.ratings.set(uid, { rating: Math.round((a.sum / a.n) * 10) / 10, feedback_count: a.n, want_again_pct: Math.round((a.again / a.n) * 100) });
      if (role === 'koc') {
        const pkRows = await env.DB.prepare(`SELECT * FROM koc_packages WHERE user_id IN (SELECT id FROM users WHERE role=?) ORDER BY id`).bind(role).all();
        for (const pk of pkRows.results) { if (!bulk.packages.has(pk.user_id)) bulk.packages.set(pk.user_id, []); bulk.packages.get(pk.user_id).push(pk); }
        const perfRows = await env.DB.prepare(`SELECT koc_id, COUNT(*) AS videos, COALESCE(SUM(views),0) AS views,
          COALESCE(SUM(orders_count),0) AS orders_count, COALESCE(SUM(gmv),0) AS gmv
          FROM performance_reports WHERE koc_id IN (SELECT id FROM users WHERE role=?) AND status='confirmed' GROUP BY koc_id`).bind(role).all();
        for (const r of perfRows.results) bulk.performance.set(r.koc_id, { confirmed_videos: r.videos, confirmed_views: r.views, confirmed_orders: r.orders_count, confirmed_gmv: r.gmv, library_videos: r.videos });
        try {
          const avRows = await env.DB.prepare(`SELECT * FROM availability_slots WHERE user_id IN (SELECT id FROM users WHERE role=?) AND date>=? AND date<=? ORDER BY date, slot`).bind(role, vnDateStr(), vnDateStr(30)).all();
          for (const r of avRows.results) { if (!bulk.availability.has(r.user_id)) bulk.availability.set(r.user_id, []); const arr = bulk.availability.get(r.user_id); if (arr.length < 6) arr.push({ ...r, slot_label: AVAIL_SLOTS[r.slot] || r.slot }); }
        } catch (e) {}
        const libRows = await env.DB.prepare(`SELECT user_id, COUNT(*) AS n FROM koc_contents WHERE user_id IN (SELECT id FROM users WHERE role=?) GROUP BY user_id`).bind(role).all();
        for (const r of libRows.results) {
          const cur = bulk.performance.get(r.user_id) || { confirmed_videos: 0, confirmed_views: 0, confirmed_orders: 0, confirmed_gmv: 0, library_videos: 0 };
          cur.library_videos += r.n; bulk.performance.set(r.user_id, cur);
        }
      } else {
        const pcRows = await env.DB.prepare(`SELECT seller_id, COUNT(*) AS n FROM products WHERE seller_id IN (SELECT id FROM users WHERE role=?) GROUP BY seller_id`).bind(role).all();
        for (const r of pcRows.results) bulk.productCounts.set(r.seller_id, r.n);
      }
      if (me) {
        bulk.contact.add(me.id); bulk.connected.add(me.id);
        const unlockRows = await env.DB.prepare('SELECT target_id FROM contact_unlocks WHERE user_id=?').bind(me.id).all();
        for (const r of unlockRows.results) { bulk.contact.add(r.target_id); bulk.connected.add(r.target_id); }
        const unlockByRows = await env.DB.prepare('SELECT user_id FROM contact_unlocks WHERE target_id=?').bind(me.id).all();
        for (const r of unlockByRows.results) bulk.connected.add(r.user_id);
        const collabRows = await env.DB.prepare('SELECT seller_id, koc_id FROM collaborations WHERE seller_id=? OR koc_id=?').bind(me.id, me.id).all();
        for (const r of collabRows.results) { const other = r.seller_id === me.id ? r.koc_id : r.seller_id; bulk.contact.add(other); bulk.connected.add(other); }
      }
    }
    let users = [];
    for (const u of rows.results) { const d = await decorateUser(env, me, u, bulk); d.is_favorite = favs.has(u.id); users.push(d); }
    if (sort === 'rating') users.sort((a, b) => (b.rating || 0) - (a.rating || 0) || (b.feedback_count || 0) - (a.feedback_count || 0));
    if (sort === 'performance') users.sort((a, b) => ((b.performance || {}).confirmed_orders || 0) - ((a.performance || {}).confirmed_orders || 0) || ((b.performance || {}).confirmed_gmv || 0) - ((a.performance || {}).confirmed_gmv || 0) || ((b.performance || {}).confirmed_videos || 0) - ((a.performance || {}).confirmed_videos || 0));
    const niches = await env.DB.prepare("SELECT DISTINCT niche FROM users WHERE role=? AND niche<>''").bind(role).all();
    return json({ users, niches: niches.results.map(r => r.niche) });
  }
  const userDetailMatch = path.match(/^\/api\/users\/(\d+)$/);
  if (userDetailMatch && method === 'GET') {
    const u = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(+userDetailMatch[1]).first();
    if (!u || u.hidden) return err('Không tìm thấy hồ sơ', 404);
    const d = await decorateUser(env, me, u);
    d.is_favorite = (await favoriteIds(env, me, 'user')).has(u.id);
    let products = [], jobs = [];
    if (u.role === 'seller') {
      products = (await env.DB.prepare('SELECT * FROM products WHERE seller_id=? ORDER BY id DESC').bind(u.id).all()).results;
      jobs = (await env.DB.prepare('SELECT * FROM live_jobs WHERE seller_id=? ORDER BY id DESC').bind(u.id).all()).results;
    }
    return json({ user: d, products, jobs, stats: await ratingStats(env, u.id), contents: u.role === 'koc' ? await contentLibrary(env, u.id) : [], performance: u.role === 'koc' ? await performanceStats(env, u.id) : null });
  }
  if (path === '/api/stats' && method === 'GET') {
    const r = await env.DB.prepare(`SELECT
      (SELECT COUNT(*) FROM users WHERE role='koc' AND COALESCE(hidden,0)=0) AS koc,
      (SELECT COUNT(*) FROM users WHERE role='seller' AND (source_label='' OR source_label IS NULL)) AS sellers,
      (SELECT COUNT(*) FROM products WHERE status='open') AS products,
      (SELECT COUNT(*) FROM products WHERE status='open' AND COALESCE(source_label,'')<>'') AS community_products,
      (SELECT COUNT(*) FROM live_jobs WHERE status='open') AS live_jobs,
      (SELECT COUNT(*) FROM collaborations) AS collaborations,
      (SELECT COUNT(*) FROM users WHERE role='koc' AND accepts_live=1 AND COALESCE(hidden,0)=0) AS koc_live`).first();
    return json({ stats: r });
  }
  if (path === '/api/unlock' && method === 'POST') {
    if (!me) return err('Chưa đăng nhập', 401);
    const targetId = +body.target_id;
    if (!targetId || targetId === me.id) return err('Không hợp lệ');
    const target = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(targetId).first();
    if (!target) return err('Không tìm thấy người dùng', 404);
    if (target.source_label) return err('Hồ sơ cộng đồng chưa đăng ký BookAff, không mở liên hệ được. Hãy liên hệ qua link nguồn.');
    if (await canSeeContact(env, me, targetId)) return json({ ok: true, credits: me.credits, user: await decorateUser(env, me, target) });
    const upd = await env.DB.prepare('UPDATE users SET credits=credits-? WHERE id=? AND credits>=?').bind(UNLOCK_COST, me.id, UNLOCK_COST).run();
    if (!upd.meta.changes) return err('Không đủ credit, hãy nạp credit test');
    await env.DB.prepare('INSERT OR IGNORE INTO contact_unlocks (user_id,target_id) VALUES (?,?)').bind(me.id, targetId).run();
    await notify(env, targetId, 'unlock', me.name + ' đã mở liên hệ của bạn trên BookAff.', 'messages');
    return json({ ok: true, credits: me.credits - UNLOCK_COST, user: await decorateUser(env, me, target) });
  }
  if (path === '/api/credits/topup' && method === 'POST') {
    if (!me) return err('Chưa đăng nhập', 401);
    const amount = Math.min(Math.max(+body.amount || 10, 1), 100);
    await env.DB.prepare('UPDATE users SET credits=credits+? WHERE id=?').bind(amount, me.id).run();
    return json({ ok: true, credits: me.credits + amount, note: 'Credit test, chưa thanh toán thật' });
  }
  if (path === '/api/products' && method === 'GET') {
    const season = url.searchParams.get('season') || '';
    const category = url.searchParams.get('category') || '';
    const q = url.searchParams.get('q') || '';
    const sellerId = +url.searchParams.get('seller_id') || 0;
    let sql = 'SELECT p.*, u.name AS seller_name FROM products p JOIN users u ON u.id=p.seller_id WHERE 1=1';
    const binds = [];
    if (sellerId) { sql += ' AND p.seller_id=?'; binds.push(sellerId); }
    if (season) { sql += ' AND p.season=?'; binds.push(season); }
    if (category) { sql += ' AND p.category=?'; binds.push(category); }
    if (q) { sql += ' AND (p.name LIKE ? OR p.category LIKE ? OR p.description LIKE ?)'; binds.push('%' + q + '%', '%' + q + '%', '%' + q + '%'); }
    const commMin = +url.searchParams.get('commission_min') || 0;
    if (commMin) { sql += ' AND p.commission>=?'; binds.push(commMin); }
    if (url.searchParams.get('free_sample') === '1') sql += ' AND p.free_sample=1';
    if (url.searchParams.get('spark') === '1') sql += ' AND p.spark=1';
    const pStatus = url.searchParams.get('status') || '';
    if (['open','closed'].includes(pStatus)) { sql += ' AND p.status=?'; binds.push(pStatus); }
    const pSort = url.searchParams.get('sort') || 'newest';
    sql += { commission: ' ORDER BY p.commission DESC, p.id DESC', ads: ' ORDER BY p.ads_percent DESC, p.id DESC', sold: ' ORDER BY p.sold DESC, p.id DESC', price_asc: ' ORDER BY p.price ASC', price_desc: ' ORDER BY p.price DESC' }[pSort] || ' ORDER BY p.id DESC';
    sql += ' LIMIT 500';
    const rows = await env.DB.prepare(sql).bind(...binds).all();
    const favProducts = await favoriteIds(env, me, 'product');
    const products = [];
    for (const p of rows.results) {
      const seller = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(p.seller_id).first();
      const stats = await ratingStats(env, p.seller_id);
      const cnt = await env.DB.prepare('SELECT COUNT(*) AS n FROM applications WHERE product_id=?').bind(p.id).first();
      let myApp = null;
      if (me && me.role === 'koc') {
        myApp = await env.DB.prepare('SELECT status FROM applications WHERE product_id=? AND koc_id=?').bind(p.id, me.id).first();
      }
      const sellerProducts = await env.DB.prepare('SELECT COUNT(*) AS n FROM products WHERE seller_id=?').bind(p.seller_id).first();
      products.push({ ...p, ads_percent: p.ads_percent || 0, image_url: p.image_key ? '/img/' + p.image_key : '', season_label: SEASONS[p.season] || p.season, seller_rating: stats.rating, seller_feedback_count: stats.feedback_count, seller_niche: seller.niche || '', seller_tiktok: seller.tiktok || '', seller_avatar_url: seller.avatar_key ? '/img/' + seller.avatar_key : '', seller_product_count: sellerProducts.n, application_count: cnt.n, my_application: myApp ? myApp.status : null, seller_zalo: (!seller.source_label && !p.source_label && await canSeeContact(env, me, p.seller_id)) ? seller.zalo : '', is_favorite: favProducts.has(p.id) });
    }
    const cats = await env.DB.prepare("SELECT DISTINCT category FROM products WHERE category<>''").all();
    return json({ products, categories: cats.results.map(r => r.category) });
  }
  if (path === '/api/products' && method === 'POST') {
    if (!me || me.role !== 'seller') return err('Chỉ nhà bán hàng mới đăng được sản phẩm', 403);
    const limited = await rateCheck(env, req, me, 'post');
    if (limited) return limited;
    if (!body.name) return err('Cần tên sản phẩm');
    const season = SEASONS[body.season] ? body.season : 'all';
    const r = await env.DB.prepare(
      `INSERT INTO products (seller_id,name,season,category,price,commission,ads_percent,free_sample,spark,koc_needed,min_followers,sold,tiktok_link,deadline,requirements,description,key_message,dos_donts,content_rights)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).bind(me.id, String(body.name).slice(0,200), season, body.category || '', clamp(body.price,0,1e12), clamp(body.commission,0,100), clamp(body.ads_percent,0,100),
      body.free_sample ? 1 : 0, body.spark ? 1 : 0, clamp(body.koc_needed,1,1000) || 1, clamp(body.min_followers,0,1e9),
      clamp(body.sold,0,1e12), safeUrl(body.tiktok_link), body.deadline || '', body.requirements || '', body.description || '',
      String(body.key_message || '').slice(0,1000), String(body.dos_donts || '').slice(0,1000), String(body.content_rights || '').slice(0,500)).run();
    const created = await env.DB.prepare('SELECT * FROM products WHERE id=?').bind(r.meta.last_row_id).first();
    if (created) await alertProductMatches(env, created, me);
    return json({ ok: true, id: r.meta.last_row_id });
  }
  const applyMatch = path.match(/^\/api\/products\/(\d+)\/apply$/);
  if (applyMatch && method === 'POST') {
    if (!me || me.role !== 'koc') return err('Chỉ KOC mới đăng ký review được', 403);
    const limited = await rateCheck(env, req, me, 'apply');
    if (limited) return limited;
    const product = await env.DB.prepare('SELECT * FROM products WHERE id=?').bind(+applyMatch[1]).first();
    if (!product) return err('Không tìm thấy sản phẩm', 404);
    if (product.source_label) return err('Cơ hội hợp tác cộng đồng: hãy liên hệ qua bài đăng gốc.');
    if (product.status === 'closed') return err('Sản phẩm đã đóng đăng ký');
    try {
      await env.DB.prepare('INSERT INTO applications (product_id,koc_id,message,quote_price,concept,sample_link) VALUES (?,?,?,?,?,?)')
        .bind(product.id, me.id, String(body.message || '').slice(0,1000), clamp(body.quote_price,0,1e12), String(body.concept || '').slice(0,1000), safeUrl(body.sample_link)).run();
    } catch (e) { return err('Bạn đã đăng ký sản phẩm này rồi'); }
    await notify(env, product.seller_id, 'application', me.name + ' đã đăng ký review sản phẩm "' + product.name + '".', 'dashboard');
    return json({ ok: true });
  }
  if (path === '/api/live-jobs' && method === 'GET') {
    const category = url.searchParams.get('category') || '';
    const q = url.searchParams.get('q') || '';
    let sql = 'SELECT j.*, u.name AS seller_name FROM live_jobs j JOIN users u ON u.id=j.seller_id WHERE 1=1';
    const binds = [];
    if (category) { sql += ' AND j.category=?'; binds.push(category); }
    if (q) { sql += ' AND (j.title LIKE ? OR j.category LIKE ? OR j.location LIKE ? OR j.description LIKE ?)'; binds.push('%' + q + '%', '%' + q + '%', '%' + q + '%', '%' + q + '%'); }
    const online = url.searchParams.get('online');
    if (online === '1' || online === '0') { sql += ' AND j.online=?'; binds.push(+online); }
    const feeMin = +url.searchParams.get('fee_min') || 0;
    if (feeMin) { sql += ' AND j.fee>=?'; binds.push(feeMin); }
    const jStatus = url.searchParams.get('status') || '';
    if (['open','closed'].includes(jStatus)) { sql += ' AND j.status=?'; binds.push(jStatus); }
    const jSort = url.searchParams.get('sort') || 'upcoming';
    sql += { fee: ' ORDER BY j.fee DESC, j.id DESC', commission: ' ORDER BY j.commission DESC, j.id DESC', newest: ' ORDER BY j.id DESC' }[jSort] || " ORDER BY CASE WHEN j.live_at='' THEN 1 ELSE 0 END, j.live_at ASC, j.id DESC";
    sql += ' LIMIT 500';
    const rows = await env.DB.prepare(sql).bind(...binds).all();
    const favJobs = await favoriteIds(env, me, 'live_job');
    const jobs = [];
    for (const j of rows.results) {
      const seller = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(j.seller_id).first();
      const stats = await ratingStats(env, j.seller_id);
      const cnt = await env.DB.prepare('SELECT COUNT(*) AS n FROM live_applications WHERE job_id=?').bind(j.id).first();
      let myApp = null;
      if (me && me.role === 'koc') myApp = await env.DB.prepare('SELECT status FROM live_applications WHERE job_id=? AND koc_id=?').bind(j.id, me.id).first();
      jobs.push({ ...j, seller_rating: stats.rating, seller_feedback_count: stats.feedback_count, seller_niche: seller.niche || '', seller_avatar_url: seller.avatar_key ? '/img/' + seller.avatar_key : '', application_count: cnt.n, my_application: myApp ? myApp.status : null, seller_zalo: (!seller.source_label && !j.source_label && await canSeeContact(env, me, j.seller_id)) ? seller.zalo : '', is_favorite: favJobs.has(j.id) });
    }
    const cats = await env.DB.prepare("SELECT DISTINCT category FROM live_jobs WHERE category<>''").all();
    return json({ jobs, categories: cats.results.map(r => r.category) });
  }
  if (path === '/api/live-jobs' && method === 'POST') {
    if (!me || me.role !== 'seller') return err('Chỉ nhà bán hàng mới đăng được job live', 403);
    const limited = await rateCheck(env, req, me, 'post');
    if (limited) return limited;
    if (!body.title) return err('Cần tiêu đề job live');
    if (body.live_at && !parseLiveAt(body.live_at)) return err('Giờ live không hợp lệ, hãy chọn ngày giờ cụ thể');
    const r = await env.DB.prepare(
      `INSERT INTO live_jobs (seller_id,title,category,product_name,live_at,duration_min,location,online,fee,commission,min_followers,requirements,description)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).bind(me.id, String(body.title).slice(0,200), String(body.category || '').slice(0,80), String(body.product_name || '').slice(0,200), body.live_at || '',
      clamp(body.duration_min, 15, 1440) || 60, String(body.location || '').slice(0,200), body.online ? 1 : 0, clamp(body.fee, 0, 1e12),
      clamp(body.commission, 0, 100), clamp(body.min_followers, 0, 1e9), String(body.requirements || '').slice(0,2000), String(body.description || '').slice(0,2000)).run();
    const createdJob = await env.DB.prepare('SELECT * FROM live_jobs WHERE id=?').bind(r.meta.last_row_id).first();
    if (createdJob) await alertJobMatches(env, createdJob, me);
    return json({ ok: true, id: r.meta.last_row_id });
  }
  const liveApplyMatch = path.match(/^\/api\/live-jobs\/(\d+)\/apply$/);
  if (liveApplyMatch && method === 'POST') {
    if (!me || me.role !== 'koc') return err('Chỉ KOC mới ứng tuyển job live được', 403);
    const limited = await rateCheck(env, req, me, 'apply');
    if (limited) return limited;
    if (!me.accepts_live) return err('Bạn chưa bật "Nhận live" trong hồ sơ. Hãy sửa hồ sơ và bật Nhận live trước khi ứng tuyển.');
    const job = await env.DB.prepare('SELECT * FROM live_jobs WHERE id=?').bind(+liveApplyMatch[1]).first();
    if (!job) return err('Không tìm thấy job live', 404);
    if (job.status === 'closed') return err('Job live đã đóng ứng tuyển');
    if (job.source_label) return err('Job cộng đồng: hãy liên hệ qua bài đăng gốc.');
    try {
      await env.DB.prepare('INSERT INTO live_applications (job_id,koc_id,message,quote_price,concept,sample_link) VALUES (?,?,?,?,?,?)')
        .bind(job.id, me.id, String(body.message || '').slice(0,1000), clamp(body.quote_price,0,1e12), String(body.concept || '').slice(0,1000), safeUrl(body.sample_link)).run();
    } catch (e) { return err('Bạn đã ứng tuyển job live này rồi'); }
    await notify(env, job.seller_id, 'live_application', me.name + ' đã ứng tuyển job live "' + job.title + '".', 'dashboard');
    return json({ ok: true });
  }
  if (path === '/api/dashboard' && method === 'GET') {
    if (!me) return err('Chưa đăng nhập', 401);
    await checkLiveReminders(env, me);
    const out = { my_products: [], my_applications: [], my_live_jobs: [], my_live_applications: [], collaborations: [] };
    if (me.role === 'seller') {
      const prods = await env.DB.prepare('SELECT * FROM products WHERE seller_id=? ORDER BY id DESC').bind(me.id).all();
      for (const p of prods.results) {
        const apps = await env.DB.prepare(
          'SELECT a.*, u.name AS koc_name, u.tiktok, u.followers, u.avg_views, u.gmv, u.niche FROM applications a JOIN users u ON u.id=a.koc_id WHERE a.product_id=? ORDER BY a.id DESC'
        ).bind(p.id).all();
        const enriched = [];
        for (const a of apps.results) {
          const stats = await ratingStats(env, a.koc_id);
          enriched.push({ ...a, koc_rating: stats.rating, koc_feedback_count: stats.feedback_count });
        }
        out.my_products.push({ ...p, season_label: SEASONS[p.season] || p.season, applications: enriched });
      }
      const jobs = await env.DB.prepare('SELECT * FROM live_jobs WHERE seller_id=? ORDER BY live_at ASC, id DESC').bind(me.id).all();
      for (const j of jobs.results) {
        const apps = await env.DB.prepare(
          'SELECT a.*, u.name AS koc_name, u.tiktok, u.followers, u.avg_views, u.gmv, u.niche, u.accepts_live FROM live_applications a JOIN users u ON u.id=a.koc_id WHERE a.job_id=? ORDER BY a.id DESC'
        ).bind(j.id).all();
        const enriched = [];
        for (const a of apps.results) {
          const stats = await ratingStats(env, a.koc_id);
          enriched.push({ ...a, koc_rating: stats.rating, koc_feedback_count: stats.feedback_count });
        }
        out.my_live_jobs.push({ ...j, applications: enriched });
      }
    } else {
      const apps = await env.DB.prepare(
        'SELECT a.*, p.name AS product_name, p.season, u.name AS seller_name FROM applications a JOIN products p ON p.id=a.product_id JOIN users u ON u.id=p.seller_id WHERE a.koc_id=? ORDER BY a.id DESC'
      ).bind(me.id).all();
      out.my_applications = apps.results.map(a => ({ ...a, season_label: SEASONS[a.season] || a.season }));
      const liveApps = await env.DB.prepare(
        'SELECT a.*, j.title AS job_title, j.live_at, u.name AS seller_name FROM live_applications a JOIN live_jobs j ON j.id=a.job_id JOIN users u ON u.id=j.seller_id WHERE a.koc_id=? ORDER BY a.id DESC'
      ).bind(me.id).all();
      out.my_live_applications = liveApps.results;
    }
    const collabs = await env.DB.prepare(
      `SELECT c.*, COALESCE(p.name, 'Job Live: ' || j.title) AS product_name FROM collaborations c
       LEFT JOIN products p ON p.id=c.product_id LEFT JOIN live_jobs j ON j.id=c.live_job_id
       WHERE c.seller_id=? OR c.koc_id=? ORDER BY c.id DESC`
    ).bind(me.id, me.id).all();
    for (const c of collabs.results) {
      const partnerId = me.role === 'seller' ? c.koc_id : c.seller_id;
      const partner = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(partnerId).first();
      const fbs = await env.DB.prepare('SELECT * FROM feedbacks WHERE collab_id=?').bind(c.id).all();
      const mine = fbs.results.find(f => f.from_user === me.id) || null;
      const theirs = fbs.results.find(f => f.from_user !== me.id) || null;
      const both = !!(mine && theirs);
      const events = await env.DB.prepare(`SELECT e.*, u.name AS actor_name FROM collaboration_events e JOIN users u ON u.id=e.actor_id WHERE e.collab_id=? ORDER BY e.id ASC`).bind(c.id).all();
      const perfReports = await env.DB.prepare('SELECT * FROM performance_reports WHERE collab_id=? ORDER BY id DESC').bind(c.id).all();
      out.collaborations.push({
        ...c, pipeline_stage: c.pipeline_stage || 'agreed', events: events.results, performance_reports: perfReports.results,
        partner: await decorateUser(env, me, partner),
        both_done: !!(c.seller_done && c.koc_done),
        my_feedback: mine ? { ...mine, ratings: JSON.parse(mine.ratings) } : null,
        partner_feedback: both ? { ...theirs, ratings: JSON.parse(theirs.ratings) } : null,
        feedback_public: both,
      });
    }
    // Thong ke + yeu thich + loi moi + lich live sap toi
    const myStats = await ratingStats(env, me.id);
    const collabCount = await env.DB.prepare('SELECT COUNT(*) AS n FROM collaborations WHERE seller_id=? OR koc_id=?').bind(me.id, me.id).first();
    const unread = await env.DB.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id=? AND read_at IS NULL').bind(me.id).first();
    out.stats = { ...myStats, collaborations: collabCount.n, credits: me.credits, unread_notifications: unread.n, performance: me.role === 'koc' ? await performanceStats(env, me.id) : null };
    const favRows = await env.DB.prepare('SELECT * FROM favorites WHERE user_id=? ORDER BY id DESC').bind(me.id).all();
    out.favorites = [];
    for (const f of favRows.results) {
      let item = null;
      if (f.target_type === 'user') { const u = await env.DB.prepare('SELECT id,name,role,niche,tiktok,followers FROM users WHERE id=?').bind(f.target_id).first(); if (u) item = { ...f, label: u.name, sub: (u.role === 'koc' ? 'KOC' : 'Nhà bán hàng') + ' · ' + (u.niche || '') }; }
      if (f.target_type === 'product') { const pr = await env.DB.prepare('SELECT id,name,commission,ads_percent FROM products WHERE id=?').bind(f.target_id).first(); if (pr) item = { ...f, label: pr.name, sub: 'Hoa hồng ' + pr.commission + '% · Ads ' + (pr.ads_percent || 0) + '%' }; }
      if (f.target_type === 'live_job') { const j = await env.DB.prepare('SELECT id,title,live_at,fee FROM live_jobs WHERE id=?').bind(f.target_id).first(); if (j) item = { ...f, label: j.title, sub: (j.live_at || '') + (j.fee ? ' · Cát-xê ' + j.fee + 'đ' : '') }; }
      if (item) out.favorites.push(item);
    }
    if (me.role === 'koc') {
      const inv = await env.DB.prepare(`SELECT i.*, u.name AS seller_name, p.name AS product_name, j.title AS job_title FROM invites i
        JOIN users u ON u.id=i.seller_id LEFT JOIN products p ON p.id=i.product_id LEFT JOIN live_jobs j ON j.id=i.live_job_id
        WHERE i.koc_id=? ORDER BY i.id DESC`).bind(me.id).all();
      out.invites = inv.results;
    } else {
      const inv = await env.DB.prepare(`SELECT i.*, u.name AS koc_name, p.name AS product_name, j.title AS job_title FROM invites i
        JOIN users u ON u.id=i.koc_id LEFT JOIN products p ON p.id=i.product_id LEFT JOIN live_jobs j ON j.id=i.live_job_id
        WHERE i.seller_id=? ORDER BY i.id DESC`).bind(me.id).all();
      out.invites = inv.results;
    }
    out.upcoming_live = await myLiveSchedule(env, me);
    out.my_live_schedule = out.upcoming_live;
    out.claim_requests = (await env.DB.prepare('SELECT c.*, u.name AS community_name FROM claim_requests c JOIN users u ON u.id=c.community_user_id WHERE c.user_id=? ORDER BY c.id DESC').bind(me.id).all()).results;
    out.refund_requests = (await env.DB.prepare('SELECT * FROM refund_requests WHERE user_id=? ORDER BY id DESC').bind(me.id).all()).results;
    try { out.onboarding = await onboardingInfo(env, me); } catch (e) { out.onboarding = null; }
    try { out.referral = await referralInfo(env, me); } catch (e) { out.referral = null; }
    try { out.alerts = (await env.DB.prepare('SELECT * FROM match_alerts WHERE user_id=? ORDER BY id DESC').bind(me.id).all()).results; } catch (e) { out.alerts = []; }
    try { out.availability = me.role === 'koc' ? await availabilityFor(env, me.id) : []; } catch (e) { out.availability = []; }
    out.avail_slots = AVAIL_SLOTS;
    return json(out);
  }
  const appMatch = path.match(/^\/api\/applications\/(\d+)\/(approve|reject)$/);
  if (appMatch && method === 'POST') {
    if (!me || me.role !== 'seller') return err('Chỉ nhà bán hàng mới duyệt được', 403);
    const app = await env.DB.prepare(
      'SELECT a.*, p.seller_id FROM applications a JOIN products p ON p.id=a.product_id WHERE a.id=?'
    ).bind(+appMatch[1]).first();
    if (!app || app.seller_id !== me.id) return err('Không tìm thấy đăng ký', 404);
    if (appMatch[2] === 'reject') {
      await env.DB.prepare("UPDATE applications SET status='rejected' WHERE id=?").bind(app.id).run();
      await notify(env, app.koc_id, 'rejected', 'Đăng ký review của bạn chưa được duyệt lần này.', 'dashboard');
      return json({ ok: true });
    }
    await env.DB.prepare("UPDATE applications SET status='approved' WHERE id=?").bind(app.id).run();
    const existing = await env.DB.prepare('SELECT id FROM collaborations WHERE application_id=?').bind(app.id).first();
    if (!existing) {
      await env.DB.prepare('INSERT INTO collaborations (product_id,seller_id,koc_id,application_id) VALUES (?,?,?,?)')
        .bind(app.product_id, me.id, app.koc_id, app.id).run();
    }
    await notify(env, app.koc_id, 'approved', me.name + ' đã duyệt hợp tác review với bạn. Hai bên nhắn tin được trong BookAff.', 'messages');
    return json({ ok: true });
  }
  const liveAppMatch = path.match(/^\/api\/live-applications\/(\d+)\/(approve|reject)$/);
  if (liveAppMatch && method === 'POST') {
    if (!me || me.role !== 'seller') return err('Chỉ nhà bán hàng mới duyệt được', 403);
    const app = await env.DB.prepare(
      'SELECT a.*, j.seller_id FROM live_applications a JOIN live_jobs j ON j.id=a.job_id WHERE a.id=?'
    ).bind(+liveAppMatch[1]).first();
    if (!app || app.seller_id !== me.id) return err('Không tìm thấy ứng tuyển job live', 404);
    if (liveAppMatch[2] === 'reject') {
      await env.DB.prepare("UPDATE live_applications SET status='rejected' WHERE id=?").bind(app.id).run();
      await notify(env, app.koc_id, 'rejected', 'Ứng tuyển job live của bạn chưa được duyệt lần này.', 'dashboard');
      return json({ ok: true });
    }
    await env.DB.prepare("UPDATE live_applications SET status='approved' WHERE id=?").bind(app.id).run();
    const existing = await env.DB.prepare('SELECT id FROM collaborations WHERE live_application_id=?').bind(app.id).first();
    if (!existing) {
      await env.DB.prepare('INSERT INTO collaborations (product_id,live_job_id,seller_id,koc_id,live_application_id) VALUES (NULL,?,?,?,?)')
        .bind(app.job_id, me.id, app.koc_id, app.id).run();
    }
    await notify(env, app.koc_id, 'approved', me.name + ' đã duyệt bạn live. Hai bên nhắn tin được trong BookAff.', 'messages');
    return json({ ok: true });
  }
  const collabMatch = path.match(/^\/api\/collaborations\/(\d+)\/(complete|feedback)$/);
  if (collabMatch && method === 'POST') {
    if (!me) return err('Chưa đăng nhập', 401);
    const c = await env.DB.prepare('SELECT * FROM collaborations WHERE id=?').bind(+collabMatch[1]).first();
    if (!c || (c.seller_id !== me.id && c.koc_id !== me.id)) return err('Không tìm thấy hợp tác', 404);
    if (collabMatch[2] === 'complete') {
      const col = me.role === 'seller' ? 'seller_done' : 'koc_done';
      await env.DB.prepare(`UPDATE collaborations SET ${col}=1 WHERE id=?`).bind(c.id).run();
      return json({ ok: true });
    }
    if (!(c.seller_done && c.koc_done)) return err('Cả hai bên cần xác nhận hoàn thành trước khi feedback');
    const criteria = CRITERIA[me.role];
    const ratings = {};
    for (const key of Object.keys(criteria)) {
      const v = +((body.ratings || {})[key]);
      if (!(v >= 1 && v <= 5)) return err('Hãy chấm sao đủ các tiêu chí');
      ratings[key] = v;
    }
    const toUser = me.role === 'seller' ? c.koc_id : c.seller_id;
    try {
      await env.DB.prepare('INSERT INTO feedbacks (collab_id,from_user,to_user,ratings,comment,want_again) VALUES (?,?,?,?,?,?)')
        .bind(c.id, me.id, toUser, JSON.stringify(ratings), body.comment || '', body.want_again ? 1 : 0).run();
    } catch (e) { return err('Bạn đã feedback cho hợp tác này rồi'); }
    const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM feedbacks WHERE collab_id=?').bind(c.id).first();
    if (count.n >= 2) await notify(env, toUser, 'feedback', 'Feedback 2 chiều của hợp tác đã hiện công khai trên hồ sơ của bạn.', 'dashboard');
    return json({ ok: true, public_now: count.n >= 2 });
  }
  if (path === '/api/feedbacks' && method === 'GET') {
    const userId = +url.searchParams.get('user_id');
    if (!userId) return err('Thiếu user_id');
    const rows = await env.DB.prepare(
      `SELECT f.*, u.name AS from_name, u.role AS from_role, COALESCE(p.name, 'Job Live: ' || j.title) AS product_name
       FROM feedbacks f JOIN users u ON u.id=f.from_user
       JOIN collaborations c ON c.id=f.collab_id LEFT JOIN products p ON p.id=c.product_id LEFT JOIN live_jobs j ON j.id=c.live_job_id
       WHERE f.to_user=? AND COALESCE(f.hidden,0)=0 AND (SELECT COUNT(*) FROM feedbacks f2 WHERE f2.collab_id=f.collab_id AND COALESCE(f2.hidden,0)=0) >= 2
       ORDER BY f.id DESC`
    ).bind(userId).all();
    const feedbacks = rows.results.map(f => {
      const ratings = JSON.parse(f.ratings);
      const vals = Object.values(ratings);
      return { ...f, ratings, avg: Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10, verified: true };
    });
    return json({ feedbacks, stats: await ratingStats(env, userId), criteria: CRITERIA });
  }
  const reportMatch = path.match(/^\/api\/feedbacks\/(\d+)\/report$/);
  if (reportMatch && method === 'POST') {
    if (!me) return err('Chưa đăng nhập', 401);
    await env.DB.batch([
      env.DB.prepare('UPDATE feedbacks SET reported=1 WHERE id=?').bind(+reportMatch[1]),
      env.DB.prepare('INSERT INTO reports (feedback_id,reporter_id,reason) VALUES (?,?,?)').bind(+reportMatch[1], me.id, body.reason || ''),
    ]);
    return json({ ok: true });
  }

  // ---------- Tính năng đợt 2: yêu thích, gói giá, mời, nhắn tin, thông báo... ----------
  if (path === '/api/favorites' && method === 'POST') {
    if (!me) return err('Chưa đăng nhập', 401);
    const type = body.target_type, tid = +body.target_id;
    if (!['user','product','live_job'].includes(type) || !tid) return err('Không hợp lệ');
    const ex = await env.DB.prepare('SELECT id FROM favorites WHERE user_id=? AND target_type=? AND target_id=?').bind(me.id, type, tid).first();
    if (ex) { await env.DB.prepare('DELETE FROM favorites WHERE id=?').bind(ex.id).run(); return json({ ok: true, is_favorite: false }); }
    await env.DB.prepare('INSERT INTO favorites (user_id,target_type,target_id) VALUES (?,?,?)').bind(me.id, type, tid).run();
    return json({ ok: true, is_favorite: true });
  }
  if (path === '/api/packages' && method === 'POST') {
    if (!me || me.role !== 'koc') return err('Chỉ KOC mới tạo gói dịch vụ', 403);
    if (!body.title) return err('Cần tên gói');
    const cnt = await env.DB.prepare('SELECT COUNT(*) AS n FROM koc_packages WHERE user_id=?').bind(me.id).first();
    if (cnt.n >= 10) return err('Tối đa 10 gói dịch vụ');
    const r = await env.DB.prepare('INSERT INTO koc_packages (user_id,title,kind,price,description,delivery_days) VALUES (?,?,?,?,?,?)')
      .bind(me.id, String(body.title).slice(0,150), ['video','live','combo','khac'].includes(body.kind) ? body.kind : 'video',
        clamp(body.price,0,1e12), String(body.description || '').slice(0,800), clamp(body.delivery_days,0,365)).run();
    return json({ ok: true, id: r.meta.last_row_id });
  }
  const pkgMatch = path.match(/^\/api\/packages\/(\d+)\/delete$/);
  if (pkgMatch && method === 'POST') {
    if (!me) return err('Chưa đăng nhập', 401);
    await env.DB.prepare('DELETE FROM koc_packages WHERE id=? AND user_id=?').bind(+pkgMatch[1], me.id).run();
    return json({ ok: true });
  }
  if (path === '/api/invites' && method === 'POST') {
    if (!me || me.role !== 'seller') return err('Chỉ nhà bán hàng mới mời KOC', 403);
    const limited = await rateCheck(env, req, me, 'invite');
    if (limited) return limited;
    const koc = await env.DB.prepare('SELECT * FROM users WHERE id=? AND role=?').bind(+body.koc_id, 'koc').first();
    if (!koc) return err('Không tìm thấy KOC', 404);
    if (koc.source_label) return err('KOC cộng đồng chưa đăng ký BookAff, hãy liên hệ qua link nguồn.');
    let productId = null, jobId = null, label = '';
    if (body.product_id) {
      const pr = await env.DB.prepare('SELECT * FROM products WHERE id=? AND seller_id=?').bind(+body.product_id, me.id).first();
      if (!pr) return err('Không tìm thấy sản phẩm của bạn', 404);
      productId = pr.id; label = 'sản phẩm "' + pr.name + '"';
    } else if (body.live_job_id) {
      const j = await env.DB.prepare('SELECT * FROM live_jobs WHERE id=? AND seller_id=?').bind(+body.live_job_id, me.id).first();
      if (!j) return err('Không tìm thấy job live của bạn', 404);
      jobId = j.id; label = 'job live "' + j.title + '"';
    } else return err('Chọn sản phẩm hoặc job live để mời');
    try {
      await env.DB.prepare('INSERT INTO invites (seller_id,koc_id,product_id,live_job_id,message) VALUES (?,?,?,?,?)')
        .bind(me.id, koc.id, productId, jobId, String(body.message || '').slice(0,800)).run();
    } catch (e) { return err('Bạn đã mời KOC này cho mục này rồi'); }
    await notify(env, koc.id, 'invite', me.name + ' mời bạn hợp tác ' + label + '.', 'dashboard');
    return json({ ok: true });
  }
  const inviteMatch = path.match(/^\/api\/invites\/(\d+)\/(accept|decline)$/);
  if (inviteMatch && method === 'POST') {
    if (!me || me.role !== 'koc') return err('Chỉ KOC mới trả lời lời mời', 403);
    const inv = await env.DB.prepare('SELECT * FROM invites WHERE id=? AND koc_id=?').bind(+inviteMatch[1], me.id).first();
    if (!inv) return err('Không tìm thấy lời mời', 404);
    if (inv.status !== 'pending') return err('Lời mời đã được trả lời');
    if (inviteMatch[2] === 'decline') {
      await env.DB.prepare("UPDATE invites SET status='declined' WHERE id=?").bind(inv.id).run();
      await notify(env, inv.seller_id, 'invite_declined', me.name + ' đã từ chối lời mời hợp tác.', 'dashboard');
      return json({ ok: true });
    }
    await env.DB.prepare("UPDATE invites SET status='accepted' WHERE id=?").bind(inv.id).run();
    if (inv.product_id) {
      await env.DB.prepare("INSERT OR IGNORE INTO applications (product_id,koc_id,message,status) VALUES (?,?,?,'approved')").bind(inv.product_id, me.id, 'Chấp nhận lời mời của nhà bán hàng').run();
      const app = await env.DB.prepare('SELECT id FROM applications WHERE product_id=? AND koc_id=?').bind(inv.product_id, me.id).first();
      await env.DB.prepare("UPDATE applications SET status='approved' WHERE id=?").bind(app.id).run();
      const ex = await env.DB.prepare('SELECT id FROM collaborations WHERE application_id=?').bind(app.id).first();
      if (!ex) await env.DB.prepare('INSERT INTO collaborations (product_id,seller_id,koc_id,application_id) VALUES (?,?,?,?)').bind(inv.product_id, inv.seller_id, me.id, app.id).run();
    } else if (inv.live_job_id) {
      if (!me.accepts_live) await env.DB.prepare('UPDATE users SET accepts_live=1 WHERE id=?').bind(me.id).run();
      await env.DB.prepare("INSERT OR IGNORE INTO live_applications (job_id,koc_id,message,status) VALUES (?,?,?,'approved')").bind(inv.live_job_id, me.id, 'Chấp nhận lời mời của nhà bán hàng').run();
      const app = await env.DB.prepare('SELECT id FROM live_applications WHERE job_id=? AND koc_id=?').bind(inv.live_job_id, me.id).first();
      await env.DB.prepare("UPDATE live_applications SET status='approved' WHERE id=?").bind(app.id).run();
      const ex = await env.DB.prepare('SELECT id FROM collaborations WHERE live_application_id=?').bind(app.id).first();
      if (!ex) await env.DB.prepare('INSERT INTO collaborations (product_id,live_job_id,seller_id,koc_id,live_application_id) VALUES (NULL,?,?,?,?)').bind(inv.live_job_id, inv.seller_id, me.id, app.id).run();
    }
    await notify(env, inv.seller_id, 'invite_accepted', me.name + ' đã chấp nhận lời mời hợp tác. Hai bên nhắn tin được trong BookAff.', 'messages');
    return json({ ok: true });
  }
  if (path === '/api/messages' && method === 'GET') {
    if (!me) return err('Chưa đăng nhập', 401);
    const rows = await env.DB.prepare(`SELECT m.*, u.name AS other_name, u.role AS other_role FROM messages m
      JOIN users u ON u.id = CASE WHEN m.from_user=? THEN m.to_user ELSE m.from_user END
      WHERE m.from_user=? OR m.to_user=? ORDER BY m.id DESC LIMIT 200`).bind(me.id, me.id, me.id).all();
    const threads = {};
    for (const m of rows.results) {
      const other = m.from_user === me.id ? m.to_user : m.from_user;
      if (!threads[other]) threads[other] = { user_id: other, name: m.other_name, role: m.other_role, last: m.body, last_at: m.created_at, unread: 0 };
      if (m.to_user === me.id && !m.read_at) threads[other].unread++;
    }
    return json({ threads: Object.values(threads) });
  }
  const threadMatch = path.match(/^\/api\/messages\/(\d+)$/);
  if (threadMatch && method === 'GET') {
    if (!me) return err('Chưa đăng nhập', 401);
    const other = +threadMatch[1];
    if (!(await isConnected(env, me.id, other))) return err('Hai bên chưa kết nối (cần mở liên hệ hoặc hợp tác trước)', 403);
    const rows = await env.DB.prepare('SELECT * FROM messages WHERE (from_user=? AND to_user=?) OR (from_user=? AND to_user=?) ORDER BY id ASC LIMIT 200')
      .bind(me.id, other, other, me.id).all();
    await env.DB.prepare('UPDATE messages SET read_at=datetime(\'now\') WHERE to_user=? AND from_user=? AND read_at IS NULL').bind(me.id, other).run();
    const u = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(other).first();
    return json({ messages: rows.results, partner: u ? await decorateUser(env, me, u) : null });
  }
  if (path === '/api/messages' && method === 'POST') {
    if (!me) return err('Chưa đăng nhập', 401);
    const limited = await rateCheck(env, req, me, 'message');
    if (limited) return limited;
    const to = +body.to_user;
    const text = String(body.body || '').trim().slice(0, 2000);
    if (!to || !text) return err('Thiếu người nhận hoặc nội dung');
    const target = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(to).first();
    if (!target || target.source_label) return err('Không nhắn được cho hồ sơ này', 404);
    if (!(await isConnected(env, me.id, to))) return err('Hai bên chưa kết nối (cần mở liên hệ hoặc hợp tác trước)', 403);
    await env.DB.prepare('INSERT INTO messages (from_user,to_user,body) VALUES (?,?,?)').bind(me.id, to, text).run();
    await notify(env, to, 'message', me.name + ' đã gửi tin nhắn cho bạn.', 'messages');
    return json({ ok: true });
  }
  if (path === '/api/notifications' && method === 'GET') {
    if (!me) return err('Chưa đăng nhập', 401);
    await checkLiveReminders(env, me);
    const rows = await env.DB.prepare('SELECT * FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 100').bind(me.id).all();
    const unread = rows.results.filter(n => !n.read_at).length;
    return json({ notifications: rows.results, unread });
  }
  if (path === '/api/notifications/read' && method === 'POST') {
    if (!me) return err('Chưa đăng nhập', 401);
    await env.DB.prepare('UPDATE notifications SET read_at=datetime(\'now\') WHERE user_id=? AND read_at IS NULL').bind(me.id).run();
    return json({ ok: true });
  }
  if (path === '/api/claim' && method === 'POST') {
    if (!me) return err('Chưa đăng nhập', 401);
    const target = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(+body.community_user_id).first();
    if (!target || !target.source_label) return err('Chỉ nhận hồ sơ cộng đồng chưa đăng ký', 404);
    if (!String(body.proof || '').trim()) return err('Hãy ghi minh chứng bạn là chủ kênh (link kênh, cách xác minh...)');
    try {
      await env.DB.prepare('INSERT INTO claim_requests (user_id,community_user_id,proof) VALUES (?,?,?)')
        .bind(me.id, target.id, String(body.proof).slice(0,1000)).run();
    } catch (e) { return err('Bạn đã gửi yêu cầu nhận hồ sơ này rồi'); }
    return json({ ok: true, note: 'Đã ghi nhận. Quản trị viên sẽ kiểm tra minh chứng trước khi gộp hồ sơ.' });
  }
  if (path === '/api/refund-request' && method === 'POST') {
    if (!me) return err('Chưa đăng nhập', 401);
    const unlock = await env.DB.prepare('SELECT id FROM contact_unlocks WHERE user_id=? AND target_id=?').bind(me.id, +body.target_id).first();
    if (!unlock) return err('Bạn chưa mở liên hệ người này');
    if (!String(body.reason || '').trim()) return err('Hãy ghi lý do + minh chứng (liên hệ sai, không phản hồi...)');
    try {
      await env.DB.prepare('INSERT INTO refund_requests (user_id,target_id,reason) VALUES (?,?,?)')
        .bind(me.id, +body.target_id, String(body.reason).slice(0,1000)).run();
    } catch (e) { return err('Bạn đã gửi yêu cầu hoàn credit cho liên hệ này rồi'); }
    return json({ ok: true, note: 'Đã ghi nhận yêu cầu hoàn credit (credit test), quản trị viên sẽ xét kèm minh chứng.' });
  }
  if (path === '/api/report-content' && method === 'POST') {
    if (!me) return err('Chưa đăng nhập', 401);
    if (!['user','product','live_job'].includes(body.target_type) || !+body.target_id) return err('Không hợp lệ');
    await env.DB.prepare('INSERT INTO content_reports (reporter_id,target_type,target_id,reason) VALUES (?,?,?,?)')
      .bind(me.id, body.target_type, +body.target_id, String(body.reason || '').slice(0,1000)).run();
    return json({ ok: true });
  }
  const closeMatch = path.match(/^\/api\/(products|live-jobs)\/(\d+)\/(close|reopen)$/);
  if (closeMatch && method === 'POST') {
    if (!me || me.role !== 'seller') return err('Chỉ nhà bán hàng', 403);
    const table = closeMatch[1] === 'products' ? 'products' : 'live_jobs';
    const row = await env.DB.prepare('SELECT id FROM ' + table + ' WHERE id=? AND seller_id=?').bind(+closeMatch[2], me.id).first();
    if (!row) return err('Không tìm thấy mục của bạn', 404);
    await env.DB.prepare('UPDATE ' + table + ' SET status=? WHERE id=?').bind(closeMatch[3] === 'close' ? 'closed' : 'open', row.id).run();
    return json({ ok: true });
  }
  if (path === '/api/suggestions' && method === 'GET') {
    if (!me) return err('Chưa đăng nhập', 401);
    if (me.role === 'seller') {
      const pid = +url.searchParams.get('product_id');
      let niche = me.niche || '';
      if (pid) { const pr = await env.DB.prepare('SELECT category FROM products WHERE id=? AND seller_id=?').bind(pid, me.id).first(); if (pr) niche = pr.category || niche; }
      const first = String(niche).split(/[,/]/)[0].trim();
      let rows = first ? await env.DB.prepare("SELECT * FROM users WHERE role='koc' AND COALESCE(hidden,0)=0 AND niche LIKE ? ORDER BY followers DESC LIMIT 12").bind('%' + first + '%').all() : { results: [] };
      if (!rows.results.length) rows = await env.DB.prepare("SELECT * FROM users WHERE role='koc' AND COALESCE(hidden,0)=0 ORDER BY followers DESC LIMIT 12").all();
      const kocs = [];
      for (const u of rows.results) kocs.push(await decorateUser(env, me, u));
      return json({ kocs, based_on: first || 'follower cao' });
    }
    const first = String(me.niche || '').split(/[,/]/)[0].trim();
    let prods = first ? await env.DB.prepare("SELECT p.*, u.name AS seller_name FROM products p JOIN users u ON u.id=p.seller_id WHERE p.status='open' AND p.category LIKE ? ORDER BY p.commission DESC LIMIT 12").bind('%' + first + '%').all() : { results: [] };
    if (!prods.results.length) prods = await env.DB.prepare("SELECT p.*, u.name AS seller_name FROM products p JOIN users u ON u.id=p.seller_id WHERE p.status='open' ORDER BY p.commission DESC LIMIT 12").all();
    let jobs = first ? await env.DB.prepare("SELECT j.*, u.name AS seller_name FROM live_jobs j JOIN users u ON u.id=j.seller_id WHERE j.status='open' AND j.category LIKE ? ORDER BY j.id DESC LIMIT 12").bind('%' + first + '%').all() : { results: [] };
    if (!jobs.results.length) jobs = await env.DB.prepare("SELECT j.*, u.name AS seller_name FROM live_jobs j JOIN users u ON u.id=j.seller_id WHERE j.status='open' ORDER BY j.id DESC LIMIT 12").all();
    return json({ products: prods.results, jobs: jobs.results, based_on: first || 'hoa hồng cao' });
  }
  // ---------- Đợt 2: pipeline, hiệu quả, thư viện nội dung, admin ----------
  const stageMatch = path.match(/^\/api\/collaborations\/(\d+)\/stage$/);
  if (stageMatch && method === 'POST') {
    if (!me) return err('Chưa đăng nhập', 401);
    const c = await env.DB.prepare('SELECT * FROM collaborations WHERE id=?').bind(+stageMatch[1]).first();
    if (!c || (c.seller_id !== me.id && c.koc_id !== me.id)) return err('Không tìm thấy hợp tác', 404);
    const stage = String(body.stage || '');
    if (!PIPELINE_KEYS.includes(stage)) return err('Trạng thái không hợp lệ');
    const roleStages = me.role === 'seller' ? ['agreed','sample_sent','revision','completed'] : ['agreed','draft_submitted','published','completed'];
    if (!roleStages.includes(stage)) return err(me.role === 'seller' ? 'Trạng thái này do KOC cập nhật' : 'Trạng thái này do nhà bán hàng cập nhật', 403);
    const cur = PIPELINE_KEYS.indexOf(c.pipeline_stage || 'agreed');
    const next = PIPELINE_KEYS.indexOf(stage);
    const isRevisionLoop = (stage === 'revision' && (c.pipeline_stage === 'draft_submitted' || c.pipeline_stage === 'published')) ||
      (stage === 'draft_submitted' && c.pipeline_stage === 'revision');
    if (next < cur && !isRevisionLoop) return err('Không quay lại trạng thái trước (trừ vòng góp ý/sửa draft)');
    const note = String(body.note || '').slice(0, 1000);
    const rights = String(body.content_rights || '').slice(0, 500);
    await env.DB.prepare('UPDATE collaborations SET pipeline_stage=?, pipeline_note=?, content_rights=CASE WHEN ?<>? THEN ? ELSE content_rights END, updated_at=datetime(\'now\') WHERE id=?')
      .bind(stage, note, rights, '', rights, c.id).run();
    if (stage === 'completed') {
      const col = me.role === 'seller' ? 'seller_done' : 'koc_done';
      await env.DB.prepare('UPDATE collaborations SET ' + col + '=1 WHERE id=?').bind(c.id).run();
    }
    await env.DB.prepare('INSERT INTO collaboration_events (collab_id,actor_id,stage,note) VALUES (?,?,?,?)').bind(c.id, me.id, stage, note).run();
    const partnerId = me.role === 'seller' ? c.koc_id : c.seller_id;
    const label = (PIPELINE.find(x => x.key === stage) || {}).label || stage;
    await notify(env, partnerId, 'pipeline', me.name + ' đã cập nhật hợp tác: ' + label + (note ? ' — ' + note : ''), 'dashboard');
    return json({ ok: true, stage });
  }
  const perfMatch = path.match(/^\/api\/collaborations\/(\d+)\/performance$/);
  if (perfMatch && method === 'POST') {
    if (!me || me.role !== 'koc') return err('Chỉ KOC mới nộp báo cáo hiệu quả', 403);
    const c = await env.DB.prepare('SELECT * FROM collaborations WHERE id=?').bind(+perfMatch[1]).first();
    if (!c || c.koc_id !== me.id) return err('Không tìm thấy hợp tác của bạn', 404);
    const videoUrl = safeUrl(body.video_url);
    if (!videoUrl) return err('Cần link video hợp lệ (http/https)');
    try {
      const r = await env.DB.prepare(`INSERT INTO performance_reports (collab_id,koc_id,seller_id,video_url,title,views,orders_count,gmv,note,content_rights)
        VALUES (?,?,?,?,?,?,?,?,?,?)`).bind(c.id, me.id, c.seller_id, videoUrl, String(body.title || '').slice(0,200),
        clamp(body.views,0,1e12), clamp(body.orders_count,0,1e9), clamp(body.gmv,0,1e12),
        String(body.note || '').slice(0,1000), String(body.content_rights || c.content_rights || '').slice(0,500)).run();
      await notify(env, c.seller_id, 'performance', me.name + ' đã nộp báo cáo hiệu quả (link video, views, đơn tự khai). Hãy xác nhận trong Khu vực của tôi.', 'dashboard');
      return json({ ok: true, id: r.meta.last_row_id });
    } catch (e) { return err('Link video này đã được nộp cho hợp tác này rồi'); }
  }
  const perfDecideMatch = path.match(/^\/api\/performance\/(\d+)\/(confirm|reject)$/);
  if (perfDecideMatch && method === 'POST') {
    if (!me || me.role !== 'seller') return err('Chỉ nhà bán hàng mới xác nhận hiệu quả', 403);
    const pr = await env.DB.prepare('SELECT * FROM performance_reports WHERE id=?').bind(+perfDecideMatch[1]).first();
    if (!pr || pr.seller_id !== me.id) return err('Không tìm thấy báo cáo hiệu quả', 404);
    if (pr.status !== 'pending') return err('Báo cáo đã được xử lý');
    const status = perfDecideMatch[2] === 'confirm' ? 'confirmed' : 'rejected';
    await env.DB.prepare('UPDATE performance_reports SET status=?, reviewed_at=datetime(\'now\') WHERE id=?').bind(status, pr.id).run();
    await notify(env, pr.koc_id, 'performance_' + status, status === 'confirmed'
      ? 'Nhà bán hàng đã xác nhận báo cáo hiệu quả của bạn. Số liệu đã hiện trên hồ sơ KOC.'
      : 'Nhà bán hàng chưa xác nhận báo cáo hiệu quả của bạn. Hãy trao đổi thêm trong Tin nhắn.', 'dashboard');
    return json({ ok: true, status });
  }
  if (path === '/api/contents' && method === 'POST') {
    if (!me || me.role !== 'koc') return err('Chỉ KOC mới thêm video vào thư viện', 403);
    const videoUrl = safeUrl(body.video_url);
    if (!videoUrl) return err('Cần link video hợp lệ (http/https)');
    const cnt = await env.DB.prepare('SELECT COUNT(*) AS n FROM koc_contents WHERE user_id=?').bind(me.id).first();
    if (cnt.n >= 50) return err('Thư viện tối đa 50 video tự thêm');
    try {
      const r = await env.DB.prepare('INSERT INTO koc_contents (user_id,title,video_url,product_name,rights_note) VALUES (?,?,?,?,?)')
        .bind(me.id, String(body.title || '').slice(0,200), videoUrl, String(body.product_name || '').slice(0,200), String(body.rights_note || '').slice(0,500)).run();
      return json({ ok: true, id: r.meta.last_row_id });
    } catch (e) { return err('Link video này đã có trong thư viện'); }
  }
  const contentDelMatch = path.match(/^\/api\/contents\/(\d+)\/delete$/);
  if (contentDelMatch && method === 'POST') {
    if (!me) return err('Chưa đăng nhập', 401);
    await env.DB.prepare('DELETE FROM koc_contents WHERE id=? AND user_id=?').bind(+contentDelMatch[1], me.id).run();
    return json({ ok: true });
  }
  // ---------- Dot 4: canh bao phu hop, gioi thieu, lich trong ----------
  if (path === '/api/alerts' && method === 'GET') {
    if (!me) return err('Chưa đăng nhập', 401);
    const rows = await env.DB.prepare('SELECT * FROM match_alerts WHERE user_id=? ORDER BY id DESC').bind(me.id).all();
    return json({ alerts: rows.results });
  }
  if (path === '/api/alerts' && method === 'POST') {
    if (!me) return err('Chưa đăng nhập', 401);
    const cnt = await env.DB.prepare('SELECT COUNT(*) AS n FROM match_alerts WHERE user_id=?').bind(me.id).first();
    if (cnt.n >= 10) return err('Tối đa 10 cảnh báo, hãy xóa cảnh báo cũ trước');
    const kind = me.role === 'koc' ? 'koc_wants_work' : 'seller_wants_koc';
    const r = await env.DB.prepare(`INSERT INTO match_alerts (user_id,kind,niche,follower_threshold,accepts_live,min_commission,active)
      VALUES (?,?,?,?,?,?,1)`).bind(me.id, kind, String(body.niche || '').slice(0, 120),
      clamp(body.follower_threshold, 0, 1e9), body.accepts_live ? 1 : 0, clamp(body.min_commission, 0, 100)).run();
    return json({ ok: true, id: r.meta.last_row_id, note: me.role === 'koc'
      ? 'Đã lưu cảnh báo: có sản phẩm' + (body.accepts_live ? '/job live' : '') + ' mới khớp ngành sẽ báo trong mục Thông báo.'
      : 'Đã lưu cảnh báo: có KOC mới khớp tiêu chí sẽ báo trong mục Thông báo.' });
  }
  const alertDelMatch = path.match(/^\/api\/alerts\/(\d+)\/delete$/);
  if (alertDelMatch && method === 'POST') {
    if (!me) return err('Chưa đăng nhập', 401);
    await env.DB.prepare('DELETE FROM match_alerts WHERE id=? AND user_id=?').bind(+alertDelMatch[1], me.id).run();
    return json({ ok: true });
  }
  const alertToggleMatch = path.match(/^\/api\/alerts\/(\d+)\/toggle$/);
  if (alertToggleMatch && method === 'POST') {
    if (!me) return err('Chưa đăng nhập', 401);
    await env.DB.prepare('UPDATE match_alerts SET active=CASE WHEN active=1 THEN 0 ELSE 1 END WHERE id=? AND user_id=?').bind(+alertToggleMatch[1], me.id).run();
    return json({ ok: true });
  }
  if (path === '/api/referral' && method === 'GET') {
    if (!me) return err('Chưa đăng nhập', 401);
    return json({ referral: await referralInfo(env, me) });
  }
  if (path === '/api/availability' && method === 'GET') {
    const uid = +url.searchParams.get('user_id') || (me ? me.id : 0);
    if (!uid) return err('Thiếu user_id', 400);
    return json({ availability: await availabilityFor(env, uid), slots: AVAIL_SLOTS });
  }
  if (path === '/api/availability' && method === 'POST') {
    if (!me || me.role !== 'koc') return err('Chỉ KOC mới đánh dấu lịch trống nhận live', 403);
    const date = String(body.date || '').trim();
    const slot = String(body.slot || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < vnDateStr() || date > vnDateStr(30)) return err('Chọn ngày trong 30 ngày tới');
    if (!AVAIL_SLOTS[slot]) return err('Khung giờ không hợp lệ (sáng/chiều/tối/đêm)');
    try {
      const r = await env.DB.prepare('INSERT INTO availability_slots (user_id,date,slot,note) VALUES (?,?,?,?)')
        .bind(me.id, date, slot, String(body.note || '').slice(0, 300)).run();
      if (!me.accepts_live) await env.DB.prepare('UPDATE users SET accepts_live=1 WHERE id=?').bind(me.id).run();
      return json({ ok: true, id: r.meta.last_row_id, note: 'Đã đánh dấu lịch trống và bật Nhận live trên hồ sơ.' });
    } catch (e) { return err('Bạn đã đánh dấu khung giờ này rồi'); }
  }
  const availDelMatch = path.match(/^\/api\/availability\/(\d+)\/delete$/);
  if (availDelMatch && method === 'POST') {
    if (!me) return err('Chưa đăng nhập', 401);
    await env.DB.prepare('DELETE FROM availability_slots WHERE id=? AND user_id=?').bind(+availDelMatch[1], me.id).run();
    return json({ ok: true });
  }
  if (path === '/api/admin/activate' && method === 'POST') {
    if (!me) return err('Hãy đăng nhập tài khoản của bạn trước khi kích hoạt admin', 401);
    if (isAdminUser(env, me)) return json({ ok: true, note: 'Tài khoản của bạn đã là admin.' });
    const existing = await env.DB.prepare('SELECT COUNT(*) AS n FROM users WHERE is_admin=1').first();
    if (existing.n > 0) return err('Admin đã được kích hoạt trước đó. Mã dùng 1 lần không còn hiệu lực.', 403);
    const setting = await env.DB.prepare("SELECT value FROM app_settings WHERE key='admin_claim_code_hash'").first();
    const code = String(body.code || '').trim();
    if (!setting || !code || (await sha256Hex(code)) !== setting.value) return err('Mã kích hoạt admin không đúng', 403);
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET is_admin=1, verified=1 WHERE id=?').bind(me.id),
      env.DB.prepare("INSERT INTO app_settings (key,value) VALUES ('admin_activated_by',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')").bind(String(me.id)),
    ]);
    return json({ ok: true, note: 'Đã kích hoạt quyền admin cho tài khoản của bạn. Tab Quản trị đã mở.' });
  }
  if (path.startsWith('/api/admin/')) {
    if (!me || !isAdminUser(env, me)) return err('Chỉ quản trị viên BookAff', 403);
    if (path === '/api/admin/overview' && method === 'GET') {
      const stats = await env.DB.prepare(`SELECT
        (SELECT COUNT(*) FROM users WHERE role='koc' AND COALESCE(hidden,0)=0) AS koc,
        (SELECT COUNT(*) FROM users WHERE role='seller' AND COALESCE(hidden,0)=0) AS sellers,
        (SELECT COUNT(*) FROM users WHERE source_label<>'') AS community_users,
        (SELECT COUNT(*) FROM products) AS products,
        (SELECT COUNT(*) FROM live_jobs) AS live_jobs,
        (SELECT COUNT(*) FROM collaborations) AS collaborations,
        (SELECT COUNT(*) FROM feedbacks WHERE COALESCE(hidden,0)=0) AS feedbacks,
        (SELECT COUNT(*) FROM performance_reports WHERE status='confirmed') AS confirmed_reports,
        (SELECT COUNT(*) FROM claim_requests WHERE status='pending') AS pending_claims,
        (SELECT COUNT(*) FROM refund_requests WHERE status='pending') AS pending_refunds,
        (SELECT COUNT(*) FROM content_reports WHERE status='pending') AS pending_content_reports,
        (SELECT COUNT(*) FROM reports WHERE status='pending') AS pending_feedback_reports`).first();
      const claims = await env.DB.prepare(`SELECT c.*, u.name AS user_name, u.email AS user_email, u.tiktok AS user_tiktok,
        cu.name AS community_name, cu.tiktok AS community_tiktok, cu.source_url, cu.source_label
        FROM claim_requests c JOIN users u ON u.id=c.user_id JOIN users cu ON cu.id=c.community_user_id ORDER BY c.id DESC LIMIT 100`).all();
      const refunds = await env.DB.prepare(`SELECT r.*, u.name AS user_name, u.email AS user_email, t.name AS target_name
        FROM refund_requests r JOIN users u ON u.id=r.user_id JOIN users t ON t.id=r.target_id ORDER BY r.id DESC LIMIT 100`).all();
      const contentReports = await env.DB.prepare(`SELECT r.*, u.name AS reporter_name FROM content_reports r
        JOIN users u ON u.id=r.reporter_id ORDER BY r.id DESC LIMIT 100`).all();
      const feedbackReports = await env.DB.prepare(`SELECT r.*, u.name AS reporter_name, f.comment AS feedback_comment
        FROM reports r JOIN users u ON u.id=r.reporter_id JOIN feedbacks f ON f.id=r.feedback_id ORDER BY r.id DESC LIMIT 100`).all();
      const users = await env.DB.prepare(`SELECT id,role,name,email,tiktok,niche,followers,verified,is_admin,hidden,source_label,created_at
        FROM users ORDER BY id DESC LIMIT 100`).all();
      return json({ stats, claims: claims.results, refunds: refunds.results,
        content_reports: contentReports.results, feedback_reports: feedbackReports.results, users: users.results });
    }
    const claimDecide = path.match(/^\/api\/admin\/claims\/(\d+)\/(approve|reject)$/);
    if (claimDecide && method === 'POST') {
      const claim = await env.DB.prepare('SELECT * FROM claim_requests WHERE id=?').bind(+claimDecide[1]).first();
      if (!claim) return err('Không tìm thấy yêu cầu nhận hồ sơ', 404);
      if (claim.status !== 'pending') return err('Yêu cầu đã được xử lý');
      const note = String(body.admin_note || '').slice(0, 500);
      if (claimDecide[2] === 'reject') {
        await env.DB.prepare("UPDATE claim_requests SET status='rejected', admin_note=?, reviewed_at=datetime('now') WHERE id=?").bind(note, claim.id).run();
        await notify(env, claim.user_id, 'claim_rejected', 'Yêu cầu nhận hồ sơ cộng đồng chưa được duyệt. ' + note, 'dashboard');
        return json({ ok: true });
      }
      const claimant = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(claim.user_id).first();
      const community = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(claim.community_user_id).first();
      if (!claimant || !community || !community.source_label) return err('Hồ sơ không còn hợp lệ để gộp', 404);
      const mergedBio = [claimant.bio, community.bio].filter(Boolean).join('\n');
      await env.DB.batch([
        env.DB.prepare(`UPDATE users SET niche=CASE WHEN niche='' THEN ? ELSE niche END,
          tiktok=CASE WHEN tiktok='' THEN ? ELSE tiktok END,
          followers=MAX(followers,?), avg_views=MAX(avg_views,?), gmv=MAX(gmv,?),
          accepts_live=MAX(accepts_live,?), bio=?, verified=1,
          community_source_url=?, community_source_label=?, claimed_community_id=? WHERE id=?`)
          .bind(community.niche || '', community.tiktok || '', community.followers || 0, community.avg_views || 0,
            community.gmv || 0, community.accepts_live || 0, mergedBio.slice(0, 2000),
            community.source_url || '', community.source_label || '', community.id, claimant.id),
        env.DB.prepare('UPDATE users SET hidden=1 WHERE id=?').bind(community.id),
        env.DB.prepare("UPDATE claim_requests SET status='approved', admin_note=?, reviewed_at=datetime('now') WHERE id=?").bind(note, claim.id),
        env.DB.prepare("UPDATE claim_requests SET status='rejected', admin_note='Hồ sơ đã được gộp cho chủ kênh đã xác minh', reviewed_at=datetime('now') WHERE community_user_id=? AND id<>? AND status='pending'").bind(community.id, claim.id),
      ]);
      await notify(env, claim.user_id, 'claim_approved', 'Đã duyệt nhận hồ sơ cộng đồng: hồ sơ đã gộp vào tài khoản của bạn và được cấp badge xác thực.', 'dashboard');
      return json({ ok: true });
    }
    const refundDecide = path.match(/^\/api\/admin\/refunds\/(\d+)\/(approve|reject)$/);
    if (refundDecide && method === 'POST') {
      const rq = await env.DB.prepare('SELECT * FROM refund_requests WHERE id=?').bind(+refundDecide[1]).first();
      if (!rq) return err('Không tìm thấy yêu cầu hoàn credit', 404);
      if (rq.status !== 'pending') return err('Yêu cầu đã được xử lý');
      const note = String(body.admin_note || '').slice(0, 500);
      if (refundDecide[2] === 'approve') {
        await env.DB.batch([
          env.DB.prepare('UPDATE users SET credits=credits+? WHERE id=?').bind(UNLOCK_COST, rq.user_id),
          env.DB.prepare('DELETE FROM contact_unlocks WHERE user_id=? AND target_id=?').bind(rq.user_id, rq.target_id),
          env.DB.prepare("UPDATE refund_requests SET status='approved', admin_note=?, reviewed_at=datetime('now') WHERE id=?").bind(note, rq.id),
        ]);
        await notify(env, rq.user_id, 'refund_approved', 'Đã hoàn ' + UNLOCK_COST + ' credit test và đóng quyền xem liên hệ đó.', 'dashboard');
      } else {
        await env.DB.prepare("UPDATE refund_requests SET status='rejected', admin_note=?, reviewed_at=datetime('now') WHERE id=?").bind(note, rq.id).run();
        await notify(env, rq.user_id, 'refund_rejected', 'Yêu cầu hoàn credit chưa được duyệt. ' + note, 'dashboard');
      }
      return json({ ok: true });
    }
    const crDecide = path.match(/^\/api\/admin\/content-reports\/(\d+)\/(resolve|dismiss)$/);
    if (crDecide && method === 'POST') {
      const r = await env.DB.prepare('SELECT * FROM content_reports WHERE id=?').bind(+crDecide[1]).first();
      if (!r) return err('Không tìm thấy báo cáo', 404);
      if (r.status !== 'pending') return err('Báo cáo đã được xử lý');
      const note = String(body.admin_note || '').slice(0, 500);
      if (crDecide[2] === 'resolve' && body.hide_target) {
        if (r.target_type === 'user') await env.DB.prepare('UPDATE users SET hidden=1 WHERE id=?').bind(r.target_id).run();
        if (r.target_type === 'product') await env.DB.prepare("UPDATE products SET status='closed' WHERE id=?").bind(r.target_id).run();
        if (r.target_type === 'live_job') await env.DB.prepare("UPDATE live_jobs SET status='closed' WHERE id=?").bind(r.target_id).run();
      }
      await env.DB.prepare('UPDATE content_reports SET status=?, admin_note=?, reviewed_at=datetime(\'now\') WHERE id=?')
        .bind(crDecide[2] === 'resolve' ? 'resolved' : 'dismissed', note, r.id).run();
      await notify(env, r.reporter_id, 'report_reviewed', 'Báo cáo nội dung của bạn đã được quản trị viên xử lý.', 'dashboard');
      return json({ ok: true });
    }
    const frDecide = path.match(/^\/api\/admin\/feedback-reports\/(\d+)\/(resolve|dismiss)$/);
    if (frDecide && method === 'POST') {
      const r = await env.DB.prepare('SELECT * FROM reports WHERE id=?').bind(+frDecide[1]).first();
      if (!r) return err('Không tìm thấy báo cáo feedback', 404);
      if (r.status !== 'pending') return err('Báo cáo đã được xử lý');
      const note = String(body.admin_note || '').slice(0, 500);
      if (frDecide[2] === 'resolve') await env.DB.prepare('UPDATE feedbacks SET hidden=1 WHERE id=?').bind(r.feedback_id).run();
      await env.DB.prepare('UPDATE reports SET status=?, admin_note=?, reviewed_at=datetime(\'now\') WHERE id=?')
        .bind(frDecide[2] === 'resolve' ? 'resolved' : 'dismissed', note, r.id).run();
      await notify(env, r.reporter_id, 'report_reviewed', 'Báo cáo feedback của bạn đã được quản trị viên xử lý.', 'dashboard');
      return json({ ok: true });
    }
    const verifyMatch = path.match(/^\/api\/admin\/users\/(\d+)\/(verify|unverify|hide|unhide)$/);
    if (verifyMatch && method === 'POST') {
      const uid = +verifyMatch[1];
      const target = await env.DB.prepare('SELECT id FROM users WHERE id=?').bind(uid).first();
      if (!target) return err('Không tìm thấy người dùng', 404);
      if (verifyMatch[2] === 'verify') await env.DB.prepare('UPDATE users SET verified=1 WHERE id=?').bind(uid).run();
      if (verifyMatch[2] === 'unverify') await env.DB.prepare('UPDATE users SET verified=0 WHERE id=?').bind(uid).run();
      if (verifyMatch[2] === 'hide') await env.DB.prepare('UPDATE users SET hidden=1 WHERE id=?').bind(uid).run();
      if (verifyMatch[2] === 'unhide') await env.DB.prepare('UPDATE users SET hidden=0 WHERE id=?').bind(uid).run();
      return json({ ok: true });
    }
    const exportMatch = path.match(/^\/api\/admin\/export\/(koc|sellers|products|live-jobs|collaborations)\.csv$/);
    if (exportMatch && method === 'GET') {
      const kind = exportMatch[1];
      const stamp = new Date().toISOString().slice(0, 10);
      if (kind === 'koc' || kind === 'sellers') {
        const role = kind === 'koc' ? 'koc' : 'seller';
        const rows = (await env.DB.prepare(`SELECT u.id,u.name,u.niche,u.area,u.tiktok,u.followers,u.avg_views,u.gmv,
          u.accepts_live,u.verified,u.hidden,u.source_label,u.source_url,u.bio,u.created_at,
          (SELECT COUNT(*) FROM collaborations c WHERE c.seller_id=u.id OR c.koc_id=u.id) AS collaborations
          FROM users u WHERE u.role=? ORDER BY u.id`).bind(role).all()).results;
        return csvResponse('bookaff-' + kind + '-' + stamp + '.csv',
          ['ID','Tên','Ngành hàng','Khu vực','TikTok','Follower','View trung bình','GMV','Nhận live','Đã xác thực','Đang ẩn','Nguồn','Link nguồn','Link hồ sơ BookAff','Số hợp tác','Giới thiệu','Ngày tạo'],
          rows.map(u => [u.id,u.name,u.niche,u.area,u.tiktok,u.followers,u.avg_views,u.gmv,u.accepts_live?'Có':'Không/Chưa rõ',u.verified?'Có':'Không',u.hidden?'Có':'Không',u.source_label||'Đăng ký BookAff',u.source_url,url.origin+'/u/'+u.id,u.collaborations,u.bio,u.created_at]));
      }
      if (kind === 'products') {
        const rows = (await env.DB.prepare(`SELECT p.*, u.name AS seller_name FROM products p JOIN users u ON u.id=p.seller_id ORDER BY p.id`).all()).results;
        return csvResponse('bookaff-products-' + stamp + '.csv',
          ['ID','Tên sản phẩm','Nhà bán hàng','Mùa','Ngành hàng','Giá','% hoa hồng','% ads','Mẫu miễn phí','Spark Ads','Số KOC cần','Follower tối thiểu','Đã bán','Link TikTok Shop','Hạn đăng ký','Trạng thái','Link BookAff','Ngày tạo'],
          rows.map(x => [x.id,x.name,x.seller_name,SEASONS[x.season]||x.season,x.category,x.price,x.commission,x.ads_percent||0,x.free_sample?'Có':'Không',x.spark?'Có':'Không',x.koc_needed,x.min_followers,x.sold,x.tiktok_link,x.deadline,x.status,url.origin+'/p/'+x.id,x.created_at]));
      }
      if (kind === 'live-jobs') {
        const rows = (await env.DB.prepare(`SELECT j.*, u.name AS seller_name FROM live_jobs j JOIN users u ON u.id=j.seller_id ORDER BY j.id`).all()).results;
        return csvResponse('bookaff-live-jobs-' + stamp + '.csv',
          ['ID','Tiêu đề','Nhà bán hàng','Ngành','Sản phẩm live','Giờ live','Thời lượng (phút)','Địa điểm','Online','Cát-xê','% hoa hồng live','Follower tối thiểu','Yêu cầu','Trạng thái','Nguồn','Link nguồn','Link BookAff','Ngày tạo'],
          rows.map(x => [x.id,x.title,x.seller_name,x.category,x.product_name,x.live_at,x.duration_min,x.location,x.online?'Online':'Tại shop',x.fee,x.commission,x.min_followers,x.requirements,x.status,x.source_label||'Đăng ký BookAff',x.source_url,url.origin+'/j/'+x.id,x.created_at]));
      }
      const rows = (await env.DB.prepare(`SELECT c.*, s.name AS seller_name, k.name AS koc_name,
        COALESCE(p.name, 'Job Live: ' || j.title) AS item_name, j.live_at
        FROM collaborations c JOIN users s ON s.id=c.seller_id JOIN users k ON k.id=c.koc_id
        LEFT JOIN products p ON p.id=c.product_id LEFT JOIN live_jobs j ON j.id=c.live_job_id ORDER BY c.id`).all()).results;
      const stageLabel = Object.fromEntries(PIPELINE.map(x => [x.key, x.label]));
      return csvResponse('bookaff-collaborations-' + stamp + '.csv',
        ['ID','Sản phẩm/Job live','Nhà bán hàng','KOC','Tiến độ','Shop xác nhận xong','KOC xác nhận xong','Giờ live','Quyền dùng nội dung','Ngày tạo','Cập nhật'],
        rows.map(x => [x.id,x.item_name,x.seller_name,x.koc_name,stageLabel[x.pipeline_stage]||x.pipeline_stage,x.seller_done?'Có':'Chưa',x.koc_done?'Có':'Chưa',x.live_at||'',x.content_rights,x.created_at,x.updated_at]));
    }
    return err('Không tìm thấy API quản trị', 404);
  }
  return err('Không tìm thấy API', 404);
}

// ---------- Giao diện (chạy ở trình duyệt) ----------
function clientApp() {
  const $ = (s, el) => (el || document).querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = n => (+n || 0).toLocaleString('vi-VN');
  let me = null, seasons = {}, criteria = {}, unlockCost = 2, pipelineStages = [], tab = 'products', seasonFilter = '', categoryFilter = '', liveFilter = false, liveCategoryFilter = '';
  let productQ = '', productSort = 'newest', productCommMin = '', productFreeSample = false;
  let userQ = '', userSort = 'newest', userMinFollowers = '', userNiche = '';
  let liveQ = '', liveSort = 'upcoming', liveOnline = '', userAvailDate = '';
  let currentThread = null;
  async function api(path, opts) {
    const r = await fetch(path, { headers: { 'content-type': 'application/json' }, ...opts });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'Có lỗi xảy ra');
    return data;
  }
  const post = (path, body) => api(path, { method: 'POST', body: JSON.stringify(body || {}) });
  function stars(v) { return v == null ? 'Chưa có feedback' : '⭐ ' + v; }
  const safeHref = u => /^https?:\/\//i.test(String(u || '')) ? esc(u) : '#';
  const pkgKind = { video: '🎬 Video review', live: '🔴 Ca livestream', combo: '📦 Combo', khac: '✨ Khác' };
  const stageLabel = k => (pipelineStages.find(x => x.key === k) || {}).label || k || 'Đã chốt hợp tác';
  function liveCountdown(j) {
    if (!j.live_at_ms) return '';
    const diff = j.live_at_ms - Date.now();
    if (diff <= 0) return '🔴 Đang live / vừa bắt đầu';
    const h = Math.floor(diff / 3600000), m = Math.round((diff % 3600000) / 60000);
    if (h >= 24) return 'Còn ' + Math.floor(h / 24) + ' ngày ' + (h % 24) + ' giờ nữa';
    if (h >= 1) return '⏰ Còn ' + h + ' giờ ' + m + ' phút nữa';
    return '⏰ Còn ' + Math.max(m, 1) + ' phút nữa';
  }
  function favBtn(type, id, isFav) { return me ? `<button class="ghost btn-sm" onclick="toggleFav('${type}',${id})">${isFav ? '❤️ Đã lưu' : '🤍 Lưu'}</button>` : ''; }
  function shareBtn(path, title) {
    const t = esc(title || 'BookAff').replace(/'/g, "\\'");
    return `<button class="ghost" onclick="shareNative('${path}','${t}')">🔗 Chia sẻ</button>
      <button class="ghost btn-sm" onclick="shareFb('${path}','${t}')">Facebook</button>
      <button class="ghost btn-sm" onclick="shareZalo('${path}','${t}')">Zalo</button>
      <button class="ghost btn-sm" onclick="copyShare('${path}')">Copy link</button>`;
  }
  window.copyShare = async path => { const url = location.origin + path; try { await navigator.clipboard.writeText(url); alert('Đã copy link: ' + url); } catch (e) { prompt('Copy link chia sẻ:', url); } };
  window.shareText = (path, title) => (title || 'BookAff') + ' — xem trên BookAff, sàn kết nối Nhà bán hàng ↔ KOC TikTok: ' + location.origin + path;
  window.shareNative = async (path, title) => {
    const url = location.origin + path;
    if (navigator.share) { try { await navigator.share({ title: title || 'BookAff', text: shareText(path, title), url }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
    copyShare(path);
  };
  window.shareFb = (path, title) => { window.open('https://www.facebook.com/sharer/sharer.php?u=' + encodeURIComponent(location.origin + path) + '&quote=' + encodeURIComponent(shareText(path, title)), '_blank', 'noopener,width=640,height=560'); };
  window.shareZalo = (path, title) => { window.open('https://zalo.me/share?url=' + encodeURIComponent(location.origin + path) + '&text=' + encodeURIComponent(shareText(path, title)), '_blank', 'noopener,width=640,height=560'); };
  window.toggleFav = async (type, id) => { try { await post('/api/favorites', { target_type: type, target_id: id }); render(); } catch (e) { alert(e.message); } };
  window.reportContent = async (type, id) => { const reason = prompt('Lý do báo cáo nội dung này:'); if (reason != null) { try { await post('/api/report-content', { target_type: type, target_id: id, reason }); alert('Đã gửi báo cáo cho quản trị viên.'); } catch (e) { alert(e.message); } } };
  window.claimProfile = async id => { const proof = prompt('Minh chứng bạn là chủ kênh này (link kênh TikTok, cách xác minh...):'); if (proof) { try { const r = await post('/api/claim', { community_user_id: id, proof }); alert(r.note); } catch (e) { alert(e.message); } } };
  window.refundRequest = async id => { const reason = prompt('Lý do hoàn credit + minh chứng (liên hệ sai, không phản hồi...):'); if (reason) { try { const r = await post('/api/refund-request', { target_id: id, reason }); alert(r.note); } catch (e) { alert(e.message); } } };
  window.openThread = id => { currentThread = id; tab = 'messages'; render(); };
  const qvCache = {};
  const AV_COLORS = [['#ffe4ea','#c9184a'],['#dbeafe','#1d4ed8'],['#dcfce7','#15803d'],['#fef3c7','#b45309'],['#ede9fe','#6d28d9'],['#cffafe','#0e7490'],['#ffedd5','#c2410c'],['#fce7f3','#be185d']];
  function avatarHtml(url, name, niche, size) {
    if (url) return `<img src="${esc(url)}" alt="" loading="lazy" style="width:${size}px;height:${size}px;object-fit:cover;border-radius:50%;flex:none">`;
    const seed = String(niche || name || 'BookAff'); let h = 0; for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    const [bg, fg] = AV_COLORS[h % AV_COLORS.length];
    const initial = esc(String(name || 'B').trim().charAt(0).toUpperCase() || 'B');
    return `<div aria-hidden="true" style="width:${size}px;height:${size}px;border-radius:50%;flex:none;display:flex;align-items:center;justify-content:center;background:${bg};color:${fg};font-weight:800;font-size:${Math.round(size*0.42)}px">${initial}</div>`;
  }
  const unknown = v => (v === null || v === undefined || v === '' || v === 0) ? 'Chưa rõ' : fmt(v);
  function userCard(u) { qvCache['user' + u.id] = u;
    const roleLabel = u.role === 'seller' ? 'Nhà bán hàng' : 'KOC';
    return `<div class="card">
      ${u.cover_url ? `<img src="${esc(u.cover_url)}" alt="" loading="lazy" style="width:100%;height:110px;object-fit:cover;border-radius:8px;margin-bottom:10px">` : ''}
      ${avatarHtml(u.avatar_url, u.name, u.niche, 72)}
      <h3>${esc(u.name)} <span class="badge">${roleLabel}</span>${u.role === 'koc' ? (u.accepts_live ? ' <span class="badge" style="background:#dcfce7;color:#15803d">🔴 Nhận live</span>' : (u.source_label ? ' <span class="badge" style="background:#fef9c3;color:#854d0e">Chưa rõ nhận live</span>' : ' <span class="badge" style="background:#f3f4f6;color:#6b7280">Không nhận live</span>')) : ''}${u.source_label ? ' <span class="badge" style="background:#ffedd5;color:#9a3412">' + esc(u.source_label) + '</span>' : ''}</h3>
      ${u.source_label ? '<p class="muted">Hồ sơ cộng đồng, chưa đăng ký BookAff — thông tin chưa xác thực, không hiển thị liên hệ.</p>' : ''}
      ${u.source_url ? `<p><a href="${safeHref(u.source_url)}" target="_blank" rel="noopener">${u.source_label && u.source_label.includes('TikTok') ? 'Xem profile TikTok' : 'Xem bài gốc'}</a></p>` : ''}
      <p class="muted">Ngành: ${esc(u.niche || 'Chưa rõ')} · Khu vực: ${u.area ? '📍 ' + esc(u.area) : 'Chưa rõ'} · TikTok: ${u.tiktok ? esc(u.tiktok) : 'Chưa rõ'}${u.verified ? ' · <span class="badge" style="background:#dcfce7;color:#15803d">✓ Đã xác thực</span>' : ''}</p>
      ${(u.packages && u.packages.length) ? '<div style="background:#fff7ed;border:1px solid #fed7aa;border-radius:10px;padding:10px;margin:8px 0"><b>Gói dịch vụ</b>' + u.packages.map(pk => `<p>${pkgKind[pk.kind] || '✨'} <b>${esc(pk.title)}</b> — <b style="color:#fe2c55">${fmt(pk.price)}đ</b>${pk.delivery_days ? ' · ' + pk.delivery_days + ' ngày' : ''}${pk.description ? '<br><span class="muted">' + esc(pk.description) + '</span>' : ''}</p>`).join('') + '</div>' : ''}
      <p>Follower: <b>${unknown(u.followers)}</b> · View TB: <b>${unknown(u.avg_views)}</b> · GMV: <b>${u.gmv ? fmt(u.gmv) + 'đ' : 'Chưa rõ'}</b></p>
      ${u.role === 'koc' && u.performance && (u.performance.confirmed_videos || u.performance.library_videos) ? `<p>📈 Hiệu quả đã xác nhận: <b>${fmt(u.performance.confirmed_videos)} video</b> · <b>${fmt(u.performance.confirmed_orders)} đơn</b> · GMV <b>${fmt(u.performance.confirmed_gmv)}đ</b> · ${fmt(u.performance.confirmed_views)} views</p>` : ''}
      ${u.role === 'koc' && u.availability && u.availability.length ? `<p>🗓️ Lịch trống nhận live: ${u.availability.slice(0, 4).map(a => '<span class="badge" style="background:#dcfce7;color:#15803d">' + esc(a.date.split('-').reverse().join('/')) + ' · ' + esc(a.slot_label || a.slot) + '</span>').join(' ')}</p>` : ''}
      ${u.role === 'seller' ? `<p>Sản phẩm đang đăng: <b>${u.product_count || 0}</b></p>` : ''}
      <p>${stars(u.rating)} (${u.feedback_count || 0} feedback)${u.want_again_pct != null ? ' · ' + u.want_again_pct + '% muốn hợp tác lại' : ''}</p>
      <p class="muted">${esc(u.bio || '')}</p>
      ${u.source_label ? '<p class="muted">Chưa có liên hệ trên BookAff</p>' : (u.contact_unlocked && u.zalo ? `<p>Zalo: <b>${esc(u.zalo)}</b></p>` : (me && me.id !== u.id ? `<button class="btn-block" onclick="unlock(${u.id})">🔓 Mở liên hệ (${unlockCost} credit)</button>` : '<p class="muted">Liên hệ Zalo đang ẩn</p>'))}
      ${u.role === 'seller' ? `<button class="ghost" onclick="showSeller(${u.id})">Xem hồ sơ & sản phẩm của shop</button>` : ''}
      <button class="ghost" onclick="quickView('user',${u.id})">👁️ Xem nhanh</button>
      <button class="ghost" onclick="showFeedbacks(${u.id})">⭐ Xem feedback</button>
      ${u.role === 'koc' ? `<button class="ghost" onclick="showContents(${u.id})">🎬 Thư viện nội dung</button>` : ''}
      ${favBtn('user', u.id, u.is_favorite)} ${shareBtn('/u/' + u.id, u.name + ' — ' + roleLabel + ' trên BookAff')}
      ${me && u.connected && me.id !== u.id ? `<button class="btn-block" onclick="openThread(${u.id})">💬 Nhắn tin ngay</button>` : ''}
      ${me && me.role === 'seller' && u.role === 'koc' && !u.source_label ? `<button class="btn-block" onclick="showInvite(${u.id})">✉️ Mời hợp tác</button><div id="invite-${u.id}"></div>` : ''}
      ${me && u.source_label && u.role === 'koc' ? `<button class="ghost" onclick="claimProfile(${u.id})">Đây là kênh của tôi — nhận hồ sơ</button>` : ''}
      ${me && u.contact_unlocked && !u.source_label && me.id !== u.id ? `<button class="ghost btn-sm" onclick="refundRequest(${u.id})">Yêu cầu hoàn credit</button>` : ''}
      ${me && me.id !== u.id ? `<button class="ghost btn-sm" onclick="reportContent('user',${u.id})">Báo cáo</button>` : ''}
      <div id="fb-${u.id}"></div><div id="contents-${u.id}"></div>
    </div>`;
  }
  function productCard(p) { qvCache['product' + p.id] = p;
    return `<div class="card">
      ${p.image_url ? `<img src="${esc(p.image_url)}" alt="" loading="lazy" style="width:100%;height:180px;object-fit:cover;border-radius:8px">` : ''}
      <h3>${esc(p.name)} <span class="badge">${esc(p.season_label)}</span>${p.source_label ? ' <span class="badge" style="background:#ffedd5;color:#9a3412">' + esc(p.source_label) + '</span>' : ''}</h3>
      <p class="muted">Ngành: ${esc(p.category || 'Chưa rõ')}</p>
      ${p.source_label ? `<p class="muted">Cơ hội hợp tác từ cộng đồng — thông tin chưa xác thực${p.brand_name ? ', thương hiệu/shop: <b>' + esc(p.brand_name) + '</b>' : ', thương hiệu/shop: Chưa rõ'}.</p>` : ''}
      ${p.source_url ? `<p><a href="${safeHref(p.source_url)}" target="_blank" rel="noopener">Xem bài gốc</a> <span class="muted">— liên hệ nhà tuyển dụng qua bài đăng gốc</span></p>` : ''}
      <div style="display:flex;gap:10px;align-items:center;background:#f9fafb;border:1px solid #eef0f3;border-radius:10px;padding:10px;margin:8px 0">
        ${avatarHtml(p.seller_avatar_url, p.seller_name, p.seller_niche, 48)}
        <div style="flex:1"><div class="muted" style="font-size:12px">Nhà bán hàng</div>
        <b>${esc(p.seller_name)}</b> ${stars(p.seller_rating)} (${p.seller_feedback_count || 0} feedback)
        <div class="muted">${esc(p.seller_niche || '')}${p.seller_tiktok ? ' · ' + esc(p.seller_tiktok) : ''} · ${p.seller_product_count || 0} sản phẩm</div></div>
        <button class="ghost" onclick="showSeller(${p.seller_id})">Xem shop</button>
      </div>
      ${p.source_label ? (p.price ? `<p>Giá: <b>${fmt(p.price)}đ</b></p>` : '') : `<p>Giá: <b>${fmt(p.price)}đ</b> · Đã bán: <b>${fmt(p.sold)}</b></p>`}
      <p style="font-size:16px">Hoa hồng: <b style="color:#fe2c55">${p.commission ? p.commission + '%' : 'Chưa rõ'}</b> · Ads: <b style="color:#2563eb">${p.ads_percent ? p.ads_percent + '%' : 'Chưa rõ'}</b></p>
      <p>${p.free_sample ? '✅ Mẫu miễn phí' : (p.source_label ? 'Mẫu miễn phí: Chưa rõ' : 'Không gửi mẫu')} · ${p.spark ? '✅ Hỗ trợ Spark Ads' : (p.source_label ? 'Spark Ads: Chưa rõ' : 'Không Spark Ads')}${p.source_label ? '' : ' · Cần ' + p.koc_needed + ' KOC'} · Follower tối thiểu ${p.min_followers ? fmt(p.min_followers) : 'Chưa rõ'}</p>
      ${p.deadline ? `<p>Hạn đăng ký: ${esc(p.deadline)}</p>` : (p.source_label ? '<p>Hạn đăng ký: <b>Chưa rõ</b></p>' : '')}
      ${p.requirements ? `<p>Yêu cầu: ${esc(p.requirements)}</p>` : ''}
      ${p.key_message ? `<p>🎯 Thông điệp chính: ${esc(p.key_message)}</p>` : ''}
      ${p.dos_donts ? `<p>📌 Lưu ý nội dung: ${esc(p.dos_donts)}</p>` : ''}
      ${p.content_rights ? `<p>📄 Quyền dùng nội dung: ${esc(p.content_rights)}</p>` : ''}
      ${p.description ? `<p class="muted">${esc(p.description)}</p>` : ''}
      ${p.status === 'closed' ? '<p><span class="badge" style="background:#f3f4f6;color:#6b7280">Đã đóng đăng ký</span></p>' : ''}
      ${p.tiktok_link ? `<p><a href="${safeHref(p.tiktok_link)}" target="_blank" rel="noopener">Link TikTok Shop</a></p>` : ''}
      ${p.source_label ? '' : `<p class="muted">${p.application_count} KOC đã đăng ký</p>`}
      ${p.seller_zalo ? `<p>Zalo nhà bán hàng: <b>${esc(p.seller_zalo)}</b></p>` : ''}
      ${p.source_url ? '' : (me && me.role === 'koc' && p.status !== 'closed' ? (p.my_application ? `<p class="badge">Đã đăng ký: ${esc(p.my_application)}</p>` : `<button class="btn-block" onclick="showApplyForm('product',${p.id})">✅ Đăng ký review sản phẩm này</button><div id="apply-product-${p.id}"></div>`) : '')}
      <div class="actions"><button class="ghost" onclick="quickView('product',${p.id})">👁️ Xem nhanh</button>
      ${favBtn('product', p.id, p.is_favorite)}</div> ${shareBtn('/p/' + p.id, 'Tuyển KOC review: ' + p.name + ' (hoa hồng ' + p.commission + '%, ads ' + (p.ads_percent || 0) + '%)')}
      ${me ? `<button class="ghost btn-sm" onclick="reportContent('product',${p.id})">Báo cáo</button>` : ''}
    </div>`;
  }
  function liveJobCard(j) { qvCache['live_job' + j.id] = j;
    const when = j.live_at ? new Date(j.live_at).toLocaleString('vi-VN') : 'Chưa rõ';
    return `<div class="card">
      <h3>🔴 ${esc(j.title)} <span class="badge">${esc(j.category || 'Job Live')}</span>${j.source_label ? ' <span class="badge" style="background:#ffedd5;color:#9a3412">' + esc(j.source_label) + '</span>' : ''}</h3>
      ${j.source_url ? `<p><a href="${safeHref(j.source_url)}" target="_blank" rel="noopener">Xem bài gốc</a> <span class="muted">— liên hệ nhà tuyển dụng qua bài đăng gốc</span></p>` : ''}
      <div style="display:flex;gap:10px;align-items:center;background:#f9fafb;border:1px solid #eef0f3;border-radius:10px;padding:10px;margin:8px 0">
        ${avatarHtml(j.seller_avatar_url, j.seller_name, j.seller_niche, 48)}
        <div style="flex:1"><div class="muted" style="font-size:12px">Nhà bán hàng</div>
        <b>${esc(j.seller_name)}</b> ${stars(j.seller_rating)} (${j.seller_feedback_count || 0} feedback)
        <div class="muted">${esc(j.seller_niche || '')}</div></div>
        <button class="ghost" onclick="showSeller(${j.seller_id})">Xem shop</button>
      </div>
      ${j.product_name ? `<p>Sản phẩm live: <b>${esc(j.product_name)}</b></p>` : ''}
      <p>🕒 ${esc(when)}${j.duration_min ? ' · Thời lượng: <b>' + j.duration_min + ' phút</b>' : ' · Thời lượng: <b>Chưa rõ</b>'} · ${j.online ? '🌐 Live online' : '📍 ' + esc(j.location || 'Chưa rõ')}${j.online && j.location ? ' · ' + esc(j.location) : ''}</p>
      <p style="font-size:16px">Cát-xê: <b style="color:#fe2c55">${j.fee ? fmt(j.fee) + 'đ' : 'Chưa rõ'}</b> · Hoa hồng live: <b style="color:#2563eb">${j.commission ? j.commission + '%' : 'Chưa rõ'}</b></p>
      <p>Follower tối thiểu: <b>${unknown(j.min_followers)}</b></p>
      ${j.requirements ? `<p>Yêu cầu: ${esc(j.requirements)}</p>` : ''}
      ${j.description ? `<p class="muted">${esc(j.description)}</p>` : ''}
      <p class="muted">${j.application_count} KOC đã ứng tuyển</p>
      ${j.seller_zalo ? `<p>Zalo nhà bán hàng: <b>${esc(j.seller_zalo)}</b></p>` : ''}
      ${j.status === 'closed' ? '<p><span class="badge" style="background:#f3f4f6;color:#6b7280">Đã đóng ứng tuyển</span></p>' : ''}
      ${j.source_url ? '' : (me && me.role === 'koc' && j.status !== 'closed' ? (j.my_application ? `<p class="badge">Đã ứng tuyển: ${esc(j.my_application)}</p>` : `<button class="btn-block" onclick="showApplyForm('live',${j.id})">🔴 Ứng tuyển live ngay</button><div id="apply-live-${j.id}"></div>`) : '')}
      <div class="actions"><button class="ghost" onclick="quickView('live_job',${j.id})">👁️ Xem nhanh</button>
      ${favBtn('live_job', j.id, j.is_favorite)}</div> ${shareBtn('/j/' + j.id, 'Job live: ' + j.title)}
      ${me ? `<button class="ghost btn-sm" onclick="reportContent('live_job',${j.id})">Báo cáo</button>` : ''}
    </div>`;
  }
  window.showApplyForm = (kind, id) => {
    const el = document.getElementById('apply-' + kind + '-' + id);
    el.innerHTML = `<form class="form" onsubmit="return doApply(event,'${kind}',${id})">
      <label>Lời nhắn <input name="message" placeholder="Giới thiệu ngắn về kênh của bạn"></label>
      <label>Concept dự kiến <input name="concept" placeholder="Video unbox + test thật 45s / live 2h khung 20h..."></label>
      <label>Báo giá của bạn (đ, để 0 nếu chỉ nhận hoa hồng) <input name="quote_price" type="number" value="0"></label>
      <label>Link video mẫu <input name="sample_link" placeholder="https://www.tiktok.com/@..."></label>
      <button>🚀 Gửi ứng tuyển</button></form>`;
  };
  window.doApply = (ev, kind, id) => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target));
    const path = kind === 'product' ? '/api/products/' + id + '/apply' : '/api/live-jobs/' + id + '/apply';
    post(path, f).then(() => { alert('Đã gửi ứng tuyển!'); render(); }).catch(e => alert(e.message)); return false; };
  window.showInvite = async kocId => {
    const d = await api('/api/dashboard');
    const opts = [...(d.my_products || []).filter(p => p.status !== 'closed').map(p => `<option value="product:${p.id}">Sản phẩm: ${esc(p.name)}</option>`),
                  ...(d.my_live_jobs || []).filter(j => j.status !== 'closed').map(j => `<option value="live:${j.id}">Job live: ${esc(j.title)}</option>`)];
    document.getElementById('invite-' + kocId).innerHTML = opts.length
      ? `<form class="form" onsubmit="return doInvite(event,${kocId})"><label>Mời vào <select name="target">${opts.join('')}</select></label>
         <label>Lời nhắn <input name="message" placeholder="Shop muốn mời bạn hợp tác..."></label><button>✉️ Gửi lời mời hợp tác</button></form>`
      : '<p class="muted">Hãy đăng sản phẩm hoặc job live trước rồi mới mời KOC được.</p>';
  };
  window.doInvite = (ev, kocId) => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target));
    const [kind, id] = f.target.split(':');
    const body = { koc_id: kocId, message: f.message };
    if (kind === 'product') body.product_id = +id; else body.live_job_id = +id;
    post('/api/invites', body).then(() => { alert('Đã gửi lời mời!'); render(); }).catch(e => alert(e.message)); return false; };

  function quickActionsHtml(inDashboard) {
    const qa = (ico, title, sub, fn) => `<button class="qa-card" onclick="${fn}"><span class="qa-ico">${ico}</span><span>${title}<small>${sub}</small></span></button>`;
    let items = [];
    if (!me) items = [
      qa('🎬', 'Tìm KOC', 'Xem hồ sơ KOC bán hàng', "setTab('koc')"),
      qa('🔴', 'Xem job live', 'Việc livestream đang tuyển', "setTab('live')"),
      qa('🛍️', 'Cơ hội hợp tác', 'Sản phẩm đang tuyển KOC', "setTab('products')"),
      qa('🚀', 'Đăng ký miễn phí', 'Tặng 10 credit test', "showAuth('register')"),
    ];
    else if (me.role === 'seller') items = [
      qa('➕', 'Đăng sản phẩm', 'Tuyển KOC review', "goPost('product')"),
      qa('🔴', 'Đăng job live', 'Tuyển host livestream', "goPost('live')"),
      qa('🎬', 'Tìm KOC', 'Lọc theo ngành, follower', "setTab('koc')"),
      qa('💬', 'Tin nhắn', 'Trao đổi với đối tác', "setTab('messages')"),
    ];
    else items = [
      qa('🛍️', 'Tìm sản phẩm', 'Đăng ký review nhận hoa hồng', "setTab('products')"),
      qa('🔴', 'Ứng tuyển job live', 'Ca live đang tuyển host', "setTab('live')"),
      qa('🗓️', 'Lịch trống của tôi', 'Đánh dấu ngày nhận live', "setTab('dashboard')"),
      qa('💬', 'Tin nhắn', 'Trao đổi với nhà bán hàng', "setTab('messages')"),
    ];
    return inDashboard ? '<div class="quick-grid" style="margin-bottom:16px">' + items.join('') + '</div>' : items.join('');
  }
  window.goPost = kind => {
    if (!me) { showAuth('register', 'seller'); return; }
    if (kind === 'product') { tab = 'products'; render().then(() => { showProductForm(); const el = document.getElementById('product-form'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); }); }
    else { tab = 'live'; render().then(() => { showLiveForm(); const el = document.getElementById('live-form'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); }); }
  };
  window.toggleFab = () => { const m = document.getElementById('fab-menu'); if (m) m.classList.toggle('open'); };
  function updateChrome() {
    const hero = document.getElementById('hero-actions');
    if (hero) hero.innerHTML = !me
      ? `<button class="btn-xl btn-hero-koc" onclick="showAuth('register','koc')">🎬 Tôi là KOC — nhận việc review & live</button>
         <button class="btn-xl btn-hero-seller" onclick="showAuth('register','seller')">🛍️ Tôi là nhà bán hàng — tuyển KOC</button>`
      : (me.role === 'seller'
        ? `<button class="btn-xl btn-hero-koc" onclick="goPost('product')">➕ Đăng sản phẩm tuyển KOC</button>
           <button class="btn-xl btn-hero-seller" onclick="goPost('live')">🔴 Đăng job live</button>`
        : `<button class="btn-xl btn-hero-koc" onclick="setTab('products')">🛍️ Tìm sản phẩm để review</button>
           <button class="btn-xl btn-hero-seller" onclick="setTab('live')">🔴 Ứng tuyển job live</button>`);
    const qa = document.getElementById('quick-actions');
    if (qa) qa.innerHTML = quickActionsHtml(false);
    const fab = document.getElementById('fab');
    if (fab) fab.innerHTML = me && me.role === 'seller'
      ? `<div id="fab-menu"><button onclick="goPost('product')">➕ Đăng sản phẩm</button><button onclick="goPost('live')">🔴 Đăng job live</button></div>
         <button id="fab-main" onclick="toggleFab()">➕ Đăng tin nhanh</button>`
      : (me && me.role === 'koc' ? `<button id="fab-main" onclick="setTab('live')">🔴 Tìm job live</button>` : '');
  }
  window.quickProductChip = kind => {
    if (kind === 'comm10') { productCommMin = '10'; productSort = 'commission'; }
    else if (kind === 'free') productFreeSample = true;
    else if (kind === 'winter') seasonFilter = 'winter';
    else if (kind === 'summer') seasonFilter = 'summer';
    else { productQ = ''; productCommMin = ''; productFreeSample = false; seasonFilter = ''; categoryFilter = ''; productSort = 'newest'; }
    tab = 'products'; render();
  };
  window.quickKocChip = kind => {
    if (kind === 'live') liveFilter = true;
    else if (kind === 'f100k') { userMinFollowers = '100000'; userSort = 'followers'; }
    else if (kind === 'f1m') { userMinFollowers = '1000000'; userSort = 'followers'; }
    else if (kind === 'perf') userSort = 'performance';
    else { liveFilter = false; userQ = ''; userNiche = ''; userMinFollowers = ''; userAvailDate = ''; userSort = 'newest'; }
    tab = 'koc'; render();
  };
  window.quickLiveChip = kind => {
    if (kind === 'online') liveOnline = '1';
    else if (kind === 'shop') liveOnline = '0';
    else if (kind === 'fee') liveSort = 'fee';
    else { liveQ = ''; liveOnline = ''; liveCategoryFilter = ''; liveSort = 'upcoming'; }
    tab = 'live'; render();
  };
  window.closeQuickView = () => { const r = document.getElementById('modal-root'); if (r) r.innerHTML = ''; };
  window.quickView = (type, id) => {
    const x = qvCache[type + id]; if (!x) return;
    let title = '', body = '', cta = '';
    if (type === 'user') {
      title = esc(x.name);
      body = `<p><span class="badge">${x.role === 'koc' ? 'KOC' : 'Nhà bán hàng'}</span>${x.accepts_live ? ' <span class="badge">🔴 Nhận live</span>' : ''}${x.source_label ? ' <span class="badge">' + esc(x.source_label) + '</span>' : ''}</p>
        <p class="muted">${esc(x.niche || '')}${x.area ? ' · 📍 ' + esc(x.area) : ''}${x.tiktok ? ' · TikTok ' + esc(x.tiktok) : ''}</p>
        <p>Follower: <b>${fmt(x.followers)}</b> · View TB: <b>${fmt(x.avg_views)}</b> · GMV: <b>${fmt(x.gmv)}đ</b></p>
        <p>${stars(x.rating)} (${x.feedback_count || 0} feedback)</p>
        ${x.bio ? '<p>' + esc(x.bio) + '</p>' : ''}
        ${x.source_label ? '<p class="muted">Hồ sơ cộng đồng chưa đăng ký BookAff, không hiển thị liên hệ.</p>' : ''}`;
      cta = `<a href="/u/${x.id}" target="_blank" rel="noopener"><button class="btn-xl btn-block">Mở trang hồ sơ đầy đủ →</button></a>`;
    } else if (type === 'product') {
      title = esc(x.name);
      body = `<p><span class="badge">${esc(x.season_label || '')}</span> <span class="muted">${esc(x.category || '')}</span></p>
        <p style="font-size:18px">Hoa hồng: <b style="color:#fe2c55">${x.commission ? x.commission + '%' : 'Chưa rõ'}</b> · Ads: <b style="color:#2563eb">${x.ads_percent ? x.ads_percent + '%' : 'Chưa rõ'}</b></p>
        <p>Nhà bán hàng: <b>${esc(x.brand_name || x.seller_name || '')}</b>${x.free_sample ? ' · ✅ Mẫu miễn phí' : ''}${x.spark ? ' · ✅ Spark Ads' : ''}</p>
        ${x.requirements ? '<p>Yêu cầu: ' + esc(x.requirements) + '</p>' : ''}
        ${x.description ? '<p class="muted">' + esc(x.description) + '</p>' : ''}`;
      cta = x.source_url
        ? `<a href="${safeHref(x.source_url)}" target="_blank" rel="noopener"><button class="btn-xl btn-block">Xem bài gốc để liên hệ →</button></a>`
        : `<a href="/p/${x.id}" target="_blank" rel="noopener"><button class="btn-xl btn-block">Mở trang sản phẩm đầy đủ →</button></a>`;
    } else {
      title = '🔴 ' + esc(x.title);
      body = `<p><span class="badge">${esc(x.category || 'Job Live')}</span></p>
        <p>Nhà bán hàng: <b>${esc(x.seller_name || '')}</b>${x.location ? ' · 📍 ' + esc(x.location) : ''}${x.online ? ' · 🌐 Online' : ''}</p>
        ${x.fee || x.commission ? '<p style="font-size:18px">' + (x.fee ? 'Cát-xê: <b style="color:#fe2c55">' + fmt(x.fee) + 'đ</b>' : '') + (x.commission ? ' · Hoa hồng live: <b style="color:#2563eb">' + x.commission + '%</b>' : '') + '</p>' : ''}
        ${x.requirements ? '<p>Yêu cầu: ' + esc(x.requirements) + '</p>' : ''}
        ${x.description ? '<p class="muted">' + esc(x.description) + '</p>' : ''}`;
      cta = x.source_url
        ? `<a href="${safeHref(x.source_url)}" target="_blank" rel="noopener"><button class="btn-xl btn-block">Xem bài gốc để liên hệ →</button></a>`
        : `<a href="/j/${x.id}" target="_blank" rel="noopener"><button class="btn-xl btn-block">Mở trang job live đầy đủ →</button></a>`;
    }
    document.getElementById('modal-root').innerHTML =
      `<div class="modal-back" onclick="if(event.target===this)closeQuickView()"><div class="modal" role="dialog" aria-modal="true">
        <div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start"><h3>${title}</h3>
        <button class="ghost btn-sm" onclick="closeQuickView()" aria-label="Đóng">✕ Đóng</button></div>
        ${body}${cta}
        <button class="ghost btn-block" onclick="closeQuickView()">Quay lại danh sách</button>
      </div></div>`;
  };
  if (!window.__bookaffChrome) {
    window.__bookaffChrome = true;
    document.addEventListener('keydown', e => {
      const tag = (e.target && e.target.tagName) || '';
      if (e.key === 'Escape') closeQuickView();
      if ((e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(tag)) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) {
        e.preventDefault();
        const input = document.querySelector('#main form.filters input[name=q]') || document.querySelector('#main input');
        if (input) { input.focus(); input.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
      }
    });
    window.addEventListener('scroll', () => {
      const b = document.getElementById('back-top');
      if (b) b.classList.toggle('show', window.scrollY > 600);
    }, { passive: true });
  }
  async function render() {
    const head = $('#head-actions');
    head.innerHTML = me
      ? `<span>${esc(me.name)} (${me.role === 'seller' ? 'Nhà bán hàng' : 'KOC'}) · <b>${me.credits} credit</b></span>
         <button class="ghost btn-sm" onclick="topup()">🪙 Nạp credit test</button>
         <button class="ghost" onclick="showProfile()">👤 Hồ sơ của tôi</button>
         <button class="ghost btn-sm" onclick="logout()">Đăng xuất</button>`
      : `<button class="ghost" onclick="showAuth('login')">Đăng nhập</button> <button class="btn-xl" onclick="showAuth('register')">🚀 Đăng ký miễn phí</button>`;
    document.querySelectorAll('nav button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    updateChrome();
    const adminNav = document.getElementById('admin-nav');
    if (adminNav) adminNav.style.display = me && me.is_admin ? '' : 'none';
    const main = $('#main');
    try {
      if (tab === 'products') {
        const qs = new URLSearchParams(); if (seasonFilter) qs.set('season', seasonFilter); if (categoryFilter) qs.set('category', categoryFilter);
        if (productQ) qs.set('q', productQ); if (productSort) qs.set('sort', productSort);
        if (productCommMin) qs.set('commission_min', productCommMin); if (productFreeSample) qs.set('free_sample', '1');
        const data = await api('/api/products?' + qs);
        main.innerHTML = `<h2>Sản phẩm</h2>
          <div class="filters">
            <button class="${!seasonFilter ? 'active' : ''}" onclick="setSeason('')">Tất cả mùa</button>
            ${Object.entries(seasons).map(([k, v]) => `<button class="${seasonFilter === k ? 'active' : ''}" onclick="setSeason('${k}')">${v}</button>`).join('')}
            <select onchange="setCategory(this.value)"><option value="">Tất cả ngành</option>
            ${data.categories.map(c => `<option ${categoryFilter === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
          </div>
          <form class="filters" onsubmit="return setProductSearch(event)">
            <input name="q" placeholder="Tìm sản phẩm/ngành..." value="${esc(productQ)}">
            <input name="comm" type="number" min="0" max="100" placeholder="Hoa hồng từ %" value="${esc(productCommMin)}" style="width:130px">
            <label><input type="checkbox" name="free" ${productFreeSample ? 'checked' : ''}> Mẫu miễn phí</label>
            <select name="sort">
              <option value="newest" ${productSort === 'newest' ? 'selected' : ''}>Mới nhất</option>
              <option value="commission" ${productSort === 'commission' ? 'selected' : ''}>Hoa hồng cao</option>
              <option value="ads" ${productSort === 'ads' ? 'selected' : ''}>% Ads cao</option>
              <option value="sold" ${productSort === 'sold' ? 'selected' : ''}>Đã bán nhiều</option>
              <option value="price_asc" ${productSort === 'price_asc' ? 'selected' : ''}>Giá thấp → cao</option>
              <option value="price_desc" ${productSort === 'price_desc' ? 'selected' : ''}>Giá cao → thấp</option>
            </select><button>Tìm / Lọc</button>
          </form>
          <div class="chip-row">
            <button class="chip" onclick="quickProductChip('comm10')">💰 Hoa hồng từ 10%</button>
            <button class="chip" onclick="quickProductChip('free')">🎁 Có mẫu miễn phí</button>
            <button class="chip" onclick="quickProductChip('winter')">❄️ Mùa đông</button>
            <button class="chip" onclick="quickProductChip('summer')">☀️ Mùa hè</button>
            <button class="chip" onclick="quickProductChip('reset')">↺ Bỏ lọc nhanh</button>
          </div>
          ${me && me.role === 'seller' ? '<button class="btn-xl btn-block" onclick="showProductForm()">➕ Đăng sản phẩm tuyển KOC</button><div id="product-form"></div>' : ''}
          <div class="grid">${data.products.map(productCard).join('') || '<div class="card empty-state"><div class="empty-ico">🛍️</div><h3>Chưa có sản phẩm nào</h3><p class="muted">Nhà bán hàng hãy đăng sản phẩm đầu tiên kèm % hoa hồng và % ads để KOC đăng ký review.</p>' + (me ? '' : '<button onclick="showAuth(\'register\')">Đăng ký nhà bán hàng</button>') + '</div>'}</div>`;
      } else if (tab === 'live') {
        const qs = new URLSearchParams(); if (liveCategoryFilter) qs.set('category', liveCategoryFilter);
        if (liveQ) qs.set('q', liveQ); if (liveSort) qs.set('sort', liveSort); if (liveOnline !== '') qs.set('online', liveOnline);
        const data = await api('/api/live-jobs?' + qs);
        main.innerHTML = `<h2>🔴 Job Live</h2>
          <p class="muted">Nhà bán hàng đăng job livestream, KOC nhận live ứng tuyển. Duyệt xong hai bên hợp tác và feedback 2 chiều như sản phẩm.</p>
          <div class="filters"><select onchange="setLiveCategory(this.value)"><option value="">Tất cả ngành</option>
          ${data.categories.map(c => `<option ${liveCategoryFilter === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></div>
          <form class="filters" onsubmit="return setLiveSearch(event)">
            <input name="q" placeholder="Tìm job/ngành/địa điểm..." value="${esc(liveQ)}">
            <select name="online"><option value="">Online + tại shop</option>
              <option value="1" ${liveOnline === '1' ? 'selected' : ''}>Chỉ live online</option>
              <option value="0" ${liveOnline === '0' ? 'selected' : ''}>Chỉ live tại shop</option></select>
            <select name="sort"><option value="upcoming" ${liveSort === 'upcoming' ? 'selected' : ''}>Sắp diễn ra</option>
              <option value="fee" ${liveSort === 'fee' ? 'selected' : ''}>Cát-xê cao</option>
              <option value="commission" ${liveSort === 'commission' ? 'selected' : ''}>Hoa hồng cao</option>
              <option value="newest" ${liveSort === 'newest' ? 'selected' : ''}>Mới nhất</option></select>
            <button>Tìm / Lọc</button>
          </form>
          <div class="chip-row">
            <button class="chip" onclick="quickLiveChip('online')">🌐 Live online tại nhà</button>
            <button class="chip" onclick="quickLiveChip('shop')">📍 Live tại shop</button>
            <button class="chip" onclick="quickLiveChip('fee')">💸 Cát-xê cao nhất</button>
            <button class="chip" onclick="quickLiveChip('reset')">↺ Bỏ lọc nhanh</button>
          </div>
          ${me && me.role === 'seller' ? '<button class="btn-xl btn-block" onclick="showLiveForm()">🔴 Đăng job live tuyển host</button><div id="live-form"></div>' : ''}
          <div class="grid">${data.jobs.map(liveJobCard).join('') || '<div class="card empty-state"><div class="empty-ico">🔴</div><h3>Chưa có job live nào</h3><p class="muted">Nhà bán hàng hãy đăng job live đầu tiên để tuyển host.</p></div>'}</div>`;
      } else if (tab === 'koc' || tab === 'sellers') {
        const role = tab === 'koc' ? 'koc' : 'seller';
        const uqs = new URLSearchParams({ role });
        if (role === 'koc' && liveFilter) uqs.set('accepts_live', '1');
        if (userQ) uqs.set('q', userQ); if (userSort) uqs.set('sort', userSort);
        if (userMinFollowers) uqs.set('min_followers', userMinFollowers); if (userNiche) uqs.set('niche', userNiche);
        if (role === 'koc' && userAvailDate) uqs.set('available_date', userAvailDate);
        const data = await api('/api/users?' + uqs);
        main.innerHTML = `<h2>${role === 'koc' ? 'KOC' : 'Nhà bán hàng'} (${data.users.length})</h2>
          ${role === 'koc' ? `<div class="filters">
            <button class="${!liveFilter ? 'active' : ''}" onclick="setLiveFilter(false)">Tất cả KOC</button>
            <button class="${liveFilter ? 'active' : ''}" onclick="setLiveFilter(true)">🔴 Chỉ KOC nhận live</button></div>` : ''}
          <form class="filters" onsubmit="return setUserSearch(event)">
            <input name="q" placeholder="Tìm tên/TikTok/ngành..." value="${esc(userQ)}">
            <select name="niche"><option value="">Tất cả ngành</option>
              ${(data.niches || []).map(n => `<option ${userNiche === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
            <input name="minf" type="number" min="0" placeholder="Follower từ" value="${esc(userMinFollowers)}" style="width:130px">
            ${role === 'koc' ? `<label class="muted">Trống lịch ngày <input name="avail" type="date" value="${esc(userAvailDate)}"></label>` : ''}
            <select name="sort"><option value="newest" ${userSort === 'newest' ? 'selected' : ''}>Mới nhất</option>
              <option value="followers" ${userSort === 'followers' ? 'selected' : ''}>Follower cao</option>
              <option value="gmv" ${userSort === 'gmv' ? 'selected' : ''}>GMV cao</option>
              <option value="views" ${userSort === 'views' ? 'selected' : ''}>View cao</option>
              <option value="rating" ${userSort === 'rating' ? 'selected' : ''}>Đánh giá cao</option>
              <option value="performance" ${userSort === 'performance' ? 'selected' : ''}>Hiệu quả đã xác nhận</option></select>
            <button>Tìm / Lọc</button>
          </form>
          ${role === 'koc' ? `<div class="chip-row">
            <button class="chip" onclick="quickKocChip('live')">🔴 Nhận live</button>
            <button class="chip" onclick="quickKocChip('f100k')">👥 Follower từ 100K</button>
            <button class="chip" onclick="quickKocChip('f1m')">🌟 Follower từ 1 triệu</button>
            <button class="chip" onclick="quickKocChip('perf')">📈 Hiệu quả đã xác nhận</button>
            <button class="chip" onclick="quickKocChip('reset')">↺ Bỏ lọc nhanh</button>
          </div>` : ''}
          <div class="grid">${data.users.map(userCard).join('') || '<div class="card empty-state"><div class="empty-ico">🔍</div><h3>Chưa có hồ sơ phù hợp</h3><p class="muted">Thử bỏ bớt bộ lọc, hoặc đăng ký tài khoản để xuất hiện tại đây.</p>' + (me ? '' : '<button onclick="showAuth(\'register\')">Đăng ký ngay</button>') + '</div>'}</div>`;
      } else if (tab === 'dashboard') {
        if (!me) { main.innerHTML = '<p>Hãy đăng nhập để xem khu vực của bạn.</p>'; return; }
        const d = await api('/api/dashboard');
        let html = '<h2>Khu vực của tôi</h2>' + quickActionsHtml(true);
        if (!me.is_admin) html += `<div class="card"><h4>🛡️ Kích hoạt quản trị (chỉ chủ BookAff)</h4>
          <p class="muted">Nếu bạn là chủ BookAff, nhập mã kích hoạt admin dùng 1 lần để mở tab Quản trị (duyệt nhận hồ sơ, hoàn credit, báo cáo, badge xác thực).</p>
          <form class="filters" onsubmit="return activateAdmin(event)"><input name="code" placeholder="Mã kích hoạt admin" autocomplete="off"><button>Kích hoạt admin</button></form></div>`;
        else html += '<div class="card"><h4>🛡️ Bạn là quản trị viên</h4><button onclick="setTab(\'admin\')">Mở tab Quản trị</button></div>';
        if (d.stats) html += `<div class="grid">
          <div class="card"><h4>⭐ Đánh giá</h4><p style="font-size:22px"><b>${d.stats.rating ?? '—'}</b></p><p class="muted">${d.stats.feedback_count} feedback${d.stats.want_again_pct != null ? ' · ' + d.stats.want_again_pct + '% muốn hợp tác lại' : ''}</p></div>
          <div class="card"><h4>🤝 Hợp tác</h4><p style="font-size:22px"><b>${d.stats.collaborations}</b></p><p class="muted">tổng số hợp tác đã chốt</p></div>
          <div class="card"><h4>🪙 Credit test</h4><p style="font-size:22px"><b>${d.stats.credits}</b></p><p class="muted">mở liên hệ tốn ${unlockCost} credit</p></div>
          ${d.stats.performance ? `<div class="card"><h4>📈 Hiệu quả đã xác nhận</h4><p style="font-size:22px"><b>${fmt(d.stats.performance.confirmed_orders)} đơn</b></p><p class="muted">${fmt(d.stats.performance.confirmed_videos)} video · GMV ${fmt(d.stats.performance.confirmed_gmv)}đ · ${fmt(d.stats.performance.confirmed_views)} views</p></div>` : ''}
          <div class="card"><h4>🔔 Thông báo chưa đọc</h4><p style="font-size:22px"><b>${d.stats.unread_notifications}</b></p><button class="ghost" onclick="setTab('notifications')">Xem thông báo</button></div>
        </div><div id="suggestions"></div>`;

        if (d.onboarding) {
          const ob = d.onboarding;
          html += `<div class="card"><h3>🚀 Hoàn thiện hồ sơ: ${ob.percent}% (${ob.done}/${ob.total})</h3>
            <div style="background:#eef0f3;border-radius:999px;height:14px;overflow:hidden"><div style="background:#fe2c55;height:100%;width:${ob.percent}%"></div></div>
            ${ob.next_step ? '<p>👉 Bước tiếp theo: <b>' + esc(ob.next_step.label) + '</b> — ' + esc(ob.next_step.hint) + '</p>' : '<p>🎉 Hồ sơ đã hoàn thiện 100%!</p>'}
            <p>${ob.items.map(i => `<span class="badge" style="${i.done ? 'background:#dcfce7;color:#15803d' : 'background:#f3f4f6;color:#6b7280'}">${i.done ? '✓' : '○'} ${esc(i.label)}</span>`).join(' ')}</p>
            <button class="ghost" onclick="showProfile()">Sửa hồ sơ</button></div>`;
        }
        if (d.referral) {
          const rf = d.referral;
          const refUrl = location.origin + rf.link_path;
          html += `<div class="card"><h3>🎁 Giới thiệu bạn bè — thưởng credit test</h3>
            <p>Bạn bè đăng ký qua link của bạn thì <b>cả hai nhận ${rf.reward_each} credit test</b> (credit test, không phải tiền mặt).</p>
            <p>Mã giới thiệu: <b>${esc(rf.code)}</b> · Đã giới thiệu: <b>${rf.total}</b> người · Đã nhận: <b>${rf.credits_earned} credit test</b></p>
            <div class="filters"><input readonly value="${esc(refUrl)}" style="flex:1;min-width:220px">
            <button onclick="copyShare('${esc(rf.link_path)}')">Copy link giới thiệu</button>
            <button class="ghost" onclick="shareFb('${esc(rf.link_path)}','Tham gia BookAff cùng mình')">Chia sẻ Facebook</button>
            <button class="ghost" onclick="shareZalo('${esc(rf.link_path)}','Tham gia BookAff cùng mình')">Chia sẻ Zalo</button></div>
            ${rf.referees && rf.referees.length ? '<p class="muted">Đã tham gia: ' + rf.referees.map(x => esc(x.name) + ' (' + (x.role === 'koc' ? 'KOC' : 'Nhà bán hàng') + ')').join(', ') + '</p>' : ''}</div>`;
        }
        html += `<div class="card"><h3>🎯 Cảnh báo ${me.role === 'koc' ? 'việc phù hợp' : 'KOC phù hợp'}</h3>
          <p class="muted">${me.role === 'koc'
            ? 'Lưu ngành bạn muốn nhận việc: có sản phẩm mới khớp ngành/hoa hồng sẽ báo trong mục Thông báo. Bật "Nhận job live" để nhận thêm cảnh báo job live.'
            : 'Lưu tiêu chí KOC bạn cần: có KOC mới đăng ký/cập nhật hồ sơ khớp sẽ báo trong mục Thông báo.'}</p>
          <form class="filters" onsubmit="return doAlert(event)">
            <input name="niche" placeholder="Ngành hàng (để trống = mọi ngành)" value="${esc(me.niche || '')}">
            <input name="follower_threshold" type="number" min="0" placeholder="${me.role === 'koc' ? 'Yêu cầu follower tối đa' : 'KOC follower từ'}" style="width:190px">
            ${me.role === 'koc' ? '<input name="min_commission" type="number" min="0" max="100" step="0.1" placeholder="Hoa hồng từ %" style="width:150px">' : ''}
            <label><input type="checkbox" name="accepts_live" ${me.role === 'koc' && me.accepts_live ? 'checked' : ''}> ${me.role === 'koc' ? '🔴 Nhận job live' : '🔴 KOC phải nhận live'}</label>
            <button>Lưu cảnh báo</button></form>
          ${(d.alerts || []).map(a => `<p>${a.active ? '🟢' : '⚪'} Ngành: <b>${esc(a.niche || 'Mọi ngành')}</b>
            ${a.follower_threshold ? ' · Follower ' + (me.role === 'koc' ? 'yêu cầu ≤ ' : '≥ ') + fmt(a.follower_threshold) : ''}
            ${a.min_commission ? ' · Hoa hồng ≥ ' + a.min_commission + '%' : ''}${a.accepts_live ? ' · 🔴 Nhận live' : ''}
            <button class="ghost btn-sm" onclick="toggleAlert(${a.id})">${a.active ? 'Tắt' : 'Bật'}</button>
            <button class="ghost btn-sm" onclick="deleteAlert(${a.id})">Xóa</button></p>`).join('') || '<p class="muted">Chưa có cảnh báo nào.</p>'}
          </div>`;
        if (me.role === 'koc') {
          const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
          const maxD = new Date(Date.now() + 7 * 3600000 + 30 * 86400000).toISOString().slice(0, 10);
          html += `<div class="card"><h3>🗓️ Lịch trống nhận live (30 ngày tới)</h3>
            <p class="muted">Đánh dấu ngày/khung giờ bạn trống để shop lọc KOC theo ngày và mời live. Đánh dấu lịch sẽ tự bật "Nhận live".</p>
            <form class="filters" onsubmit="return doAvailability(event)">
              <input name="date" type="date" required min="${today}" max="${maxD}">
              <select name="slot">${Object.entries(d.avail_slots || {}).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select>
              <input name="note" placeholder="Ghi chú (live tại nhà, có đèn ring...)">
              <button>Đánh dấu trống</button></form>
            ${(d.availability || []).map(a => `<p>🟢 <b>${esc(a.date.split('-').reverse().join('/'))}</b> · ${esc(a.slot_label || a.slot)}${a.note ? ' · <span class="muted">' + esc(a.note) + '</span>' : ''}
              <button class="ghost btn-sm" onclick="deleteAvailability(${a.id})">Xóa</button></p>`).join('') || '<p class="muted">Chưa đánh dấu lịch trống nào.</p>'}
            </div>`;
        }
        if (d.invites && d.invites.length) html += '<h3>✉️ Lời mời hợp tác</h3>' + d.invites.map(i => `<div class="card">
          <b>${esc(me.role === 'koc' ? i.seller_name : i.koc_name)}</b> — ${i.product_name ? 'Sản phẩm: ' + esc(i.product_name) : 'Job live: ' + esc(i.job_title || '')}
          ${i.message ? '<br><span class="muted">' + esc(i.message) + '</span>' : ''} — trạng thái: <b>${esc(i.status)}</b>
          ${me.role === 'koc' && i.status === 'pending' ? `<br><button onclick="answerInvite(${i.id},'accept')">✅ Chấp nhận hợp tác</button> <button class="ghost" onclick="answerInvite(${i.id},'decline')">Từ chối</button>` : ''}</div>`).join('');
        html += '<h3>📅 Lịch live của tôi</h3>' + ((d.my_live_schedule && d.my_live_schedule.length)
          ? d.my_live_schedule.map(j => `<div class="card">🔴 <b>${esc(j.title)}</b> <span class="badge">${esc(liveCountdown(j))}</span>
            <br><span class="muted">🕒 ${esc(j.live_at_label || j.live_at || 'Chưa chốt giờ')}${j.duration_min ? ' · ' + j.duration_min + ' phút' : ''}${j.online ? ' · 🌐 Online' : (j.location ? ' · 📍 ' + esc(j.location) : '')}${j.partner_name ? ' · Đối tác: ' + esc(j.partner_name) : ''}</span>
            <br><span class="muted">BookAff sẽ nhắc bạn trong mục Thông báo trước giờ live 24 giờ và 2 giờ.</span>
            <br><button class="ghost" onclick="copyShare('/j/${j.id}')">🔗 Chia sẻ job</button></div>`).join('')
          : '<p class="muted">Chưa có lịch live nào đã chốt. Khi hợp tác job live được duyệt, lịch sẽ hiện tại đây và BookAff nhắc trước giờ live.</p>');
        if (d.favorites && d.favorites.length) html += '<h3>❤️ Đã lưu</h3>' + d.favorites.map(f => `<div class="card"><b>${esc(f.label)}</b> <span class="muted">${esc(f.sub || '')}</span>
          <button class="ghost btn-sm" onclick="toggleFav('${f.target_type}',${f.target_id})">Bỏ lưu</button></div>`).join('');
        if (d.claim_requests && d.claim_requests.length) html += '<h3>Nhận hồ sơ cộng đồng</h3>' + d.claim_requests.map(c => `<div class="card">${esc(c.community_name)} — trạng thái: <b>${esc(c.status)}</b></div>`).join('');
        if (d.refund_requests && d.refund_requests.length) html += '<h3>Yêu cầu hoàn credit</h3>' + d.refund_requests.map(r => `<div class="card">Liên hệ #${r.target_id} — trạng thái: <b>${esc(r.status)}</b></div>`).join('');
        if (me.role === 'seller') {
          html += '<h3>Sản phẩm của tôi & đăng ký của KOC</h3>' + (d.my_products.map(p => `<div class="card"><h4>${esc(p.name)} <span class="badge">${esc(p.season_label)}</span> ${p.status === 'closed' ? '<span class="badge">Đã đóng</span>' : ''}
            <button class="ghost btn-sm" onclick="toggleClose('products',${p.id},${p.status === 'closed' ? 'true' : 'false'})">${p.status === 'closed' ? 'Mở lại đăng ký' : 'Đóng đăng ký'}</button>
            <button class="ghost" onclick="showSuggestions(${p.id})">Gợi ý KOC phù hợp</button></h4><div id="sug-${p.id}"></div>
            ${p.applications.map(a => `<p>KOC <b>${esc(a.koc_name)}</b> (${esc(a.tiktok || '')}, ${fmt(a.followers)} follower, GMV ${fmt(a.gmv)}đ, ${stars(a.koc_rating)}) — ${esc(a.message || '')} — trạng thái: <b>${esc(a.status)}</b>
            ${a.concept ? '<br>Concept: ' + esc(a.concept) : ''}${a.quote_price ? '<br>Báo giá KOC: <b>' + fmt(a.quote_price) + 'đ</b>' : ''}${a.sample_link ? '<br><a href="' + safeHref(a.sample_link) + '" target="_blank" rel="noopener">Video mẫu</a>' : ''} ${a.status === 'pending' ? `<button onclick="decide(${a.id},'approve')">✅ Duyệt hợp tác</button> <button class="ghost" onclick="decide(${a.id},'reject')">Từ chối</button>` : ''}</p>`).join('') || '<p class="muted">Chưa có KOC đăng ký.</p>'}</div>`).join('') || '<p class="muted">Chưa đăng sản phẩm nào.</p>');
          html += '<h3>Job live của tôi & ứng tuyển của KOC</h3>' + (d.my_live_jobs.map(j => `<div class="card"><h4>🔴 ${esc(j.title)} ${j.status === 'closed' ? '<span class="badge">Đã đóng</span>' : ''}
            <button class="ghost btn-sm" onclick="toggleClose('live-jobs',${j.id},${j.status === 'closed' ? 'true' : 'false'})">${j.status === 'closed' ? 'Mở lại ứng tuyển' : 'Đóng ứng tuyển'}</button></h4>
            <p class="muted">${esc(j.live_at || '')} · Cát-xê ${fmt(j.fee)}đ · Hoa hồng live ${j.commission}%</p>
            ${j.applications.map(a => `<p>KOC <b>${esc(a.koc_name)}</b> (${esc(a.tiktok || '')}, ${fmt(a.followers)} follower, ${a.accepts_live ? '🔴 Nhận live' : 'Không nhận live'}, ${stars(a.koc_rating)}) — ${esc(a.message || '')} — trạng thái: <b>${esc(a.status)}</b>
            ${a.concept ? '<br>Concept: ' + esc(a.concept) : ''}${a.quote_price ? '<br>Báo giá KOC: <b>' + fmt(a.quote_price) + 'đ</b>' : ''}${a.sample_link ? '<br><a href="' + safeHref(a.sample_link) + '" target="_blank" rel="noopener">Video mẫu</a>' : ''} ${a.status === 'pending' ? `<button onclick="decideLive(${a.id},'approve')">✅ Duyệt live</button> <button class="ghost" onclick="decideLive(${a.id},'reject')">Từ chối</button>` : ''}</p>`).join('') || '<p class="muted">Chưa có KOC ứng tuyển.</p>'}</div>`).join('') || '<p class="muted">Chưa đăng job live nào.</p>');
        } else {
          html += '<h3>Đăng ký review của tôi</h3>' + (d.my_applications.map(a => `<div class="card"><b>${esc(a.product_name)}</b> (${esc(a.season_label)}) — ${esc(a.seller_name)} — trạng thái: <b>${esc(a.status)}</b></div>`).join('') || '<p class="muted">Chưa đăng ký sản phẩm nào.</p>');
          html += '<h3>Ứng tuyển job live của tôi</h3>' + (d.my_live_applications.map(a => `<div class="card">🔴 <b>${esc(a.job_title)}</b> — ${esc(a.seller_name)} — ${esc(a.live_at || '')} — trạng thái: <b>${esc(a.status)}</b></div>`).join('') || '<p class="muted">Chưa ứng tuyển job live nào.</p>');
        }
        html += '<h3>Hợp tác & feedback 2 chiều</h3>' + (d.collaborations.map(c => {
          const myDone = me.role === 'seller' ? c.seller_done : c.koc_done;
          const crit = criteria[me.role] || {};
          let fb = '';
          if (!c.both_done) fb = `<p class="muted">Chờ hai bên xác nhận hoàn thành (bạn: ${myDone ? 'đã xong' : 'chưa'}, đối tác: ${(me.role === 'seller' ? c.koc_done : c.seller_done) ? 'đã xong' : 'chưa'}).</p>` + (!myDone ? `<button class="btn-block" onclick="completeCollab(${c.id})">🏁 Xác nhận hoàn thành</button>` : '');
          else if (!c.my_feedback) fb = `<form onsubmit="return sendFeedback(event,${c.id})">
            ${Object.entries(crit).map(([k, label]) => `<label>${label} <select name="${k}">${[5,4,3,2,1].map(v => `<option value="${v}">${v} sao</option>`).join('')}</select></label>`).join('')}
            <label>Nhận xét <input name="comment" placeholder="Nhận xét của bạn"></label>
            <label><input type="checkbox" name="want_again" checked> Muốn hợp tác lại</label>
            <button>Gửi feedback kín</button><p class="muted">Feedback chỉ hiện công khai khi đủ cả hai bên gửi.</p></form>`;
          else if (!c.feedback_public) fb = '<p class="muted">Đã gửi feedback kín. Đang chờ phía kia gửi để hiện công khai.</p>';
          else fb = `<p><span class="badge">Đã hợp tác thật</span> Feedback của đối tác về bạn: ${esc(c.partner_feedback.comment || '')} (muốn hợp tác lại: ${c.partner_feedback.want_again ? 'Có' : 'Không'})</p>
            <button class="ghost btn-sm" onclick="reportFeedback(${c.partner_feedback.id})">Báo cáo feedback sai sự thật</button>`;
          const stageIdx = pipelineStages.findIndex(x => x.key === (c.pipeline_stage || 'agreed'));
          const timeline = '<div class="timeline">' + pipelineStages.map((x, i) =>
            `<span class="${i <= stageIdx ? 'done' : ''}">${i <= stageIdx ? '✓' : '○'} ${esc(x.label)}</span>`).join('<span class="arrow">→</span>') + '</div>';
          const myStages = me.role === 'seller' ? ['sample_sent','revision','completed'] : ['draft_submitted','published','completed'];
          const stageForm = `<form class="filters" onsubmit="return updateStage(event,${c.id})">
            <select name="stage">${myStages.map(k => `<option value="${k}">${esc(stageLabel(k))}</option>`).join('')}</select>
            <input name="note" placeholder="Ghi chú tiến độ (mã vận đơn, link draft...)">
            <input name="content_rights" placeholder="Quyền dùng nội dung (Spark Ads 30 ngày...)" value="${esc(c.content_rights || '')}">
            <button>Cập nhật tiến độ</button></form>
            ${c.events && c.events.length ? '<p class="muted">' + c.events.map(e => esc(e.created_at) + ' · ' + esc(e.actor_name) + ': ' + esc(stageLabel(e.stage)) + (e.note ? ' — ' + esc(e.note) : '')).join('<br>') + '</p>' : ''}`;
          const perfList = (c.performance_reports || []).map(pr => `<p>🎬 <a href="${safeHref(pr.video_url)}" target="_blank" rel="noopener">${esc(pr.title || pr.video_url)}</a>
            · ${fmt(pr.views)} views · ${fmt(pr.orders_count)} đơn · GMV ${fmt(pr.gmv)}đ — <b>${pr.status === 'confirmed' ? '✅ Đã xác nhận' : pr.status === 'rejected' ? 'Chưa xác nhận' : '⏳ Chờ shop xác nhận'}</b>
            ${pr.content_rights ? '<br><span class="muted">Quyền dùng nội dung: ' + esc(pr.content_rights) + '</span>' : ''}
            ${me.role === 'seller' && pr.status === 'pending' ? `<br><button onclick="decidePerformance(${pr.id},'confirm')">Xác nhận hiệu quả</button> <button class="ghost" onclick="decidePerformance(${pr.id},'reject')">Chưa xác nhận</button>` : ''}</p>`).join('');
          const perfForm = me.role === 'koc' ? `<form class="form" onsubmit="return submitPerformance(event,${c.id})">
            <b>Báo cáo hiệu quả tự khai</b>
            <label>Link video TikTok <input name="video_url" required placeholder="https://www.tiktok.com/@.../video/..."></label>
            <label>Tiêu đề video <input name="title"></label>
            <label>Views <input name="views" type="number" value="0"></label>
            <label>Số đơn <input name="orders_count" type="number" value="0"></label>
            <label>GMV (đ) <input name="gmv" type="number" value="0"></label>
            <label>Quyền dùng nội dung <input name="content_rights" placeholder="Shop được chạy Spark Ads 30 ngày..."></label>
            <label>Ghi chú <input name="note"></label>
            <button>Nộp báo cáo hiệu quả</button>
            <p class="muted">Số liệu tự khai, chỉ hiện trên hồ sơ sau khi nhà bán hàng xác nhận.</p></form>` : '';
          return `<div class="card"><h4>${esc(c.product_name)}</h4>
            <p>Đối tác: <b>${esc(c.partner.name)}</b>${c.partner.zalo ? ' · Zalo: <b>' + esc(c.partner.zalo) + '</b>' : ''}</p>
            <p><b>Tiến độ:</b> ${esc(stageLabel(c.pipeline_stage))}</p>${timeline}${stageForm}
            ${c.content_rights ? '<p>📄 Quyền dùng nội dung: ' + esc(c.content_rights) + '</p>' : ''}
            ${perfList ? '<h4>Báo cáo hiệu quả</h4>' + perfList : ''}${perfForm}${fb}</div>`;
        }).join('') || '<p class="muted">Chưa có hợp tác nào.</p>');
        main.innerHTML = html;
      } else if (tab === 'messages') {
        if (!me) { main.innerHTML = '<p>Hãy đăng nhập để nhắn tin. Hai bên nhắn được sau khi mở liên hệ hoặc chốt hợp tác.</p>'; return; }
        const d = await api('/api/messages');
        let html = '<h2>💬 Tin nhắn</h2>' + (d.threads.map(t => `<div class="card"><b>${esc(t.name)}</b> <span class="badge">${t.role === 'koc' ? 'KOC' : 'Nhà bán hàng'}</span>
          ${t.unread ? '<span class="badge">' + t.unread + ' tin mới</span>' : ''}<p class="muted">${esc(t.last)}</p>
          <button class="btn-block" onclick="openThread(${t.user_id})">💬 Mở hội thoại</button></div>`).join('') || '<p class="muted">Chưa có hội thoại nào. Mở liên hệ hoặc chốt hợp tác để nhắn tin.</p>');
        if (currentThread) {
          const th = await api('/api/messages/' + currentThread);
          html += `<h3>Hội thoại với ${esc(th.partner ? th.partner.name : '')}${th.partner && th.partner.zalo ? ' · Zalo: <b>' + esc(th.partner.zalo) + '</b>' : ''}</h3>
            <div class="card">${th.messages.map(m => `<p style="text-align:${m.from_user === me.id ? 'right' : 'left'}"><span style="display:inline-block;background:${m.from_user === me.id ? '#ffe4ea' : '#eef0f3'};border-radius:12px;padding:8px 12px">${esc(m.body)}</span><br><span class="muted" style="font-size:12px">${esc(m.created_at)}</span></p>`).join('') || '<p class="muted">Chưa có tin nhắn, hãy chào đối tác!</p>'}
            <form class="filters" onsubmit="return sendMessage(event,${currentThread})"><input name="body" required placeholder="Nhập tin nhắn..." style="flex:1"><button>➤ Gửi tin nhắn</button></form></div>`;
        }
        main.innerHTML = html;
      } else if (tab === 'notifications') {
        if (!me) { main.innerHTML = '<p>Hãy đăng nhập để xem thông báo.</p>'; return; }
        const d = await api('/api/notifications');
        main.innerHTML = '<h2>🔔 Thông báo</h2>' + (d.unread ? '<button onclick="markRead()">✓ Đánh dấu đã đọc tất cả</button>' : '') +
          (d.notifications.map(n => `<div class="card" style="${n.read_at ? '' : 'border-left:4px solid #fe2c55'}">${esc(n.text)}<br><span class="muted">${esc(n.created_at)}</span>
            <button class="ghost" onclick="setTab('${esc(n.tab || 'dashboard')}')">Xem</button></div>`).join('') || '<p class="muted">Chưa có thông báo.</p>');
      } else if (tab === 'admin') {
        if (!me || !me.is_admin) { main.innerHTML = '<p>Chỉ quản trị viên BookAff. Chủ web kích hoạt admin trong Khu vực của tôi bằng mã dùng 1 lần.</p>'; return; }
        const d = await api('/api/admin/overview');
        const st = d.stats;
        let html = '<h2>🛡️ Quản trị BookAff</h2><div class="grid">' +
          [['KOC', st.koc], ['Nhà bán hàng', st.sellers], ['Hồ sơ cộng đồng', st.community_users], ['Sản phẩm', st.products],
           ['Job live', st.live_jobs], ['Hợp tác', st.collaborations], ['Feedback', st.feedbacks], ['Báo cáo hiệu quả đã xác nhận', st.confirmed_reports],
           ['Claim chờ duyệt', st.pending_claims], ['Hoàn credit chờ duyệt', st.pending_refunds],
           ['Báo cáo nội dung chờ', st.pending_content_reports], ['Báo cáo feedback chờ', st.pending_feedback_reports]]
          .map(([k, v]) => `<div class="card"><h4>${k}</h4><p style="font-size:24px"><b>${fmt(v)}</b></p></div>`).join('') + '</div>';
        html += `<h3>📥 Xuất dữ liệu CSV (mở bằng Excel)</h3><div class="card">
          <p class="muted">File CSV không chứa email, Zalo hay mật khẩu của người dùng.</p>
          <div class="filters">
          <a href="/api/admin/export/koc.csv"><button>⬇ KOC</button></a>
          <a href="/api/admin/export/sellers.csv"><button>⬇ Nhà bán hàng</button></a>
          <a href="/api/admin/export/products.csv"><button>⬇ Sản phẩm</button></a>
          <a href="/api/admin/export/live-jobs.csv"><button>⬇ Job live</button></a>
          <a href="/api/admin/export/collaborations.csv"><button>⬇ Hợp tác</button></a>
          </div></div>`;
        html += '<h3>Nhận hồ sơ cộng đồng (claim)</h3>' + (d.claims.map(c => `<div class="card">
          <b>${esc(c.user_name)}</b> (${esc(c.user_email)}${c.user_tiktok ? ' · ' + esc(c.user_tiktok) : ''}) muốn nhận hồ sơ
          <b>${esc(c.community_name)}</b> (${esc(c.community_tiktok || '')}) <span class="badge">${esc(c.source_label || '')}</span>
          ${c.source_url ? '<a href="' + safeHref(c.source_url) + '" target="_blank" rel="noopener">Nguồn</a>' : ''}
          <p>Minh chứng: ${esc(c.proof || '')}</p><p class="muted">${esc(c.created_at)} · trạng thái: <b>${esc(c.status)}</b></p>
          ${c.status === 'pending' ? `<button onclick="adminDecide('claims',${c.id},'approve')">Duyệt + gộp hồ sơ</button>
          <button class="ghost" onclick="adminDecide('claims',${c.id},'reject')">Từ chối</button>` : ''}</div>`).join('') || '<p class="muted">Chưa có yêu cầu.</p>');
        html += '<h3>Hoàn credit</h3>' + (d.refunds.map(r => `<div class="card"><b>${esc(r.user_name)}</b> (${esc(r.user_email)}) yêu cầu hoàn credit mở liên hệ <b>${esc(r.target_name)}</b>
          <p>${esc(r.reason || '')}</p><p class="muted">${esc(r.created_at)} · <b>${esc(r.status)}</b></p>
          ${r.status === 'pending' ? `<button onclick="adminDecide('refunds',${r.id},'approve')">Duyệt hoàn credit</button>
          <button class="ghost" onclick="adminDecide('refunds',${r.id},'reject')">Từ chối</button>` : ''}</div>`).join('') || '<p class="muted">Chưa có yêu cầu.</p>');
        html += '<h3>Báo cáo nội dung</h3>' + (d.content_reports.map(r => `<div class="card"><b>${esc(r.reporter_name)}</b> báo cáo ${esc(r.target_type)} #${r.target_id}
          <p>${esc(r.reason || '')}</p><p class="muted">${esc(r.created_at)} · <b>${esc(r.status)}</b></p>
          ${r.status === 'pending' ? `<button onclick="adminDecide('content-reports',${r.id},'resolve',true)">Xử lý + ẩn/đóng mục</button>
          <button class="ghost" onclick="adminDecide('content-reports',${r.id},'resolve',false)">Đã xử lý (giữ mục)</button>
          <button class="ghost" onclick="adminDecide('content-reports',${r.id},'dismiss',false)">Bỏ qua</button>` : ''}</div>`).join('') || '<p class="muted">Chưa có báo cáo.</p>');
        html += '<h3>Báo cáo feedback</h3>' + (d.feedback_reports.map(r => `<div class="card"><b>${esc(r.reporter_name)}</b> báo cáo feedback #${r.feedback_id}
          <p>Lý do: ${esc(r.reason || '')}</p><p class="muted">Feedback: ${esc(r.feedback_comment || '')} · ${esc(r.created_at)} · <b>${esc(r.status)}</b></p>
          ${r.status === 'pending' ? `<button onclick="adminDecide('feedback-reports',${r.id},'resolve',false)">Ẩn feedback</button>
          <button class="ghost" onclick="adminDecide('feedback-reports',${r.id},'dismiss',false)">Bỏ qua</button>` : ''}</div>`).join('') || '<p class="muted">Chưa có báo cáo.</p>');
        html += '<h3>Người dùng gần đây — badge xác thực / ẩn hồ sơ</h3>' + d.users.map(u => `<div class="card">
          <b>${esc(u.name)}</b> <span class="badge">${u.role === 'koc' ? 'KOC' : 'Nhà bán hàng'}</span>
          ${u.verified ? '<span class="badge">✓ Đã xác thực</span>' : ''}${u.is_admin ? '<span class="badge">Admin</span>' : ''}${u.hidden ? '<span class="badge">Đang ẩn</span>' : ''}
          ${u.source_label ? '<span class="badge">' + esc(u.source_label) + '</span>' : ''}
          <p class="muted">#${u.id} · ${esc(u.email)} · ${esc(u.tiktok || '')} · ${esc(u.niche || '')} · ${fmt(u.followers)} follower · ${esc(u.created_at)}</p>
          ${u.verified ? `<button class="ghost btn-sm" onclick="adminUser(${u.id},'unverify')">Gỡ xác thực</button>` : `<button onclick="adminUser(${u.id},'verify')">Cấp badge xác thực</button>`}
          ${u.hidden ? `<button class="ghost btn-sm" onclick="adminUser(${u.id},'unhide')">Hiện lại</button>` : `<button class="ghost btn-sm" onclick="adminUser(${u.id},'hide')">Ẩn hồ sơ</button>`}
          </div>`).join('');
        main.innerHTML = html;
      } else if (tab === 'faq') {
        main.innerHTML = `<h2>Hỏi đáp & điều khoản</h2>
        <div class="card"><h3>BookAff hoạt động thế nào?</h3><p>Nhà bán hàng đăng sản phẩm (theo mùa, % hoa hồng, % ads) hoặc job live. KOC ứng tuyển kèm concept + báo giá, hoặc nhà bán hàng chủ động mời KOC. Duyệt/chấp nhận xong hai bên nhắn tin trong BookAff, tự thỏa thuận và thanh toán trực tiếp. Sau hợp tác, hai bên feedback kín — đủ hai bên mới hiện công khai.</p></div>
        <div class="card"><h3>Credit là gì?</h3><p>Mở liên hệ Zalo tốn ${unlockCost} credit. Credit hiện là <b>credit test</b> (tặng khi đăng ký, nạp test miễn phí), chưa nối cổng thanh toán thật và không có giá trị tiền mặt. Nếu liên hệ sai/không phản hồi, bạn gửi yêu cầu hoàn credit kèm minh chứng trong hồ sơ đối tác.</p></div>
        <div class="card"><h3>Hồ sơ cộng đồng chưa xác thực là gì?</h3><p>Một số hồ sơ KOC/job live được tổng hợp từ nguồn công khai (group Facebook, TikTok), ghi rõ nguồn và chưa đăng ký BookAff. BookAff không hiển thị liên hệ của họ; hãy liên hệ qua link nguồn. Nếu đó là kênh của bạn, bấm "Đây là kênh của tôi — nhận hồ sơ" để gửi minh chứng.</p></div>
        <div class="card"><h3>Điều khoản sử dụng</h3><p>Không đăng thông tin sai sự thật, không mạo danh người khác, không spam. BookAff là nền tảng kết nối, không giữ tiền job và không chịu trách nhiệm về thỏa thuận/thanh toán giữa hai bên. Nội dung vi phạm có thể bị báo cáo và gỡ.</p></div>
        <div class="card"><h3>Tiến độ hợp tác & báo cáo hiệu quả</h3><p>Sau khi chốt, hai bên cập nhật pipeline: đã gửi mẫu → KOC nộp draft → shop góp ý/sửa → đã đăng → hoàn thành. KOC nộp link video kèm views/đơn/GMV tự khai; số liệu chỉ hiện trên hồ sơ KOC sau khi nhà bán hàng xác nhận. Video đã xác nhận tự vào thư viện nội dung của KOC kèm quyền sử dụng đã ghi.</p></div>
        <div class="card"><h3>Cảnh báo việc/KOC phù hợp, lịch trống, giới thiệu bạn bè</h3><p>Trong Khu vực của tôi: KOC lưu cảnh báo ngành/hoa hồng/nhận live để nhận thông báo khi có sản phẩm/job live mới khớp; nhà bán hàng lưu tiêu chí để được báo khi có KOC mới khớp. KOC đánh dấu lịch trống nhận live trong 30 ngày tới, shop lọc KOC theo ngày trống ở mục KOC. Mỗi tài khoản có link giới thiệu riêng: bạn bè đăng ký qua link thì cả hai nhận 5 credit test.</p></div>
        <div class="card"><h3>Cài BookAff lên màn hình chính</h3><p>BookAff là web app (PWA): trên điện thoại, mở menu trình duyệt và chọn "Thêm vào màn hình chính" / "Cài đặt ứng dụng" để dùng như app.</p></div>
        <div class="card"><h3>Chống spam</h3><p>Đăng ký/đăng bài/nhắn tin có giới hạn tần suất theo tài khoản và IP; vượt giới hạn sẽ tạm khóa ít phút. Email/Zalo không hiển thị công khai.</p></div>
        <div class="card"><h3>Bảo mật</h3><p>Email và Zalo không hiển thị công khai. Zalo chỉ hiện cho người đã mở liên hệ hoặc đã chốt hợp tác. Mật khẩu được hash, phiên đăng nhập dùng cookie HttpOnly.</p></div>`;
      }
    } catch (e) { main.innerHTML = '<p class="error">' + esc(e.message) + '</p>'; }
  }
  window.setTab = t => { tab = t; render(); };
  window.setSeason = s => { seasonFilter = s; render(); };
  window.setCategory = c => { categoryFilter = c; render(); };
  window.setLiveFilter = v => { liveFilter = v; render(); };
  window.setLiveCategory = c => { liveCategoryFilter = c; render(); };
  window.setProductSearch = ev => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target));
    productQ = f.q || ''; productCommMin = f.comm || ''; productFreeSample = !!f.free; productSort = f.sort; render(); return false; };
  window.setLiveSearch = ev => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target));
    liveQ = f.q || ''; liveOnline = f.online; liveSort = f.sort; render(); return false; };
  window.setUserSearch = ev => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target));
    userQ = f.q || ''; userNiche = f.niche || ''; userMinFollowers = f.minf || ''; userSort = f.sort; userAvailDate = f.avail || ''; render(); return false; };
  window.doAlert = ev => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target)); f.accepts_live = !!f.accepts_live;
    post('/api/alerts', f).then(r => { alert(r.note); render(); }).catch(e => alert(e.message)); return false; };
  window.deleteAlert = async id => { await post('/api/alerts/' + id + '/delete'); render(); };
  window.toggleAlert = async id => { await post('/api/alerts/' + id + '/toggle'); render(); };
  window.doAvailability = ev => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target));
    post('/api/availability', f).then(r => { alert(r.note); render(); }).catch(e => alert(e.message)); return false; };
  window.deleteAvailability = async id => { await post('/api/availability/' + id + '/delete'); render(); };
  window.answerInvite = async (id, action) => { try { await post('/api/invites/' + id + '/' + action); alert(action === 'accept' ? 'Đã chấp nhận hợp tác! Vào mục Tin nhắn để trao đổi.' : 'Đã từ chối lời mời.'); render(); } catch (e) { alert(e.message); } };
  window.toggleClose = async (kind, id, isClosed) => { await post('/api/' + kind + '/' + id + '/' + (isClosed ? 'reopen' : 'close')); render(); };
  window.sendMessage = (ev, to) => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target));
    post('/api/messages', { to_user: to, body: f.body }).then(() => render()).catch(e => alert(e.message)); return false; };
  window.markRead = async () => { await post('/api/notifications/read'); render(); };
  window.showSuggestions = async productId => {
    const d = await api('/api/suggestions?product_id=' + productId);
    document.getElementById('sug-' + productId).innerHTML = '<p><b>KOC gợi ý</b> <span class="muted">(theo ngành: ' + esc(d.based_on) + ')</span></p><div class="grid">' +
      d.kocs.map(userCard).join('') + '</div>';
  };
  window.applyLive = async id => { try { await post('/api/live-jobs/' + id + '/apply', { message: 'Em nhận live ạ, em có kinh nghiệm livestream bán hàng.' }); alert('Đã ứng tuyển job live!'); render(); } catch (e) { alert(e.message); } };
  window.decideLive = async (id, action) => { await post('/api/live-applications/' + id + '/' + action); render(); };
  window.showSeller = async id => {
    const [usersData, productsData, jobsData] = await Promise.all([
      api('/api/users?role=seller'), api('/api/products?seller_id=' + id), api('/api/live-jobs')]);
    const seller = usersData.users.find(u => u.id === id);
    const jobs = jobsData.jobs.filter(j => j.seller_id === id);
    $('#main').innerHTML = `<button class="ghost" onclick="setTab('sellers')">← Tất cả nhà bán hàng</button>
      <h2>Hồ sơ nhà bán hàng</h2>
      ${seller ? userCard(seller) : '<p class="muted">Không tìm thấy shop.</p>'}
      <h3>Sản phẩm của shop (${productsData.products.length})</h3>
      <div class="grid">${productsData.products.map(productCard).join('') || '<p class="muted">Shop chưa đăng sản phẩm.</p>'}</div>
      <h3>Job live của shop (${jobs.length})</h3>
      <div class="grid">${jobs.map(liveJobCard).join('') || '<p class="muted">Shop chưa đăng job live.</p>'}</div>`;
    window.scrollTo(0, 0);
  };
  window.showLiveForm = () => {
    $('#live-form').innerHTML = `<form class="form" onsubmit="return doLiveJob(event)">
      <label>Tiêu đề job live <input name="title" required placeholder="Live bán hoodie mùa đông tối thứ 7"></label>
      <label>Ngành hàng <input name="category" placeholder="Thời trang nam..."></label>
      <label>Sản phẩm live <input name="product_name" placeholder="Hoodie nỉ bông..."></label>
      <label>Ngày giờ live <input name="live_at" type="datetime-local" required></label>
      <label>Thời lượng (phút) <input name="duration_min" type="number" value="120"></label>
      <label><input type="checkbox" name="online" checked> Live online (KOC live tại nhà)</label>
      <label>Địa điểm (nếu live tại shop) <input name="location" placeholder="Địa chỉ shop / studio"></label>
      <label>Cát-xê cố định (đ) <input name="fee" type="number" value="500000"></label>
      <label>% hoa hồng live <input name="commission" type="number" step="0.1" value="5"></label>
      <label>Follower tối thiểu <input name="min_followers" type="number" value="0"></label>
      <label>Yêu cầu <input name="requirements" placeholder="Có kinh nghiệm live, nói rõ ràng..."></label>
      <label>Mô tả <input name="description"></label>
      <button>🔴 Đăng job live tuyển host</button></form>`;
  };
  window.doLiveJob = ev => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target));
    f.online = !!f.online;
    post('/api/live-jobs', f).then(() => { alert('Đã đăng job live!'); render(); }).catch(e => alert(e.message)); return false; };
  window.unlock = async id => { try { const r = await post('/api/unlock', { target_id: id }); me.credits = r.credits; render(); } catch (e) { alert(e.message); } };
  window.topup = async () => { const r = await post('/api/credits/topup', { amount: 10 }); me.credits = r.credits; alert('Đã nạp 10 credit test (chưa thanh toán thật).'); render(); };
  window.logout = async () => { await post('/api/logout'); me = null; tab = 'products'; render(); };
  window.applyProduct = async id => { try { await post('/api/products/' + id + '/apply', { message: 'Em muốn đăng ký review sản phẩm này ạ.' }); alert('Đã đăng ký review!'); render(); } catch (e) { alert(e.message); } };
  window.decide = async (id, action) => { await post('/api/applications/' + id + '/' + action); render(); };
  window.completeCollab = async id => { await post('/api/collaborations/' + id + '/complete'); render(); };
  window.updateStage = (ev, id) => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target));
    post('/api/collaborations/' + id + '/stage', f).then(() => { alert('Đã cập nhật tiến độ, đối tác đã nhận thông báo.'); render(); }).catch(e => alert(e.message)); return false; };
  window.submitPerformance = (ev, id) => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target));
    post('/api/collaborations/' + id + '/performance', f).then(() => { alert('Đã nộp báo cáo hiệu quả, chờ nhà bán hàng xác nhận.'); render(); }).catch(e => alert(e.message)); return false; };
  window.decidePerformance = async (id, action) => { try { await post('/api/performance/' + id + '/' + action); render(); } catch (e) { alert(e.message); } };
  window.activateAdmin = ev => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target));
    post('/api/admin/activate', f).then(async r => { const d = await api('/api/me'); me = d.user; alert(r.note); tab = 'admin'; render(); }).catch(e => alert(e.message)); return false; };
  window.adminDecide = async (kind, id, action, hideTarget) => {
    const note = prompt('Ghi chú quản trị (không bắt buộc):') || '';
    try { await post('/api/admin/' + kind + '/' + id + '/' + action, { admin_note: note, hide_target: !!hideTarget }); alert('Đã xử lý.'); render(); }
    catch (e) { alert(e.message); } };
  window.adminUser = async (id, action) => { try { await post('/api/admin/users/' + id + '/' + action); render(); } catch (e) { alert(e.message); } };
  window.showContents = async id => {
    const d = await api('/api/users/' + id);
    const el = document.getElementById('contents-' + id); if (!el) return;
    el.innerHTML = '<p><b>🎬 Thư viện nội dung</b>' + (d.performance ? ' <span class="muted">(' + fmt(d.performance.confirmed_videos) + ' video hợp tác đã xác nhận · ' + fmt(d.performance.confirmed_orders) + ' đơn · GMV ' + fmt(d.performance.confirmed_gmv) + 'đ)</span>' : '') + '</p>' +
      ((d.contents || []).map(c => `<div class="fb"><a href="${safeHref(c.video_url)}" target="_blank" rel="noopener">${esc(c.title || c.video_url)}</a>
        <span class="badge">${esc(c.source || '')}</span>
        ${c.product_name ? '<br><span class="muted">Sản phẩm: ' + esc(c.product_name) + '</span>' : ''}
        ${c.views != null ? '<br><span class="muted">' + fmt(c.views) + ' views · ' + fmt(c.orders_count) + ' đơn · GMV ' + fmt(c.gmv) + 'đ</span>' : ''}
        ${c.rights_note ? '<br><span class="muted">Quyền dùng nội dung: ' + esc(c.rights_note) + '</span>' : ''}</div>`).join('') || '<p class="muted">Chưa có video trong thư viện.</p>');
  };
  window.reportFeedback = async id => { const reason = prompt('Lý do báo cáo feedback sai sự thật:'); if (reason != null) { await post('/api/feedbacks/' + id + '/report', { reason }); alert('Đã gửi báo cáo cho quản trị viên.'); } };
  window.sendFeedback = (ev, id) => {
    ev.preventDefault();
    const f = new FormData(ev.target); const ratings = {};
    for (const k of Object.keys(criteria[me.role] || {})) ratings[k] = +f.get(k);
    post('/api/collaborations/' + id + '/feedback', { ratings, comment: f.get('comment'), want_again: !!f.get('want_again') })
      .then(r => { alert(r.public_now ? 'Đủ feedback hai bên — đã hiện công khai trên hồ sơ!' : 'Đã gửi feedback kín, chờ phía kia.'); render(); })
      .catch(e => alert(e.message));
    return false;
  };
  window.showFeedbacks = async (id) => { const name = '';
    const d = await api('/api/feedbacks?user_id=' + id);
    const critAll = { ...(criteria.seller || {}), ...(criteria.koc || {}) };
    $('#fb-' + id).innerHTML = `<p><b>Feedback</b> — ${stars(d.stats.rating)} (${d.stats.feedback_count})${d.stats.want_again_pct != null ? ', ' + d.stats.want_again_pct + '% muốn hợp tác lại' : ''}</p>` +
      (d.feedbacks.map(f => `<div class="fb"><span class="badge">Đã hợp tác thật</span> <b>${esc(f.from_name)}</b> (${f.from_role === 'seller' ? 'Nhà bán hàng' : 'KOC'}) · sản phẩm ${esc(f.product_name)} · ⭐ ${f.avg}<br>
        ${Object.entries(f.ratings).map(([k, v]) => esc(critAll[k] || k) + ': ' + v + ' sao').join(' · ')}<br>${esc(f.comment || '')}
        ${me ? `<br><button class="ghost btn-sm" onclick="reportFeedback(${f.id})">Báo cáo sai sự thật</button>` : ''}</div>`).join('') || '<p class="muted">Chưa có feedback công khai.</p>');
  };
  window.showAuth = (mode, role) => {
    const refCode = new URLSearchParams(location.search).get('ref') || '';
    $('#main').innerHTML = mode === 'login'
      ? `<h2>Đăng nhập</h2><form class="form" onsubmit="return doLogin(event)">
           <label>Email <input name="email" type="email" required></label>
           <label>Mật khẩu <input name="password" type="password" required></label>
           <button>➜ Đăng nhập</button></form>`
      : `<h2>Đăng ký</h2><form class="form" onsubmit="return doRegister(event)">
           <label>Tôi là <select name="role"><option value="seller" ${role === 'seller' ? 'selected' : ''}>🛍️ Nhà bán hàng</option><option value="koc" ${role === 'koc' ? 'selected' : ''}>🎬 KOC</option></select></label>
           <label>Tên hiển thị <input name="name" required></label>
           <label>Email <input name="email" type="email" required></label>
           <label>Mật khẩu <input name="password" type="password" required minlength="6"></label>
           <label>Ngách / ngành hàng <input name="niche" placeholder="Thời trang, mỹ phẩm..."></label>
           <label>Khu vực <input name="area" placeholder="Hà Nội, TP.HCM, online toàn quốc..."></label>
           <label>TikTok <input name="tiktok" placeholder="@tenkenh"></label>
           <label>Follower <input name="followers" type="number" value="0"></label>
           <label>View trung bình <input name="avg_views" type="number" value="0"></label>
           <label>GMV 30 ngày (đ) <input name="gmv" type="number" value="0"></label>
           <label>Zalo (ẩn, chỉ hiện khi mở liên hệ/hợp tác) <input name="zalo"></label>
           <label>Giới thiệu <input name="bio"></label>
           <label><input type="checkbox" name="accepts_live"> 🔴 Tôi là KOC và có nhận livestream (nhận job live)</label>
           <label>Mã giới thiệu (nếu có — cả hai nhận thêm 5 credit test) <input name="ref" value="${esc(refCode)}" placeholder="Ví dụ BA1A2B3"></label>
           <button>🚀 Đăng ký ngay — tặng 10 credit test</button></form>`;
  };
  window.doLogin = ev => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target));
    post('/api/login', f).then(r => { me = r.user; tab = 'dashboard'; render(); }).catch(e => alert(e.message)); return false; };
  window.doRegister = ev => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target)); f.accepts_live = !!f.accepts_live;
    post('/api/register', f).then(r => { me = r.user; tab = 'dashboard'; if (r.referral_applied) alert('Đăng ký qua link giới thiệu thành công: bạn được thưởng thêm ' + r.referral_reward + ' credit test!'); render(); }).catch(e => alert(e.message)); return false; };
  window.showProfile = () => {
    $('#main').innerHTML = `<h2>Hồ sơ của tôi</h2><form class="form" onsubmit="return doProfile(event)">
      <label>Tên <input name="name" value="${esc(me.name)}"></label>
      <label>Ngách / ngành hàng <input name="niche" value="${esc(me.niche || '')}"></label>
      <label>Khu vực <input name="area" value="${esc(me.area || '')}"></label>
      <label>TikTok <input name="tiktok" value="${esc(me.tiktok || '')}"></label>
      <label>Follower <input name="followers" type="number" value="${me.followers || 0}"></label>
      <label>View trung bình <input name="avg_views" type="number" value="${me.avg_views || 0}"></label>
      <label>GMV 30 ngày (đ) <input name="gmv" type="number" value="${me.gmv || 0}"></label>
      <label>Zalo (ẩn) <input name="zalo" value="${esc(me.zalo || '')}"></label>
      <label>Giới thiệu <input name="bio" value="${esc(me.bio || '')}"></label>
      ${me.role === 'koc' ? `<label><input type="checkbox" name="accepts_live" ${me.accepts_live ? 'checked' : ''}> 🔴 Tôi có nhận livestream (nhận job live)</label>` : ''}
      <button>💾 Lưu hồ sơ</button></form>
      <div class="form"><label>Ảnh đại diện (JPG/PNG/WebP, tối đa 5MB)
      <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" onchange="uploadAvatar(this)"></label>
      <label>Ảnh bìa trang hồ sơ chia sẻ (JPG/PNG/WebP, tối đa 5MB)
      <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" onchange="uploadCover(this)"></label>
      <p class="muted">Trang hồ sơ công khai của bạn: <a href="/u/${me.id}" target="_blank">/u/${me.id}</a>
      <button class="ghost" onclick="copyShare('/u/${me.id}')">🔗 Copy link chia sẻ</button></p></div>
      ${me.role === 'koc' ? `<h3>Thư viện nội dung của tôi</h3><div id="my-contents">Đang tải...</div>
      <form class="form" onsubmit="return doContent(event)">
        <label>Link video TikTok <input name="video_url" required placeholder="https://www.tiktok.com/@.../video/..."></label>
        <label>Tiêu đề <input name="title"></label>
        <label>Sản phẩm/thương hiệu <input name="product_name"></label>
        <label>Quyền dùng nội dung <input name="rights_note" placeholder="Shop được chạy Spark Ads 30 ngày..."></label>
        <button>Thêm video vào thư viện</button></form>` : ''}
      ${me.role === 'koc' ? `<h3>Gói dịch vụ của tôi</h3><div id="my-packages">Đang tải...</div>
      <form class="form" onsubmit="return doPackage(event)">
        <label>Tên gói <input name="title" required placeholder="1 video review gắn giỏ hàng"></label>
        <label>Loại <select name="kind"><option value="video">🎬 Video review</option><option value="live">🔴 Ca livestream</option><option value="combo">📦 Combo</option><option value="khac">✨ Khác</option></select></label>
        <label>Giá (đ) <input name="price" type="number" value="300000"></label>
        <label>Thời gian giao (ngày) <input name="delivery_days" type="number" value="3"></label>
        <label>Mô tả gói <input name="description" placeholder="Video 45s, gắn giỏ, sửa 1 lần..."></label>
        <button>Thêm gói dịch vụ</button></form>` : ''}`;
    if (me.role === 'koc') { loadMyPackages(); loadMyContents(); }
  };
  window.loadMyPackages = async () => {
    const d = await api('/api/users/' + me.id);
    const el = document.getElementById('my-packages'); if (!el) return;
    el.innerHTML = (d.user.packages || []).map(pk => `<div class="card">${pkgKind[pk.kind] || ''} <b>${esc(pk.title)}</b> — ${fmt(pk.price)}đ
      <button class="ghost btn-sm" onclick="deletePackage(${pk.id})">Xóa gói</button></div>`).join('') || '<p class="muted">Chưa có gói nào. Thêm gói giá rõ ràng giúp shop quyết định nhanh hơn.</p>';
  };
  window.loadMyContents = async () => {
    const d = await api('/api/users/' + me.id);
    const el = document.getElementById('my-contents'); if (!el) return;
    el.innerHTML = (d.contents || []).map(c => `<div class="card"><a href="${safeHref(c.video_url)}" target="_blank" rel="noopener">${esc(c.title || c.video_url)}</a>
      <span class="badge">${esc(c.source || '')}</span>${c.product_name ? '<br><span class="muted">' + esc(c.product_name) + '</span>' : ''}
      ${String(c.id).startsWith('manual-') ? `<button class="ghost btn-sm" onclick="deleteContent(${String(c.id).slice(7)})">Xóa video</button>` : ''}</div>`).join('')
      || '<p class="muted">Chưa có video. Thêm video đã đăng để shop xem thư viện nội dung của bạn.</p>';
  };
  window.doContent = ev => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target));
    post('/api/contents', f).then(() => { alert('Đã thêm video vào thư viện!'); showProfile(); }).catch(e => alert(e.message)); return false; };
  window.deleteContent = async id => { await post('/api/contents/' + id + '/delete'); showProfile(); };
  window.doPackage = ev => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target));
    post('/api/packages', f).then(() => { alert('Đã thêm gói dịch vụ!'); showProfile(); }).catch(e => alert(e.message)); return false; };
  window.deletePackage = async id => { await post('/api/packages/' + id + '/delete'); showProfile(); };
  window.uploadCover = async input => { const file = input.files[0]; if (!file) return;
    const up = await fetch('/api/upload?kind=cover', { method: 'POST', headers: { 'content-type': file.type }, body: file });
    const d = await up.json().catch(() => ({}));
    alert(up.ok ? 'Đã cập nhật ảnh bìa! Xem tại trang hồ sơ chia sẻ của bạn.' : 'Upload lỗi: ' + (d.error || up.status)); if (up.ok) render(); };
  window.uploadAvatar = async input => { const file = input.files[0]; if (!file) return;
    const up = await fetch('/api/upload?kind=avatar', { method: 'POST', headers: { 'content-type': file.type }, body: file });
    const d = await up.json().catch(() => ({}));
    alert(up.ok ? 'Đã cập nhật ảnh đại diện!' : 'Upload lỗi: ' + (d.error || up.status)); if (up.ok) render(); };
  window.doProfile = ev => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target)); f.accepts_live = !!f.accepts_live;
    api('/api/profile', { method: 'PUT', body: JSON.stringify(f) }).then(r => { me = r.user; alert('Đã lưu hồ sơ.'); render(); }).catch(e => alert(e.message)); return false; };
  window.showProductForm = () => {
    $('#product-form').innerHTML = `<form class="form" onsubmit="return doProduct(event)">
      <label>Tên sản phẩm <input name="name" required></label>
      <label>Mùa bán <select name="season">${Object.entries(seasons).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
      <label>Ngành hàng <input name="category" placeholder="Thời trang nam..."></label>
      <label>Giá (đ) <input name="price" type="number" value="0"></label>
      <label>% hoa hồng <input name="commission" type="number" step="0.1" value="10"></label>
      <label>% ads (hỗ trợ quảng cáo cho KOC) <input name="ads_percent" type="number" step="0.1" value="5"></label>
      <label><input type="checkbox" name="free_sample"> Gửi mẫu miễn phí</label>
      <label><input type="checkbox" name="spark"> Hỗ trợ Spark Ads</label>
      <label>Số KOC cần <input name="koc_needed" type="number" value="5"></label>
      <label>Follower tối thiểu <input name="min_followers" type="number" value="0"></label>
      <label>Lượt đã bán <input name="sold" type="number" value="0"></label>
      <label>Link TikTok Shop <input name="tiktok_link"></label>
      <label>Hạn đăng ký <input name="deadline" type="date"></label>
      <label>Yêu cầu <input name="requirements" placeholder="Video 30-45s, gắn giỏ hàng..."></label>
      <label>Thông điệp chính (key message) <input name="key_message" placeholder="Nhấn mạnh chất vải dày, không xù..."></label>
      <label>Lưu ý nội dung (nên / không nên) <input name="dos_donts" placeholder="Không so sánh trực tiếp đối thủ, không cam kết chữa bệnh..."></label>
      <label>Quyền dùng nội dung <input name="content_rights" placeholder="Shop được chạy Spark Ads 30 ngày..."></label>
      <label>Mô tả <input name="description"></label>
      <label>Ảnh sản phẩm (JPG/PNG/WebP, tối đa 5MB) <input name="image" type="file" accept="image/jpeg,image/png,image/webp,image/gif"></label>
      <button>🚀 Đăng sản phẩm tuyển KOC</button></form>`;
  };
  window.doProduct = ev => { ev.preventDefault(); const fd = new FormData(ev.target); const f = Object.fromEntries(fd);
    const file = fd.get('image'); delete f.image;
    f.free_sample = !!f.free_sample; f.spark = !!f.spark;
    post('/api/products', f).then(async r => {
      if (file && file.size) {
        const up = await fetch('/api/upload?kind=product&product_id=' + r.id, { method: 'POST', headers: { 'content-type': file.type }, body: file });
        const d = await up.json().catch(() => ({}));
        if (!up.ok) alert('Đã đăng sản phẩm nhưng upload ảnh lỗi: ' + (d.error || up.status));
      }
      alert('Đã đăng sản phẩm!'); render();
    }).catch(e => alert(e.message)); return false; };
  (async () => {
    const d = await api('/api/me');
    me = d.user; seasons = d.seasons; criteria = d.criteria; unlockCost = d.unlock_cost; pipelineStages = d.pipeline || [];
    const qTab = new URLSearchParams(location.search).get('tab');
    if (['products','koc','sellers','live','dashboard','messages','notifications','faq','admin'].includes(qTab)) tab = qTab;
    render();
    api('/api/stats').then(r => { const el = document.getElementById('site-stats'); if (el && r.stats) el.innerHTML = [['KOC', r.stats.koc], ['KOC nhận live', r.stats.koc_live], ['Job live đang mở', r.stats.live_jobs], ['Cơ hội / sản phẩm', r.stats.products], ['Hợp tác đã chốt', r.stats.collaborations]].map(([k, v]) => '<div class="stat-chip"><b>' + fmt(v) + '</b><span>' + k + '</span></div>').join(''); }).catch(() => {});
    Promise.all([api('/api/users?role=koc&sort=performance'), api('/api/live-jobs?sort=newest')]).then(([k, j]) => {
      const el = document.getElementById('home-latest'); if (!el) return;
      const kocs = (k.users || []).slice(0, 4), jobs = (j.jobs || []).slice(0, 4);
      el.innerHTML = '<div class="grid">' +
        '<div><h3>KOC nổi bật</h3>' + (kocs.map(u => `<p><b>${esc(u.name)}</b> <span class="muted">${esc(u.niche || '')} · ${fmt(u.followers)} follower${u.accepts_live ? ' · 🔴 Nhận live' : ''}</span></p>`).join('') || '<p class="muted">Chưa có KOC.</p>') + '<button class="ghost" onclick="setTab(\'koc\')">Xem tất cả KOC →</button></div>' +
        '<div><h3>Job live mới nhất</h3>' + (jobs.map(x => `<p>🔴 <b>${esc(x.title)}</b> <span class="muted">${esc(x.category || '')}${x.location ? ' · ' + esc(x.location) : ''}</span></p>`).join('') || '<p class="muted">Chưa có job live.</p>') + '<button class="ghost" onclick="setTab(\'live\')">Xem tất cả job live →</button></div></div>';
    }).catch(() => {});
  })();
}


// ---------- Trang chia sẻ công khai /u/:id /p/:id /j/:id (SEO + OG) ----------
function sharePage(title, desc, bodyHtml, canonical, opts = {}) {
  const t = escHtml(title), d = escHtml(desc);
  const img = opts.image ? escHtml(opts.image) : '';
  return new Response(`<!doctype html><html lang="vi"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="#16181d">
<title>${t} | BookAff</title><meta name="description" content="${d}">
<link rel="canonical" href="${escHtml(canonical)}">
<meta property="og:title" content="${t} | BookAff"><meta property="og:description" content="${d}">
<meta property="og:type" content="${escHtml(opts.type || 'website')}"><meta property="og:url" content="${escHtml(canonical)}">
<meta property="og:site_name" content="BookAff"><meta property="og:locale" content="vi_VN">
${img ? `<meta property="og:image" content="${img}"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${img}">` : '<meta name="twitter:card" content="summary">'}
<meta name="twitter:title" content="${t} | BookAff"><meta name="twitter:description" content="${d}">
${opts.jsonLd ? `<script type="application/ld+json">${JSON.stringify(opts.jsonLd).replace(/</g, '\\u003c')}</script>` : ''}
<style>
*{box-sizing:border-box}body{font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;margin:0;background:#f6f7f9;color:#16181d}
main{max-width:820px;margin:0 auto;padding:18px 14px 40px}
.topbar{display:flex;justify-content:space-between;align-items:center;margin-bottom:12px}
.logo{font-size:22px;font-weight:800;color:#16181d;text-decoration:none}.logo span{color:#fe2c55}
.card{background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 2px 10px rgba(0,0,0,.07)}
.cover{height:170px;background:linear-gradient(120deg,#16181d,#fe2c55 70%,#ff7a59);background-size:cover;background-position:center}
.body{padding:0 22px 24px}
.avatar{width:104px;height:104px;border-radius:50%;object-fit:cover;border:4px solid #fff;margin-top:-52px;background:#ffe4ea;display:flex;align-items:center;justify-content:center;font-size:42px;font-weight:800;color:#c9184a}
h1{margin:10px 0 6px;font-size:28px;line-height:1.2}h2{margin:26px 0 10px;font-size:19px}
.badge{display:inline-block;background:#ffe4ea;color:#c9184a;border-radius:999px;padding:2px 10px;font-size:12px;font-weight:600;margin:2px 2px 2px 0}
.badge.green{background:#dcfce7;color:#15803d}.badge.amber{background:#ffedd5;color:#9a3412}.badge.gray{background:#f3f4f6;color:#4b5563}
.muted{color:#6b7280}.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin:16px 0}
.stat{background:#f9fafb;border:1px solid #eef0f3;border-radius:12px;padding:12px;text-align:center}
.stat b{display:block;font-size:20px}.stat span{font-size:12px;color:#6b7280}
.pkg{border:1px solid #fed7aa;background:#fff7ed;border-radius:12px;padding:12px;margin:8px 0}
.item{border-top:1px solid #eef0f3;padding:10px 0}.price{color:#fe2c55;font-weight:800}
.cta{display:flex;gap:10px;flex-wrap:wrap;margin-top:20px}
a.btn{display:inline-flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#fe2c55,#e11d48);color:#fff;padding:16px 28px;min-height:58px;border-radius:15px;text-decoration:none;font-weight:800;font-size:17px;box-shadow:0 6px 18px rgba(254,44,85,.32)}
a.btn.ghost{background:#fff;color:#16181d;border:1.5px solid #d1d5db;min-height:48px;padding:12px 20px;font-size:15px;font-weight:600;box-shadow:none}
a{color:#fe2c55;word-break:break-word}
@media(max-width:640px){.cover{height:120px}h1{font-size:23px}.body{padding:0 16px 20px}.cta a.btn{flex:1;text-align:center}}
</style></head><body><main>
<div class="topbar"><a class="logo" href="/">Book<span>Aff</span></a><a href="/">← Về trang chủ</a></div>
<div class="card">${bodyHtml}</div>
<p class="muted" style="text-align:center;margin-top:16px">BookAff — sàn kết nối Nhà bán hàng ↔ KOC TikTok Affiliate · feedback kín 2 chiều</p>
</main></body></html>`,
    { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300' } });
}
function tiktokUrl(handle) {
  const h = String(handle || '').trim().replace(/^@/, '');
  return /^[A-Za-z0-9._]{2,30}$/.test(h) ? 'https://www.tiktok.com/@' + h : '';
}
async function shareRoute(req, env, url) {
  const m = url.pathname.match(/^\/(u|p|j)\/(\d+)$/);
  if (!m) return null;
  const id = +m[2], origin = url.origin;
  if (m[1] === 'u') {
    const u = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(id).first();
    if (!u || u.hidden) return new Response('Hồ sơ không còn hiển thị (có thể đã được gộp vào tài khoản chủ kênh).', { status: 404 });
    const stats = await ratingStats(env, u.id);
    const role = u.role === 'koc' ? 'KOC' : 'Nhà bán hàng';
    const isKoc = u.role === 'koc';
    const desc = `${role} ${u.niche || ''}${u.area ? ' tại ' + u.area : ''} · ${u.followers ? u.followers.toLocaleString('vi-VN') + ' follower' : 'follower Chưa rõ'}${stats.rating ? ' · ⭐ ' + stats.rating + ' (' + stats.feedback_count + ' feedback)' : ''}${u.accepts_live ? ' · Nhận livestream' : ''} — kết nối trên BookAff`;
    const packages = isKoc ? (await env.DB.prepare('SELECT * FROM koc_packages WHERE user_id=? ORDER BY id').bind(u.id).all()).results : [];
    let availability = [];
    if (isKoc) { try { availability = await availabilityFor(env, u.id, 12); } catch (e) {} }
    const contents = isKoc ? await contentLibrary(env, u.id) : [];
    const perf = isKoc ? await performanceStats(env, u.id) : null;
    const products = !isKoc ? (await env.DB.prepare('SELECT * FROM products WHERE seller_id=? ORDER BY id DESC LIMIT 20').bind(u.id).all()).results : [];
    const jobs = !isKoc ? (await env.DB.prepare('SELECT * FROM live_jobs WHERE seller_id=? ORDER BY id DESC LIMIT 20').bind(u.id).all()).results : [];
    const feedbacks = (await env.DB.prepare(
      `SELECT f.*, u.name AS from_name FROM feedbacks f JOIN users u ON u.id=f.from_user
       WHERE f.to_user=? AND COALESCE(f.hidden,0)=0
       AND (SELECT COUNT(*) FROM feedbacks f2 WHERE f2.collab_id=f.collab_id AND COALESCE(f2.hidden,0)=0) >= 2
       ORDER BY f.id DESC LIMIT 10`).bind(u.id).all()).results;
    const pkgKind = { video: '🎬 Video review', live: '🔴 Ca livestream', combo: '📦 Combo', khac: '✨ Khác' };
    const cover = u.cover_key ? origin + '/img/' + u.cover_key : '';
    const avatar = u.avatar_key ? origin + '/img/' + u.avatar_key : '';
    const tt = tiktokUrl(u.tiktok);
    const initial = escHtml(String(u.name || 'B').trim().charAt(0).toUpperCase());
    const body = `
      <div class="cover"${cover ? ` style="background-image:url('${escHtml(cover)}')"` : ''}></div>
      <div class="body">
      ${avatar ? `<img class="avatar" src="${escHtml(avatar)}" alt="${escHtml(u.name)}">` : `<div class="avatar">${initial}</div>`}
      <h1>${escHtml(u.name)}</h1>
      <p><span class="badge">${role}</span>${u.verified ? '<span class="badge green">✓ Đã xác thực</span>' : ''}${isKoc && u.accepts_live ? '<span class="badge green">🔴 Nhận livestream</span>' : ''}${u.source_label ? '<span class="badge amber">' + escHtml(u.source_label) + '</span>' : '<span class="badge gray">Đã đăng ký BookAff</span>'}</p>
      <p class="muted">Ngành: ${escHtml(u.niche || 'Chưa rõ')} · Khu vực: ${u.area ? '📍 ' + escHtml(u.area) : 'Chưa rõ'} · TikTok: ${u.tiktok ? escHtml(u.tiktok) : 'Chưa rõ'}${isKoc && !u.accepts_live && u.source_label ? ' · Nhận live: Chưa rõ' : ''}</p>
      <div class="stats">
        <div class="stat"><b>${u.followers ? u.followers.toLocaleString('vi-VN') : 'Chưa rõ'}</b><span>Follower</span></div>
        <div class="stat"><b>${u.avg_views ? u.avg_views.toLocaleString('vi-VN') : 'Chưa rõ'}</b><span>View trung bình</span></div>
        <div class="stat"><b>${u.gmv ? u.gmv.toLocaleString('vi-VN') + 'đ' : 'Chưa rõ'}</b><span>GMV</span></div>
        <div class="stat"><b>${stats.rating ? '⭐ ' + stats.rating : 'Chưa rõ'}</b><span>${stats.feedback_count ? stats.feedback_count + ' feedback' : 'Feedback: Chưa rõ'}${stats.want_again_pct != null ? ' · ' + stats.want_again_pct + '% hợp tác lại' : ''}</span></div>
        ${perf && (perf.confirmed_videos || perf.confirmed_orders) ? `<div class="stat"><b>${perf.confirmed_orders.toLocaleString('vi-VN')} đơn</b><span>Hiệu quả đã xác nhận · ${perf.confirmed_videos} video</span></div>` : ''}
        ${!isKoc ? `<div class="stat"><b>${products.length}</b><span>Sản phẩm đang đăng</span></div><div class="stat"><b>${jobs.length}</b><span>Job live</span></div>` : ''}
      </div>
      ${u.bio ? '<h2>Giới thiệu</h2><p>' + escHtml(u.bio).replace(/\n/g, '<br>') + '</p>' : ''}
      ${u.source_label ? '<p class="muted">Hồ sơ cộng đồng tổng hợp từ nguồn công khai, chưa đăng ký BookAff — thông tin chưa xác thực và không hiển thị liên hệ. Chủ kênh có thể nhận hồ sơ trên BookAff.</p>' : ''}
      ${availability.length ? '<h2>🗓️ Lịch trống nhận live</h2><p>' + availability.map(a => '<span class="badge green">' + escHtml(a.date.split('-').reverse().join('/')) + ' · ' + escHtml(a.slot_label || a.slot) + '</span>').join(' ') + '</p>' : ''}
      ${packages.length ? '<h2>Gói dịch vụ</h2>' + packages.map(pk => `<div class="pkg">${pkgKind[pk.kind] || '✨'} <b>${escHtml(pk.title)}</b> — <span class="price">${(pk.price || 0).toLocaleString('vi-VN')}đ</span>${pk.delivery_days ? ' · giao ' + pk.delivery_days + ' ngày' : ''}${pk.description ? '<br><span class="muted">' + escHtml(pk.description) + '</span>' : ''}</div>`).join('') : ''}
      ${contents.length ? '<h2>Thư viện video</h2>' + contents.slice(0, 12).map(c => `<div class="item">🎬 <a href="${escHtml(safeUrl(c.video_url))}" rel="noopener" target="_blank">${escHtml(c.title || c.video_url)}</a> <span class="badge gray">${escHtml(c.source || '')}</span>${c.product_name ? '<br><span class="muted">' + escHtml(c.product_name) + '</span>' : ''}${c.rights_note ? '<br><span class="muted">Quyền dùng nội dung: ' + escHtml(c.rights_note) + '</span>' : ''}</div>`).join('') : ''}
      ${products.length ? '<h2>Sản phẩm đang tuyển KOC</h2>' + products.map(pr => `<div class="item"><a href="/p/${pr.id}"><b>${escHtml(pr.name)}</b></a> <span class="badge">${escHtml(SEASONS[pr.season] || pr.season)}</span><br><span class="muted">${escHtml(pr.category || '')} · Hoa hồng <b>${pr.commission}%</b> · Ads <b>${pr.ads_percent || 0}%</b>${pr.status === 'closed' ? ' · Đã đóng' : ''}</span></div>`).join('') : ''}
      ${jobs.length ? '<h2>Job live của shop</h2>' + jobs.map(j => `<div class="item">🔴 <a href="/j/${j.id}"><b>${escHtml(j.title)}</b></a><br><span class="muted">${escHtml(j.category || '')}${j.live_at ? ' · ' + escHtml(fmtLiveAt(j.live_at)) : ''}${j.fee ? ' · Cát-xê ' + j.fee.toLocaleString('vi-VN') + 'đ' : ''}${j.status === 'closed' ? ' · Đã đóng' : ''}</span></div>`).join('') : ''}
      ${feedbacks.length ? '<h2>Feedback từ đối tác đã hợp tác thật</h2>' + feedbacks.map(f => `<div class="item"><span class="badge green">Đã hợp tác thật</span> <b>${escHtml(f.from_name)}</b><br>${escHtml(f.comment || '')}<br><span class="muted">Muốn hợp tác lại: ${f.want_again ? 'Có' : 'Không'}</span></div>`).join('') : ''}
      <div class="cta">
        <a class="btn" href="/?tab=${isKoc ? 'koc' : 'sellers'}">${u.source_label ? 'Mở BookAff để kết nối' : (isKoc ? 'Mời KOC này hợp tác trên BookAff' : 'Xem shop trên BookAff')}</a>
        ${tt ? `<a class="btn ghost" href="${escHtml(tt)}" rel="noopener" target="_blank">Xem TikTok</a>` : ''}
        ${safeUrl(u.source_url) ? `<a class="btn ghost" href="${escHtml(safeUrl(u.source_url))}" rel="noopener" target="_blank">Xem nguồn gốc</a>` : ''}
        <a class="btn ghost" href="https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(origin + '/u/' + id)}" rel="noopener" target="_blank">Chia sẻ Facebook</a>
        <a class="btn ghost" href="https://zalo.me/share?url=${encodeURIComponent(origin + '/u/' + id)}" rel="noopener" target="_blank">Chia sẻ Zalo</a>
      </div>
      </div>`;
    return sharePage(u.name + ' — ' + role, desc, body, origin + '/u/' + id, {
      image: cover || avatar, type: 'profile',
      jsonLd: { '@context': 'https://schema.org', '@type': isKoc ? 'Person' : 'Organization', name: u.name, description: desc, url: origin + '/u/' + id, ...(tt ? { sameAs: [tt] } : {}) },
    });
  }
  if (m[1] === 'p') {
    const pr = await env.DB.prepare('SELECT p.*, u.name AS seller_name FROM products p JOIN users u ON u.id=p.seller_id WHERE p.id=?').bind(id).first();
    if (!pr) return new Response('Không tìm thấy sản phẩm', { status: 404 });
    const desc = `Hoa hồng ${pr.commission ? pr.commission + '%' : 'Chưa rõ'} · Ads ${pr.ads_percent ? pr.ads_percent + '%' : 'Chưa rõ'} · ${pr.category || ''} · ${pr.brand_name || pr.seller_name} tuyển KOC review trên BookAff`;
    return sharePage(pr.name, desc,
      `<div class="body" style="padding-top:22px"><h1>${escHtml(pr.name)} <span class="badge">${escHtml(SEASONS[pr.season] || pr.season)}</span>${pr.source_label ? ' <span class="badge">' + escHtml(pr.source_label) + '</span>' : ''}</h1>
       <p class="muted">${escHtml(pr.category || '')} · Nhà bán hàng: <b>${escHtml(pr.brand_name || pr.seller_name)}</b>${pr.source_label ? ' · Cơ hội hợp tác từ cộng đồng, chưa xác thực' : ''}</p>
       <p>${pr.price ? 'Giá: <b>' + pr.price.toLocaleString('vi-VN') + 'đ</b> · ' : ''}Hoa hồng: <b>${pr.commission ? pr.commission + '%' : 'Chưa rõ'}</b> · Ads: <b>${pr.ads_percent ? pr.ads_percent + '%' : 'Chưa rõ'}</b>${pr.free_sample ? ' · ✅ Mẫu miễn phí' : ''}</p>
       <p>${escHtml(pr.description || '')}</p>
       <div class="cta">${pr.source_url ? '<a class="btn" href="' + escHtml(safeUrl(pr.source_url)) + '" rel="noopener" target="_blank">Xem bài gốc để liên hệ</a>' : '<a class="btn" href="/?tab=products">Đăng ký review trên BookAff</a>'}<a class="btn ghost" href="/?tab=products">Xem cơ hội khác trên BookAff</a></div></div>`,
      origin + '/p/' + id, { image: pr.image_key ? origin + '/img/' + pr.image_key : '' });
  }
  const j = await env.DB.prepare('SELECT j.*, u.name AS seller_name FROM live_jobs j JOIN users u ON u.id=j.seller_id WHERE j.id=?').bind(id).first();
  if (!j) return new Response('Không tìm thấy job live', { status: 404 });
  const desc = `Job live ${j.category || ''}${j.fee ? ' · Cát-xê ' + j.fee.toLocaleString('vi-VN') + 'đ' : ''}${j.commission ? ' · Hoa hồng ' + j.commission + '%' : ''} trên BookAff`;
  return sharePage(j.title, desc,
    `<div class="body" style="padding-top:22px"><h1>🔴 ${escHtml(j.title)} <span class="badge">${escHtml(j.category || 'Job Live')}</span>${j.source_label ? ' <span class="badge">' + escHtml(j.source_label) + '</span>' : ''}</h1>
     <p class="muted">Nhà bán hàng: <b>${escHtml(j.seller_name)}</b>${j.location ? ' · ' + escHtml(j.location) : ''}${j.live_at ? ' · ' + escHtml(j.live_at) : ''}</p>
     <p>${j.fee ? 'Cát-xê: <b>' + j.fee.toLocaleString('vi-VN') + 'đ</b>' : ''}${j.commission ? ' · Hoa hồng live: <b>' + j.commission + '%</b>' : ''}</p>
     <p>${escHtml(j.description || j.requirements || '')}</p>
     ${j.requirements ? '<p>Yêu cầu: ' + escHtml(j.requirements) + '</p>' : ''}
     <div class="cta"><a class="btn" href="/?tab=live">Ứng tuyển trên BookAff</a>${safeUrl(j.source_url) ? '<a class="btn ghost" href="' + escHtml(safeUrl(j.source_url)) + '" rel="noopener">Xem bài gốc</a>' : ''}</div></div>`,
    origin + '/j/' + id);
}

async function sitemapRoute(env, url) {
  const origin = url.origin;
  const urls = [{ loc: origin + '/', priority: '1.0' }];
  const users = await env.DB.prepare('SELECT id, created_at FROM users WHERE COALESCE(hidden,0)=0 ORDER BY id LIMIT 1000').all();
  for (const u of users.results) urls.push({ loc: origin + '/u/' + u.id, priority: '0.8' });
  const products = await env.DB.prepare("SELECT id FROM products WHERE status='open' ORDER BY id LIMIT 1000").all();
  for (const x of products.results) urls.push({ loc: origin + '/p/' + x.id, priority: '0.7' });
  const jobs = await env.DB.prepare("SELECT id FROM live_jobs WHERE status='open' ORDER BY id LIMIT 1000").all();
  for (const x of jobs.results) urls.push({ loc: origin + '/j/' + x.id, priority: '0.7' });
  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls.map(u => '<url><loc>' + escHtml(u.loc) + '</loc><priority>' + u.priority + '</priority></url>').join('\n') + '\n</urlset>';
  return new Response(xml, { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
}
function robotsRoute(url) {
  return new Response('User-agent: *\nAllow: /\nDisallow: /api/\nSitemap: ' + url.origin + '/sitemap.xml\n',
    { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=86400' } });
}

// ---------- Dot 4: PWA (manifest, icon, service worker) ----------
const ICON192_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAMAAAADACAYAAABS3GwHAAACZklEQVR42u3csQ0AEBBA0ZtCNDawjv03wQISrZxX/AGIVyjuotS2pF8LlyAAJAAkACQAJAAkACQAJAAkACQAJAAkACQAJAAkACQAJAAkACQAJAAkACQAJAAkACQAJAAkACQAJAAkACQAJAAkACQAJAAkACQAJAAkACQAJAAkAM7NPnQJAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD4DkCWcwEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGaCzQQDAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAgRgBAIAAAEAAACAAfIJ9kgEAAAAAAAAAAAAAAAAAAAAAAAAAPGAAABAAAAgAAAQAAAIAAAEAgAAAQAAAIAAAyPMwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAe4HsBQIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACQAJAAkACQAJAAkACQAJAAkACQAJAAkACQAJAAkACQAJAAkACQAJAAEgEsQABIAEgASABIAEgASABIAEgASABIAEgASABIAEgASABIAEgASABIA0qNtiqBz7fjR3JMAAAAASUVORK5CYII=';
const ICON512_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAgAAAAIACAYAAAD0eNT6AAALEElEQVR42u3WMQ0AIAxFwaogLHWAHfw7AaqCAW44A/DTvGg9NwDwl/AIACAAAAABAAAIAABAAAAAAgAAEAAAgAAAAAQAACAAAAABAAAIAABAAAAAAgAAEAAAgAAAAAQAACAAAEAAAAACAAAQAACAAAAABAAAIAAAAAEAAAgAAEAAAAACAAAQAACAAAAABAAAIAAAAAEAAAgAAEAAAIAAAAAEAAAgAAAAAQAACAAAQAAAAAIAABAAAIAAAAAEAAAgAAAAAQAACAAAQAAAAAIAABAAAIAAAAABAAAIAABAAAAAAgAAEAAAgAAAAAQAACAAAAABAAAIAABAAAAAAgAAEAAAgAAAAAQAACAAAAABAAACwEMAgAAAAAQAACAAAAABAAAIAABAAAAAAgAAEAAAgAAAAAQAACAAAAABAAAIAABAAAAAAgAAEAAAIAA8AgAIAABAAAAAAgAAEAAAgAAAAAQAACAAAAABAAAIAABAAAAAAgAAEAAAgAAAAAQAACAAAAABAAAIAAAQAACAAAAABAAAIAAAAAEAAAgAAEAAAAACAAAQALxvjQkU9wABgAAAAQACAAEAAgAEAAIABAAIAAQACAAQAAgAEAAgABAAIABAACAAQACAAEAAgAAAAYAAAAEAAgABAAIAAQACAAQAAgAEAAgABAAIABAACAAQACAAEAAgAEAAIABAAIAAQAAgAAABgABAAIAAAAGAAAABAAIAAQACAAQAAgAEAAgABAAIABAACAAQACAAEAAgAEAAIABAAIAAQACAAAABgAAAAYAAAAEAAgABAAIABAACAAQACAAEAAgAEAAIABAAIAAQACAAQAAgAMDhBwGAAEAAgAAAAYAAAAEAAgABAAIABAACAAQACAAEAAgAEAAIABAAIAAQAI697dgECAAcccfedmwCBACOuGNvOzYBAgBH3LG3HZtAAIAj7tjbjk0gAMARd+xtxyYQAOCIO/a2YxMIABAAjr3t2AQCAASAY287NoEAAAHg2NuOTSAAQABgOzaBAMARFwAIABAAOOICAAEAAgBH3LFHAIAAwBF37G3HJkAA4Ig79rZjEyAAcMQde9uxCRAAOOKOve3YBAgAHHHH3nZsAgQAjrhjbzs2AQIAR9yxtx2bQACAI+7Y245NIADAEXfsbccmEADgiDv2tmMTCABwxB1727EJBAAIAMfedmwCAQACwLG3HZtAAIAAwHZsAgGAIy4AEAAgAHDEBQACAAQAjrhjjwAAAYAj7tgjAEAA4Ig79rZjEyAAcMQde9uxCRAAOOKOve3YBAgAHHHH3nZsAgQAjrhjbzs2AQIAR9yxtx2bQAB4BBxxx952bAIBAI64Y287NoEAAEfcsbcdm0AAgCPu2NuOTSAAQAA49rZjEwgAEACOve3YBAIABIC/tx2bQADgiAsAbMefIgBwxAUAAgAEAI64AEAAgADAEXfsEQAgAHDEHXvbsQkQADjijr3t2AQIABxxEAAgABAAIABAACAAQACAAEAAgAAAAYAAAAGAAAABAAIAAQACAAQAAgAEAAgABAAIABAACAAQACAAEAAgAEAAIAAQAIAAQAAgAEAAgABAAIAAAAGAAAABAAIAAQACAAQAAgAEAAgABAAIABAACAAQACAAEAAgAEAAIABAAIAAQACAAEAAgAAAAYAAAAEAAgABAAIABAACAAQACAAEAAgAEAAIABAAIAAQAODwgwBAACAAQACAAEAAgAAAAYAAAAEAAgABAAIABAACAAQACAAEAAgAEAAIABAAIAAQACAAQAAgAEAAgABAAIAAQACAAAABgAAAAQACAAEAAsCxBwQACAABAAgAEAACABAAIAAEACAAQAAACAAEgAAAEAAIAAEAIAAQAAIAQAAgAAQAgABAAAgAAAGAABAAAAIAAQAiEwQAAgAEAAgABAAIABAACAAQAAgAEAAgABAAIABAACAAQACAAEAAgAAAAYAAAAEAAgABAAIABAACAAQACAAEAAIAEAAIAAQAIAAQAAgAQAAgABAAgABAACAAAAGAAEAAAAIAAYAAAAEAAgABAAIABAACAAQACAAEAAgABIBHQACAAEAAgAAAAYAAAAEAAgABAAIABAACAAQACAAEAAgAEAAIABAAIAAQAAgAQAAgABAAgABAACAAAAGAAEAAAAIAAYAAAAQAAgABAAgABAACAAQACAAEAAgAEAAIABAAIAAQACAAQAAgAEAAIABAAIAAQACAAHCc7dHGEADg4DrO9mhjCAAQAI6zPdoYAgAEgONsjzaGAAAB4Djbo40hAHBwBQD2aGMIABxcAYA92hgCAAdXAGCPNoYAwMF1nLFHG0MA4OA6ztijjSEAcHAdZ+zRxhAAOLiOMwIABAAOruOMAAABgIPrOCMAQADg4DrOCAAQADi4jrM92hgCABxcx9kebQwBAA6u42yPNoYAAAfXcbZHG0MAgABwnO3RxhAAIAAcZ3u0MQQACADH2R5tDAEAAgB7tDEEAA6uAMAebQwBgIMrALBHG0MA4OA6ztijjSEAcHAdZ+zRxhAAOLiOM/ZoYwgAHFzHGQEAAgAH13FGAIAAwMF1nBEAIABwcB1nBAAIABxcx9kebQwBAA6u42yPNoYAAAfXcbZHG0MAgIPrONujjSEAQAA4zvZoYwgAEACOsz3aGAIABIDjbI82hgAAAYA92hgCAAdXAGCPNoYAwMEVANijjSEAcHAFAPZoYwgAHFzHGXu0MQQADq7jjD3aGAIAB9dxRgD4TwQADq7jjAAAAYCD6zgjAEAA4OA6zggAEAA4uI6zPdoYAgAcXMfZHm0MAQAOruNsjzaGAAAH13G2RxtDAIAAcJzt0cYQACAAHGd7tDEEAAgAx9kebQwBAAIAe7QxBAAOrgDAHm0MAYCDKwCwRxtDAODgCgDs0cYQADi4jjP2aGMIABxcxxl7tDEEAA4uIAAQAAgAEAAgABAAIABAACAAQACAAEAAgABAAHgEBAAIAAQACAAQAAgAEAAgABAAIABAACAAQACAAEAAgAAAAYAAAAEAAgABgAAABAACAAEACAAEAAIAEAAIAAQAIAAQAAgAQAAgABAAgABAACAAQACAAEAAgAAAAYAAAAEAAgABAAIABAACAAQAAgAEAAgABAAIABAACAAQACAAEAAgAEAAIABAAIAAQACAAAABgABAAAACAAGAAAAEAAIAAQAIAAQAAgAQAAgABAAgABAACABAACAAEAAgAEAAIABAAIAAQACAAAABgAAAAQACAAEAAgABAAIABAACAAAQAACAAAAABAAAIAAAAAEAAAgAAEAAAAACAAAQAACAAAAABAAAIAAAAAEAAAgAAEAAAIAAAAAEAAAgAAAAAQAACAAAQAAAAAIAABAAAIAAAAAEAAAgAAAAAQAACAAAQAAAAAIAABAAAIAAAAABAAAIAABAAAAAAgAAEAAAgAAAAAQAACAAAAABAAAIAABAAAAAAgAAEAAAgAAAAAQAACAAAAABAAACwCMAgAAAAAQAACAAAAABAAAIAABAAAAAAgAAEAAAgAAAAAQAACAAAAABAAAIAABAAAAAAgAAEAAAgAAAAAEAAAgAAEAAAAACAAAQAACAAAAABAAAIAAAAAEAAAgAAEAAAAACAAAQAACAAAAABAAAIAAAAAEAAAIAABAAAIAAAAAEAAAgAAAAAQAACAAAQAAAAAIAABAAAIAAAAAEAAAgAAAAAQAACAAAQAAAAAIAAAQAACAAAAABAAAIAABAAAAAAgAAEAAAgAAAAAQAACAAAIAbDsn8zTkrPiC3AAAAAElFTkSuQmCC';
function pngResponse(b64) {
  const bin = atob(b64); const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Response(bytes, { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=31536000, immutable' } });
}
function manifestRoute() {
  return new Response(JSON.stringify({
    name: 'BookAff — Kết nối Nhà bán hàng & KOC TikTok',
    short_name: 'BookAff',
    description: 'Sàn kết nối nhà bán hàng TikTok Shop với KOC affiliate: sản phẩm % hoa hồng + % ads, job live, feedback 2 chiều.',
    lang: 'vi', start_url: '/', scope: '/', display: 'standalone',
    background_color: '#16181d', theme_color: '#16181d',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }), { headers: { 'content-type': 'application/manifest+json; charset=utf-8', 'cache-control': 'public, max-age=86400' } });
}
function swRoute() {
  const js = "const C='bookaff-v5-ui';"
    + "self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(['/','/manifest.webmanifest','/icon-192.png'])).then(()=>self.skipWaiting()))});"
    + "self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==C).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});"
    + "self.addEventListener('fetch',e=>{const u=new URL(e.request.url);"
    + "if(e.request.method!=='GET'||u.pathname.startsWith('/api/')||u.pathname.startsWith('/img/'))return;"
    + "e.respondWith(fetch(e.request).then(r=>{const cp=r.clone();caches.open(C).then(c=>c.put(e.request,cp));return r;}).catch(()=>caches.match(e.request).then(r=>r||caches.match('/'))))});";
  return new Response(js, { headers: { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': 'no-cache', 'service-worker-allowed': '/' } });
}

function page() {
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>BookAff — Kết nối Nhà bán hàng & KOC TikTok</title>
<meta name="description" content="BookAff kết nối nhà bán hàng TikTok Shop với KOC affiliate: sản phẩm % hoa hồng + % ads theo mùa, job live, feedback 2 chiều.">
<meta property="og:title" content="BookAff — Kết nối Nhà bán hàng & KOC TikTok">
<meta property="og:description" content="Đăng sản phẩm tuyển KOC review, đăng job live, feedback 2 chiều sau hợp tác.">
<meta property="og:type" content="website"><meta property="og:site_name" content="BookAff"><meta property="og:locale" content="vi_VN">
<meta name="twitter:card" content="summary"><meta name="theme-color" content="#16181d">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="apple-touch-icon" href="/icon-192.png">
<meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="BookAff"><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Crect width='100' height='100' rx='20' fill='%2316181d'/%3E%3Ctext x='50' y='68' font-size='58' font-family='Arial' font-weight='bold' fill='%23fe2c55' text-anchor='middle'%3EB%3C/text%3E%3C/svg%3E">
<style>
*{box-sizing:border-box}
body{font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;margin:0;background:#f4f5f8;color:#16181d;line-height:1.5;padding-bottom:96px}
header{background:#16181d;color:#fff;padding:14px 20px;display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between}
header h1{font-size:26px;margin:0;letter-spacing:-.5px} header h1 span{color:#fe2c55}
#head-actions{display:flex;gap:10px;align-items:center;flex-wrap:wrap;font-size:14px}
nav{display:flex;gap:8px;padding:12px 20px;background:rgba(255,255,255,.96);border-bottom:1px solid #e5e7eb;flex-wrap:wrap;position:sticky;top:0;z-index:40;box-shadow:0 2px 10px rgba(0,0,0,.05)}
/* ===== He thong button theo cap do: cang quan trong cang to ===== */
button{background:linear-gradient(135deg,#fe2c55,#e11d48);color:#fff;border:0;border-radius:14px;padding:14px 24px;min-height:52px;cursor:pointer;font-size:16px;font-weight:700;line-height:1.2;box-shadow:0 4px 14px rgba(254,44,85,.28);transition:transform .12s,box-shadow .12s,filter .12s;font-family:inherit}
button:hover{filter:brightness(1.06);transform:translateY(-1px);box-shadow:0 7px 18px rgba(254,44,85,.34)}
button:active{transform:translateY(0) scale(.985)}
button:focus-visible,a:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible{outline:3px solid rgba(37,99,235,.45);outline-offset:2px}
.btn-xl{min-height:60px;padding:16px 30px;font-size:18px;border-radius:16px}
.btn-block{display:block;width:100%;text-align:center;margin:10px 0}
button.ghost{background:#fff;color:#16181d;border:1.5px solid #d1d5db;min-height:44px;padding:10px 18px;font-size:15px;font-weight:600;border-radius:12px;box-shadow:none}
button.ghost:hover{border-color:#fe2c55;color:#e11d48;box-shadow:0 3px 10px rgba(0,0,0,.08)}
button.btn-sm{min-height:36px;padding:6px 12px;font-size:13px;font-weight:500;border-radius:9px;color:#6b7280;border-color:#e5e7eb;box-shadow:none}
button.btn-sm:hover{color:#dc2626;border-color:#fca5a5;transform:none}
nav button{background:#eef0f3;color:#374151;min-height:48px;padding:12px 20px;font-size:15px;font-weight:600;border-radius:999px;box-shadow:none}
nav button:hover{background:#ffe4ea;color:#c9184a;box-shadow:none}
nav button.active{background:#16181d;color:#fff;box-shadow:0 4px 12px rgba(22,24,29,.3)}
.filters button{background:#eef0f3;color:#374151;min-height:44px;padding:10px 18px;font-size:15px;font-weight:600;border-radius:999px;box-shadow:none}
.filters button.active{background:#fe2c55;color:#fff;box-shadow:0 4px 12px rgba(254,44,85,.3)}
.filters>button[type=submit],.filters form button{min-height:48px}
.chip-row{display:flex;gap:8px;flex-wrap:wrap;margin:8px 0}
.chip{background:#fff;border:1.5px solid #e5e7eb;color:#374151;min-height:44px;padding:10px 18px;border-radius:999px;font-size:14px;font-weight:600;box-shadow:none}
.chip:hover{border-color:#fe2c55;color:#e11d48}
main{max-width:1140px;margin:0 auto;padding:22px 20px}
main h2{font-size:28px;margin:10px 0 14px;letter-spacing:-.4px}
main h3{font-size:20px;margin:24px 0 10px}
.hero{background:linear-gradient(125deg,#16181d 0%,#3b0a1e 55%,#fe2c55 130%);color:#fff;border-radius:22px;padding:34px 32px;margin-bottom:20px;box-shadow:0 14px 34px rgba(22,24,29,.28)}
.hero h2{font-size:34px;line-height:1.15;margin:8px 0 12px;letter-spacing:-.6px}
.hero p{font-size:16px;color:#f3f4f6;max-width:760px}
.hero .hero-badge{display:inline-block;background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.35);border-radius:999px;padding:5px 14px;font-size:13px;font-weight:700}
#site-stats{display:flex;gap:10px;flex-wrap:wrap;margin:18px 0 4px}
.stat-chip{background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.25);border-radius:14px;padding:10px 16px;text-align:center;min-width:118px}
.stat-chip b{display:block;font-size:24px;line-height:1.1}
.stat-chip span{font-size:12px;color:#e5e7eb}
#hero-actions{display:flex;gap:14px;flex-wrap:wrap;margin-top:20px}
#hero-actions button{flex:1 1 240px}
.btn-hero-koc{background:linear-gradient(135deg,#fe2c55,#ff7a59)}
.btn-hero-seller{background:#fff;color:#16181d;box-shadow:0 6px 18px rgba(0,0,0,.25)}
.btn-hero-seller:hover{color:#e11d48}
#home-latest{margin-top:22px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.18);border-radius:16px;padding:16px 18px}
#home-latest:empty{display:none}
#home-latest h3{margin:0 0 8px;font-size:17px}
#home-latest .muted{color:#d1d5db}
#quick-actions,.quick-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px;margin:0 0 20px}
.qa-card{display:flex;align-items:center;gap:12px;text-align:left;background:#fff;color:#16181d;border:1.5px solid #e5e7eb;border-radius:16px;padding:16px 18px;min-height:72px;font-size:16px;font-weight:700;box-shadow:0 2px 8px rgba(0,0,0,.05)}
.qa-card:hover{border-color:#fe2c55;color:#e11d48;box-shadow:0 8px 20px rgba(254,44,85,.16)}
.qa-card .qa-ico{font-size:26px}
.qa-card small{display:block;font-size:13px;font-weight:500;color:#6b7280}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:16px;margin-top:16px}
.card{background:#fff;border-radius:18px;padding:20px;box-shadow:0 2px 10px rgba(0,0,0,.06);border:1px solid #eef0f3;transition:transform .15s,box-shadow .15s}
.card:hover{transform:translateY(-2px);box-shadow:0 10px 26px rgba(0,0,0,.1)}
.card h3,.card h4{margin:0 0 10px;font-size:19px;line-height:1.3}
.card p{margin:8px 0}
.card .actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;align-items:center}
.badge{background:#ffe4ea;color:#c9184a;border-radius:999px;padding:3px 11px;font-size:12px;font-weight:700;display:inline-block}
.muted{color:#6b7280;font-size:14px}.error{color:#dc2626}
.empty-state{text-align:center;padding:38px 22px;border:2px dashed #e5e7eb}
.empty-state .empty-ico{font-size:44px}
.filters{display:flex;gap:10px;flex-wrap:wrap;margin:12px 0;align-items:center}
.form{display:flex;flex-direction:column;gap:12px;max-width:560px;background:#fff;padding:22px;border-radius:18px;margin:14px 0;box-shadow:0 2px 12px rgba(0,0,0,.07)}
.form label{display:flex;flex-direction:column;gap:5px;font-size:15px;font-weight:600}
.form>button{min-height:58px;font-size:17px;width:100%;margin-top:6px}
input,select,textarea{padding:12px 14px;border:1.5px solid #d1d5db;border-radius:12px;font-size:16px;min-height:48px;font-family:inherit;background:#fff}
input[type=checkbox]{min-height:22px;width:22px;accent-color:#fe2c55;vertical-align:middle}
.fb{border-top:1px solid #eee;padding:10px 0;font-size:14px}
a{color:#e11d48;font-weight:600}
.timeline{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:12px 0;font-size:13px}
.timeline span{border:1px solid #e5e7eb;border-radius:999px;padding:5px 12px;background:#f9fafb;color:#6b7280}
.timeline span.done{background:#dcfce7;border-color:#86efac;color:#15803d;font-weight:700}
.timeline span.arrow{border:0;background:none;padding:0}
#fab{position:fixed;right:18px;bottom:20px;z-index:60;display:flex;flex-direction:column;align-items:flex-end;gap:10px}
#fab-main{min-height:64px;padding:16px 26px;font-size:18px;border-radius:999px;box-shadow:0 12px 28px rgba(254,44,85,.45)}
#fab-menu{display:none;flex-direction:column;gap:8px;align-items:stretch}
#fab-menu.open{display:flex}
#fab-menu button{min-height:54px;font-size:16px;border-radius:14px;background:#16181d;box-shadow:0 8px 20px rgba(0,0,0,.3)}
#back-top{position:fixed;left:18px;bottom:20px;z-index:60;width:52px;height:52px;min-height:52px;padding:0;border-radius:50%;font-size:22px;background:#16181d;display:none;box-shadow:0 8px 20px rgba(0,0,0,.3)}
#back-top.show{display:block}
.modal-back{position:fixed;inset:0;background:rgba(10,10,15,.55);z-index:80;display:flex;align-items:flex-end;justify-content:center;padding:14px}
.modal{background:#fff;border-radius:20px;max-width:620px;width:100%;max-height:88vh;overflow:auto;padding:24px;box-shadow:0 24px 60px rgba(0,0,0,.35)}
.modal h3{font-size:23px;margin:0 0 10px}
footer{text-align:center;color:#6b7280;font-size:14px;padding:26px 16px 10px}
.kbd{background:#eef0f3;border:1px solid #d1d5db;border-bottom-width:3px;border-radius:6px;padding:1px 7px;font-size:12px;font-weight:700}
@media (max-width:640px){
  main{padding:14px 12px}main h2{font-size:24px}
  .grid{grid-template-columns:1fr}
  header{padding:12px}header h1{font-size:23px}
  #head-actions{width:100%}#head-actions button{flex:1}
  nav{padding:10px 12px;overflow-x:auto;flex-wrap:nowrap;-webkit-overflow-scrolling:touch;scrollbar-width:none}
  nav::-webkit-scrollbar{display:none}
  nav button{white-space:nowrap;min-height:50px;font-size:15px;padding:12px 18px}
  .hero{padding:24px 18px;border-radius:18px}.hero h2{font-size:26px}
  #hero-actions button{flex:1 1 100%}
  .stat-chip{flex:1 1 40%}
  .form{max-width:none;padding:18px}
  .filters input,.filters select{max-width:100%;flex:1 1 150px}
  .card{padding:16px}
  .card .actions button{flex:1 1 auto}
  #quick-actions,.quick-grid{grid-template-columns:1fr 1fr}
  .qa-card{min-height:66px;padding:13px;font-size:15px}
  #fab{right:12px;bottom:14px}#fab-main{min-height:60px;font-size:17px;padding:14px 22px}
  #back-top{left:12px;bottom:14px}
  .modal-back{padding:0}.modal{border-radius:20px 20px 0 0;max-height:92vh}
}
</style></head><body>
<header><h1>Book<span>Aff</span></h1><div id="head-actions"></div></header>
<nav>
  <button data-tab="products" onclick="setTab('products')">Sản phẩm</button>
  <button data-tab="koc" onclick="setTab('koc')">KOC</button>
  <button data-tab="sellers" onclick="setTab('sellers')">Nhà bán hàng</button>
  <button data-tab="live" onclick="setTab('live')">🔴 Job Live</button>
  <button data-tab="dashboard" onclick="setTab('dashboard')">Khu vực của tôi</button>
  <button data-tab="messages" onclick="setTab('messages')">💬 Tin nhắn</button>
  <button data-tab="notifications" onclick="setTab('notifications')">🔔 Thông báo</button>
  <button data-tab="faq" onclick="setTab('faq')">Hỏi đáp</button>
  <button data-tab="admin" id="admin-nav" style="display:none" onclick="setTab('admin')">🛡️ Quản trị</button>
</nav>
<main>
  <div class="hero"><span class="hero-badge">🔴 Sàn kết nối affiliate TikTok</span>
  <h2>Kết nối Nhà bán hàng ↔ KOC TikTok Affiliate</h2>
  <p>Nhà bán hàng đăng sản phẩm theo mùa với % hoa hồng + % ads rõ ràng, đăng job livestream. KOC đăng ký review, hai bên hợp tác trực tiếp và feedback kín 2 chiều sau khi hoàn thành.</p>
  <div id="site-stats"></div>
  <div id="hero-actions"></div>
  <div id="home-latest"></div></div>
  <div id="quick-actions"></div>
  <div id="main">Đang tải...</div>
</main>
<footer>BookAff — sàn kết nối Nhà bán hàng ↔ KOC TikTok Affiliate · feedback kín 2 chiều · Bấm <span class="kbd">/</span> hoặc <span class="kbd">Ctrl</span>+<span class="kbd">K</span> để tìm kiếm nhanh</footer>
<div id="fab"></div>
<button id="back-top" onclick="window.scrollTo({top:0,behavior:'smooth'})" aria-label="Cuộn lên đầu trang">↑</button>
<div id="modal-root"></div>
<script>(${clientApp.toString()})();</script>
<script>if('serviceWorker' in navigator){window.addEventListener('load',()=>navigator.serviceWorker.register('/sw.js').catch(()=>{}));}</script>
</body></html>`;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/img/')) {
      if (!env.IMAGES) return new Response('R2 chưa được kết nối', { status: 503 });
      const key = decodeURIComponent(url.pathname.slice(5));
      const obj = await env.IMAGES.get(key);
      if (!obj) return new Response('Không tìm thấy ảnh', { status: 404 });
      const headers = new Headers();
      obj.writeHttpMetadata(headers);
      headers.set('etag', obj.httpEtag);
      headers.set('cache-control', 'public, max-age=31536000, immutable');
      return new Response(obj.body, { headers });
    }
    if (url.pathname === '/robots.txt') return robotsRoute(url);
    if (url.pathname === '/manifest.webmanifest') return manifestRoute();
    if (url.pathname === '/sw.js') return swRoute();
    if (url.pathname === '/icon-192.png') return pngResponse(ICON192_B64);
    if (url.pathname === '/icon-512.png') return pngResponse(ICON512_B64);
    if (url.pathname === '/sitemap.xml') { try { return await sitemapRoute(env, url); } catch (e) { return new Response('Lỗi sitemap', { status: 500 }); } }
    const share = await shareRoute(req, env, url).catch(() => null);
    if (share) return share;
    if (url.pathname.startsWith('/api/')) {
      try { return await api(req, env, url); }
      catch (e) { return err('Lỗi hệ thống: ' + e.message, 500); }
    }
    return new Response(page(), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=60', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin' } });
  },
};
