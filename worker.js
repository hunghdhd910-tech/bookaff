// BookAff — sàn kết nối Nhà bán hàng <-> KOC TikTok Affiliate
// 1 Worker phục vụ giao diện tiếng Việt + API, dữ liệu lưu ở D1 (binding DB).

const SEASONS = { winter: 'Mùa đông', summer: 'Mùa hè', spring: 'Mùa xuân', autumn: 'Mùa thu', all: 'Quanh năm' };
const CRITERIA = {
  seller: { dung_hen: 'Đăng video đúng hẹn', chat_luong: 'Chất lượng video', ra_don: 'Khả năng ra đơn', giao_tiep: 'Giao tiếp' },
  koc: { gui_mau: 'Gửi mẫu đúng hẹn', dung_mo_ta: 'Sản phẩm đúng mô tả', hoa_hong: 'Hoa hồng đúng cam kết', ho_tro: 'Hỗ trợ & giao tiếp' },
};
const UNLOCK_COST = 2;

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...extraHeaders } });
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
  const { pass_hash, salt, ...rest } = u;
  return { ...rest, ...extra };
}
async function ratingStats(env, userId) {
  const rows = await env.DB.prepare(
    `SELECT f.ratings, f.want_again FROM feedbacks f
     WHERE f.to_user=? AND (SELECT COUNT(*) FROM feedbacks f2 WHERE f2.collab_id=f.collab_id) >= 2`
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
async function decorateUser(env, viewer, u) {
  const stats = await ratingStats(env, u.id);
  const see = await canSeeContact(env, viewer, u.id);
  const out = publicUser(u, { ...stats, contact_unlocked: see, avatar_url: u.avatar_key ? '/img/' + u.avatar_key : '' });
  if (!see) out.zalo = '';
  if (!viewer || viewer.id !== u.id) delete out.email;
  if (u.source_label) out.zalo = '';
  if (u.role === 'seller') {
    const c = await env.DB.prepare('SELECT COUNT(*) AS n FROM products WHERE seller_id=?').bind(u.id).first();
    out.product_count = c.n;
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
  if (kind === 'avatar') {
    key = `avatars/${me.id}/${randHex(8)}.${ext}`;
    await env.IMAGES.put(key, buf, { httpMetadata: { contentType } });
    await env.DB.prepare('UPDATE users SET avatar_key=? WHERE id=?').bind(key, me.id).run();
  } else if (kind === 'product') {
    if (me.role !== 'seller') return err('Chỉ nhà bán hàng mới upload ảnh sản phẩm', 403);
    const productId = +url.searchParams.get('product_id');
    const product = await env.DB.prepare('SELECT * FROM products WHERE id=?').bind(productId).first();
    if (!product || product.seller_id !== me.id) return err('Không tìm thấy sản phẩm của bạn', 404);
    key = `products/${productId}/${randHex(8)}.${ext}`;
    await env.IMAGES.put(key, buf, { httpMetadata: { contentType } });
    await env.DB.prepare('UPDATE products SET image_key=? WHERE id=?').bind(key, productId).run();
  } else return err('kind không hợp lệ (avatar|product)');
  return json({ ok: true, key, url: '/img/' + key });
}

async function api(req, env, url) {
  const path = url.pathname;
  const method = req.method;
  const me = await currentUser(req, env);
  if (path === '/api/upload' && method === 'POST') return handleUpload(req, env, url, me);
  const body = method === 'GET' ? {} : await req.json().catch(() => ({}));

  if (path === '/api/me' && method === 'GET') {
    return json({ user: me ? await decorateUser(env, me, me) : null, seasons: SEASONS, criteria: CRITERIA, unlock_cost: UNLOCK_COST });
  }
  if (path === '/api/register' && method === 'POST') {
    const { role, name, email, password } = body;
    if (!['seller', 'koc'].includes(role)) return err('Vai trò không hợp lệ');
    if (!name || !email || !password || password.length < 6) return err('Cần tên, email và mật khẩu từ 6 ký tự');
    const exists = await env.DB.prepare('SELECT id FROM users WHERE email=?').bind(email.toLowerCase()).first();
    if (exists) return err('Email đã được đăng ký');
    const salt = randHex(16);
    const hash = await hashPassword(password, salt);
    const r = await env.DB.prepare(
      `INSERT INTO users (role,name,email,pass_hash,salt,niche,tiktok,followers,avg_views,gmv,zalo,bio,credits,accepts_live)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,10,?)`
    ).bind(role, name, email.toLowerCase(), hash, salt, body.niche || '', body.tiktok || '',
      +body.followers || 0, +body.avg_views || 0, +body.gmv || 0, body.zalo || '', body.bio || '',
      role === 'koc' && body.accepts_live ? 1 : 0).run();
    const cookie = await makeSession(env, r.meta.last_row_id);
    const user = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(r.meta.last_row_id).first();
    return json({ user: await decorateUser(env, user, user) }, 200, { 'set-cookie': cookie });
  }
  if (path === '/api/login' && method === 'POST') {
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
      'UPDATE users SET name=?,niche=?,tiktok=?,followers=?,avg_views=?,gmv=?,zalo=?,bio=?,accepts_live=? WHERE id=?'
    ).bind(body.name || me.name, body.niche ?? me.niche, body.tiktok ?? me.tiktok,
      +body.followers || 0, +body.avg_views || 0, +body.gmv || 0, body.zalo ?? me.zalo, body.bio ?? me.bio,
      me.role === 'koc' ? (body.accepts_live ? 1 : 0) : (me.accepts_live || 0), me.id).run();
    const user = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(me.id).first();
    return json({ user: await decorateUser(env, user, user) });
  }
  if (path === '/api/users' && method === 'GET') {
    const role = url.searchParams.get('role');
    if (!['seller', 'koc'].includes(role)) return err('Thiếu vai trò');
    const liveOnly = url.searchParams.get('accepts_live') === '1';
    const rows = liveOnly
      ? await env.DB.prepare('SELECT * FROM users WHERE role=? AND accepts_live=1 ORDER BY id DESC').bind(role).all()
      : await env.DB.prepare('SELECT * FROM users WHERE role=? ORDER BY id DESC').bind(role).all();
    const users = [];
    for (const u of rows.results) users.push(await decorateUser(env, me, u));
    return json({ users });
  }
  if (path === '/api/unlock' && method === 'POST') {
    if (!me) return err('Chưa đăng nhập', 401);
    const targetId = +body.target_id;
    if (!targetId || targetId === me.id) return err('Không hợp lệ');
    if (await canSeeContact(env, me, targetId)) return json({ ok: true, credits: me.credits });
    if (me.credits < UNLOCK_COST) return err('Không đủ credit, hãy nạp credit test');
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET credits=credits-? WHERE id=?').bind(UNLOCK_COST, me.id),
      env.DB.prepare('INSERT OR IGNORE INTO contact_unlocks (user_id,target_id) VALUES (?,?)').bind(me.id, targetId),
    ]);
    const target = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(targetId).first();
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
    if (q) { sql += ' AND p.name LIKE ?'; binds.push('%' + q + '%'); }
    sql += ' ORDER BY p.id DESC';
    const rows = await env.DB.prepare(sql).bind(...binds).all();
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
      products.push({ ...p, ads_percent: p.ads_percent || 0, image_url: p.image_key ? '/img/' + p.image_key : '', season_label: SEASONS[p.season] || p.season, seller_rating: stats.rating, seller_feedback_count: stats.feedback_count, seller_niche: seller.niche || '', seller_tiktok: seller.tiktok || '', seller_avatar_url: seller.avatar_key ? '/img/' + seller.avatar_key : '', seller_product_count: sellerProducts.n, application_count: cnt.n, my_application: myApp ? myApp.status : null, seller_zalo: (await canSeeContact(env, me, p.seller_id)) ? seller.zalo : '' });
    }
    const cats = await env.DB.prepare("SELECT DISTINCT category FROM products WHERE category<>''").all();
    return json({ products, categories: cats.results.map(r => r.category) });
  }
  if (path === '/api/products' && method === 'POST') {
    if (!me || me.role !== 'seller') return err('Chỉ nhà bán hàng mới đăng được sản phẩm', 403);
    if (!body.name) return err('Cần tên sản phẩm');
    const season = SEASONS[body.season] ? body.season : 'all';
    const r = await env.DB.prepare(
      `INSERT INTO products (seller_id,name,season,category,price,commission,ads_percent,free_sample,spark,koc_needed,min_followers,sold,tiktok_link,deadline,requirements,description)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).bind(me.id, body.name, season, body.category || '', +body.price || 0, +body.commission || 0, +body.ads_percent || 0,
      body.free_sample ? 1 : 0, body.spark ? 1 : 0, +body.koc_needed || 1, +body.min_followers || 0,
      +body.sold || 0, body.tiktok_link || '', body.deadline || '', body.requirements || '', body.description || '').run();
    return json({ ok: true, id: r.meta.last_row_id });
  }
  const applyMatch = path.match(/^\/api\/products\/(\d+)\/apply$/);
  if (applyMatch && method === 'POST') {
    if (!me || me.role !== 'koc') return err('Chỉ KOC mới đăng ký review được', 403);
    const product = await env.DB.prepare('SELECT * FROM products WHERE id=?').bind(+applyMatch[1]).first();
    if (!product) return err('Không tìm thấy sản phẩm', 404);
    try {
      await env.DB.prepare('INSERT INTO applications (product_id,koc_id,message) VALUES (?,?,?)')
        .bind(product.id, me.id, body.message || '').run();
    } catch (e) { return err('Bạn đã đăng ký sản phẩm này rồi'); }
    return json({ ok: true });
  }
  if (path === '/api/live-jobs' && method === 'GET') {
    const category = url.searchParams.get('category') || '';
    const q = url.searchParams.get('q') || '';
    let sql = 'SELECT j.*, u.name AS seller_name FROM live_jobs j JOIN users u ON u.id=j.seller_id WHERE 1=1';
    const binds = [];
    if (category) { sql += ' AND j.category=?'; binds.push(category); }
    if (q) { sql += ' AND j.title LIKE ?'; binds.push('%' + q + '%'); }
    sql += ' ORDER BY j.live_at ASC, j.id DESC';
    const rows = await env.DB.prepare(sql).bind(...binds).all();
    const jobs = [];
    for (const j of rows.results) {
      const seller = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(j.seller_id).first();
      const stats = await ratingStats(env, j.seller_id);
      const cnt = await env.DB.prepare('SELECT COUNT(*) AS n FROM live_applications WHERE job_id=?').bind(j.id).first();
      let myApp = null;
      if (me && me.role === 'koc') myApp = await env.DB.prepare('SELECT status FROM live_applications WHERE job_id=? AND koc_id=?').bind(j.id, me.id).first();
      jobs.push({ ...j, seller_rating: stats.rating, seller_feedback_count: stats.feedback_count, seller_niche: seller.niche || '', seller_avatar_url: seller.avatar_key ? '/img/' + seller.avatar_key : '', application_count: cnt.n, my_application: myApp ? myApp.status : null, seller_zalo: (await canSeeContact(env, me, j.seller_id)) ? seller.zalo : '' });
    }
    const cats = await env.DB.prepare("SELECT DISTINCT category FROM live_jobs WHERE category<>''").all();
    return json({ jobs, categories: cats.results.map(r => r.category) });
  }
  if (path === '/api/live-jobs' && method === 'POST') {
    if (!me || me.role !== 'seller') return err('Chỉ nhà bán hàng mới đăng được job live', 403);
    if (!body.title) return err('Cần tiêu đề job live');
    const r = await env.DB.prepare(
      `INSERT INTO live_jobs (seller_id,title,category,product_name,live_at,duration_min,location,online,fee,commission,min_followers,requirements,description)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).bind(me.id, body.title, body.category || '', body.product_name || '', body.live_at || '',
      +body.duration_min || 60, body.location || '', body.online ? 1 : 0, +body.fee || 0,
      +body.commission || 0, +body.min_followers || 0, body.requirements || '', body.description || '').run();
    return json({ ok: true, id: r.meta.last_row_id });
  }
  const liveApplyMatch = path.match(/^\/api\/live-jobs\/(\d+)\/apply$/);
  if (liveApplyMatch && method === 'POST') {
    if (!me || me.role !== 'koc') return err('Chỉ KOC mới ứng tuyển job live được', 403);
    if (!me.accepts_live) return err('Bạn chưa bật "Nhận live" trong hồ sơ. Hãy sửa hồ sơ và bật Nhận live trước khi ứng tuyển.');
    const job = await env.DB.prepare('SELECT * FROM live_jobs WHERE id=?').bind(+liveApplyMatch[1]).first();
    if (!job) return err('Không tìm thấy job live', 404);
    try {
      await env.DB.prepare('INSERT INTO live_applications (job_id,koc_id,message) VALUES (?,?,?)')
        .bind(job.id, me.id, body.message || '').run();
    } catch (e) { return err('Bạn đã ứng tuyển job live này rồi'); }
    return json({ ok: true });
  }
  if (path === '/api/dashboard' && method === 'GET') {
    if (!me) return err('Chưa đăng nhập', 401);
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
      out.collaborations.push({
        ...c, partner: await decorateUser(env, me, partner),
        both_done: !!(c.seller_done && c.koc_done),
        my_feedback: mine ? { ...mine, ratings: JSON.parse(mine.ratings) } : null,
        partner_feedback: both ? { ...theirs, ratings: JSON.parse(theirs.ratings) } : null,
        feedback_public: both,
      });
    }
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
      return json({ ok: true });
    }
    await env.DB.prepare("UPDATE applications SET status='approved' WHERE id=?").bind(app.id).run();
    const existing = await env.DB.prepare('SELECT id FROM collaborations WHERE application_id=?').bind(app.id).first();
    if (!existing) {
      await env.DB.prepare('INSERT INTO collaborations (product_id,seller_id,koc_id,application_id) VALUES (?,?,?,?)')
        .bind(app.product_id, me.id, app.koc_id, app.id).run();
    }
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
      return json({ ok: true });
    }
    await env.DB.prepare("UPDATE live_applications SET status='approved' WHERE id=?").bind(app.id).run();
    const existing = await env.DB.prepare('SELECT id FROM collaborations WHERE live_application_id=?').bind(app.id).first();
    if (!existing) {
      await env.DB.prepare('INSERT INTO collaborations (product_id,live_job_id,seller_id,koc_id,live_application_id) VALUES (NULL,?,?,?,?)')
        .bind(app.job_id, me.id, app.koc_id, app.id).run();
    }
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
    return json({ ok: true, public_now: count.n >= 2 });
  }
  if (path === '/api/feedbacks' && method === 'GET') {
    const userId = +url.searchParams.get('user_id');
    if (!userId) return err('Thiếu user_id');
    const rows = await env.DB.prepare(
      `SELECT f.*, u.name AS from_name, u.role AS from_role, COALESCE(p.name, 'Job Live: ' || j.title) AS product_name
       FROM feedbacks f JOIN users u ON u.id=f.from_user
       JOIN collaborations c ON c.id=f.collab_id LEFT JOIN products p ON p.id=c.product_id LEFT JOIN live_jobs j ON j.id=c.live_job_id
       WHERE f.to_user=? AND (SELECT COUNT(*) FROM feedbacks f2 WHERE f2.collab_id=f.collab_id) >= 2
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
  return err('Không tìm thấy API', 404);
}

// ---------- Giao diện (chạy ở trình duyệt) ----------
function clientApp() {
  const $ = (s, el) => (el || document).querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = n => (+n || 0).toLocaleString('vi-VN');
  let me = null, seasons = {}, criteria = {}, unlockCost = 2, tab = 'products', seasonFilter = '', categoryFilter = '', liveFilter = false, liveCategoryFilter = '';
  async function api(path, opts) {
    const r = await fetch(path, { headers: { 'content-type': 'application/json' }, ...opts });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'Có lỗi xảy ra');
    return data;
  }
  const post = (path, body) => api(path, { method: 'POST', body: JSON.stringify(body || {}) });
  function stars(v) { return v == null ? 'Chưa có feedback' : '⭐ ' + v; }
  function userCard(u) {
    const roleLabel = u.role === 'seller' ? 'Nhà bán hàng' : 'KOC';
    return `<div class="card">
      ${u.avatar_url ? `<img src="${esc(u.avatar_url)}" alt="" style="width:64px;height:64px;object-fit:cover;border-radius:50%">` : ''}
      <h3>${esc(u.name)} <span class="badge">${roleLabel}</span>${u.role === 'koc' ? (u.accepts_live ? ' <span class="badge" style="background:#dcfce7;color:#15803d">🔴 Nhận live</span>' : (u.source_label ? ' <span class="badge" style="background:#fef9c3;color:#854d0e">Chưa rõ nhận live</span>' : ' <span class="badge" style="background:#f3f4f6;color:#6b7280">Không nhận live</span>')) : ''}${u.source_label ? ' <span class="badge" style="background:#ffedd5;color:#9a3412">' + esc(u.source_label) + '</span>' : ''}</h3>
      ${u.source_label ? '<p class="muted">Hồ sơ cộng đồng, chưa đăng ký BookAff — thông tin chưa xác thực, không hiển thị liên hệ.</p>' : ''}
      ${u.source_url ? `<p><a href="${esc(u.source_url)}" target="_blank" rel="noopener">${u.source_label && u.source_label.includes('TikTok') ? 'Xem profile TikTok' : 'Xem bài gốc'}</a></p>` : ''}
      <p class="muted">${esc(u.niche || '')} ${u.tiktok ? '· TikTok: ' + esc(u.tiktok) : ''}</p>
      <p>Follower: <b>${fmt(u.followers)}</b> · View TB: <b>${fmt(u.avg_views)}</b> · GMV: <b>${fmt(u.gmv)}đ</b></p>
      ${u.role === 'seller' ? `<p>Sản phẩm đang đăng: <b>${u.product_count || 0}</b></p>` : ''}
      <p>${stars(u.rating)} (${u.feedback_count || 0} feedback)${u.want_again_pct != null ? ' · ' + u.want_again_pct + '% muốn hợp tác lại' : ''}</p>
      <p class="muted">${esc(u.bio || '')}</p>
      ${u.source_label ? '<p class="muted">Chưa có liên hệ trên BookAff</p>' : (u.contact_unlocked && u.zalo ? `<p>Zalo: <b>${esc(u.zalo)}</b></p>` : (me && me.id !== u.id ? `<button onclick="unlock(${u.id})">Mở liên hệ (${unlockCost} credit)</button>` : '<p class="muted">Liên hệ Zalo đang ẩn</p>'))}
      ${u.role === 'seller' ? `<button class="ghost" onclick="showSeller(${u.id})">Xem hồ sơ & sản phẩm của shop</button>` : ''}
      <button class="ghost" onclick="showFeedbacks(${u.id},'${esc(u.name)}')">Xem feedback</button>
      <div id="fb-${u.id}"></div>
    </div>`;
  }
  function productCard(p) {
    return `<div class="card">
      ${p.image_url ? `<img src="${esc(p.image_url)}" alt="" style="width:100%;height:180px;object-fit:cover;border-radius:8px">` : ''}
      <h3>${esc(p.name)} <span class="badge">${esc(p.season_label)}</span></h3>
      <p class="muted">${esc(p.category || '')}</p>
      <div style="display:flex;gap:10px;align-items:center;background:#f9fafb;border:1px solid #eef0f3;border-radius:10px;padding:10px;margin:8px 0">
        ${p.seller_avatar_url ? `<img src="${esc(p.seller_avatar_url)}" alt="" style="width:44px;height:44px;object-fit:cover;border-radius:50%">` : ''}
        <div style="flex:1"><div class="muted" style="font-size:12px">Nhà bán hàng</div>
        <b>${esc(p.seller_name)}</b> ${stars(p.seller_rating)} (${p.seller_feedback_count || 0} feedback)
        <div class="muted">${esc(p.seller_niche || '')}${p.seller_tiktok ? ' · ' + esc(p.seller_tiktok) : ''} · ${p.seller_product_count || 0} sản phẩm</div></div>
        <button class="ghost" onclick="showSeller(${p.seller_id})">Xem shop</button>
      </div>
      <p>Giá: <b>${fmt(p.price)}đ</b> · Đã bán: <b>${fmt(p.sold)}</b></p>
      <p style="font-size:16px">Hoa hồng: <b style="color:#fe2c55">${p.commission}%</b> · Ads: <b style="color:#2563eb">${p.ads_percent || 0}%</b></p>
      <p>${p.free_sample ? '✅ Mẫu miễn phí' : 'Không gửi mẫu'} · ${p.spark ? '✅ Hỗ trợ Spark Ads' : 'Không Spark Ads'} · Cần ${p.koc_needed} KOC · Follower tối thiểu ${fmt(p.min_followers)}</p>
      ${p.deadline ? `<p>Hạn đăng ký: ${esc(p.deadline)}</p>` : ''}
      ${p.requirements ? `<p>Yêu cầu: ${esc(p.requirements)}</p>` : ''}
      ${p.description ? `<p class="muted">${esc(p.description)}</p>` : ''}
      ${p.tiktok_link ? `<p><a href="${esc(p.tiktok_link)}" target="_blank" rel="noopener">Link TikTok Shop</a></p>` : ''}
      <p class="muted">${p.application_count} KOC đã đăng ký</p>
      ${p.seller_zalo ? `<p>Zalo nhà bán hàng: <b>${esc(p.seller_zalo)}</b></p>` : ''}
      ${me && me.role === 'koc' ? (p.my_application ? `<p class="badge">Đã đăng ký: ${esc(p.my_application)}</p>` : `<button onclick="applyProduct(${p.id})">Đăng ký review</button>`) : ''}
    </div>`;
  }
  function liveJobCard(j) {
    const when = j.live_at ? new Date(j.live_at).toLocaleString('vi-VN') : 'Chưa chốt giờ';
    return `<div class="card">
      <h3>🔴 ${esc(j.title)} <span class="badge">${esc(j.category || 'Job Live')}</span>${j.source_label ? ' <span class="badge" style="background:#ffedd5;color:#9a3412">' + esc(j.source_label) + '</span>' : ''}</h3>
      ${j.source_url ? `<p><a href="${esc(j.source_url)}" target="_blank" rel="noopener">Xem bài gốc</a> <span class="muted">— liên hệ nhà tuyển dụng qua bài đăng gốc</span></p>` : ''}
      <div style="display:flex;gap:10px;align-items:center;background:#f9fafb;border:1px solid #eef0f3;border-radius:10px;padding:10px;margin:8px 0">
        ${j.seller_avatar_url ? `<img src="${esc(j.seller_avatar_url)}" alt="" style="width:44px;height:44px;object-fit:cover;border-radius:50%">` : ''}
        <div style="flex:1"><div class="muted" style="font-size:12px">Nhà bán hàng</div>
        <b>${esc(j.seller_name)}</b> ${stars(j.seller_rating)} (${j.seller_feedback_count || 0} feedback)
        <div class="muted">${esc(j.seller_niche || '')}</div></div>
        <button class="ghost" onclick="showSeller(${j.seller_id})">Xem shop</button>
      </div>
      ${j.product_name ? `<p>Sản phẩm live: <b>${esc(j.product_name)}</b></p>` : ''}
      <p>🕒 ${esc(when)}${j.duration_min ? ' · Thời lượng: <b>' + j.duration_min + ' phút</b>' : ''} · ${j.online ? '🌐 Live online' : '📍 ' + esc(j.location || 'Tại shop')}${j.online && j.location ? ' · ' + esc(j.location) : ''}</p>
      ${j.fee || j.commission ? `<p style="font-size:16px">${j.fee ? 'Cát-xê: <b style="color:#fe2c55">' + fmt(j.fee) + 'đ</b>' : ''}${j.fee && j.commission ? ' · ' : ''}${j.commission ? 'Hoa hồng live: <b style="color:#2563eb">' + j.commission + '%</b>' : ''}</p>` : ''}
      <p>Follower tối thiểu: <b>${fmt(j.min_followers)}</b></p>
      ${j.requirements ? `<p>Yêu cầu: ${esc(j.requirements)}</p>` : ''}
      ${j.description ? `<p class="muted">${esc(j.description)}</p>` : ''}
      <p class="muted">${j.application_count} KOC đã ứng tuyển</p>
      ${j.seller_zalo ? `<p>Zalo nhà bán hàng: <b>${esc(j.seller_zalo)}</b></p>` : ''}
      ${j.source_url ? '' : (me && me.role === 'koc' ? (j.my_application ? `<p class="badge">Đã ứng tuyển: ${esc(j.my_application)}</p>` : `<button onclick="applyLive(${j.id})">Ứng tuyển live</button>`) : '')}
    </div>`;
  }
  async function render() {
    const head = $('#head-actions');
    head.innerHTML = me
      ? `<span>${esc(me.name)} (${me.role === 'seller' ? 'Nhà bán hàng' : 'KOC'}) · <b>${me.credits} credit</b></span>
         <button class="ghost" onclick="topup()">Nạp credit test</button>
         <button class="ghost" onclick="showProfile()">Hồ sơ</button>
         <button class="ghost" onclick="logout()">Đăng xuất</button>`
      : `<button onclick="showAuth('login')">Đăng nhập</button> <button onclick="showAuth('register')">Đăng ký</button>`;
    document.querySelectorAll('nav button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    const main = $('#main');
    try {
      if (tab === 'products') {
        const qs = new URLSearchParams(); if (seasonFilter) qs.set('season', seasonFilter); if (categoryFilter) qs.set('category', categoryFilter);
        const data = await api('/api/products?' + qs);
        main.innerHTML = `<h2>Sản phẩm</h2>
          <div class="filters">
            <button class="${!seasonFilter ? 'active' : ''}" onclick="setSeason('')">Tất cả mùa</button>
            ${Object.entries(seasons).map(([k, v]) => `<button class="${seasonFilter === k ? 'active' : ''}" onclick="setSeason('${k}')">${v}</button>`).join('')}
            <select onchange="setCategory(this.value)"><option value="">Tất cả ngành</option>
            ${data.categories.map(c => `<option ${categoryFilter === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
          </div>
          ${me && me.role === 'seller' ? '<button onclick="showProductForm()">+ Đăng sản phẩm</button><div id="product-form"></div>' : ''}
          <div class="grid">${data.products.map(productCard).join('') || '<p class="muted">Chưa có sản phẩm nào. Nhà bán hàng hãy đăng sản phẩm đầu tiên!</p>'}</div>`;
      } else if (tab === 'live') {
        const qs = new URLSearchParams(); if (liveCategoryFilter) qs.set('category', liveCategoryFilter);
        const data = await api('/api/live-jobs?' + qs);
        main.innerHTML = `<h2>🔴 Job Live</h2>
          <p class="muted">Nhà bán hàng đăng job livestream, KOC nhận live ứng tuyển. Duyệt xong hai bên hợp tác và feedback 2 chiều như sản phẩm.</p>
          <div class="filters"><select onchange="setLiveCategory(this.value)"><option value="">Tất cả ngành</option>
          ${data.categories.map(c => `<option ${liveCategoryFilter === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></div>
          ${me && me.role === 'seller' ? '<button onclick="showLiveForm()">+ Đăng job live</button><div id="live-form"></div>' : ''}
          <div class="grid">${data.jobs.map(liveJobCard).join('') || '<p class="muted">Chưa có job live nào.</p>'}</div>`;
      } else if (tab === 'koc' || tab === 'sellers') {
        const role = tab === 'koc' ? 'koc' : 'seller';
        const data = await api('/api/users?role=' + role + (role === 'koc' && liveFilter ? '&accepts_live=1' : ''));
        main.innerHTML = `<h2>${role === 'koc' ? 'KOC' : 'Nhà bán hàng'}</h2>
          ${role === 'koc' ? `<div class="filters">
            <button class="${!liveFilter ? 'active' : ''}" onclick="setLiveFilter(false)">Tất cả KOC</button>
            <button class="${liveFilter ? 'active' : ''}" onclick="setLiveFilter(true)">🔴 Chỉ KOC nhận live</button></div>` : ''}
          <div class="grid">${data.users.map(userCard).join('') || '<p class="muted">Chưa có ai đăng ký.</p>'}</div>`;
      } else if (tab === 'dashboard') {
        if (!me) { main.innerHTML = '<p>Hãy đăng nhập để xem khu vực của bạn.</p>'; return; }
        const d = await api('/api/dashboard');
        let html = '<h2>Khu vực của tôi</h2>';
        if (me.role === 'seller') {
          html += '<h3>Sản phẩm của tôi & đăng ký của KOC</h3>' + (d.my_products.map(p => `<div class="card"><h4>${esc(p.name)} <span class="badge">${esc(p.season_label)}</span></h4>
            ${p.applications.map(a => `<p>KOC <b>${esc(a.koc_name)}</b> (${esc(a.tiktok || '')}, ${fmt(a.followers)} follower, GMV ${fmt(a.gmv)}đ, ${stars(a.koc_rating)}) — ${esc(a.message || '')} — trạng thái: <b>${esc(a.status)}</b>
            ${a.status === 'pending' ? `<button onclick="decide(${a.id},'approve')">Duyệt hợp tác</button> <button class="ghost" onclick="decide(${a.id},'reject')">Từ chối</button>` : ''}</p>`).join('') || '<p class="muted">Chưa có KOC đăng ký.</p>'}</div>`).join('') || '<p class="muted">Chưa đăng sản phẩm nào.</p>');
          html += '<h3>Job live của tôi & ứng tuyển của KOC</h3>' + (d.my_live_jobs.map(j => `<div class="card"><h4>🔴 ${esc(j.title)}</h4>
            <p class="muted">${esc(j.live_at || '')} · Cát-xê ${fmt(j.fee)}đ · Hoa hồng live ${j.commission}%</p>
            ${j.applications.map(a => `<p>KOC <b>${esc(a.koc_name)}</b> (${esc(a.tiktok || '')}, ${fmt(a.followers)} follower, ${a.accepts_live ? '🔴 Nhận live' : 'Không nhận live'}, ${stars(a.koc_rating)}) — ${esc(a.message || '')} — trạng thái: <b>${esc(a.status)}</b>
            ${a.status === 'pending' ? `<button onclick="decideLive(${a.id},'approve')">Duyệt live</button> <button class="ghost" onclick="decideLive(${a.id},'reject')">Từ chối</button>` : ''}</p>`).join('') || '<p class="muted">Chưa có KOC ứng tuyển.</p>'}</div>`).join('') || '<p class="muted">Chưa đăng job live nào.</p>');
        } else {
          html += '<h3>Đăng ký review của tôi</h3>' + (d.my_applications.map(a => `<div class="card"><b>${esc(a.product_name)}</b> (${esc(a.season_label)}) — ${esc(a.seller_name)} — trạng thái: <b>${esc(a.status)}</b></div>`).join('') || '<p class="muted">Chưa đăng ký sản phẩm nào.</p>');
          html += '<h3>Ứng tuyển job live của tôi</h3>' + (d.my_live_applications.map(a => `<div class="card">🔴 <b>${esc(a.job_title)}</b> — ${esc(a.seller_name)} — ${esc(a.live_at || '')} — trạng thái: <b>${esc(a.status)}</b></div>`).join('') || '<p class="muted">Chưa ứng tuyển job live nào.</p>');
        }
        html += '<h3>Hợp tác & feedback 2 chiều</h3>' + (d.collaborations.map(c => {
          const myDone = me.role === 'seller' ? c.seller_done : c.koc_done;
          const crit = criteria[me.role] || {};
          let fb = '';
          if (!c.both_done) fb = `<p class="muted">Chờ hai bên xác nhận hoàn thành (bạn: ${myDone ? 'đã xong' : 'chưa'}, đối tác: ${(me.role === 'seller' ? c.koc_done : c.seller_done) ? 'đã xong' : 'chưa'}).</p>` + (!myDone ? `<button onclick="completeCollab(${c.id})">Xác nhận hoàn thành</button>` : '');
          else if (!c.my_feedback) fb = `<form onsubmit="return sendFeedback(event,${c.id})">
            ${Object.entries(crit).map(([k, label]) => `<label>${label} <select name="${k}">${[5,4,3,2,1].map(v => `<option value="${v}">${v} sao</option>`).join('')}</select></label>`).join('')}
            <label>Nhận xét <input name="comment" placeholder="Nhận xét của bạn"></label>
            <label><input type="checkbox" name="want_again" checked> Muốn hợp tác lại</label>
            <button>Gửi feedback kín</button><p class="muted">Feedback chỉ hiện công khai khi đủ cả hai bên gửi.</p></form>`;
          else if (!c.feedback_public) fb = '<p class="muted">Đã gửi feedback kín. Đang chờ phía kia gửi để hiện công khai.</p>';
          else fb = `<p><span class="badge">Đã hợp tác thật</span> Feedback của đối tác về bạn: ${esc(c.partner_feedback.comment || '')} (muốn hợp tác lại: ${c.partner_feedback.want_again ? 'Có' : 'Không'})</p>
            <button class="ghost" onclick="reportFeedback(${c.partner_feedback.id})">Báo cáo feedback sai sự thật</button>`;
          return `<div class="card"><h4>${esc(c.product_name)}</h4>
            <p>Đối tác: <b>${esc(c.partner.name)}</b>${c.partner.zalo ? ' · Zalo: <b>' + esc(c.partner.zalo) + '</b>' : ''}</p>${fb}</div>`;
        }).join('') || '<p class="muted">Chưa có hợp tác nào.</p>');
        main.innerHTML = html;
      }
    } catch (e) { main.innerHTML = '<p class="error">' + esc(e.message) + '</p>'; }
  }
  window.setTab = t => { tab = t; render(); };
  window.setSeason = s => { seasonFilter = s; render(); };
  window.setCategory = c => { categoryFilter = c; render(); };
  window.setLiveFilter = v => { liveFilter = v; render(); };
  window.setLiveCategory = c => { liveCategoryFilter = c; render(); };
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
      <button>Đăng job live</button></form>`;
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
  window.showFeedbacks = async (id, name) => {
    const d = await api('/api/feedbacks?user_id=' + id);
    const critAll = { ...(criteria.seller || {}), ...(criteria.koc || {}) };
    $('#fb-' + id).innerHTML = `<p><b>Feedback về ${esc(name)}</b> — ${stars(d.stats.rating)} (${d.stats.feedback_count})${d.stats.want_again_pct != null ? ', ' + d.stats.want_again_pct + '% muốn hợp tác lại' : ''}</p>` +
      (d.feedbacks.map(f => `<div class="fb"><span class="badge">Đã hợp tác thật</span> <b>${esc(f.from_name)}</b> (${f.from_role === 'seller' ? 'Nhà bán hàng' : 'KOC'}) · sản phẩm ${esc(f.product_name)} · ⭐ ${f.avg}<br>
        ${Object.entries(f.ratings).map(([k, v]) => esc(critAll[k] || k) + ': ' + v + ' sao').join(' · ')}<br>${esc(f.comment || '')}
        ${me ? `<br><button class="ghost" onclick="reportFeedback(${f.id})">Báo cáo sai sự thật</button>` : ''}</div>`).join('') || '<p class="muted">Chưa có feedback công khai.</p>');
  };
  window.showAuth = mode => {
    $('#main').innerHTML = mode === 'login'
      ? `<h2>Đăng nhập</h2><form class="form" onsubmit="return doLogin(event)">
           <label>Email <input name="email" type="email" required></label>
           <label>Mật khẩu <input name="password" type="password" required></label>
           <button>Đăng nhập</button></form>`
      : `<h2>Đăng ký</h2><form class="form" onsubmit="return doRegister(event)">
           <label>Tôi là <select name="role"><option value="seller">Nhà bán hàng</option><option value="koc">KOC</option></select></label>
           <label>Tên hiển thị <input name="name" required></label>
           <label>Email <input name="email" type="email" required></label>
           <label>Mật khẩu <input name="password" type="password" required minlength="6"></label>
           <label>Ngách / ngành hàng <input name="niche" placeholder="Thời trang, mỹ phẩm..."></label>
           <label>TikTok <input name="tiktok" placeholder="@tenkenh"></label>
           <label>Follower <input name="followers" type="number" value="0"></label>
           <label>View trung bình <input name="avg_views" type="number" value="0"></label>
           <label>GMV 30 ngày (đ) <input name="gmv" type="number" value="0"></label>
           <label>Zalo (ẩn, chỉ hiện khi mở liên hệ/hợp tác) <input name="zalo"></label>
           <label>Giới thiệu <input name="bio"></label>
           <label><input type="checkbox" name="accepts_live"> 🔴 Tôi là KOC và có nhận livestream (nhận job live)</label>
           <button>Đăng ký (tặng 10 credit test)</button></form>`;
  };
  window.doLogin = ev => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target));
    post('/api/login', f).then(r => { me = r.user; tab = 'dashboard'; render(); }).catch(e => alert(e.message)); return false; };
  window.doRegister = ev => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target)); f.accepts_live = !!f.accepts_live;
    post('/api/register', f).then(r => { me = r.user; tab = 'dashboard'; render(); }).catch(e => alert(e.message)); return false; };
  window.showProfile = () => {
    $('#main').innerHTML = `<h2>Hồ sơ của tôi</h2><form class="form" onsubmit="return doProfile(event)">
      <label>Tên <input name="name" value="${esc(me.name)}"></label>
      <label>Ngách / ngành hàng <input name="niche" value="${esc(me.niche || '')}"></label>
      <label>TikTok <input name="tiktok" value="${esc(me.tiktok || '')}"></label>
      <label>Follower <input name="followers" type="number" value="${me.followers || 0}"></label>
      <label>View trung bình <input name="avg_views" type="number" value="${me.avg_views || 0}"></label>
      <label>GMV 30 ngày (đ) <input name="gmv" type="number" value="${me.gmv || 0}"></label>
      <label>Zalo (ẩn) <input name="zalo" value="${esc(me.zalo || '')}"></label>
      <label>Giới thiệu <input name="bio" value="${esc(me.bio || '')}"></label>
      ${me.role === 'koc' ? `<label><input type="checkbox" name="accepts_live" ${me.accepts_live ? 'checked' : ''}> 🔴 Tôi có nhận livestream (nhận job live)</label>` : ''}
      <button>Lưu hồ sơ</button></form>
      <div class="form"><label>Ảnh đại diện (JPG/PNG/WebP, tối đa 5MB)
      <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" onchange="uploadAvatar(this)"></label></div>`;
  };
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
      <label>Mô tả <input name="description"></label>
      <label>Ảnh sản phẩm (JPG/PNG/WebP, tối đa 5MB) <input name="image" type="file" accept="image/jpeg,image/png,image/webp,image/gif"></label>
      <button>Đăng sản phẩm</button></form>`;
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
    me = d.user; seasons = d.seasons; criteria = d.criteria; unlockCost = d.unlock_cost;
    render();
  })();
}

function page() {
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>BookAff — Kết nối Nhà bán hàng & KOC TikTok</title>
<style>
body{font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;margin:0;background:#f6f7f9;color:#16181d}
header{background:#16181d;color:#fff;padding:14px 20px;display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between}
header h1{font-size:22px;margin:0} header h1 span{color:#fe2c55}
#head-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:14px}
nav{display:flex;gap:8px;padding:12px 20px;background:#fff;border-bottom:1px solid #e5e7eb;flex-wrap:wrap}
button{background:#fe2c55;color:#fff;border:0;border-radius:8px;padding:8px 14px;cursor:pointer;font-size:14px}
button.ghost{background:#fff;color:#16181d;border:1px solid #d1d5db}
nav button{background:#eef0f3;color:#16181d} nav button.active{background:#16181d;color:#fff}
.filters button{background:#eef0f3;color:#16181d} .filters button.active{background:#fe2c55;color:#fff}
main{max-width:1100px;margin:0 auto;padding:20px}
.hero{background:#fff;border-radius:14px;padding:22px;margin-bottom:18px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px;margin-top:14px}
.card{background:#fff;border-radius:12px;padding:16px;box-shadow:0 1px 3px rgba(0,0,0,.06)}
.card h3,.card h4{margin:0 0 8px}
.badge{background:#ffe4ea;color:#c9184a;border-radius:999px;padding:2px 10px;font-size:12px;font-weight:600}
.muted{color:#6b7280;font-size:14px}.error{color:#dc2626}
.filters{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0}
.form{display:flex;flex-direction:column;gap:10px;max-width:480px;background:#fff;padding:18px;border-radius:12px;margin:12px 0}
.form label{display:flex;flex-direction:column;gap:4px;font-size:14px}
input,select{padding:9px;border:1px solid #d1d5db;border-radius:8px;font-size:14px}
.fb{border-top:1px solid #eee;padding:8px 0;font-size:14px}
a{color:#fe2c55}
</style></head><body>
<header><h1>Book<span>Aff</span></h1><div id="head-actions"></div></header>
<nav>
  <button data-tab="products" onclick="setTab('products')">Sản phẩm</button>
  <button data-tab="koc" onclick="setTab('koc')">KOC</button>
  <button data-tab="sellers" onclick="setTab('sellers')">Nhà bán hàng</button>
  <button data-tab="live" onclick="setTab('live')">🔴 Job Live</button>
  <button data-tab="dashboard" onclick="setTab('dashboard')">Khu vực của tôi</button>
</nav>
<main>
  <div class="hero"><h2>Kết nối Nhà bán hàng ↔ KOC TikTok Affiliate</h2>
  <p>Nhà bán hàng đăng sản phẩm theo mùa với % hoa hồng rõ ràng. KOC đăng ký review, hai bên hợp tác trực tiếp và feedback 2 chiều sau khi hoàn thành — đủ hai bên mới hiện công khai.</p></div>
  <div id="main">Đang tải...</div>
</main>
<script>(${clientApp.toString()})();</script>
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
    if (url.pathname.startsWith('/api/')) {
      try { return await api(req, env, url); }
      catch (e) { return err('Lỗi hệ thống: ' + e.message, 500); }
    }
    return new Response(page(), { headers: { 'content-type': 'text/html; charset=utf-8' } });
  },
};
