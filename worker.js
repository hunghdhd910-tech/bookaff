// BookAff — sàn kết nối Nhà bán hàng <-> KOC TikTok Affiliate
// 1 Worker phục vụ giao diện tiếng Việt + API, dữ liệu lưu ở D1 (binding DB).

const SEASONS = { winter: 'Mùa đông', summer: 'Mùa hè', spring: 'Mùa xuân', autumn: 'Mùa thu', tet: 'Tết', all: 'Quanh năm' };
// Nganh chuan (~10) dung chung KOC/san pham/job live; du lieu cu chi tiet duoc map ve day khi hien thi/loc.
const CATEGORIES = ['Mỹ phẩm & Làm đẹp', 'Thời trang', 'Gia dụng', 'Mẹ và bé', 'Thực phẩm', 'Công nghệ', 'Thể thao', 'Phụ kiện', 'Sức khỏe', 'Giải trí & Idol live', 'Khác'];
function canonCategory(raw) {
  const s = String(raw || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').trim();
  if (!s || s.includes('chua neu') || s.includes('khong neu ro') || s.includes('review san pham')) return 'Khác';
  if (CATEGORIES.some(c => c.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd') === s)) return CATEGORIES.find(c => c.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd') === s);
  if (/(idol|game|giai tri|lifestyle)/.test(s)) return 'Giải trí & Idol live';
  if (/(me va be|me & be|me be|bau|ta bim|tre em)/.test(s) && !/thoi trang tre em/.test(s)) return 'Mẹ và bé';
  if (/(thoi trang|quan ao|vay|ao dai|giay dep|hoodie)/.test(s)) return 'Thời trang';
  if (/(my pham|lam dep|skincare|makeup|cham soc|nuoc hoa|toc|beauty)/.test(s)) return 'Mỹ phẩm & Làm đẹp';
  if (/(thuc pham|am thuc|f&b|tra |gia vi|banh keo|nha hang|quan an)/.test(s)) return 'Thực phẩm';
  if (/(gia dung|tien ich|phong thuy|lich|qua tet)/.test(s)) return 'Gia dụng';
  if (/(cong nghe|dien tu|dien thoai)/.test(s)) return 'Công nghệ';
  if (/(the thao|fitness|gym)/.test(s)) return 'Thể thao';
  if (/(suc khoe|tpcn|duoc)/.test(s)) return 'Sức khỏe';
  if (/(phu kien|kinh mat|tui xach|dong ho)/.test(s)) return 'Phụ kiện';
  return 'Khác';
}
function canonCategoryList(rows, key) {
  const present = new Set((rows || []).map(r => canonCategory(r[key])));
  return CATEGORIES.filter(c => present.has(c));
}
const CRITERIA = {
  seller: { dung_hen: 'Đăng video đúng hẹn', chat_luong: 'Chất lượng video', ra_don: 'Khả năng ra đơn', giao_tiep: 'Giao tiếp' },
  koc: { gui_mau: 'Gửi mẫu đúng hẹn', dung_mo_ta: 'Sản phẩm đúng mô tả', hoa_hong: 'Hoa hồng đúng cam kết', ho_tro: 'Hỗ trợ & giao tiếp' },
};
const UNLOCK_COST = 2;
const REFERRAL_REWARD = 5; // credit thuong gioi thieu cho moi ben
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
function errField(field, message, status = 400) { return json({ error: message, field }, status); }
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
// Header bao mat cho moi response (checklist giao trinh muc K)
function withSecurityHeaders(res) {
  const h = new Headers(res.headers);
  if (!h.has('strict-transport-security')) h.set('strict-transport-security', 'max-age=31536000; includeSubDomains');
  if (!h.has('content-security-policy')) h.set('content-security-policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: blob: https:; connect-src 'self'; font-src 'self' data: https://fonts.gstatic.com; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self' https://accounts.google.com https://www.facebook.com");
  h.set('x-content-type-options', 'nosniff');
  if (!h.has('referrer-policy')) h.set('referrer-policy', 'same-origin');
  h.set('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  h.set('x-frame-options', 'DENY');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}
// CSRF: API dung cookie chi nhan POST/PUT/DELETE tu cung origin (neu trinh duyet gui Origin)
function sameOrigin(req, url) {
  const o = req.headers.get('origin');
  if (!o) return true;
  try { return new URL(o).host === url.host; } catch (e) { return false; }
}
// Audit log cho hanh dong quan trong: credit, mo lien he, duyet, doi quyen (muc B/I)
async function audit(env, userId, action, target, detail) {
  try { await env.DB.prepare('INSERT INTO audit_logs (user_id,action,target,detail) VALUES (?,?,?,?)').bind(userId || null, action, String(target || ''), String(detail || '').slice(0, 300)).run(); } catch (e) {}
}
// Kiem tra noi dung anh that bang magic bytes, khong tin Content-Type client gui (muc G)
function sniffImage(buf) {
  const b = new Uint8Array(buf);
  if (b.length > 3 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'image/jpeg';
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return 'image/png';
  if (b.length > 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return 'image/gif';
  if (b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return '';
}
// Xoa EXIF/XMP (APP1) khoi JPEG va chunk text/EXIF khoi PNG truoc khi luu R2
function stripImageMetadata(buf, type) {
  const b = new Uint8Array(buf);
  try {
    if (type === 'image/jpeg' && b[0] === 0xFF && b[1] === 0xD8) {
      const out = [b[0], b[1]]; let i = 2;
      while (i + 4 <= b.length && b[i] === 0xFF) {
        const marker = b[i + 1];
        if (marker === 0xDA) { for (; i < b.length; i++) out.push(b[i]); break; }
        const len = (b[i + 2] << 8) | b[i + 3];
        if (len < 2 || i + 2 + len > b.length) return buf;
        if (marker !== 0xE1) for (let j = i; j < i + 2 + len; j++) out.push(b[j]);
        i += 2 + len;
      }
      return new Uint8Array(out).buffer;
    }
    if (type === 'image/png' && b[0] === 0x89) {
      const drop = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt']);
      const parts = [b.slice(0, 8)]; let i = 8;
      while (i + 12 <= b.length) {
        const len = (b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3];
        const name = String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]);
        if (len < 0 || i + 12 + len > b.length) return buf;
        if (!drop.has(name)) parts.push(b.slice(i, i + 12 + len));
        i += 12 + len;
        if (name === 'IEND') break;
      }
      const total = parts.reduce((a, x) => a + x.length, 0);
      const out = new Uint8Array(total); let o = 0;
      for (const part of parts) { out.set(part, o); o += part.length; }
      return out.buffer;
    }
  } catch (e) { return buf; }
  return buf;
}
function pageParams(url) {
  const limit = Math.min(Math.max(+url.searchParams.get('limit') || 24, 1), 100);
  const offset = Math.max(+url.searchParams.get('offset') || 0, 0);
  return { limit, offset };
}
async function cachedJson(req, viewer, data) {
  const body = JSON.stringify(data);
  if (viewer) return new Response(body, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
  const etag = '"' + (await sha256Hex(body)).slice(0, 32) + '"';
  const headers = { 'content-type': 'application/json; charset=utf-8', 'x-content-type-options': 'nosniff',
    'cache-control': 'public, max-age=20, stale-while-revalidate=120', etag, vary: 'Cookie' };
  if ((req.headers.get('if-none-match') || '') === etag) return new Response(null, { status: 304, headers });
  return new Response(body, { headers });
}
function trimText(v, max = 280) { const t = String(v || ''); return t.length > max ? t.slice(0, max) + '…' : t; }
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
  u = { ...u, niche_raw: u.niche || '', niche: u.niche ? canonCategory(u.niche) : '', niche_secondary: u.niche_secondary ? canonCategory(u.niche_secondary) : '' };
  for (const k of ['id','role','name','niche','niche_raw','niche_secondary','tiktok','followers','avg_views','gmv','bio','accepts_live','source_url','source_label','created_at','area','verified','stats_self_declared','contact_visibility','default_commission','default_ads','policy_note','profile_updated_at','community_source_url','community_source_label','claimed_community_id','shop_url']) out[k] = u[k] ?? '';
  return { ...out, ...extra };
}
function escHtml(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

// Icon Lucide (lucide.dev, giay phep ISC) nhung SVG inline, size 18 stroke 2.
const LUCIDE_PATHS = {
    'shopping-bag': '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
    'users': '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    'radio': '<path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9"/><path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5"/><circle cx="12" cy="12" r="2"/><path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5"/><path d="M19.1 4.9C23 8.8 23 15.2 19.1 19.1"/>',
    'wallet': '<path d="M21 12V7H5a2 2 0 0 1 0-4h14v4"/><path d="M3 5v14a2 2 0 0 0 2 2h16v-5"/><path d="M18 12a2 2 0 0 0 0 4h4v-4Z"/>',
    'user': '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
    'message-circle': '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
    'bell': '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    'percent': '<line x1="19" x2="5" y1="5" y2="19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>',
    'gift': '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"/>',
    'home': '<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>',
    'search': '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    'plus': '<path d="M5 12h14"/><path d="M12 5v14"/>',
    'bookmark': '<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/>',
    'heart': '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
    'share-2': '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" x2="15.42" y1="13.51" y2="17.49"/><line x1="15.41" x2="8.59" y1="6.51" y2="10.49"/>',
    'headset': '<path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3"/><path d="M21 16v2a4 4 0 0 1-4 4h-5"/>',
    'refresh-cw': '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
    'sun': '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
    'moon': '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
    'shield': '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
    'circle-help': '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
    'log-in': '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" x2="3" y1="12" y2="12"/>',
    'user-plus': '<path d="M2 21a8 8 0 0 1 13.292-6"/><circle cx="10" cy="8" r="5"/><path d="M16 19h6"/><path d="M19 16v6"/>',
    'sliders-horizontal': '<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/>',
    'calendar': '<path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/>',
    'map-pin': '<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
    'badge-check': '<path d="M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z"/><path d="m9 12 2 2 4-4"/>',
    'triangle-alert': '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    'star': '<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.123 2.123 0 0 0 1.597-1.16z"/>',
    'check': '<path d="M20 6 9 17l-5-5"/>',
    'circle-check': '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
    'x': '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    'circle-x': '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>',
    'copy': '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    'phone': '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>',
    'mail': '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
    'eye': '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
    'eye-off': '<path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49"/><path d="M14.084 14.158a3 3 0 0 1-4.242-4.242"/><path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"/><path d="m2 2 20 20"/>',
    'lock': '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    'lock-open': '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>',
    'clock': '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
    'globe': '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
    'clapperboard': '<path d="M20.2 6 3 11l-.9-2.4c-.3-1.1.3-2.2 1.3-2.5l13.5-4c1.1-.3 2.2.3 2.5 1.3Z"/><path d="m6.2 5.3 3.1 3.9"/><path d="m12.4 3.4 3.1 4"/><path d="M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
    'video': '<path d="m16 10 6-3v10l-6-3"/><rect x="2" y="6" width="14" height="12" rx="2"/>',
    'package': '<path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z"/><path d="M12 22V12"/><path d="m3.3 7 7.703 4.734a2 2 0 0 0 1.994 0L20.7 7"/><path d="m7.5 4.27 9 5.15"/>',
    'sparkles': '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/><path d="M20 3v4"/><path d="M22 5h-4"/>',
    'trending-up': '<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/>',
    'landmark': '<line x1="3" x2="21" y1="22" y2="22"/><line x1="6" x2="6" y1="18" y2="11"/><line x1="10" x2="10" y1="18" y2="11"/><line x1="14" x2="14" y1="18" y2="11"/><line x1="18" x2="18" y1="18" y2="11"/><polygon points="12 2 20 7 4 7"/>',
    'calculator': '<rect width="16" height="20" x="4" y="2" rx="2"/><line x1="8" x2="16" y1="6" y2="6"/><line x1="16" x2="16" y1="14" y2="18"/><path d="M8 10h.01"/><path d="M12 10h.01"/><path d="M16 10h.01"/><path d="M8 14h.01"/><path d="M12 14h.01"/><path d="M8 18h.01"/><path d="M12 18h.01"/>',
    'download': '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
    'save': '<path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7"/><path d="M7 3v4a1 1 0 0 0 1 1h7"/>',
    'pencil': '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .62.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
    'trash-2': '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/>',
    'settings': '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
    'printer': '<path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 9V3a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v6"/><rect x="6" y="14" width="12" height="8" rx="1"/>',
    'file-text': '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
    'image': '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
    'arrow-right': '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
    'arrow-left': '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
    'arrow-up': '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
    'arrow-down': '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
    'chevron-down': '<path d="m6 9 6 6 6-6"/>',
    'send': '<path d="M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z"/><path d="m21.854 2.146-10.94 10.939"/>',
    'thumbs-up': '<path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/>',
    'scale': '<path d="m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="M7 21h10"/><path d="M12 3v18"/><path d="M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"/>',
    'coins': '<circle cx="8" cy="8" r="6"/><path d="M18.09 10.37A6 6 0 1 1 10.34 18"/><path d="M7 6h1v4"/><path d="m16.71 13.88.7.71-2.82 2.82"/>',
    'banknote': '<rect width="20" height="12" x="2" y="6" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/>',
    'target': '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
    'rocket': '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>',
    'snowflake': '<line x1="2" x2="22" y1="12" y2="12"/><line x1="12" x2="12" y1="2" y2="22"/><path d="m20 16-4-4 4-4"/><path d="m4 8 4 4-4 4"/><path d="m16 4-4 4-4-4"/><path d="m8 20 4-4 4 4"/>',
    'flag': '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" x2="4" y1="22" y2="15"/>',
    'ban': '<circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/>',
    'hourglass': '<path d="M5 22h14"/><path d="M5 2h14"/><path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"/><path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"/>',
    'rotate-ccw': '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
    'shuffle': '<path d="m18 14 4-4-4-4"/><path d="m18 2 4 4-4 4"/><path d="M2 18h4"/><path d="M2 6h4"/><path d="M12 18h6"/><path d="M12 6h6"/>',
    'inbox': '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
    'minus': '<path d="M5 12h14"/>',
    'wifi': '<path d="M12 20h.01"/><path d="M2 8.82a15 15 0 0 1 4.17-2.65"/><path d="M10.66 5c4.01-.36 8.14.9 11.34 3.76"/><path d="M16.85 11.25a10 10 0 0 1 2.22 1.68"/><path d="M5 13a10 10 0 0 1 5.24-2.76"/><path d="M8.5 16.5a5 5 0 0 1 7 0"/>',
    'shirt': '<path d="M20.38 3.46 16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z"/>',
    'dumbbell': '<path d="M14.4 14.4 9.6 9.6"/><path d="M18.657 21.485a2 2 0 1 1-2.829-2.828l-1.767 1.768a2 2 0 1 1-2.829-2.829l6.364-6.364a2 2 0 1 1 2.829 2.829l1.767-1.768a2 2 0 1 1 2.828 2.829z"/><path d="m21.5 21.5-1.4-1.4"/><path d="M3.9 3.9 2.5 2.5"/><path d="M6.404 12.768a2 2 0 1 1-2.829-2.829l1.768-1.767a2 2 0 1 1-2.829-2.829l2.828-2.828a2 2 0 1 1 2.829 2.829l1.767-1.768a2 2 0 1 1 2.829 2.829z"/>',
    'baby': '<path d="M9 12h.01"/><path d="M15 12h.01"/><path d="M10 16c.5.3 1.2.5 2 .5s1.5-.2 2-.5"/><path d="M19 6.3a9 9 0 0 1 1.8 3.9 2 2 0 0 1 0 3.6 9 9 0 0 1-17.6 0 2 2 0 0 1 0-3.6A9 9 0 0 1 12 3c2 0 3.5 1.1 3.5 2.5s-.9 2.5-2 2.5c-.8 0-1.5-.4-1.5-1"/>',
    'utensils': '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
    'smartphone': '<rect width="14" height="20" x="5" y="2" rx="2" ry="2"/><path d="M12 18h.01"/>',
    'heart-pulse': '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/><path d="M3.22 12H9.5l.5-1 2 4.5 2-7 1.5 3.5h5.27"/>',
    'music': '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
    'gem': '<path d="M6 3h12l4 6-10 13L2 9Z"/><path d="M11 3 8 9l4 13 4-13-3-6"/><path d="M2 9h20"/>',
    'clipboard-list': '<rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M12 11h4"/><path d="M12 16h4"/><path d="M8 11h.01"/><path d="M8 16h.01"/>',
    'user-round': '<circle cx="12" cy="8" r="5"/><path d="M20 21a8 8 0 0 0-16 0"/>',
    'circle': '<circle cx="12" cy="12" r="10"/>',
    'book-open': '<path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/>',
    'link': '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
    'log-out': '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/>',
    'layout-grid': '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
    'ellipsis': '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
    'store': '<path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7"/><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4"/><path d="M2 7h20"/><path d="M22 7v3a2 2 0 0 1-2 2 2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 16 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 12 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 8 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 4 12a2 2 0 0 1-2-2V7"/>'
  };
function lucide(name, cls) {
  const p = LUCIDE_PATHS[name] || LUCIDE_PATHS.sparkles;
  return '<svg class="ico' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + p + '</svg>';
}

function safeUrl(u) { const v = String(u || '').trim(); return /^https?:\/\//i.test(v) ? v : ''; }
function clamp(v, min, max) { const n = +v || 0; return Math.min(Math.max(n, min), max); }
// So khong neu (trong/0) -> null de giao dien an truong, khong dung gia tri mac dinh gay hieu sai.
function numOrNull(v, min, max) { if (v === null || v === undefined || v === '') return null; const n = +v; if (!Number.isFinite(n) || n <= 0) return null; return Math.min(Math.max(n, min), max); }
function parseJobMeta(desc) {
  const out = { pay_text: '', schedule_text: '' };
  for (const seg of String(desc || '').split(' · ')) {
    const t = seg.trim();
    let m = t.match(/^Thu nhập\/cát-xê(?: theo bài đăng)?:\s*(.+)$/i);
    if (m && !out.pay_text) out.pay_text = m[1].trim();
    m = t.match(/^Lịch(?: live)?:\s*(.+)$/i);
    if (m && !out.schedule_text) out.schedule_text = m[1].trim();
  }
  return out;
}
function decorateJob(j) {
  if (!j) return j;
  const meta = parseJobMeta(j.description);
  return { ...j, duration_min: numOrNull(j.duration_min, 1, 100000), fee: numOrNull(j.fee, 1, 1e12),
    commission: numOrNull(j.commission, 0.01, 100), min_followers: numOrNull(j.min_followers, 1, 1e9),
    pay_text: j.pay_text || meta.pay_text, schedule_text: j.schedule_text || meta.schedule_text };
}
function decorateProduct(p) {
  if (!p) return p;
  return { ...p, price: numOrNull(p.price, 1, 1e12), commission: numOrNull(p.commission, 0.01, 100),
    ads_percent: numOrNull(p.ads_percent, 0.01, 100), min_followers: numOrNull(p.min_followers, 1, 1e9),
    sold: numOrNull(p.sold, 1, 1e12) };
}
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
const NOTIFY_PREF_KEYS = ['messages','invites','feedback','alerts','live','referral','unlock','system'];
function notifyPrefKey(type) {
  const t = String(type || '');
  if (t === 'message') return 'messages';
  if (t.startsWith('invite') || t === 'approved' || t === 'rejected') return 'invites';
  if (t.startsWith('feedback')) return 'feedback';
  if (t === 'match_alert') return 'alerts';
  if (t === 'live_reminder') return 'live';
  if (t === 'referral') return 'referral';
  if (t === 'unlock') return 'unlock';
  return 'system';
}
function parseNotifyPrefs(u) {
  let raw = {};
  try { raw = JSON.parse((u && u.notify_prefs) || '{}') || {}; } catch (e) { raw = {}; }
  const out = {};
  for (const k of NOTIFY_PREF_KEYS) out[k] = raw[k] !== false;
  return out;
}
async function logProfile(env, userId, changes) {
  const list = (changes || []).filter(Boolean);
  if (!list.length) return;
  try {
    await env.DB.prepare('INSERT INTO profile_history (user_id,changes) VALUES (?,?)').bind(userId, list.join(', ')).run();
    await env.DB.prepare("UPDATE users SET profile_updated_at=datetime('now') WHERE id=?").bind(userId).run();
  } catch (e) {}
}
async function feedbackStats(env, userId) {
  const target = await env.DB.prepare('SELECT role FROM users WHERE id=?').bind(userId).first();
  const base = await ratingStats(env, userId);
  const rows = await env.DB.prepare(
    `SELECT f.ratings, f.want_again, (SELECT COUNT(*) FROM feedback_helpful h WHERE h.feedback_id=f.id) AS helpful
     FROM feedbacks f WHERE f.to_user=? AND COALESCE(f.hidden,0)=0
     AND (SELECT COUNT(*) FROM feedbacks f2 WHERE f2.collab_id=f.collab_id AND COALESCE(f2.hidden,0)=0) >= 2`).bind(userId).all()
    .catch(async () => env.DB.prepare(
      `SELECT f.ratings, f.want_again, 0 AS helpful FROM feedbacks f WHERE f.to_user=? AND COALESCE(f.hidden,0)=0
       AND (SELECT COUNT(*) FROM feedbacks f2 WHERE f2.collab_id=f.collab_id AND COALESCE(f2.hidden,0)=0) >= 2`).bind(userId).all());
  const critKeys = target ? Object.keys(CRITERIA[target.role === 'koc' ? 'seller' : 'koc']) : [];
  const critLabels = target ? CRITERIA[target.role === 'koc' ? 'seller' : 'koc'] : {};
  const sums = {}, counts = {};
  const dist = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  let helpfulTotal = 0;
  for (const r of rows.results) {
    helpfulTotal += +r.helpful || 0;
    const ratings = JSON.parse(r.ratings);
    const vals = Object.values(ratings);
    const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
    dist[Math.min(5, Math.max(1, Math.round(avg)))]++;
    for (const k of critKeys) if (ratings[k] != null) { sums[k] = (sums[k] || 0) + ratings[k]; counts[k] = (counts[k] || 0) + 1; }
  }
  return { ...base, helpful_total: helpfulTotal, distribution: dist,
    criteria_stats: critKeys.map(k => ({ key: k, label: critLabels[k], avg: counts[k] ? Math.round((sums[k] / counts[k]) * 10) / 10 : null, count: counts[k] || 0 })) };
}
async function notify(env, userId, type, text, tab, dedupeKey) {
  try {
    const u = await env.DB.prepare('SELECT notify_prefs FROM users WHERE id=?').bind(userId).first();
    if (u && parseNotifyPrefs(u)[notifyPrefKey(type)] === false) return;
  } catch (e) {}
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
        'Việc phù hợp: sản phẩm mới "' + product.name + '" (' + (product.category || 'chưa rõ ngành') + (product.commission ? ', hoa hồng ' + product.commission + '%' : '') + (product.ads_percent ? ', ads ' + product.ads_percent + '%' : '') + ') của ' + seller.name + ' khớp cảnh báo của bạn. Vào mục Sản phẩm để đăng ký review.',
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
        'Job live phù hợp: "' + job.title + '" (' + (job.category || 'chưa rõ ngành') + (job.fee ? ', cát-xê ' + (+job.fee).toLocaleString('vi-VN') + 'đ' : '') + (job.commission ? ', hoa hồng live ' + job.commission + '%' : '') + ') của ' + seller.name + ' khớp cảnh báo của bạn. Vào mục Job Live để ứng tuyển.',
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
        'KOC phù hợp mới: ' + koc.name + ' (' + (koc.niche || 'chưa rõ ngành') + ', ' + (+koc.followers || 0).toLocaleString('vi-VN') + ' follower' + (koc.accepts_live ? ', nhận live' : '') + ') khớp tiêu chí của bạn. Vào mục KOC để xem hồ sơ.',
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
  unlock: { user: [30, 3600, 900], ip: [60, 3600, 900] },
  upload: { user: [40, 86400, 3600], ip: [80, 86400, 3600] },
  payment_order: { user: [10, 3600, 900], ip: [20, 3600, 900] },
  password_reset: { ip: [5, 3600, 1800] },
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
        'Nhắc lịch live: "' + j.title + '" ' + whenText + ' (' + j.live_at_label + (j.online ? ', online' : (j.location ? ', ' + j.location : '')) + ').' + partner,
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
  if ((see || u.contact_visibility === 'public') && !u.source_label) out.zalo = u.zalo || '';
  out.contact_public = u.contact_visibility === 'public' && !u.source_label && !!u.zalo;
  // Ho so cong dong co SDT/Zalo tu ghi trong bai goc (contact_visibility='seller'):
  // chi nha ban hang da dang nhap + admin thay so day du, khong tru credit.
  // Khach/KOC chi biet la co SDT/Zalo, so khong nam trong API cong khai.
  out.has_source_contact = !!(u.source_label && u.zalo);
  out.source_contact_visible = false;
  if (out.has_source_contact && viewer && (viewer.role === 'seller' || isAdminUser(env, viewer))) {
    out.zalo = u.zalo;
    out.source_contact_visible = true;
  }
  if (viewer && viewer.id === u.id) { out.email = u.email; out.credits = u.credits; out.zalo = u.zalo || ''; out.is_admin = isAdminUser(env, u) ? 1 : 0; out.referral_code = u.referral_code || ''; out.notify_prefs = parseNotifyPrefs(u); }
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
// Gui email dat lai mat khau qua Resend khi da cau hinh RESEND_API_KEY + EMAIL_FROM.
// Chua cau hinh thi tra false, khong gia vo da gui (xem README muc Quen mat khau).
function resetEmailConfigured(env) { return !!(env.RESEND_API_KEY && env.EMAIL_FROM); }
async function sendResetEmail(env, toEmail, link) {
  if (!resetEmailConfigured(env)) return false;
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + env.RESEND_API_KEY },
      body: JSON.stringify({
        from: env.EMAIL_FROM, to: [toEmail],
        subject: 'Đặt lại mật khẩu BookAff',
        html: '<p>Bạn vừa yêu cầu đặt lại mật khẩu BookAff.</p><p><a href="' + link + '">Bấm vào đây để đặt mật khẩu mới</a> (link dùng một lần, hết hạn sau 45 phút).</p><p>Nếu bạn không yêu cầu, hãy bỏ qua email này.</p>',
        text: 'Đặt lại mật khẩu BookAff: ' + link + ' (link dùng một lần, hết hạn sau 45 phút). Nếu bạn không yêu cầu, hãy bỏ qua email này.',
      }),
    });
    return r.ok;
  } catch (e) { return false; }
}

// ---------- Dang nhap Google / Facebook (OAuth) ----------
const OAUTH_PROVIDERS = {
  google: { label: 'Google', idEnv: 'GOOGLE_CLIENT_ID', secretEnv: 'GOOGLE_CLIENT_SECRET' },
  facebook: { label: 'Facebook', idEnv: 'FACEBOOK_APP_ID', secretEnv: 'FACEBOOK_APP_SECRET' },
};
function oauthConfig(env, provider) {
  const p = OAUTH_PROVIDERS[provider];
  if (!p) return null;
  const clientId = String(env[p.idEnv] || '').trim();
  const clientSecret = String(env[p.secretEnv] || '').trim();
  return { ...p, clientId, clientSecret, configured: !!(clientId && clientSecret) };
}
function oauthRedirectUri(url, provider) { return url.origin + '/auth/' + provider + '/callback'; }
function cookieValue(req, name) {
  const m = (req.headers.get('cookie') || '').match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  return m ? decodeURIComponent(m[1]) : '';
}
function authPage(title, bodyHtml, status = 200, extraHeaders = {}) {
  return new Response(`<!doctype html><html lang="vi"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@400;500;600;700&display=swap"><title>${escHtml(title)} | BookAff</title>
<style>:root{--brand:#FE2C55;--ink:#111318;--muted:#6B7280;--line:#ECEDF0;--bg:#F7F7F9;--card:#FFFFFF}body{font-family:'Be Vietnam Pro',system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;font-size:15px;background:var(--bg);color:var(--ink);margin:0;padding:24px 16px}.ico{width:18px;height:18px;vertical-align:-3px}
.wrap{max-width:560px;margin:6vh auto;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:32px 24px;box-shadow:0 1px 2px rgba(0,0,0,.04),0 4px 16px rgba(0,0,0,.04);text-align:center}
h1{font-size:26px;margin:0 0 8px}h1 span{color:#fe2c55}p{color:#374151;line-height:1.55}
.btn{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;box-sizing:border-box;min-height:64px;padding:16px;border:0;border-radius:12px;font-size:17px;font-weight:700;cursor:pointer;margin:12px 0;text-decoration:none;font-family:inherit}
.btn-koc{background:var(--brand);color:#fff}.btn-seller{background:var(--ink);color:#fff}
.btn-back{background:#fff;color:#16181d;border:1.5px solid #d1d5db;min-height:52px;padding:14px;font-size:16px}
.avatar{width:88px;height:88px;border-radius:50%;object-fit:cover;margin:8px auto}
.muted{color:#6b7280;font-size:14px}.hint{outline:3px solid rgba(254,44,85,.45);outline-offset:2px}</style></head>
<body><div class="wrap"><h1>Book<span>Aff</span></h1>${bodyHtml}</div></body></html>`,
    { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', ...extraHeaders } });
}
function oauthNotConfiguredPage(provider) {
  const label = OAUTH_PROVIDERS[provider].label;
  return authPage('Đăng nhập ' + label + ' sắp mở',
    `<h2>Đăng nhập bằng ${label} sắp mở</h2>
     <p>Quản trị BookAff đang cấu hình đăng nhập ${label}. Bạn đăng nhập/đăng ký bằng email trước nhé — khi mở, tài khoản cùng email sẽ tự liên kết, không mất dữ liệu.</p>
     <a class="btn btn-koc" href="/?tab=dashboard">Về BookAff đăng nhập bằng email</a>`, 503);
}
async function fetchOAuthProfile(env, provider, code, url) {
  const cfg = oauthConfig(env, provider);
  const redirectUri = oauthRedirectUri(url, provider);
  if (provider === 'google') {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code, client_id: cfg.clientId, client_secret: cfg.clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code' }),
    });
    const token = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !token.access_token) throw new Error('Google không xác nhận được phiên đăng nhập. Hãy thử lại.');
    if (token.id_token) {
      const infoRes = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token.id_token));
      const info = await infoRes.json().catch(() => ({}));
      if (!infoRes.ok || info.aud !== cfg.clientId || !['accounts.google.com', 'https://accounts.google.com'].includes(info.iss))
        throw new Error('Token Google không hợp lệ.');
      if (String(info.email_verified) !== 'true') throw new Error('Email Google chưa được xác minh nên chưa đăng nhập được.');
    }
    const meRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { authorization: 'Bearer ' + token.access_token } });
    const me = await meRes.json().catch(() => ({}));
    if (!meRes.ok || !me.sub || !me.email) throw new Error('Không lấy được thông tin tài khoản Google.');
    if (me.email_verified === false) throw new Error('Email Google chưa được xác minh nên chưa đăng nhập được.');
    return { providerId: String(me.sub), email: String(me.email).toLowerCase(), name: String(me.name || '').slice(0, 120), avatarUrl: safeUrl(me.picture || '') };
  }
  const tokenUrl = 'https://graph.facebook.com/v21.0/oauth/access_token?' + new URLSearchParams({
    client_id: cfg.clientId, client_secret: cfg.clientSecret, redirect_uri: redirectUri, code });
  const tokenRes = await fetch(tokenUrl);
  const token = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !token.access_token) throw new Error('Facebook không xác nhận được phiên đăng nhập. Hãy thử lại.');
  const debugUrl = 'https://graph.facebook.com/v21.0/debug_token?' + new URLSearchParams({
    input_token: token.access_token, access_token: cfg.clientId + '|' + cfg.clientSecret });
  const debugRes = await fetch(debugUrl);
  const debug = await debugRes.json().catch(() => ({}));
  const data = debug.data || {};
  if (!debugRes.ok || !data.is_valid || String(data.app_id) !== cfg.clientId || !data.user_id)
    throw new Error('Token Facebook không hợp lệ.');
  const meRes = await fetch('https://graph.facebook.com/v21.0/me?fields=id,name,email,picture.type(large)&access_token=' + encodeURIComponent(token.access_token));
  const me = await meRes.json().catch(() => ({}));
  if (!meRes.ok || !me.id || String(me.id) !== String(data.user_id)) throw new Error('Không lấy được thông tin tài khoản Facebook.');
  if (!me.email) throw new Error('Tài khoản Facebook chưa chia sẻ email. Hãy cấp quyền email khi đăng nhập Facebook, hoặc đăng ký bằng email trước.');
  const pic = me.picture && me.picture.data && me.picture.data.url ? me.picture.data.url : '';
  return { providerId: String(me.id), email: String(me.email).toLowerCase(), name: String(me.name || '').slice(0, 120), avatarUrl: safeUrl(pic) };
}
async function saveOAuthAvatar(env, userId, avatarUrl) {
  if (!env.IMAGES || !avatarUrl) return;
  try {
    const user = await env.DB.prepare('SELECT avatar_key FROM users WHERE id=?').bind(userId).first();
    if (!user || user.avatar_key) return;
    const res = await fetch(avatarUrl);
    if (!res.ok) return;
    const contentType = (res.headers.get('content-type') || '').split(';')[0].trim();
    const ext = IMAGE_TYPES[contentType];
    if (!ext) return;
    const buf = await res.arrayBuffer();
    if (!buf.byteLength || buf.byteLength > 5 * 1024 * 1024) return;
    const key = `avatars/${userId}/oauth-${randHex(6)}.${ext}`;
    await env.IMAGES.put(key, buf, { httpMetadata: { contentType } });
    await env.DB.prepare('UPDATE users SET avatar_key=? WHERE id=? AND COALESCE(avatar_key,\'\')=\'\'').bind(key, userId).run();
  } catch (e) {}
}
async function linkOAuthIdentity(env, userId, provider, profile) {
  await env.DB.prepare(
    `INSERT INTO auth_identities (user_id,provider,provider_id,email) VALUES (?,?,?,?)
     ON CONFLICT(provider,provider_id) DO UPDATE SET email=excluded.email`
  ).bind(userId, provider, profile.providerId, profile.email).run();
  await env.DB.prepare('UPDATE users SET auth_provider=?, auth_provider_id=? WHERE id=?').bind(provider, profile.providerId, userId).run();
  await saveOAuthAvatar(env, userId, profile.avatarUrl);
}
async function oauthLoginRedirect(env, user, dest) {
  const cookie = await makeSession(env, user.id);
  return new Response(null, { status: 302, headers: {
    location: dest, 'set-cookie': cookie,
    'cache-control': 'no-store',
  } });
}
async function handleOAuth(req, env, url) {
  const m = url.pathname.match(/^\/auth\/(google|facebook)\/(start|callback)$/);
  const complete = url.pathname === '/auth/complete';
  if (!m && !complete) return null;
  if (complete) {
    if (req.method !== 'POST') return authPage('Chọn vai trò', '<p>Hãy đăng nhập bằng Google/Facebook trước.</p><a class="btn btn-back" href="/">Về BookAff</a>', 405);
    const form = await req.formData().catch(() => null);
    const role = form ? String(form.get('role') || '') : '';
    const token = cookieValue(req, 'oauth_pending');
    const formToken = form ? String(form.get('pending_token') || '') : '';
    if (!['seller', 'koc'].includes(role) || !token || token !== formToken)
      return authPage('Phiên đăng nhập hết hạn', '<p>Phiên chọn vai trò đã hết hạn. Hãy đăng nhập bằng Google/Facebook lại nhé.</p><a class="btn btn-koc" href="/">Về BookAff</a>', 400);
    const tokenHash = await sha256Hex(token);
    const pending = await env.DB.prepare('SELECT * FROM oauth_pending WHERE token_hash=?').bind(tokenHash).first().catch(() => null);
    if (!pending || pending.expires_at < Math.floor(Date.now() / 1000))
      return authPage('Phiên đăng nhập hết hạn', '<p>Phiên chọn vai trò đã hết hạn. Hãy đăng nhập bằng Google/Facebook lại nhé.</p><a class="btn btn-koc" href="/">Về BookAff</a>', 400);
    const profile = { providerId: pending.provider_id, email: pending.email, name: pending.name, avatarUrl: pending.avatar_url };
    let user = await env.DB.prepare('SELECT u.* FROM auth_identities a JOIN users u ON u.id=a.user_id WHERE a.provider=? AND a.provider_id=?')
      .bind(pending.provider, pending.provider_id).first().catch(() => null);
    if (!user) user = await env.DB.prepare('SELECT * FROM users WHERE email=?').bind(pending.email).first();
    if (!user) {
      const salt = randHex(16);
      const hash = await hashPassword(randHex(24), salt);
      const r = await env.DB.prepare(
        `INSERT INTO users (role,name,email,pass_hash,salt,credits,auth_provider,auth_provider_id) VALUES (?,?,?,?,?,10,?,?)`
      ).bind(role, pending.name || (role === 'seller' ? 'Nhà bán hàng BookAff' : 'KOC BookAff'), pending.email, hash, salt, pending.provider, pending.provider_id).run();
      user = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(r.meta.last_row_id).first();
      await ledgerBonus(env, user.id, 10, 'bonus', 'register:' + user.id, 'Tặng credit đăng ký mới');
      try { await ensureReferralCode(env, user); } catch (e) {}
      const refCode = String(pending.ref_code || '').trim().toUpperCase();
      if (refCode) {
        try {
          const referrer = await env.DB.prepare("SELECT * FROM users WHERE referral_code=? AND COALESCE(source_label,'')='' AND COALESCE(hidden,0)=0").bind(refCode).first();
          if (referrer && referrer.id !== user.id && String(referrer.email).toLowerCase() !== pending.email) {
            await env.DB.batch([
              env.DB.prepare('INSERT INTO referrals (referrer_id,referee_id,code,reward_each) VALUES (?,?,?,?)').bind(referrer.id, user.id, refCode, REFERRAL_REWARD),
              env.DB.prepare('UPDATE users SET credits=credits+?, referred_by=? WHERE id=?').bind(REFERRAL_REWARD, referrer.id, user.id),
              env.DB.prepare('UPDATE users SET credits=credits+? WHERE id=?').bind(REFERRAL_REWARD, referrer.id),
            ]);
            await ledgerBonus(env, user.id, REFERRAL_REWARD, 'referral', 'referral:' + user.id, 'Thưởng giới thiệu bạn bè');
            await ledgerBonus(env, referrer.id, REFERRAL_REWARD, 'referral', 'referral:' + referrer.id + ':' + user.id, 'Thưởng giới thiệu bạn bè');
            await notify(env, referrer.id, 'referral', user.name + ' đã đăng ký BookAff qua link giới thiệu của bạn. Cả hai được thưởng ' + REFERRAL_REWARD + ' credit.', 'dashboard');
          }
        } catch (e) {}
      }
      if (role === 'koc') { try { await alertKocMatches(env, user); } catch (e) {} }
    }
    await linkOAuthIdentity(env, user.id, pending.provider, profile);
    await env.DB.prepare('DELETE FROM oauth_pending WHERE token_hash=?').bind(tokenHash).run().catch(() => {});
    const dest = user.role === 'seller' ? '/?tab=products&post=1&auth=welcome' : '/?tab=dashboard&auth=welcome';
    const res = await oauthLoginRedirect(env, user, dest);
    res.headers.append('set-cookie', 'oauth_pending=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0');
    return res;
  }
  const provider = m[1], action = m[2];
  const cfg = oauthConfig(env, provider);
  if (action === 'start') {
    if (!cfg.configured) return oauthNotConfiguredPage(provider);
    const state = randHex(24);
    const roleHint = ['seller', 'koc'].includes(url.searchParams.get('role')) ? url.searchParams.get('role') : '';
    const ref = String(url.searchParams.get('ref') || '').slice(0, 32);
    const me = await currentUser(req, env);
    const stateValue = [state, roleHint, ref, me ? 'link' : ''].join('|');
    const redirectUri = oauthRedirectUri(url, provider);
    const authUrl = provider === 'google'
      ? 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
          client_id: cfg.clientId, redirect_uri: redirectUri, response_type: 'code',
          scope: 'openid email profile', access_type: 'online', prompt: 'select_account', state })
      : 'https://www.facebook.com/v21.0/dialog/oauth?' + new URLSearchParams({
          client_id: cfg.clientId, redirect_uri: redirectUri, response_type: 'code',
          scope: 'email,public_profile', state });
    return new Response(null, { status: 302, headers: {
      location: authUrl, 'cache-control': 'no-store',
      'set-cookie': `oauth_state=${encodeURIComponent(stateValue)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=600`,
    } });
  }
  // callback
  const clearState = 'oauth_state=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0';
  if (!cfg.configured) return oauthNotConfiguredPage(provider);
  const stateCookie = cookieValue(req, 'oauth_state');
  const [savedState, roleHint, refCode, mode] = stateCookie.split('|');
  const state = url.searchParams.get('state') || '';
  if (!savedState || state !== savedState)
    return authPage('Đăng nhập chưa hoàn tất', '<p>Phiên đăng nhập không khớp (state). Hãy thử đăng nhập lại từ BookAff.</p><a class="btn btn-koc" href="/">Về BookAff</a>', 400, { 'set-cookie': clearState });
  if (url.searchParams.get('error'))
    return authPage('Đã hủy đăng nhập', `<p>Bạn đã hủy đăng nhập bằng ${cfg.label}. Bạn vẫn đăng nhập bằng email được.</p><a class="btn btn-back" href="/">Về BookAff</a>`, 400, { 'set-cookie': clearState });
  const code = url.searchParams.get('code') || '';
  if (!code) return authPage('Đăng nhập chưa hoàn tất', '<p>Thiếu mã xác nhận từ ' + cfg.label + '. Hãy thử lại.</p><a class="btn btn-koc" href="/">Về BookAff</a>', 400, { 'set-cookie': clearState });
  let profile;
  try { profile = await fetchOAuthProfile(env, provider, code, url); }
  catch (e) { return authPage('Đăng nhập ' + cfg.label + ' chưa được', '<p>' + escHtml(e.message) + '</p><a class="btn btn-koc" href="/">Về BookAff</a>', 401, { 'set-cookie': clearState }); }
  const me = await currentUser(req, env);
  const identity = await env.DB.prepare('SELECT u.* FROM auth_identities a JOIN users u ON u.id=a.user_id WHERE a.provider=? AND a.provider_id=?')
    .bind(provider, profile.providerId).first().catch(() => null);
  if (me && mode === 'link') {
    if (identity && identity.id !== me.id)
      return authPage('Tài khoản đã liên kết nơi khác', `<p>Tài khoản ${cfg.label} này đã liên kết với một tài khoản BookAff khác.</p><a class="btn btn-back" href="/?tab=dashboard">Về Khu vực của tôi</a>`, 409, { 'set-cookie': clearState });
    const own = await env.DB.prepare('SELECT id FROM auth_identities WHERE user_id=? AND provider=?').bind(me.id, provider).first().catch(() => null);
    if (own && !identity)
      return authPage('Đã liên kết ' + cfg.label, `<p>Tài khoản BookAff của bạn đã liên kết một tài khoản ${cfg.label} khác.</p><a class="btn btn-back" href="/?tab=dashboard">Về Khu vực của tôi</a>`, 409, { 'set-cookie': clearState });
    await linkOAuthIdentity(env, me.id, provider, profile);
    return new Response(null, { status: 302, headers: { location: '/?tab=dashboard&auth=linked', 'set-cookie': clearState, 'cache-control': 'no-store' } });
  }
  if (identity) {
    if (identity.hidden) return authPage('Tài khoản đã bị ẩn', '<p>Tài khoản BookAff này hiện không đăng nhập được.</p><a class="btn btn-back" href="/">Về BookAff</a>', 403, { 'set-cookie': clearState });
    await linkOAuthIdentity(env, identity.id, provider, profile);
    const res = await oauthLoginRedirect(env, identity, identity.role === 'seller' ? '/?tab=products' : '/?tab=dashboard');
    res.headers.append('set-cookie', clearState);
    return res;
  }
  const byEmail = await env.DB.prepare('SELECT * FROM users WHERE email=?').bind(profile.email).first();
  if (byEmail && !byEmail.source_label) {
    if (byEmail.hidden) return authPage('Tài khoản đã bị ẩn', '<p>Tài khoản BookAff này hiện không đăng nhập được.</p><a class="btn btn-back" href="/">Về BookAff</a>', 403, { 'set-cookie': clearState });
    await linkOAuthIdentity(env, byEmail.id, provider, profile);
    const res = await oauthLoginRedirect(env, byEmail, byEmail.role === 'seller' ? '/?tab=products&auth=linked' : '/?tab=dashboard&auth=linked');
    res.headers.append('set-cookie', clearState);
    return res;
  }
  // Nguoi moi: chon vai tro KOC / Nha ban hang
  const pendingToken = randHex(32);
  const tokenHash = await sha256Hex(pendingToken);
  await env.DB.prepare('DELETE FROM oauth_pending WHERE expires_at<?').bind(Math.floor(Date.now() / 1000)).run().catch(() => {});
  await env.DB.prepare(
    'INSERT INTO oauth_pending (token_hash,provider,provider_id,email,name,avatar_url,role_hint,ref_code,expires_at) VALUES (?,?,?,?,?,?,?,?,?)'
  ).bind(tokenHash, provider, profile.providerId, profile.email, profile.name, profile.avatarUrl, roleHint || '', refCode || '',
    Math.floor(Date.now() / 1000) + 900).run();
  const firstName = escHtml((profile.name || '').split(' ')[0] || 'bạn');
  return authPage('Chọn vai trò trên BookAff',
    `${profile.avatarUrl ? `<img class="avatar" src="${escHtml(profile.avatarUrl)}" alt="">` : ''}
     <h2>Chào ${firstName}! Bạn tham gia BookAff với vai trò nào?</h2>
     <p>Đăng nhập bằng ${cfg.label} thành công. Chọn vai trò để tạo tài khoản — sau này bạn tự sửa hồ sơ được.</p>
     <form method="POST" action="/auth/complete">
       <input type="hidden" name="pending_token" value="${pendingToken}">
       <button class="btn btn-koc ${roleHint === 'koc' ? 'hint' : ''}" name="role" value="koc">${lucide('clapperboard')} Tôi là KOC — nhận việc review &amp; live</button>
       <button class="btn btn-seller ${roleHint === 'seller' ? 'hint' : ''}" name="role" value="seller">${lucide('shopping-bag')} Tôi là nhà bán hàng — đăng sản phẩm tuyển KOC</button>
     </form>
     <p class="muted">Nhà bán hàng đăng sản phẩm ngay sau bước này, không chờ admin duyệt.</p>`, 200, {
      'set-cookie': `oauth_pending=${pendingToken}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=900`,
    });
}

const IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
async function handleUpload(req, env, url, me) {
  if (!me) return err('Chưa đăng nhập', 401);
  if (!env.IMAGES) return err('Kho ảnh R2 chưa được bật/kết nối. Hãy bật R2 trong Cloudflare Dashboard rồi deploy lại kèm binding IMAGES.', 503);
  const kind = url.searchParams.get('kind');
  const contentType = (req.headers.get('content-type') || '').split(';')[0].trim();
  const ext = IMAGE_TYPES[contentType];
  if (!ext) return err('Chỉ nhận ảnh JPG, PNG, WebP hoặc GIF');
  const limitedUp = await rateCheck(env, req, me, 'upload');
  if (limitedUp) return limitedUp;
  const bufRaw = await req.arrayBuffer();
  if (!bufRaw.byteLength) return err('File ảnh trống');
  if (bufRaw.byteLength > 5 * 1024 * 1024) return err('Ảnh tối đa 5MB');
  const sniffed = sniffImage(bufRaw);
  if (!sniffed || sniffed !== contentType) return err('File không phải ảnh JPG/PNG/WebP/GIF thật, đã chặn');
  const buf = stripImageMetadata(bufRaw, sniffed);
  let key;
  if (kind === 'avatar' || kind === 'cover') {
    key = `${kind === 'cover' ? 'covers' : 'avatars'}/${me.id}/${randHex(8)}.${ext}`;
    await env.IMAGES.put(key, buf, { httpMetadata: { contentType } });
    await env.DB.prepare(kind === 'cover' ? 'UPDATE users SET cover_key=? WHERE id=?' : 'UPDATE users SET avatar_key=? WHERE id=?').bind(key, me.id).run();
    await logProfile(env, me.id, [kind === 'cover' ? 'Ảnh bìa' : 'Ảnh đại diện']);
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


// Bulk seller info cho danh sach san pham/job live: tranh N+1 query, tai nhanh tren mang di dong.
async function sellerBulk(env, viewer, sellerIds) {
  const ids = [...new Set(sellerIds.filter(Boolean))];
  const out = { sellers: new Map(), ratings: new Map(), productCounts: new Map(), contact: new Set() };
  if (!ids.length) return out;
  const ph = ids.map(() => '?').join(',');
  const [sellerRows, fbRows, pcRows, unlockRows, collabRows] = await Promise.all([
    env.DB.prepare(`SELECT * FROM users WHERE id IN (${ph})`).bind(...ids).all(),
    env.DB.prepare(`SELECT f.to_user, f.ratings, f.want_again FROM feedbacks f WHERE f.to_user IN (${ph}) AND COALESCE(f.hidden,0)=0
       AND (SELECT COUNT(*) FROM feedbacks f2 WHERE f2.collab_id=f.collab_id AND COALESCE(f2.hidden,0)=0) >= 2`).bind(...ids).all().catch(() => ({ results: [] })),
    env.DB.prepare(`SELECT seller_id, COUNT(*) AS n FROM products WHERE seller_id IN (${ph}) GROUP BY seller_id`).bind(...ids).all(),
    viewer ? env.DB.prepare(`SELECT target_id FROM contact_unlocks WHERE user_id=? AND target_id IN (${ph})`).bind(viewer.id, ...ids).all() : Promise.resolve({ results: [] }),
    viewer ? env.DB.prepare(`SELECT seller_id, koc_id FROM collaborations WHERE (seller_id=? AND koc_id IN (${ph})) OR (koc_id=? AND seller_id IN (${ph}))`).bind(viewer.id, ...ids, viewer.id, ...ids).all() : Promise.resolve({ results: [] }),
  ]);
  for (const u of sellerRows.results) out.sellers.set(u.id, u);
  try {
    const agg = new Map();
    for (const r of fbRows.results) {
      const vals = Object.values(JSON.parse(r.ratings));
      const a = agg.get(r.to_user) || { sum: 0, n: 0, again: 0 };
      a.sum += vals.reduce((x, y) => x + y, 0) / vals.length; a.n++; if (r.want_again) a.again++;
      agg.set(r.to_user, a);
    }
    for (const [uid, a] of agg) out.ratings.set(uid, { rating: Math.round((a.sum / a.n) * 10) / 10, feedback_count: a.n, want_again_pct: Math.round((a.again / a.n) * 100) });
  } catch (e) {}
  for (const r of pcRows.results) out.productCounts.set(r.seller_id, r.n);
  if (viewer) {
    if (ids.includes(viewer.id)) out.contact.add(viewer.id);
    for (const r of unlockRows.results) out.contact.add(r.target_id);
    for (const r of collabRows.results) out.contact.add(r.seller_id === viewer.id ? r.koc_id : r.seller_id);
  }
  return out;
}

// Dot 8: cham diem goi y KOC phu hop chi tu truong that; Chua ro = trung lap.
function matchScore(product, u) {
  const norm = v => String(v || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd');
  const tokens = norm(product.category).split(/[,/&·\-–—]/).map(x => x.trim()).filter(x => x.length >= 3);
  const niches = [norm(u.niche), norm(u.niche_secondary)].filter(Boolean);
  let score = 0; const reasons = [];
  const catHit = tokens.some(t => niches.some(n => n.includes(t) || t.includes(n)));
  if (catHit) { score += 50; reasons.push('Cùng ngành' + (u.niche ? ': ' + u.niche : '')); }
  else if (!tokens.length || !niches.length) { score += 10; }
  if (u.accepts_live) { score += 20; reasons.push(u.source_label ? 'Có hoạt động live (theo kênh)' : 'Nhận live'); }
  else if (u.source_label) { score += 5; }
  const minF = +product.min_followers || 0, fol = +u.followers || 0;
  if (minF && fol && fol >= minF) { score += 20; reasons.push('Đủ follower tối thiểu (' + fol.toLocaleString('vi-VN') + ')'); }
  else if (minF && !fol) { score += 5; }
  else if (fol) { score += Math.min(10, Math.floor(Math.log10(fol))); reasons.push(fol.toLocaleString('vi-VN') + ' follower'); }
  return { score, reasons };
}

// ---------- Dot 8: thanh toan (VietQR uu tien + MoMo + VNPay + ZaloPay) ----------
const DEFAULT_PACKAGES = [
  { id: 'p50', amount_vnd: 50000, credits: 50, bonus_credits: 0 },
  { id: 'p100', amount_vnd: 100000, credits: 100, bonus_credits: 5 },
  { id: 'p200', amount_vnd: 200000, credits: 200, bonus_credits: 20 },
  { id: 'p500', amount_vnd: 500000, credits: 500, bonus_credits: 75 },
  { id: 'p1000', amount_vnd: 1000000, credits: 1000, bonus_credits: 200 },
];
const SERVICE_PRICES = [{ key: 'unlock_contact', label: 'Mở liên hệ Zalo của KOC / nhà bán hàng', credits: UNLOCK_COST }];
async function paymentConfig(env) {
  let packages = DEFAULT_PACKAGES, bank = null;
  try {
    const rows = (await env.DB.prepare("SELECT key,value FROM app_settings WHERE key IN ('payment_packages','payment_bank')").all()).results;
    for (const r of rows) {
      try {
        const v = JSON.parse(r.value);
        if (r.key === 'payment_packages' && Array.isArray(v) && v.length) packages = v;
        if (r.key === 'payment_bank' && v && v.bank_bin && v.account_number) bank = v;
      } catch (e) {}
    }
  } catch (e) {}
  if (!bank && (env.VIETQR_BANK_BIN || env.BANK_BIN) && (env.VIETQR_ACCOUNT_NUMBER || env.BANK_ACCOUNT_NUMBER)) {
    bank = { bank_bin: String(env.VIETQR_BANK_BIN || env.BANK_BIN), account_number: String(env.VIETQR_ACCOUNT_NUMBER || env.BANK_ACCOUNT_NUMBER),
      account_name: String(env.VIETQR_ACCOUNT_NAME || env.BANK_ACCOUNT_NAME || ''), bank_name: String(env.VIETQR_BANK_NAME || env.BANK_NAME || '') };
  }
  const gateways = {
    vietqr: { configured: !!bank, label: 'Chuyển khoản VietQR' },
    momo: { configured: !!(env.MOMO_PARTNER_CODE && env.MOMO_ACCESS_KEY && env.MOMO_SECRET_KEY), label: 'MoMo' },
    vnpay: { configured: !!(env.VNPAY_TMN_CODE && env.VNPAY_HASH_SECRET), label: 'VNPay' },
    zalopay: { configured: !!(env.ZALOPAY_APP_ID && env.ZALOPAY_KEY1 && env.ZALOPAY_KEY2), label: 'ZaloPay' },
  };
  return { packages, bank, gateways };
}
function publicOrder(o, bank) {
  const out = { id: o.id, code: o.code, package_id: o.package_id, amount_vnd: o.amount_vnd,
    credits: o.credits, bonus_credits: o.bonus_credits, total_credits: o.credits + o.bonus_credits,
    method: o.method, status: o.status, created_at: o.created_at, expires_at: o.expires_at, paid_at: o.paid_at || '' };
  if (o.method === 'bank') {
    out.transfer_content = 'BOOKAFF ' + o.code;
    out.bank_configured = !!bank;
    if (bank) {
      out.bank = { bank_bin: bank.bank_bin, bank_name: bank.bank_name || '', account_number: bank.account_number, account_name: bank.account_name || '' };
      out.vietqr_url = 'https://img.vietqr.io/image/' + encodeURIComponent(bank.bank_bin) + '-' + encodeURIComponent(bank.account_number) +
        '-compact2.png?amount=' + o.amount_vnd + '&addInfo=' + encodeURIComponent(out.transfer_content) +
        '&accountName=' + encodeURIComponent(bank.account_name || '');
    }
  }
  return out;
}
async function expireOrders(env, userId) {
  try {
    const sql = "UPDATE payment_orders SET status='expired' WHERE status='pending' AND expires_at<>'' AND expires_at < datetime('now')" + (userId ? ' AND user_id=?' : '');
    const stmt = env.DB.prepare(sql);
    await (userId ? stmt.bind(userId) : stmt).run();
  } catch (e) {}
}
// Cong credit dung 1 lan: batch nguyen tu + UNIQUE ledger (kind,ref_type,ref_id).
async function settlePaidOrder(env, order, providerRef, source) {
  const total = (+order.credits || 0) + (+order.bonus_credits || 0);
  const res = await env.DB.batch([
    env.DB.prepare("UPDATE payment_orders SET status='paid', paid_at=datetime('now'), provider_ref=CASE WHEN ?<>'' THEN ? ELSE provider_ref END WHERE id=? AND status IN ('pending','awaiting_review')")
      .bind(providerRef || '', providerRef || '', order.id),
    env.DB.prepare(`UPDATE users SET credits=credits+? WHERE id=?
      AND EXISTS (SELECT 1 FROM payment_orders WHERE id=? AND status='paid')
      AND NOT EXISTS (SELECT 1 FROM credit_ledger WHERE kind='topup' AND ref_type='payment_order' AND ref_id=?)`)
      .bind(total, order.user_id, order.id, order.code),
    env.DB.prepare(`INSERT OR IGNORE INTO credit_ledger (user_id,delta,balance_after,kind,ref_type,ref_id,note)
      SELECT ?, ?, (SELECT credits FROM users WHERE id=?), 'topup', 'payment_order', ?, ?
      WHERE EXISTS (SELECT 1 FROM payment_orders WHERE id=? AND status='paid')`)
      .bind(order.user_id, total, order.user_id, order.code, 'Nạp credit qua ' + order.method + ' (' + source + ')', order.id),
  ]);
  const credited = !!(res[2] && res[2].meta && res[2].meta.changes);
  if (credited) {
    await audit(env, order.user_id, 'payment_paid', order.code, 'method=' + order.method + ' amount=' + order.amount_vnd + ' credits=' + total + ' source=' + source);
    await notify(env, order.user_id, 'payment_paid', 'Đã cộng ' + total + ' credit vào ví BookAff (đơn ' + order.code + ').', 'wallet');
  }
  return credited;
}
async function failOrder(env, order, status, source) {
  const r = await env.DB.prepare("UPDATE payment_orders SET status=? WHERE id=? AND status IN ('pending','awaiting_review')").bind(status, order.id).run();
  if (r.meta.changes) await audit(env, order.user_id, 'payment_' + status, order.code, 'source=' + source);
  return !!r.meta.changes;
}
// __PAY_PURE_START__
function phpUrlEncode(v) {
  return encodeURIComponent(String(v)).replace(/%20/g, '+').replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}
function vnpaySignData(params) {
  return Object.keys(params).filter(k => k.startsWith('vnp_') && k !== 'vnp_SecureHash' && k !== 'vnp_SecureHashType' && params[k] !== '' && params[k] != null)
    .sort().map(k => phpUrlEncode(k) + '=' + phpUrlEncode(params[k])).join('&');
}
function momoCreateRaw(f) {
  return 'accessKey=' + f.accessKey + '&amount=' + f.amount + '&extraData=' + (f.extraData || '') + '&ipnUrl=' + f.ipnUrl +
    '&orderId=' + f.orderId + '&orderInfo=' + f.orderInfo + '&partnerCode=' + f.partnerCode + '&redirectUrl=' + f.redirectUrl +
    '&requestId=' + f.requestId + '&requestType=' + f.requestType;
}
function momoIpnRaw(f) {
  return 'accessKey=' + f.accessKey + '&amount=' + f.amount + '&extraData=' + (f.extraData || '') + '&message=' + (f.message || '') +
    '&orderId=' + f.orderId + '&orderInfo=' + (f.orderInfo || '') + '&orderType=' + (f.orderType || '') + '&partnerCode=' + f.partnerCode +
    '&payType=' + (f.payType || '') + '&requestId=' + f.requestId + '&responseTime=' + f.responseTime + '&resultCode=' + f.resultCode + '&transId=' + f.transId;
}
function zaloCreateData(f) {
  return [f.app_id, f.app_trans_id, f.app_user, f.amount, f.app_time, f.embed_data, f.item].join('|');
}
function zaloQueryData(appId, appTransId, key1) { return appId + '|' + appTransId + '|' + key1; }
function vnDateTime(d) {
  const t = new Date(d.getTime() + 7 * 3600 * 1000), pad = n => String(n).padStart(2, '0');
  return '' + t.getUTCFullYear() + pad(t.getUTCMonth() + 1) + pad(t.getUTCDate()) + pad(t.getUTCHours()) + pad(t.getUTCMinutes()) + pad(t.getUTCSeconds());
}
// __PAY_PURE_END__
async function hmacHex(algo, secret, data) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(secret)), { name: 'HMAC', hash: algo }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(String(data)));
  return hex(sig);
}
function timingSafeEq(a, b) {
  a = String(a || ''); b = String(b || '');
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
async function createGatewayPayment(env, req, url, order, method) {
  const origin = url.origin;
  const orderInfo = 'Nap credit BookAff ' + order.code;
  if (method === 'vnpay') {
    const now = new Date();
    const params = { vnp_Version: '2.1.0', vnp_Command: 'pay', vnp_TmnCode: String(env.VNPAY_TMN_CODE),
      vnp_Amount: String(order.amount_vnd * 100), vnp_CurrCode: 'VND', vnp_TxnRef: order.code, vnp_OrderInfo: orderInfo,
      vnp_OrderType: 'other', vnp_Locale: 'vn', vnp_ReturnUrl: origin + '/pay/return/vnpay',
      vnp_IpAddr: clientIp(req) === 'unknown' ? '127.0.0.1' : clientIp(req),
      vnp_CreateDate: vnDateTime(now), vnp_ExpireDate: vnDateTime(new Date(now.getTime() + 30 * 60000)) };
    const hash = await hmacHex('SHA-512', env.VNPAY_HASH_SECRET, vnpaySignData(params));
    const base = env.VNPAY_ENV === 'sandbox' ? 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html' : 'https://vnpayment.vn/paymentv2/vpcpay.html';
    return { pay_url: base + '?' + vnpaySignData(params) + '&vnp_SecureHash=' + hash };
  }
  if (method === 'momo') {
    const f = { accessKey: String(env.MOMO_ACCESS_KEY), amount: order.amount_vnd, extraData: '',
      ipnUrl: origin + '/pay/ipn/momo', orderId: order.code, orderInfo, partnerCode: String(env.MOMO_PARTNER_CODE),
      redirectUrl: origin + '/pay/return/momo', requestId: order.code + '-' + Date.now(), requestType: 'captureWallet' };
    const signature = await hmacHex('SHA-256', env.MOMO_SECRET_KEY, momoCreateRaw(f));
    const endpoint = env.MOMO_ENV === 'sandbox' ? 'https://test-payment.momo.vn/v2/gateway/api/create' : 'https://payment.momo.vn/v2/gateway/api/create';
    const r = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ partnerCode: f.partnerCode, partnerName: 'BookAff', storeId: 'BookAff', requestId: f.requestId,
        amount: f.amount, orderId: f.orderId, orderInfo, redirectUrl: f.redirectUrl, ipnUrl: f.ipnUrl,
        lang: 'vi', requestType: f.requestType, autoCapture: true, extraData: '', signature }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || +d.resultCode !== 0 || !d.payUrl) throw new Error('MoMo chưa tạo được giao dịch' + (d.message ? ': ' + d.message : ''));
    return { pay_url: d.payUrl, deeplink: d.deeplink || '', qr_code_url: d.qrCodeUrl || '' };
  }
  if (method === 'zalopay') {
    const d = new Date(Date.now() + 7 * 3600 * 1000), pad = n => String(n).padStart(2, '0');
    const appTransId = String(d.getUTCFullYear()).slice(2) + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) + '_' + order.code;
    const embed = JSON.stringify({ redirecturl: origin + '/?tab=wallet' });
    const item = JSON.stringify([{ name: 'Credit BookAff', quantity: 1, price: order.amount_vnd }]);
    const f = { app_id: +env.ZALOPAY_APP_ID, app_trans_id: appTransId, app_user: 'bookaff_' + order.user_id,
      amount: order.amount_vnd, app_time: Date.now(), embed_data: embed, item };
    const mac = await hmacHex('SHA-256', env.ZALOPAY_KEY1, zaloCreateData(f));
    await env.DB.prepare('UPDATE payment_orders SET provider_ref=? WHERE id=?').bind(appTransId, order.id).run();
    const endpoint = env.ZALOPAY_ENV === 'sandbox' ? 'https://sb-openapi.zalopay.vn/v2/create' : 'https://openapi.zalopay.vn/v2/create';
    const body = new URLSearchParams({ ...f, app_id: String(f.app_id), amount: String(f.amount), app_time: String(f.app_time),
      description: orderInfo, bank_code: '', callback_url: origin + '/pay/ipn/zalopay', mac });
    const r = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
    const out = await r.json().catch(() => ({}));
    if (!r.ok || +out.return_code !== 1 || !out.order_url) throw new Error('ZaloPay chưa tạo được giao dịch' + (out.return_message ? ': ' + out.return_message : ''));
    return { pay_url: out.order_url, qr_code: out.qr_code || '' };
  }
  throw new Error('Phương thức không hợp lệ');
}

async function ledgerBonus(env, userId, delta, kind, refId, note) {
  try {
    await env.DB.prepare(`INSERT OR IGNORE INTO credit_ledger (user_id,delta,balance_after,kind,ref_type,ref_id,note)
      SELECT ?, ?, (SELECT credits FROM users WHERE id=?), ?, 'bonus', ?, ?`)
      .bind(userId, delta, userId, kind, String(refId), note).run();
  } catch (e) {}
}

// ---------- Xac nhan con ban moi 2 ngay (san pham/job cua nha ban da dang ky) ----------
// Sau 2 ngay ke tu last_confirmed_at: hoi trong web; bam Ngung hoac khong tra loi 24h
// thi an khoi danh sach cong khai (soft-delete, khoi phuc 1 cham). Co hoi cong dong khong ap dung.
let __lifecycleLastRun = 0;
async function runListingLifecycle(env, force) {
  if (!force && Date.now() - __lifecycleLastRun < 300000) return;
  __lifecycleLastRun = Date.now();
  const kinds = [
    { table: 'products', kind: 'product', nameCol: 'name', label: 'Sản phẩm', ask: 'còn bán, còn hàng, còn tuyển KOC không' },
    { table: 'live_jobs', kind: 'live_job', nameCol: 'title', label: 'Job live', ask: 'còn tuyển host livestream không' },
  ];
  await Promise.all(kinds.map(async k => {
    try {
      const dueHide = (await env.DB.prepare(
        `SELECT id,seller_id,${k.nameCol} AS nm,delete_after_at FROM ${k.table}
         WHERE COALESCE(source_label,'')='' AND status='open' AND COALESCE(auto_hidden_at,'')=''
           AND COALESCE(delete_after_at,'')<>'' AND delete_after_at<=datetime('now') LIMIT 50`).all()).results;
      for (const r of dueHide) {
        const upd = await env.DB.prepare(
          `UPDATE ${k.table} SET auto_hidden_at=datetime('now') WHERE id=? AND COALESCE(auto_hidden_at,'')=''`).bind(r.id).run();
        if (upd.meta.changes) await notify(env, r.seller_id, 'listing_hidden',
          `${k.label} "${r.nm}" đã được ẩn khỏi danh sách công khai vì chưa xác nhận còn hiệu lực. Vào Khu vực của tôi bấm "Còn bán / còn tuyển" để hiện lại ngay.`,
          'dashboard', `listing_hidden:${k.kind}:${r.id}:${r.delete_after_at}`);
      }
      const dueAsk = (await env.DB.prepare(
        `SELECT id,seller_id,${k.nameCol} AS nm,COALESCE(NULLIF(last_confirmed_at,''),created_at) AS base FROM ${k.table}
         WHERE COALESCE(source_label,'')='' AND status='open' AND COALESCE(auto_hidden_at,'')=''
           AND COALESCE(confirm_asked_at,'')='' AND COALESCE(delete_after_at,'')=''
           AND COALESCE(NULLIF(last_confirmed_at,''),created_at)<=datetime('now','-2 days') LIMIT 50`).all()).results;
      for (const r of dueAsk) {
        const upd = await env.DB.prepare(
          `UPDATE ${k.table} SET confirm_asked_at=datetime('now'), delete_after_at=datetime('now','+24 hours')
           WHERE id=? AND COALESCE(confirm_asked_at,'')=''`).bind(r.id).run();
        if (upd.meta.changes) await notify(env, r.seller_id, 'listing_confirm',
          `${k.label} "${r.nm}" ${k.ask}? Vào Khu vực của tôi xác nhận trong 24 giờ, nếu không mục này sẽ được ẩn khỏi danh sách công khai.`,
          'dashboard', `listing_confirm:${k.kind}:${r.id}:${r.base}`);
      }
    } catch (e) { /* cot chua migrate thi bo qua, khong lam hong API */ }
  }));
}
async function api(req, env, url) {
  const path = url.pathname;
  const method = req.method;
  const me = await currentUser(req, env);
  if (method !== 'GET' && !sameOrigin(req, url)) return err('Yêu cầu không hợp lệ (khác nguồn)', 403);
  if (method !== 'GET' && path !== '/api/upload' && +(req.headers.get('content-length') || 0) > 262144) return err('Dữ liệu gửi lên quá lớn', 413);
  if (path === '/api/upload' && method === 'POST') return handleUpload(req, env, url, me);
  const body = method === 'GET' ? {} : await req.json().catch(() => ({}));
  if (method === 'GET' && ['/api/products','/api/live-jobs','/api/home','/api/dashboard','/api/search','/api/stats','/api/notifications'].includes(path))
    await runListingLifecycle(env);


  // ---------- Dot 8: tim kiem toan cuc, trang chu chon loc, KOC phu hop ----------
  if (path === '/api/search' && method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim().slice(0, 80);
    if (q.length < 2) return cachedJson(req, me, { q, kocs: [], products: [], jobs: [] });
    const like = '%' + q.replace(/[%_\\]/g, c => '\\' + c) + '%';
    const [kocs, products, jobs] = await Promise.all([
      env.DB.prepare(`SELECT id,name,niche,niche_secondary,area,tiktok,followers,accepts_live,verified,source_label,avatar_key
        FROM users WHERE role='koc' AND COALESCE(hidden,0)=0
        AND (name LIKE ? ESCAPE '\\' OR tiktok LIKE ? ESCAPE '\\' OR niche LIKE ? ESCAPE '\\' OR COALESCE(niche_secondary,'') LIKE ? ESCAPE '\\')
        ORDER BY followers DESC LIMIT 6`).bind(like, like, like, like).all(),
      env.DB.prepare(`SELECT p.id,p.name,p.category,p.commission,p.ads_percent,p.price,p.source_label,p.brand_name,u.name AS seller_name
        FROM products p JOIN users u ON u.id=p.seller_id WHERE p.status='open' AND COALESCE(p.auto_hidden_at,'')='' AND p.created_at >= datetime('now','-30 days')
        AND (p.name LIKE ? ESCAPE '\\' OR p.category LIKE ? ESCAPE '\\' OR COALESCE(p.brand_name,'') LIKE ? ESCAPE '\\')
        ORDER BY p.commission DESC, p.id DESC LIMIT 6`).bind(like, like, like).all(),
      env.DB.prepare(`SELECT j.id,j.title,j.category,j.location,j.online,j.fee,j.commission,j.live_at,j.duration_min,j.description,j.source_label,u.name AS seller_name
        FROM live_jobs j JOIN users u ON u.id=j.seller_id WHERE j.status='open' AND COALESCE(j.auto_hidden_at,'')='' AND j.created_at >= datetime('now','-30 days')
        AND (j.title LIKE ? ESCAPE '\\' OR j.category LIKE ? ESCAPE '\\' OR COALESCE(j.location,'') LIKE ? ESCAPE '\\')
        ORDER BY j.id DESC LIMIT 6`).bind(like, like, like).all(),
    ]);
    return cachedJson(req, me, { q,
      kocs: kocs.results.map(u => ({ ...u, avatar_url: u.avatar_key ? '/img/' + u.avatar_key : '', avatar_key: undefined })),
      products: products.results.map(decorateProduct), jobs: jobs.results.map(decorateJob) });
  }
  if (path === '/api/home' && method === 'GET') {
    const [topProducts, upcoming, latestJobs, liveKocs, favP, favJ] = await Promise.all([
      env.DB.prepare(`SELECT p.id,p.name,p.category,p.price,p.commission,p.ads_percent,p.free_sample,p.spark,p.source_label,p.brand_name,p.image_key,p.created_at,p.season,p.min_followers,p.status,p.source_url,p.koc_needed,p.deadline,p.requirements,p.description,p.key_message,p.dos_donts,p.content_rights,p.sold,u.name AS seller_name,u.avatar_key AS seller_avatar_key
        FROM products p JOIN users u ON u.id=p.seller_id
        WHERE p.status='open' AND COALESCE(p.auto_hidden_at,'')='' AND p.commission>0 AND p.created_at >= datetime('now','-30 days') ORDER BY p.commission DESC, p.ads_percent DESC, p.id DESC LIMIT 6`).all(),
      env.DB.prepare(`SELECT j.id,j.title,j.category,j.location,j.online,j.fee,j.commission,j.live_at,j.duration_min,j.source_label,j.created_at,j.min_followers,j.requirements,j.description,j.product_name,u.name AS seller_name
        FROM live_jobs j JOIN users u ON u.id=j.seller_id
        WHERE j.status='open' AND COALESCE(j.auto_hidden_at,'')='' AND j.live_at<>'' AND j.created_at >= datetime('now','-30 days') ORDER BY j.live_at ASC LIMIT 6`).all(),
      env.DB.prepare(`SELECT j.id,j.title,j.category,j.location,j.online,j.fee,j.commission,j.live_at,j.duration_min,j.source_label,j.created_at,j.min_followers,j.requirements,j.description,j.product_name,u.name AS seller_name
        FROM live_jobs j JOIN users u ON u.id=j.seller_id
        WHERE j.status='open' AND COALESCE(j.auto_hidden_at,'')='' AND j.created_at >= datetime('now','-30 days') ORDER BY j.id DESC LIMIT 6`).all(),
      env.DB.prepare(`SELECT id,name,niche,niche_secondary,area,tiktok,followers,accepts_live,verified,source_label,avatar_key
        FROM users WHERE role='koc' AND accepts_live=1 AND COALESCE(hidden,0)=0
        ORDER BY followers DESC LIMIT 6`).all(),
      favoriteIds(env, me, 'product'),
      favoriteIds(env, me, 'live_job'),
    ]);
    const now = Date.now();
    const future = upcoming.results.filter(j => { const ms = parseLiveAt(j.live_at); return ms && ms + (+j.duration_min || 60) * 60000 > now; });
    const jobList = (future.length ? future : latestJobs.results).map(j => decorateJob({ ...j, category: canonCategory(j.category), live_at_ms: parseLiveAt(j.live_at), is_favorite: favJ.has(j.id) }));
    return cachedJson(req, me, {
      top_products: topProducts.results.map(p => decorateProduct({ ...p, category: canonCategory(p.category), season_label: SEASONS[p.season] || p.season, image_url: p.image_key ? '/img/' + p.image_key : '', image_key: undefined, seller_avatar_url: p.seller_avatar_key ? '/img/' + p.seller_avatar_key : '', seller_avatar_key: undefined, is_favorite: favP.has(p.id) })),
      jobs: jobList, jobs_have_time: future.length > 0,
      live_kocs: liveKocs.results.map(u => ({ ...u, avatar_url: u.avatar_key ? '/img/' + u.avatar_key : '', avatar_key: undefined })),
    });
  }
  const matchKocMatch = path.match(/^\/api\/products\/(\d+)\/matching-kocs$/);
  if (matchKocMatch && method === 'GET') {
    const product = await env.DB.prepare('SELECT id,name,category,min_followers FROM products WHERE id=?').bind(+matchKocMatch[1]).first();
    if (!product) return err('Không tìm thấy sản phẩm', 404);
    const rows = (await env.DB.prepare(`SELECT id,name,niche,niche_secondary,area,tiktok,followers,accepts_live,verified,source_label,avatar_key
      FROM users WHERE role='koc' AND COALESCE(hidden,0)=0 ORDER BY followers DESC LIMIT 300`).all()).results;
    const scored = rows.map(u => ({ u, ...matchScore(product, u) }))
      .filter(x => x.score > 0)
      .sort((a, b) => b.score - a.score || (b.u.followers || 0) - (a.u.followers || 0))
      .slice(0, 6);
    return cachedJson(req, me, { product: { id: product.id, name: product.name, category: product.category || 'Chưa rõ' },
      note: 'Gợi ý theo ngành hàng, hoạt động live và follower đã biết. Hồ sơ tham khảo chưa đăng ký cần liên hệ qua kênh gốc; gợi ý không phải cam kết hiệu quả.',
      kocs: scored.map(x => ({ id: x.u.id, name: x.u.name, niche: x.u.niche, niche_secondary: x.u.niche_secondary,
        area: x.u.area, tiktok: x.u.tiktok, followers: x.u.followers, accepts_live: x.u.accepts_live,
        verified: x.u.verified, source_label: x.u.source_label,
        avatar_url: x.u.avatar_key ? '/img/' + x.u.avatar_key : '',
        match_level: x.score >= 60 ? 'Khớp cao' : x.score >= 35 ? 'Khớp vừa' : 'Có thể phù hợp', reasons: x.reasons })) });
  }

  if (path === '/api/wallet' && method === 'GET') {
    if (!me) return err('Chưa đăng nhập', 401);
    await expireOrders(env, me.id);
    const cfg = await paymentConfig(env);
    const [fresh, orders, ledger] = await Promise.all([
      env.DB.prepare('SELECT credits FROM users WHERE id=?').bind(me.id).first(),
      env.DB.prepare('SELECT * FROM payment_orders WHERE user_id=? ORDER BY id DESC LIMIT 20').bind(me.id).all(),
      env.DB.prepare('SELECT * FROM credit_ledger WHERE user_id=? ORDER BY id DESC LIMIT 50').bind(me.id).all(),
    ]);
    return json({ balance: fresh ? fresh.credits : me.credits, packages: cfg.packages, services: SERVICE_PRICES,
      bank_configured: !!cfg.bank, gateways: cfg.gateways,
      orders: orders.results.map(o => publicOrder(o, cfg.bank)), ledger: ledger.results });
  }
  if (path === '/api/wallet/orders' && method === 'POST') {
    if (!me) return err('Chưa đăng nhập', 401);
    const limited = await rateCheck(env, req, me, 'payment_order');
    if (limited) return limited;
    const cfg = await paymentConfig(env);
    const pkg = cfg.packages.find(p => p.id === String(body.package_id || ''));
    if (!pkg) return err('Gói nạp không hợp lệ');
    const methodPay = String(body.method || 'bank');
    if (!['bank', 'momo', 'vnpay', 'zalopay'].includes(methodPay)) return err('Phương thức thanh toán không hợp lệ');
    if (methodPay !== 'bank' && !cfg.gateways[methodPay].configured)
      return err(cfg.gateways[methodPay].label + ' sắp mở — BookAff chưa cấu hình merchant cho cổng này.', 503);
    await expireOrders(env, me.id);
    const code = 'BA' + randHex(4).toUpperCase();
    const expireMin = methodPay === 'bank' ? 24 * 60 : 30;
    const expires = new Date(Date.now() + expireMin * 60000).toISOString().slice(0, 19).replace('T', ' ');
    const r = await env.DB.prepare(`INSERT INTO payment_orders (code,user_id,package_id,amount_vnd,credits,bonus_credits,method,status,expires_at)
      VALUES (?,?,?,?,?,?,?,'pending',?)`)
      .bind(code, me.id, pkg.id, pkg.amount_vnd, pkg.credits, pkg.bonus_credits || 0, methodPay, expires).run();
    const order = await env.DB.prepare('SELECT * FROM payment_orders WHERE id=?').bind(r.meta.last_row_id).first();
    await audit(env, me.id, 'payment_order_create', code, 'method=' + methodPay + ' amount=' + pkg.amount_vnd);
    let pay = {};
    if (methodPay !== 'bank') {
      try { pay = await createGatewayPayment(env, req, url, order, methodPay); }
      catch (e) {
        await failOrder(env, order, 'failed', 'gateway_create');
        return err(e.message || 'Cổng thanh toán chưa tạo được giao dịch', 502);
      }
    }
    return json({ ok: true, order: publicOrder(order, cfg.bank), ...pay,
      note: methodPay === 'bank'
        ? (cfg.bank ? 'Quét VietQR hoặc chuyển khoản đúng nội dung, rồi bấm "Tôi đã chuyển khoản". Credit được cộng sau khi quản trị viên đối chiếu.'
                    : 'Đơn đã tạo. Tài khoản nhận chuyển khoản đang chờ cấu hình — chưa chuyển tiền cho tới khi BookAff hiện thông tin tài khoản.')
        : 'Đang chuyển tới cổng thanh toán. Credit tự cộng khi cổng xác nhận thành công.' });
  }
  const walletOrderAction = path.match(/^\/api\/wallet\/orders\/(\d+)\/(transferred|cancel|check)$/);
  if (walletOrderAction && method === 'POST') {
    if (!me) return err('Chưa đăng nhập', 401);
    await expireOrders(env, me.id);
    const order = await env.DB.prepare('SELECT * FROM payment_orders WHERE id=? AND user_id=?').bind(+walletOrderAction[1], me.id).first();
    if (!order) return err('Không tìm thấy đơn nạp của bạn', 404);
    const action = walletOrderAction[2];
    if (action === 'transferred') {
      if (order.method !== 'bank') return err('Chỉ đơn chuyển khoản mới báo đã chuyển được');
      const upd = await env.DB.prepare("UPDATE payment_orders SET status='awaiting_review' WHERE id=? AND status='pending'").bind(order.id).run();
      if (!upd.meta.changes && order.status !== 'awaiting_review') return err('Đơn không còn ở trạng thái chờ chuyển khoản (hiện: ' + order.status + ')');
      await audit(env, me.id, 'payment_transferred_reported', order.code, '');
      const cfg = await paymentConfig(env);
      return json({ ok: true, order: publicOrder({ ...order, status: 'awaiting_review' }, cfg.bank),
        note: 'Đã ghi nhận. Quản trị viên đối chiếu sao kê rồi cộng credit; bạn sẽ nhận thông báo khi xong.' });
    }
    if (action === 'cancel') {
      const ok = await failOrder(env, order, 'cancelled', 'user');
      if (!ok) return err('Đơn không hủy được nữa (hiện: ' + order.status + ')');
      return json({ ok: true, note: 'Đã hủy đơn nạp ' + order.code });
    }
    // check: truy van trang thai cong thanh toan
    if (order.status === 'paid') return json({ ok: true, status: 'paid', note: 'Đơn đã thanh toán, credit đã vào ví.' });
    try {
      if (order.method === 'momo' && env.MOMO_SECRET_KEY) {
        const requestId = order.code + '-q' + Date.now();
        const raw = 'accessKey=' + env.MOMO_ACCESS_KEY + '&orderId=' + order.code + '&partnerCode=' + env.MOMO_PARTNER_CODE + '&requestId=' + requestId;
        const signature = await hmacHex('SHA-256', env.MOMO_SECRET_KEY, raw);
        const endpoint = env.MOMO_ENV === 'sandbox' ? 'https://test-payment.momo.vn/v2/gateway/api/query' : 'https://payment.momo.vn/v2/gateway/api/query';
        const r = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ partnerCode: String(env.MOMO_PARTNER_CODE), requestId, orderId: order.code, lang: 'vi', signature }) });
        const d = await r.json().catch(() => ({}));
        if (+d.resultCode === 0 && +d.amount === order.amount_vnd) await settlePaidOrder(env, order, String(d.transId || ''), 'momo_query');
        else if (+d.resultCode !== 0 && d.resultCode != null && +d.resultCode !== 1000) await failOrder(env, order, 'failed', 'momo_query');
      } else if (order.method === 'zalopay' && env.ZALOPAY_KEY1 && order.provider_ref) {
        const mac = await hmacHex('SHA-256', env.ZALOPAY_KEY1, zaloQueryData(env.ZALOPAY_APP_ID, order.provider_ref, env.ZALOPAY_KEY1));
        const endpoint = env.ZALOPAY_ENV === 'sandbox' ? 'https://sb-openapi.zalopay.vn/v2/query' : 'https://openapi.zalopay.vn/v2/query';
        const r = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ app_id: String(env.ZALOPAY_APP_ID), app_trans_id: order.provider_ref, mac }) });
        const d = await r.json().catch(() => ({}));
        if (+d.return_code === 1) {
          if (+d.amount === order.amount_vnd) await settlePaidOrder(env, order, String(d.zp_trans_id || ''), 'zalopay_query');
          else await audit(env, me.id, 'payment_amount_mismatch', order.code, 'zalopay_query amount=' + d.amount);
        } else if (+d.return_code === 2) await failOrder(env, order, 'failed', 'zalopay_query');
      } else {
        return json({ ok: true, status: order.status, note: order.method === 'bank'
          ? 'Đơn chuyển khoản được cộng credit sau khi quản trị viên đối chiếu sao kê.'
          : 'Cổng này xác nhận qua IPN/return URL; hãy chờ thông báo hoặc kiểm tra lại sau ít phút.' });
      }
    } catch (e) { return err('Chưa truy vấn được trạng thái, hãy thử lại sau.', 502); }
    const fresh = await env.DB.prepare('SELECT status FROM payment_orders WHERE id=?').bind(order.id).first();
    return json({ ok: true, status: fresh ? fresh.status : order.status });
  }
  if (path === '/api/me' && method === 'GET') {
    if (me) await checkLiveReminders(env, me);
    let linkedProviders = [];
    if (me) {
      try { linkedProviders = (await env.DB.prepare('SELECT provider FROM auth_identities WHERE user_id=?').bind(me.id).all()).results.map(r => r.provider); } catch (e) {}
    }
    let unread = { notifications: 0, messages: 0 };
    if (me) {
      try {
        const [un, um] = await Promise.all([
          env.DB.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id=? AND read_at IS NULL').bind(me.id).first(),
          env.DB.prepare('SELECT COUNT(*) AS n FROM messages WHERE to_user=? AND read_at IS NULL').bind(me.id).first(),
        ]);
        unread = { notifications: un ? un.n : 0, messages: um ? um.n : 0 };
      } catch (e) {}
    }
    return json({ user: me ? await decorateUser(env, me, me) : null, unread, seasons: SEASONS, criteria: CRITERIA, unlock_cost: UNLOCK_COST, pipeline: PIPELINE,
      auth: { google_configured: oauthConfig(env, 'google').configured, facebook_configured: oauthConfig(env, 'facebook').configured, linked_providers: linkedProviders } });
  }
  if (path === '/api/auth/status' && method === 'GET') {
    return json({ google_configured: oauthConfig(env, 'google').configured, facebook_configured: oauthConfig(env, 'facebook').configured, password_reset_email_configured: resetEmailConfigured(env) });
  }
  if (path === '/api/my-live-schedule' && method === 'GET') {
    if (!me) return err('Chưa đăng nhập', 401);
    await checkLiveReminders(env, me);
    return json({ schedule: await myLiveSchedule(env, me) });
  }
  if (path === '/api/register' && method === 'POST') {
    const limited = await rateCheck(env, req, null, 'register');
    if (limited) return limited;
    const { role, password } = body;
    const name = String(body.name || '').trim().slice(0, 120);
    const email = String(body.email || '').trim().toLowerCase();
    if (!['seller', 'koc'].includes(role)) return errField('role', 'Hãy chọn bạn là KOC hay Nhà bán hàng.');
    if (!name) return errField('name', 'Hãy nhập tên hiển thị của bạn.');
    if (!EMAIL_RE.test(email)) return errField('email', 'Email chưa đúng định dạng, ví dụ ten@gmail.com.');
    if (!password || String(password).length < 8) return errField('password', 'Mật khẩu cần ít nhất 8 ký tự.');
    const refCode = String(body.ref || body.referral_code || '').trim().toUpperCase();
    if (refCode) {
      const refOk = await env.DB.prepare("SELECT id FROM users WHERE referral_code=? AND COALESCE(source_label,'')='' AND COALESCE(hidden,0)=0").bind(refCode).first();
      if (!refOk) return errField('ref', 'Mã giới thiệu không đúng. Hãy kiểm tra lại hoặc để trống.');
    }
    const exists = await env.DB.prepare('SELECT id FROM users WHERE email=?').bind(email).first();
    if (exists) return errField('email', 'Email này đã có tài khoản BookAff. Hãy đăng nhập hoặc dùng email khác.');
    const salt = randHex(16);
    const hash = await hashPassword(password, salt);
    const r = await env.DB.prepare(
      `INSERT INTO users (role,name,email,pass_hash,salt,niche,tiktok,followers,avg_views,gmv,zalo,bio,credits,accepts_live,area)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,10,?,?)`
    ).bind(role, name, email, hash, salt, body.niche || '', body.tiktok || '',
      +body.followers || 0, +body.avg_views || 0, +body.gmv || 0, body.zalo || '', body.bio || '',
      role === 'koc' && body.accepts_live ? 1 : 0, String(body.area || '').slice(0, 80)).run();
    const newId = r.meta.last_row_id;
    await ledgerBonus(env, newId, 10, 'bonus', 'register:' + newId, 'Tặng credit đăng ký mới');
    // Gioi thieu ban be: ca hai nhan credit thuong, chong tu gioi thieu/trung
    let referralApplied = false;
    if (refCode) {
      try {
        const referrer = await env.DB.prepare("SELECT * FROM users WHERE referral_code=? AND COALESCE(source_label,'')='' AND COALESCE(hidden,0)=0").bind(refCode).first();
        if (referrer && referrer.id !== newId && String(referrer.email).toLowerCase() !== email) {
          await env.DB.batch([
            env.DB.prepare('INSERT INTO referrals (referrer_id,referee_id,code,reward_each) VALUES (?,?,?,?)').bind(referrer.id, newId, refCode, REFERRAL_REWARD),
            env.DB.prepare('UPDATE users SET credits=credits+?, referred_by=? WHERE id=?').bind(REFERRAL_REWARD, referrer.id, newId),
            env.DB.prepare('UPDATE users SET credits=credits+? WHERE id=?').bind(REFERRAL_REWARD, referrer.id),
          ]);
          referralApplied = true;
          await ledgerBonus(env, newId, REFERRAL_REWARD, 'referral', 'referral:' + newId, 'Thưởng giới thiệu bạn bè');
          await ledgerBonus(env, referrer.id, REFERRAL_REWARD, 'referral', 'referral:' + referrer.id + ':' + newId, 'Thưởng giới thiệu bạn bè');
          await notify(env, referrer.id, 'referral', name + ' đã đăng ký BookAff qua link giới thiệu của bạn. Cả hai được thưởng ' + REFERRAL_REWARD + ' credit.', 'dashboard');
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
    const loginEmail = String(body.email || '').trim().toLowerCase();
    if (!EMAIL_RE.test(loginEmail)) return errField('email', 'Email chưa đúng định dạng, ví dụ ten@gmail.com.');
    if (!body.password) return errField('password', 'Hãy nhập mật khẩu.');
    const user = await env.DB.prepare('SELECT * FROM users WHERE email=?').bind(loginEmail).first();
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
  if (path === '/api/forgot-password' && method === 'POST') {
    const limited = await rateCheck(env, req, null, 'password_reset');
    if (limited) return limited;
    const email = String(body.email || '').trim().toLowerCase();
    if (!EMAIL_RE.test(email)) return errField('email', 'Email chưa đúng định dạng, ví dụ ten@gmail.com.');
    // Thong bao trung tinh chong do email: luon tra cung mot cau du email co ton tai hay khong.
    const neutral = { ok: true, message: 'Nếu email tồn tại, link đặt lại đã được gửi. Hãy kiểm tra hộp thư (kể cả mục spam) trong ít phút.' };
    try {
      const user = await env.DB.prepare("SELECT * FROM users WHERE email=? AND COALESCE(hidden,0)=0 AND COALESCE(source_label,'')=''").bind(email).first();
      if (user) {
        const now = Math.floor(Date.now() / 1000);
        const recent = await env.DB.prepare('SELECT COUNT(*) AS n FROM password_resets WHERE user_id=? AND created_at>?').bind(user.id, now - 3600).first();
        if (!recent || recent.n < 3) {
          await env.DB.prepare('UPDATE password_resets SET used_at=? WHERE user_id=? AND used_at IS NULL').bind(now, user.id).run();
          const token = randHex(32);
          await env.DB.prepare('INSERT INTO password_resets (user_id,token_hash,expires_at,created_at) VALUES (?,?,?,?)')
            .bind(user.id, await sha256Hex(token), now + 45 * 60, now).run();
          const link = url.origin + '/dat-lai-mat-khau?token=' + token;
          const sent = await sendResetEmail(env, email, link);
          await audit(env, user.id, 'password_reset_request', 'user:' + user.id, sent ? 'email_sent' : 'email_not_configured');
        }
      }
    } catch (e) { /* bang chua migrate: van tra trung tinh, khong lo thong tin */ }
    return json(neutral);
  }
  if (path === '/api/reset-password' && method === 'POST') {
    const limited = await rateCheck(env, req, null, 'password_reset');
    if (limited) return limited;
    const token = String(body.token || '').trim();
    const password = String(body.password || '');
    if (password.length < 8) return errField('password', 'Mật khẩu mới cần ít nhất 8 ký tự.');
    if (!/^[a-f0-9]{32,}$/i.test(token)) return err('Link đặt lại không hợp lệ hoặc đã hết hạn. Hãy yêu cầu link mới.');
    const now = Math.floor(Date.now() / 1000);
    let row = null;
    try {
      row = await env.DB.prepare('SELECT * FROM password_resets WHERE token_hash=? AND used_at IS NULL AND expires_at>?')
        .bind(await sha256Hex(token), now).first();
    } catch (e) {}
    if (!row) return err('Link đặt lại không hợp lệ hoặc đã hết hạn. Hãy yêu cầu link mới.');
    const salt = randHex(16);
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET pass_hash=?, salt=? WHERE id=?').bind(await hashPassword(password, salt), salt, row.user_id),
      env.DB.prepare('UPDATE password_resets SET used_at=? WHERE id=?').bind(now, row.id),
      env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(row.user_id),
    ]);
    await audit(env, row.user_id, 'password_reset_done', 'user:' + row.user_id, '');
    return json({ ok: true, message: 'Đã đặt mật khẩu mới. Các phiên đăng nhập cũ đã bị đăng xuất, hãy đăng nhập lại.' });
  }
  if (path === '/api/profile' && method === 'PUT') {
    if (!me) return err('Chưa đăng nhập', 401);
    if (me.source_label) return err('Hồ sơ cộng đồng chưa đăng ký BookAff. Hãy đăng ký tài khoản và nhận hồ sơ (claim) để tự sửa.', 403);
    const str = (v, max) => String(v ?? '').trim().slice(0, max);
    let tiktok = str(body.tiktok ?? me.tiktok, 80);
    const ttMatch = tiktok.match(/tiktok\.com\/@([A-Za-z0-9._]+)/);
    if (ttMatch) tiktok = '@' + ttMatch[1];
    else if (tiktok && !tiktok.startsWith('@')) tiktok = '@' + tiktok.replace(/^@+/, '');
    const next = {
      name: str(body.name ?? me.name, 120) || me.name,
      niche: str(body.niche ?? me.niche, 120),
      niche_secondary: str(body.niche_secondary ?? me.niche_secondary, 200),
      tiktok,
      followers: clamp(body.followers ?? me.followers, 0, 1e12),
      avg_views: clamp(body.avg_views ?? me.avg_views, 0, 1e12),
      gmv: clamp(body.gmv ?? me.gmv, 0, 1e15),
      zalo: str(body.zalo ?? me.zalo, 40),
      bio: str(body.bio ?? me.bio, 2000),
      accepts_live: me.role === 'koc' ? (body.accepts_live ? 1 : 0) : (me.accepts_live || 0),
      area: str(body.area ?? me.area, 80),
      contact_visibility: ['hidden','unlocked','public'].includes(body.contact_visibility) ? body.contact_visibility : (me.contact_visibility || 'hidden'),
      default_commission: clamp(body.default_commission ?? me.default_commission, 0, 100),
      default_ads: clamp(body.default_ads ?? me.default_ads, 0, 100),
      policy_note: str(body.policy_note ?? me.policy_note, 1000),
      shop_url: str(body.shop_url ?? me.shop_url, 300),
    };
    if (next.shop_url && !safeUrl(next.shop_url)) return errField('shop_url', 'Link shop cần bắt đầu bằng https:// (link TikTok Shop hoặc Shopee của bạn).');
    const labels = { name: 'Tên hiển thị', niche: 'Ngành chính', niche_secondary: 'Ngành phụ', tiktok: 'TikTok', followers: 'Follower (tự khai)', avg_views: 'View TB (tự khai)', gmv: 'GMV (tự khai)', zalo: 'Zalo', bio: 'Giới thiệu', accepts_live: 'Nhận live', area: 'Khu vực', contact_visibility: 'Hiển thị liên hệ', default_commission: '% hoa hồng mặc định', default_ads: '% ads mặc định', policy_note: 'Chính sách hợp tác', shop_url: 'Link shop' };
    const changes = Object.keys(next).filter(k => String(next[k] ?? '') !== String(me[k] ?? '')).map(k => labels[k]);
    const statsChanged = ['followers','avg_views','gmv'].some(k => String(next[k]) !== String(me[k] ?? ''));
    await env.DB.prepare(
      `UPDATE users SET name=?,niche=?,niche_secondary=?,tiktok=?,followers=?,avg_views=?,gmv=?,zalo=?,bio=?,accepts_live=?,area=?,
       contact_visibility=?,default_commission=?,default_ads=?,policy_note=?,shop_url=?,
       stats_self_declared=CASE WHEN ? THEN 1 ELSE stats_self_declared END, profile_updated_at=datetime('now') WHERE id=?`
    ).bind(next.name, next.niche, next.niche_secondary, next.tiktok, next.followers, next.avg_views, next.gmv, next.zalo,
      next.bio, next.accepts_live, next.area, next.contact_visibility, next.default_commission, next.default_ads,
      next.policy_note, next.shop_url, statsChanged ? 1 : 0, me.id).run();
    await logProfile(env, me.id, changes);
    const user = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(me.id).first();
    if (user.role === 'koc') await alertKocMatches(env, user);
    return json({ user: await decorateUser(env, user, user), changes });
  }
  if (path === '/api/profile/preview' && method === 'GET') {
    if (!me) return err('Chưa đăng nhập', 401);
    const fresh = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(me.id).first();
    const preview = await decorateUser(env, null, fresh);
    let history = [];
    try { history = (await env.DB.prepare('SELECT * FROM profile_history WHERE user_id=? ORDER BY id DESC LIMIT 30').bind(me.id).all()).results; } catch (e) {}
    return json({ preview, onboarding: await onboardingInfo(env, fresh).catch(() => null), history,
      feedback_stats: await feedbackStats(env, me.id).catch(() => null) });
  }
  if (path === '/api/profile/history' && method === 'GET') {
    if (!me) return err('Chưa đăng nhập', 401);
    const rows = await env.DB.prepare('SELECT * FROM profile_history WHERE user_id=? ORDER BY id DESC LIMIT 50').bind(me.id).all().catch(() => ({ results: [] }));
    return json({ history: rows.results });
  }
  if (path === '/api/account/password' && method === 'POST') {
    if (!me) return err('Chưa đăng nhập', 401);
    const current = String(body.current_password || ''), nextPw = String(body.new_password || '');
    if (nextPw.length < 8) return errField('new_password', 'Mật khẩu mới cần ít nhất 8 ký tự.');
    let hasOAuth = false;
    try { hasOAuth = !!(await env.DB.prepare('SELECT id FROM auth_identities WHERE user_id=?').bind(me.id).first()); } catch (e) {}
    if (!current && hasOAuth) { /* tai khoan Google/Facebook dat mat khau lan dau */ }
    else if ((await hashPassword(current, me.salt)) !== me.pass_hash) return err('Mật khẩu hiện tại không đúng', 403);
    const salt = randHex(16);
    await env.DB.prepare('UPDATE users SET pass_hash=?, salt=? WHERE id=?').bind(await hashPassword(nextPw, salt), salt, me.id).run();
    await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(me.id).run();
    const cookie = await makeSession(env, me.id);
    await logProfile(env, me.id, ['Đổi mật khẩu']);
    return json({ ok: true, note: 'Đã đổi mật khẩu. Các phiên đăng nhập cũ đã bị đăng xuất.' }, 200, { 'set-cookie': cookie });
  }
  if (path === '/api/account/notification-prefs' && method === 'POST') {
    if (!me) return err('Chưa đăng nhập', 401);
    const prefs = {};
    for (const k of NOTIFY_PREF_KEYS) prefs[k] = (body.prefs || {})[k] !== false;
    await env.DB.prepare('UPDATE users SET notify_prefs=? WHERE id=?').bind(JSON.stringify(prefs), me.id).run();
    return json({ ok: true, notify_prefs: prefs });
  }
  if (path === '/api/account/delete' && method === 'POST') {
    if (!me) return err('Chưa đăng nhập', 401);
    if (isAdminUser(env, me)) return err('Tài khoản admin không tự xóa được. Hãy liên hệ chủ BookAff.', 403);
    if (String(body.confirm || '').trim().toUpperCase() !== 'XOA') return err('Hãy gõ XOA để xác nhận xóa tài khoản');
    let hasOAuthDel = false;
    try { hasOAuthDel = !!(await env.DB.prepare('SELECT id FROM auth_identities WHERE user_id=?').bind(me.id).first()); } catch (e) {}
    if (!body.password && hasOAuthDel) { /* tai khoan Google/Facebook xac nhan bang XOA */ }
    else if ((await hashPassword(String(body.password || ''), me.salt)) !== me.pass_hash) return err('Mật khẩu không đúng', 403);
    const salt = randHex(16);
    await env.DB.batch([
      env.DB.prepare(`UPDATE users SET name='Tài khoản đã xóa', email=?, pass_hash=?, salt=?, niche='', niche_secondary='',
        tiktok='', followers=0, avg_views=0, gmv=0, zalo='', bio='', avatar_key='', cover_key='', accepts_live=0,
        area='', hidden=1, contact_visibility='hidden', policy_note='' WHERE id=?`)
        .bind('deleted' + me.id + '@deleted.bookaff', await hashPassword(randHex(24), salt), salt, me.id),
      env.DB.prepare("UPDATE products SET status='closed' WHERE seller_id=?").bind(me.id),
      env.DB.prepare("UPDATE live_jobs SET status='closed' WHERE seller_id=?").bind(me.id),
      env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(me.id),
      env.DB.prepare('DELETE FROM favorites WHERE user_id=?').bind(me.id),
      env.DB.prepare('DELETE FROM match_alerts WHERE user_id=?').bind(me.id),
      env.DB.prepare('DELETE FROM availability_slots WHERE user_id=?').bind(me.id),
    ]);
    try { await env.DB.prepare('DELETE FROM auth_identities WHERE user_id=?').bind(me.id).run(); } catch (e) {}
    return json({ ok: true, note: 'Tài khoản đã xóa và ẩn khỏi BookAff. Feedback hợp tác thật cũ được giữ ẩn danh để minh bạch.' },
      200, { 'set-cookie': 'session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0' });
  }
  if (path === '/api/saved-searches' && method === 'GET') {
    if (!me) return err('Chưa đăng nhập', 401);
    const rows = await env.DB.prepare('SELECT * FROM saved_searches WHERE user_id=? ORDER BY id DESC LIMIT 30').bind(me.id).all().catch(() => ({ results: [] }));
    return json({ searches: rows.results.map(r => ({ ...r, query: JSON.parse(r.query || '{}') })) });
  }
  if (path === '/api/saved-searches' && method === 'POST') {
    if (!me) return err('Chưa đăng nhập', 401);
    const cnt = await env.DB.prepare('SELECT COUNT(*) AS n FROM saved_searches WHERE user_id=?').bind(me.id).first().catch(() => ({ n: 0 }));
    if (cnt.n >= 30) return err('Tối đa 30 tìm kiếm đã lưu');
    const tabName = ['products','koc','sellers','live'].includes(body.tab) ? body.tab : 'koc';
    const r = await env.DB.prepare('INSERT INTO saved_searches (user_id,label,tab,query) VALUES (?,?,?,?)')
      .bind(me.id, String(body.label || 'Tìm kiếm đã lưu').slice(0, 120), tabName, JSON.stringify(body.query || {}).slice(0, 2000)).run();
    return json({ ok: true, id: r.meta.last_row_id });
  }
  const savedSearchDel = path.match(/^\/api\/saved-searches\/(\d+)\/delete$/);
  if (savedSearchDel && method === 'POST') {
    if (!me) return err('Chưa đăng nhập', 401);
    await env.DB.prepare('DELETE FROM saved_searches WHERE id=? AND user_id=?').bind(+savedSearchDel[1], me.id).run();
    return json({ ok: true });
  }
  if (path === '/api/users' && method === 'GET') {
    const role = url.searchParams.get('role');
    if (!['seller', 'koc'].includes(role)) return err('Thiếu vai trò');
    let sql = 'SELECT * FROM users WHERE role=? AND COALESCE(hidden,0)=0';
    const binds = [role];
    if (url.searchParams.get('accepts_live') === '1') sql += ' AND accepts_live=1';
    const q = (url.searchParams.get('q') || '').trim();
    if (q) { sql += ' AND (name LIKE ? OR tiktok LIKE ? OR niche LIKE ? OR COALESCE(niche_secondary,\'\') LIKE ?)'; binds.push('%' + q + '%', '%' + q + '%', '%' + q + '%', '%' + q + '%'); }
    const niche = (url.searchParams.get('niche') || '').trim();
    // Loc theo nganh chuan: SQL loc rong theo tu khoa dai dien, loc chinh xac bang canonCategory sau khi doc (du lieu cu nhieu bien the).
    const nicheCanon = niche ? canonCategory(niche) : '';
    const area = (url.searchParams.get('area') || '').trim();
    if (area) { sql += ' AND area LIKE ?'; binds.push('%' + area + '%'); }
    const minF = +url.searchParams.get('min_followers') || 0;
    if (minF) { sql += ' AND followers>=?'; binds.push(minF); }
    const availDate = (url.searchParams.get('available_date') || '').trim();
    if (role === 'koc' && /^\d{4}-\d{2}-\d{2}$/.test(availDate)) {
      sql += ' AND id IN (SELECT user_id FROM availability_slots WHERE date=?)'; binds.push(availDate);
    }
    const sort = url.searchParams.get('sort') || 'newest';
    const { limit, offset } = pageParams(url);
    const countSql = sql.replace('SELECT * FROM users', 'SELECT COUNT(*) AS n FROM users');
    const countBinds = [...binds];
    sql += { followers: ' ORDER BY followers DESC', gmv: ' ORDER BY gmv DESC', views: ' ORDER BY avg_views DESC' }[sort] || ' ORDER BY id DESC';
    const needAll = sort === 'rating' || sort === 'performance' || !!nicheCanon;
    if (!needAll) { sql += ' LIMIT ? OFFSET ?'; binds.push(limit, offset); }
    const [totalRow, rows, favs, niches] = await Promise.all([
      env.DB.prepare(countSql).bind(...countBinds).first(),
      env.DB.prepare(sql).bind(...binds).all(),
      favoriteIds(env, me, 'user'),
      env.DB.prepare("SELECT DISTINCT niche FROM users WHERE role=? AND niche<>''").bind(role).all(),
    ]);
    let total = totalRow ? totalRow.n : 0;
    let pageUsers = rows.results;
    if (nicheCanon) { pageUsers = pageUsers.filter(u => canonCategory(u.niche) === nicheCanon || (u.niche_secondary && canonCategory(u.niche_secondary) === nicheCanon)); total = pageUsers.length; }
    // Truy van gop cho ca danh sach (tranh N+1 lam cham trang KOC)
    const ids = pageUsers.map(u => u.id);
    const bulk = { ratings: new Map(), packages: new Map(), performance: new Map(), productCounts: new Map(), contact: new Set(), connected: new Set(), availability: new Map() };
    if (ids.length) {
      const ph = ids.map(() => '?').join(',');
      const empty = Promise.resolve({ results: [] });
      const [fbRows, pkRows, perfRows, avRows, libRows, pcRows, unlockRows, unlockByRows, collabRows] = await Promise.all([
        env.DB.prepare(`SELECT f.to_user, f.ratings, f.want_again FROM feedbacks f
        WHERE f.to_user IN (${ph}) AND COALESCE(f.hidden,0)=0
        AND (SELECT COUNT(*) FROM feedbacks f2 WHERE f2.collab_id=f.collab_id AND COALESCE(f2.hidden,0)=0) >= 2`).bind(...ids).all(),
        role === 'koc' ? env.DB.prepare(`SELECT * FROM koc_packages WHERE user_id IN (${ph}) ORDER BY id`).bind(...ids).all() : empty,
        role === 'koc' ? env.DB.prepare(`SELECT koc_id, COUNT(*) AS videos, COALESCE(SUM(views),0) AS views,
          COALESCE(SUM(orders_count),0) AS orders_count, COALESCE(SUM(gmv),0) AS gmv
          FROM performance_reports WHERE koc_id IN (${ph}) AND status='confirmed' GROUP BY koc_id`).bind(...ids).all() : empty,
        role === 'koc' ? env.DB.prepare(`SELECT * FROM availability_slots WHERE user_id IN (${ph}) AND date>=? AND date<=? ORDER BY date, slot`).bind(...ids, vnDateStr(), vnDateStr(30)).all().catch(() => ({ results: [] })) : empty,
        role === 'koc' ? env.DB.prepare(`SELECT user_id, COUNT(*) AS n FROM koc_contents WHERE user_id IN (${ph}) GROUP BY user_id`).bind(...ids).all() : empty,
        role !== 'koc' ? env.DB.prepare(`SELECT seller_id, COUNT(*) AS n FROM products WHERE seller_id IN (${ph}) GROUP BY seller_id`).bind(...ids).all() : empty,
        me ? env.DB.prepare('SELECT target_id FROM contact_unlocks WHERE user_id=?').bind(me.id).all() : empty,
        me ? env.DB.prepare('SELECT user_id FROM contact_unlocks WHERE target_id=?').bind(me.id).all() : empty,
        me ? env.DB.prepare('SELECT seller_id, koc_id FROM collaborations WHERE seller_id=? OR koc_id=?').bind(me.id, me.id).all() : empty,
      ]);
      const agg = new Map();
      for (const f of fbRows.results) {
        const vals = Object.values(JSON.parse(f.ratings));
        const a = agg.get(f.to_user) || { sum: 0, n: 0, again: 0 };
        a.sum += vals.reduce((x, y) => x + y, 0) / vals.length; a.n++; if (f.want_again) a.again++;
        agg.set(f.to_user, a);
      }
      for (const [uid, a] of agg) bulk.ratings.set(uid, { rating: Math.round((a.sum / a.n) * 10) / 10, feedback_count: a.n, want_again_pct: Math.round((a.again / a.n) * 100) });
      if (role === 'koc') {
        for (const pk of pkRows.results) { if (!bulk.packages.has(pk.user_id)) bulk.packages.set(pk.user_id, []); bulk.packages.get(pk.user_id).push(pk); }
        for (const r of perfRows.results) bulk.performance.set(r.koc_id, { confirmed_videos: r.videos, confirmed_views: r.views, confirmed_orders: r.orders_count, confirmed_gmv: r.gmv, library_videos: r.videos });
        for (const r of avRows.results) { if (!bulk.availability.has(r.user_id)) bulk.availability.set(r.user_id, []); const arr = bulk.availability.get(r.user_id); if (arr.length < 6) arr.push({ ...r, slot_label: AVAIL_SLOTS[r.slot] || r.slot }); }
        for (const r of libRows.results) {
          const cur = bulk.performance.get(r.user_id) || { confirmed_videos: 0, confirmed_views: 0, confirmed_orders: 0, confirmed_gmv: 0, library_videos: 0 };
          cur.library_videos += r.n; bulk.performance.set(r.user_id, cur);
        }
      } else {
        for (const r of pcRows.results) bulk.productCounts.set(r.seller_id, r.n);
      }
      if (me) {
        bulk.contact.add(me.id); bulk.connected.add(me.id);
        for (const r of unlockRows.results) { bulk.contact.add(r.target_id); bulk.connected.add(r.target_id); }
        for (const r of unlockByRows.results) bulk.connected.add(r.user_id);
        for (const r of collabRows.results) { const other = r.seller_id === me.id ? r.koc_id : r.seller_id; bulk.contact.add(other); bulk.connected.add(other); }
      }
    }
    let users = [];
    for (const u of pageUsers) { const d = await decorateUser(env, me, u, bulk); d.is_favorite = favs.has(u.id); users.push(d); }
    if (sort === 'rating') users.sort((a, b) => (b.rating || 0) - (a.rating || 0) || (b.feedback_count || 0) - (a.feedback_count || 0));
    if (sort === 'performance') users.sort((a, b) => ((b.performance || {}).confirmed_orders || 0) - ((a.performance || {}).confirmed_orders || 0) || ((b.performance || {}).confirmed_gmv || 0) - ((a.performance || {}).confirmed_gmv || 0) || ((b.performance || {}).confirmed_videos || 0) - ((a.performance || {}).confirmed_videos || 0));
    if (needAll) users = users.slice(offset, offset + limit);
    for (const u of users) { u.bio = trimText(u.bio, 220); if (u.packages) u.packages = u.packages.slice(0, 3).map(pk => ({ ...pk, description: trimText(pk.description, 120) })); }
    return cachedJson(req, me, { users, niches: canonCategoryList(niches.results, 'niche'), total, limit, offset, has_more: offset + users.length < total });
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
      (SELECT COUNT(*) FROM products WHERE status='open' AND COALESCE(auto_hidden_at,'')='' AND created_at >= datetime('now','-30 days')) AS products,
      (SELECT COUNT(*) FROM products WHERE status='open' AND COALESCE(source_label,'')<>'') AS community_products,
      (SELECT COUNT(*) FROM live_jobs WHERE status='open' AND COALESCE(auto_hidden_at,'')='' AND created_at >= datetime('now','-30 days')) AS live_jobs,
      (SELECT COUNT(*) FROM collaborations) AS collaborations,
      (SELECT COUNT(*) FROM users WHERE role='koc' AND accepts_live=1 AND COALESCE(hidden,0)=0) AS koc_live`).first();
    return cachedJson(req, me, { stats: r });
  }
  if (path === '/api/unlock' && method === 'POST') {
    if (!me) return err('Chưa đăng nhập', 401);
    const targetId = +body.target_id;
    if (!targetId || targetId === me.id) return err('Không hợp lệ');
    const target = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(targetId).first();
    if (!target) return err('Không tìm thấy người dùng', 404);
    if (target.source_label) return err('Hồ sơ cộng đồng chưa đăng ký BookAff, không mở liên hệ được. Hãy liên hệ qua link nguồn.');
    if (await canSeeContact(env, me, targetId)) return json({ ok: true, credits: me.credits, user: await decorateUser(env, me, target) });
    const limitedUnlock = await rateCheck(env, req, me, 'unlock');
    if (limitedUnlock) return limitedUnlock;
    // Gia credit lay tu server (UNLOCK_COST), tru co dieu kien credits>=gia trong SQL.
    const unlockRef = String(targetId) + ':' + Date.now() + ':' + randHex(3);
    const updRes = await env.DB.batch([
      env.DB.prepare(`INSERT OR IGNORE INTO credit_ledger (user_id,delta,balance_after,kind,ref_type,ref_id,note)
        SELECT ?, ?, (SELECT credits FROM users WHERE id=?) - ?, 'unlock', 'contact_unlock', ?, 'Mở liên hệ đối tác'
        WHERE (SELECT credits FROM users WHERE id=?) >= ?`)
        .bind(me.id, -UNLOCK_COST, me.id, UNLOCK_COST, unlockRef, me.id, UNLOCK_COST),
      env.DB.prepare(`UPDATE users SET credits=credits-? WHERE id=? AND credits>=?
        AND EXISTS (SELECT 1 FROM credit_ledger WHERE kind='unlock' AND ref_type='contact_unlock' AND ref_id=?)`)
        .bind(UNLOCK_COST, me.id, UNLOCK_COST, unlockRef),
    ]);
    const upd = updRes[1];
    if (!upd.meta.changes) return err('Không đủ credit. Vào Ví & Nạp tiền để nạp thêm rồi mở liên hệ.', 402);
    try {
      // UNIQUE(user_id,target_id): goi song song thi chi 1 request ghi duoc, request thua duoc hoan credit ngay.
      await env.DB.prepare('INSERT INTO contact_unlocks (user_id,target_id) VALUES (?,?)').bind(me.id, targetId).run();
    } catch (e) {
      await env.DB.batch([
        env.DB.prepare('UPDATE users SET credits=credits+? WHERE id=?').bind(UNLOCK_COST, me.id),
        env.DB.prepare(`INSERT OR IGNORE INTO credit_ledger (user_id,delta,balance_after,kind,ref_type,ref_id,note)
          SELECT ?, ?, (SELECT credits FROM users WHERE id=?), 'refund', 'contact_unlock', ?, 'Hoàn credit mở liên hệ trùng'`)
          .bind(me.id, UNLOCK_COST, me.id, String(targetId) + ':dup:' + Date.now()),
      ]);
      await audit(env, me.id, 'unlock_duplicate_refunded', targetId, 'cost=' + UNLOCK_COST);
      const fresh = await env.DB.prepare('SELECT credits FROM users WHERE id=?').bind(me.id).first();
      return json({ ok: true, credits: fresh ? fresh.credits : me.credits, user: await decorateUser(env, me, target) });
    }
    await audit(env, me.id, 'unlock', targetId, 'cost=' + UNLOCK_COST);
    await notify(env, targetId, 'unlock', me.name + ' đã mở liên hệ của bạn trên BookAff.', 'messages');
    return json({ ok: true, credits: me.credits - UNLOCK_COST, user: await decorateUser(env, me, target) });
  }
  if (path === '/api/credits/topup' && method === 'POST') {
    return err('Nạp credit miễn phí đã đóng. Hãy vào Ví & Nạp tiền để nạp bằng VietQR/MoMo/VNPay/ZaloPay.', 410);
  }
  if (path === '/api/products' && method === 'GET') {
    const season = url.searchParams.get('season') || '';
    const category = url.searchParams.get('category') ? canonCategory(url.searchParams.get('category')) : '';
    const q = url.searchParams.get('q') || '';
    const sellerId = +url.searchParams.get('seller_id') || 0;
    let sql = 'SELECT p.*, u.name AS seller_name FROM products p JOIN users u ON u.id=p.seller_id WHERE 1=1';
    const binds = [];
    if (!(me && me.is_admin) && !(me && sellerId && me.id === sellerId)) sql += " AND p.created_at >= datetime('now','-30 days') AND COALESCE(p.auto_hidden_at,'')=''";
    if (sellerId) { sql += ' AND p.seller_id=?'; binds.push(sellerId); }
    if (season) { sql += ' AND p.season=?'; binds.push(season); }
    // category chuan loc sau khi map (du lieu cu nhieu bien the), khong loc SQL truc tiep
    if (q) { sql += ' AND (p.name LIKE ? OR p.category LIKE ? OR p.description LIKE ?)'; binds.push('%' + q + '%', '%' + q + '%', '%' + q + '%'); }
    const commMin = +url.searchParams.get('commission_min') || 0;
    if (commMin) { sql += ' AND p.commission>=?'; binds.push(commMin); }
    if (url.searchParams.get('free_sample') === '1') sql += ' AND p.free_sample=1';
    if (url.searchParams.get('spark') === '1') sql += ' AND p.spark=1';
    const pStatus = url.searchParams.get('status') || '';
    if (['open','closed'].includes(pStatus)) { sql += ' AND p.status=?'; binds.push(pStatus); }
    const pSort = url.searchParams.get('sort') || 'newest';
    const { limit, offset } = pageParams(url);
    const countSql = sql.replace('SELECT p.*, u.name AS seller_name', 'SELECT COUNT(*) AS n');
    const countBinds = [...binds];
    sql += { commission: ' ORDER BY p.commission DESC, p.id DESC', ads: ' ORDER BY p.ads_percent DESC, p.id DESC', sold: ' ORDER BY p.sold DESC, p.id DESC', price_asc: ' ORDER BY p.price ASC', price_desc: ' ORDER BY p.price DESC' }[pSort] || ' ORDER BY p.id DESC';
    if (!category) { sql += ' LIMIT ? OFFSET ?'; binds.push(limit, offset); }
    const [totalRow, rows, cats, favProducts] = await Promise.all([
      env.DB.prepare(countSql).bind(...countBinds).first(),
      env.DB.prepare(sql).bind(...binds).all(),
      env.DB.prepare("SELECT DISTINCT category FROM products WHERE category<>''").all(),
      favoriteIds(env, me, 'product'),
    ]);
    let total = totalRow ? totalRow.n : 0;
    let pageRows = rows.results;
    if (category) { pageRows = pageRows.filter(x => canonCategory(x.category) === category); total = pageRows.length; pageRows = pageRows.slice(offset, offset + limit); }
    const phP = pageRows.map(() => '?').join(',');
    const [bulk, cntRows, myRows] = await Promise.all([
      sellerBulk(env, me, pageRows.map(x => x.seller_id)),
      pageRows.length ? env.DB.prepare(`SELECT product_id, COUNT(*) AS n FROM applications WHERE product_id IN (${phP}) GROUP BY product_id`).bind(...pageRows.map(x => x.id)).all() : Promise.resolve({ results: [] }),
      (me && me.role === 'koc' && pageRows.length) ? env.DB.prepare(`SELECT product_id, status FROM applications WHERE koc_id=? AND product_id IN (${phP})`).bind(me.id, ...pageRows.map(x => x.id)).all() : Promise.resolve({ results: [] }),
    ]);
    const appCounts = new Map(), myApps = new Map();
    for (const r of cntRows.results) appCounts.set(r.product_id, r.n);
    for (const r of myRows.results) myApps.set(r.product_id, r.status);
    const products = pageRows.map(p => {
      const seller = bulk.sellers.get(p.seller_id) || {};
      const stats = bulk.ratings.get(p.seller_id) || { rating: null, feedback_count: 0 };
      return decorateProduct({ ...p, category_raw: p.category || '', category: canonCategory(p.category), seller_name: String(p.seller_name || '').replace(/^\[Cộng đồng\]\s*/, 'Cộng đồng '), image_url: p.image_key ? '/img/' + p.image_key : '', season_label: SEASONS[p.season] || p.season, seller_rating: stats.rating, seller_feedback_count: stats.feedback_count, seller_niche: seller.niche || '', seller_tiktok: seller.tiktok || '', seller_avatar_url: seller.avatar_key ? '/img/' + seller.avatar_key : '', seller_product_count: bulk.productCounts.get(p.seller_id) || 0, application_count: appCounts.get(p.id) || 0, my_application: myApps.get(p.id) || null, seller_zalo: (!seller.source_label && !p.source_label && bulk.contact.has(p.seller_id)) ? (seller.zalo || '') : '', is_favorite: favProducts.has(p.id) });
    });
    for (const x of products) { x.description = trimText(x.description); x.requirements = trimText(x.requirements); x.key_message = trimText(x.key_message, 160); x.dos_donts = trimText(x.dos_donts, 160); }
    return cachedJson(req, me, { products, categories: canonCategoryList(cats.results, 'category'), total, limit, offset, has_more: offset + products.length < total });
  }
  if (path === '/api/products' && method === 'POST') {
    if (!me || me.role !== 'seller') return err('Chỉ nhà bán hàng mới đăng được sản phẩm', 403);
    const limited = await rateCheck(env, req, me, 'post');
    if (limited) return limited;
    if (!body.name) return err('Cần tên sản phẩm');
    const season = SEASONS[body.season] ? body.season : 'all';
    const r = await env.DB.prepare(
      `INSERT INTO products (seller_id,name,season,category,price,commission,ads_percent,free_sample,spark,koc_needed,min_followers,sold,tiktok_link,deadline,requirements,description,key_message,dos_donts,content_rights,last_confirmed_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,datetime('now'))`
    ).bind(me.id, String(body.name).slice(0,200), season, canonCategory(body.category || ''), numOrNull(body.price,1,1e12), numOrNull(body.commission,0.01,100), numOrNull(body.ads_percent,0.01,100),
      body.free_sample ? 1 : 0, body.spark ? 1 : 0, (+body.koc_needed > 0 ? clamp(body.koc_needed,1,1000) : null), numOrNull(body.min_followers,1,1e9),
      numOrNull(body.sold,1,1e12), safeUrl(body.tiktok_link), body.deadline || '', body.requirements || '', body.description || '',
      String(body.key_message || '').slice(0,1000), String(body.dos_donts || '').slice(0,1000), String(body.content_rights || '').slice(0,500)).run();
    const created = await env.DB.prepare('SELECT * FROM products WHERE id=?').bind(r.meta.last_row_id).first();
    if (created) await alertProductMatches(env, created, me);
    return json({ ok: true, id: r.meta.last_row_id, note: 'Đã đăng sản phẩm, hiện ngay ở mục Sản phẩm, không chờ admin duyệt.' });
  }
  const productEditMatch = path.match(/^\/api\/products\/(\d+)$/);
  if (productEditMatch && method === 'PUT') {
    if (!me || me.role !== 'seller') return err('Chỉ nhà bán hàng mới sửa được sản phẩm', 403);
    const product = await env.DB.prepare('SELECT * FROM products WHERE id=? AND seller_id=?').bind(+productEditMatch[1], me.id).first();
    if (!product) return err('Không tìm thấy sản phẩm của bạn', 404);
    if (product.source_label) return err('Cơ hội cộng đồng không sửa được tại đây.', 403);
    if (!String(body.name || '').trim()) return err('Cần tên sản phẩm');
    const season = SEASONS[body.season] ? body.season : product.season;
    await env.DB.prepare(
      `UPDATE products SET name=?,season=?,category=?,price=?,commission=?,ads_percent=?,free_sample=?,spark=?,koc_needed=?,
       min_followers=?,sold=?,tiktok_link=?,deadline=?,requirements=?,description=?,key_message=?,dos_donts=?,content_rights=?,last_confirmed_at=datetime('now'),confirm_asked_at='',delete_after_at='',stop_requested_at='',auto_hidden_at='' WHERE id=?`
    ).bind(String(body.name).slice(0,200), season, String(canonCategory(body.category || '')).slice(0,120), numOrNull(body.price,1,1e12),
      numOrNull(body.commission,0.01,100), numOrNull(body.ads_percent,0.01,100), body.free_sample ? 1 : 0, body.spark ? 1 : 0,
      (+body.koc_needed > 0 ? clamp(body.koc_needed,1,1000) : null), numOrNull(body.min_followers,1,1e9), numOrNull(body.sold,1,1e12),
      safeUrl(body.tiktok_link), String(body.deadline || '').slice(0,40), String(body.requirements || '').slice(0,2000),
      String(body.description || '').slice(0,3000), String(body.key_message || '').slice(0,1000),
      String(body.dos_donts || '').slice(0,1000), String(body.content_rights || '').slice(0,500), product.id).run();
    return json({ ok: true, id: product.id, note: 'Đã cập nhật sản phẩm, hiện ngay ở mục Sản phẩm.' });
  }
  const productDupMatch = path.match(/^\/api\/products\/(\d+)\/duplicate$/);
  if (productDupMatch && method === 'POST') {
    if (!me || me.role !== 'seller') return err('Chỉ nhà bán hàng mới nhân bản được sản phẩm', 403);
    const limited = await rateCheck(env, req, me, 'post');
    if (limited) return limited;
    const src = await env.DB.prepare('SELECT * FROM products WHERE id=? AND seller_id=?').bind(+productDupMatch[1], me.id).first();
    if (!src) return err('Không tìm thấy sản phẩm của bạn', 404);
    if (src.source_label) return err('Cơ hội cộng đồng không nhân bản được.', 403);
    const r = await env.DB.prepare(
      `INSERT INTO products (seller_id,name,season,category,price,commission,ads_percent,free_sample,spark,koc_needed,min_followers,sold,
       tiktok_link,deadline,requirements,description,image_key,key_message,dos_donts,content_rights,status,last_confirmed_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'open',datetime('now'))`
    ).bind(me.id, (src.name + ' (bản sao)').slice(0,200), src.season, src.category, src.price, src.commission, src.ads_percent,
      src.free_sample, src.spark, src.koc_needed, src.min_followers, src.sold, src.tiktok_link, src.deadline,
      src.requirements, src.description, src.image_key, src.key_message, src.dos_donts, src.content_rights).run();
    const created = await env.DB.prepare('SELECT * FROM products WHERE id=?').bind(r.meta.last_row_id).first();
    if (created) await alertProductMatches(env, created, me);
    return json({ ok: true, id: r.meta.last_row_id, note: 'Đã nhân bản sản phẩm, hiện ngay ở mục Sản phẩm.' });
  }
  const applyMatch = path.match(/^\/api\/products\/(\d+)\/apply$/);
  if (applyMatch && method === 'POST') {
    if (!me || me.role !== 'koc') return err('Chỉ KOC mới đăng ký review được', 403);
    const limited = await rateCheck(env, req, me, 'apply');
    if (limited) return limited;
    const product = await env.DB.prepare('SELECT * FROM products WHERE id=?').bind(+applyMatch[1]).first();
    if (!product) return err('Không tìm thấy sản phẩm', 404);
    if (product.source_label) return err('Cơ hội hợp tác cộng đồng: hãy liên hệ qua bài đăng gốc.');
    if (product.status === 'closed' || product.auto_hidden_at) return err('Sản phẩm đã đóng đăng ký');
    try {
      await env.DB.prepare('INSERT INTO applications (product_id,koc_id,message,quote_price,concept,sample_link) VALUES (?,?,?,?,?,?)')
        .bind(product.id, me.id, String(body.message || '').slice(0,1000), clamp(body.quote_price,0,1e12), String(body.concept || '').slice(0,1000), safeUrl(body.sample_link)).run();
    } catch (e) { return err('Bạn đã đăng ký sản phẩm này rồi'); }
    await notify(env, product.seller_id, 'application', me.name + ' đã đăng ký review sản phẩm "' + product.name + '".', 'dashboard');
    return json({ ok: true });
  }
  if (path === '/api/live-jobs' && method === 'GET') {
    const category = url.searchParams.get('category') ? canonCategory(url.searchParams.get('category')) : '';
    const q = url.searchParams.get('q') || '';
    let sql = 'SELECT j.*, u.name AS seller_name FROM live_jobs j JOIN users u ON u.id=j.seller_id WHERE 1=1';
    const binds = [];
    if (!(me && me.is_admin)) sql += " AND j.created_at >= datetime('now','-30 days') AND COALESCE(j.auto_hidden_at,'')=''";
    // category chuan loc sau khi map
    if (q) { sql += ' AND (j.title LIKE ? OR j.category LIKE ? OR j.location LIKE ? OR j.description LIKE ?)'; binds.push('%' + q + '%', '%' + q + '%', '%' + q + '%', '%' + q + '%'); }
    const online = url.searchParams.get('online');
    if (online === '1' || online === '0') { sql += ' AND j.online=?'; binds.push(+online); }
    const feeMin = +url.searchParams.get('fee_min') || 0;
    if (feeMin) { sql += ' AND j.fee>=?'; binds.push(feeMin); }
    const jStatus = url.searchParams.get('status') || '';
    if (['open','closed'].includes(jStatus)) { sql += ' AND j.status=?'; binds.push(jStatus); }
    const jSort = url.searchParams.get('sort') || 'upcoming';
    const { limit, offset } = pageParams(url);
    const countSql = sql.replace('SELECT j.*, u.name AS seller_name', 'SELECT COUNT(*) AS n');
    const countBinds = [...binds];
    sql += { fee: ' ORDER BY j.fee DESC, j.id DESC', commission: ' ORDER BY j.commission DESC, j.id DESC', newest: ' ORDER BY j.id DESC' }[jSort] || " ORDER BY CASE WHEN j.live_at='' THEN 1 ELSE 0 END, j.live_at ASC, j.id DESC";
    if (!category) { sql += ' LIMIT ? OFFSET ?'; binds.push(limit, offset); }
    const [totalRow, rows, favJobs, cats] = await Promise.all([
      env.DB.prepare(countSql).bind(...countBinds).first(),
      env.DB.prepare(sql).bind(...binds).all(),
      favoriteIds(env, me, 'live_job'),
      env.DB.prepare("SELECT DISTINCT category FROM live_jobs WHERE category<>''").all(),
    ]);
    let total = totalRow ? totalRow.n : 0;
    let pageRows = rows.results;
    if (category) { pageRows = pageRows.filter(x => canonCategory(x.category) === category); total = pageRows.length; pageRows = pageRows.slice(offset, offset + limit); }
    const phJ = pageRows.map(() => '?').join(',');
    const [bulk, cntRows, myRows] = await Promise.all([
      sellerBulk(env, me, pageRows.map(x => x.seller_id)),
      pageRows.length ? env.DB.prepare(`SELECT job_id, COUNT(*) AS n FROM live_applications WHERE job_id IN (${phJ}) GROUP BY job_id`).bind(...pageRows.map(x => x.id)).all() : Promise.resolve({ results: [] }),
      (me && me.role === 'koc' && pageRows.length) ? env.DB.prepare(`SELECT job_id, status FROM live_applications WHERE koc_id=? AND job_id IN (${phJ})`).bind(me.id, ...pageRows.map(x => x.id)).all() : Promise.resolve({ results: [] }),
    ]);
    const appCounts = new Map(), myApps = new Map();
    for (const r of cntRows.results) appCounts.set(r.job_id, r.n);
    for (const r of myRows.results) myApps.set(r.job_id, r.status);
    const jobs = pageRows.map(j => {
      const seller = bulk.sellers.get(j.seller_id) || {};
      const stats = bulk.ratings.get(j.seller_id) || { rating: null, feedback_count: 0 };
      return decorateJob({ ...j, category_raw: j.category || '', category: canonCategory(j.category), seller_name: String(j.seller_name || '').replace(/^\[Cộng đồng\]\s*/, 'Cộng đồng '), seller_rating: stats.rating, seller_feedback_count: stats.feedback_count, seller_niche: seller.niche || '', seller_avatar_url: seller.avatar_key ? '/img/' + seller.avatar_key : '', application_count: appCounts.get(j.id) || 0, my_application: myApps.get(j.id) || null, seller_zalo: (!seller.source_label && !j.source_label && bulk.contact.has(j.seller_id)) ? (seller.zalo || '') : '', is_favorite: favJobs.has(j.id) });
    });
    for (const x of jobs) { x.description = trimText(x.description); x.requirements = trimText(x.requirements); }
    return cachedJson(req, me, { jobs, categories: canonCategoryList(cats.results, 'category'), total, limit, offset, has_more: offset + jobs.length < total });
  }
  if (path === '/api/live-jobs' && method === 'POST') {
    if (!me || me.role !== 'seller') return err('Chỉ nhà bán hàng mới đăng được job live', 403);
    const limited = await rateCheck(env, req, me, 'post');
    if (limited) return limited;
    if (!body.title) return err('Cần tiêu đề job live');
    if (body.live_at && !parseLiveAt(body.live_at)) return err('Giờ live không hợp lệ, hãy chọn ngày giờ cụ thể');
    const r = await env.DB.prepare(
      `INSERT INTO live_jobs (seller_id,title,category,product_name,live_at,duration_min,location,online,fee,commission,min_followers,requirements,description,last_confirmed_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,datetime('now'))`
    ).bind(me.id, String(body.title).slice(0,200), String(canonCategory(body.category || '')).slice(0,80), String(body.product_name || '').slice(0,200), body.live_at || '',
      numOrNull(body.duration_min, 15, 1440), String(body.location || '').slice(0,200), body.online ? 1 : 0, numOrNull(body.fee, 1, 1e12),
      numOrNull(body.commission, 0.01, 100), numOrNull(body.min_followers, 1, 1e9), String(body.requirements || '').slice(0,2000), String(body.description || '').slice(0,2000)).run();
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
    if (job.status === 'closed' || job.auto_hidden_at) return err('Job live đã đóng ứng tuyển');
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
        my_feedback: mine ? { ...mine, ratings: JSON.parse(mine.ratings), can_edit: !theirs && (Date.now() - Date.parse(String(mine.created_at).replace(' ', 'T') + 'Z')) < 24 * 3600 * 1000 } : null,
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
      if (f.target_type === 'product') { const pr = await env.DB.prepare('SELECT id,name,commission,ads_percent FROM products WHERE id=?').bind(f.target_id).first(); if (pr) item = { ...f, label: pr.name, sub: [pr.commission ? 'Hoa hồng ' + pr.commission + '%' : '', pr.ads_percent ? 'Ads ' + pr.ads_percent + '%' : ''].filter(Boolean).join(' · ') }; }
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
    try { out.saved_searches = (await env.DB.prepare('SELECT * FROM saved_searches WHERE user_id=? ORDER BY id DESC LIMIT 30').bind(me.id).all()).results.map(r => ({ ...r, query: JSON.parse(r.query || '{}') })); } catch (e) { out.saved_searches = []; }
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
      const partnerId = me.role === 'seller' ? c.koc_id : c.seller_id;
      const bothDone = (me.role === 'seller' ? c.koc_done : c.seller_done);
      if (bothDone) {
        await notify(env, partnerId, 'feedback_reminder', 'Hợp tác đã hoàn thành cả hai bên. Hãy gửi feedback kín để hiện công khai trên hồ sơ.', 'dashboard', 'fb-remind:' + c.id + ':' + partnerId);
        await notify(env, me.id, 'feedback_reminder', 'Hợp tác đã hoàn thành cả hai bên. Hãy gửi feedback kín để hiện công khai trên hồ sơ.', 'dashboard', 'fb-remind:' + c.id + ':' + me.id);
      } else {
        await notify(env, partnerId, 'feedback_reminder', me.name + ' đã xác nhận hoàn thành hợp tác. Bạn xác nhận xong là hai bên feedback được.', 'dashboard', 'fb-confirm:' + c.id + ':' + partnerId);
      }
      return json({ ok: true, both_done: !!bothDone });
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
    if (count.n >= 2) {
      await notify(env, toUser, 'feedback', 'Feedback 2 chiều của hợp tác đã hiện công khai trên hồ sơ của bạn. Bạn có thể phản hồi công khai.', 'dashboard');
      await notify(env, me.id, 'feedback', 'Feedback 2 chiều của hợp tác đã hiện công khai trên hồ sơ của bạn.', 'dashboard');
    } else {
      await notify(env, toUser, 'feedback_reminder', 'Đối tác đã gửi feedback kín cho hợp tác. Bạn gửi feedback của mình thì cả hai sẽ hiện công khai.', 'dashboard', 'fb-blind:' + c.id + ':' + toUser);
    }
    return json({ ok: true, public_now: count.n >= 2 });
  }
  if (path === '/api/feedbacks' && method === 'GET') {
    const userId = +url.searchParams.get('user_id');
    if (!userId) return err('Thiếu user_id');
    const rows = await env.DB.prepare(
      `SELECT f.*, u.name AS from_name, u.role AS from_role, COALESCE(p.name, 'Job Live: ' || j.title) AS product_name,
       (SELECT COUNT(*) FROM feedback_helpful h WHERE h.feedback_id=f.id) AS helpful_count
       FROM feedbacks f JOIN users u ON u.id=f.from_user
       JOIN collaborations c ON c.id=f.collab_id LEFT JOIN products p ON p.id=c.product_id LEFT JOIN live_jobs j ON j.id=c.live_job_id
       WHERE f.to_user=? AND COALESCE(f.hidden,0)=0 AND (SELECT COUNT(*) FROM feedbacks f2 WHERE f2.collab_id=f.collab_id AND COALESCE(f2.hidden,0)=0) >= 2
       ORDER BY f.id DESC`
    ).bind(userId).all().catch(async () => env.DB.prepare(
      `SELECT f.*, u.name AS from_name, u.role AS from_role, COALESCE(p.name, 'Job Live: ' || j.title) AS product_name, 0 AS helpful_count
       FROM feedbacks f JOIN users u ON u.id=f.from_user
       JOIN collaborations c ON c.id=f.collab_id LEFT JOIN products p ON p.id=c.product_id LEFT JOIN live_jobs j ON j.id=c.live_job_id
       WHERE f.to_user=? AND COALESCE(f.hidden,0)=0 AND (SELECT COUNT(*) FROM feedbacks f2 WHERE f2.collab_id=f.collab_id AND COALESCE(f2.hidden,0)=0) >= 2
       ORDER BY f.id DESC`).bind(userId).all());
    let myHelpful = new Set();
    if (me) {
      try { myHelpful = new Set((await env.DB.prepare('SELECT feedback_id FROM feedback_helpful WHERE user_id=?').bind(me.id).all()).results.map(r => r.feedback_id)); } catch (e) {}
    }
    let feedbacks = rows.results.map(f => {
      const ratings = JSON.parse(f.ratings);
      const vals = Object.values(ratings);
      return { ...f, ratings, avg: Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10,
        verified: true, verified_label: 'Đã hợp tác thật', my_helpful: myHelpful.has(f.id) };
    });
    const roleFilter = url.searchParams.get('from_role');
    if (['seller','koc'].includes(roleFilter)) feedbacks = feedbacks.filter(f => f.from_role === roleFilter);
    const starFilter = +url.searchParams.get('stars') || 0;
    if (starFilter >= 1 && starFilter <= 5) feedbacks = feedbacks.filter(f => Math.round(f.avg) === starFilter);
    const sortFb = url.searchParams.get('sort') || 'newest';
    if (sortFb === 'oldest') feedbacks.sort((a, b) => a.id - b.id);
    else if (sortFb === 'helpful') feedbacks.sort((a, b) => (b.helpful_count || 0) - (a.helpful_count || 0) || b.id - a.id);
    else if (sortFb === 'highest') feedbacks.sort((a, b) => b.avg - a.avg || b.id - a.id);
    else if (sortFb === 'lowest') feedbacks.sort((a, b) => a.avg - b.avg || b.id - a.id);
    return json({ feedbacks, stats: await feedbackStats(env, userId).catch(() => ratingStats(env, userId)), criteria: CRITERIA });
  }
  const fbAction = path.match(/^\/api\/feedbacks\/(\d+)\/(reply|helpful|edit)$/);
  if (fbAction && method === 'POST') {
    if (!me) return err('Chưa đăng nhập', 401);
    const fb = await env.DB.prepare('SELECT * FROM feedbacks WHERE id=?').bind(+fbAction[1]).first();
    if (!fb || fb.hidden) return err('Không tìm thấy feedback', 404);
    const pair = await env.DB.prepare('SELECT COUNT(*) AS n FROM feedbacks WHERE collab_id=? AND COALESCE(hidden,0)=0').bind(fb.collab_id).first();
    if (fbAction[2] === 'reply') {
      if (fb.to_user !== me.id) return err('Chỉ người được đánh giá mới phản hồi được', 403);
      if (pair.n < 2) return err('Feedback chưa công khai nên chưa phản hồi được');
      const reply = String(body.reply || '').trim().slice(0, 1000);
      if (!reply) return err('Hãy nhập nội dung phản hồi');
      await env.DB.prepare("UPDATE feedbacks SET reply=?, reply_at=datetime('now') WHERE id=?").bind(reply, fb.id).run();
      await notify(env, fb.from_user, 'feedback', me.name + ' đã phản hồi công khai feedback của bạn.', 'dashboard');
      return json({ ok: true });
    }
    if (fbAction[2] === 'helpful') {
      if (fb.from_user === me.id) return err('Không tự đánh dấu hữu ích cho feedback của mình');
      if (pair.n < 2) return err('Feedback chưa công khai');
      const ex = await env.DB.prepare('SELECT id FROM feedback_helpful WHERE feedback_id=? AND user_id=?').bind(fb.id, me.id).first();
      if (ex) await env.DB.prepare('DELETE FROM feedback_helpful WHERE id=?').bind(ex.id).run();
      else await env.DB.prepare('INSERT INTO feedback_helpful (feedback_id,user_id) VALUES (?,?)').bind(fb.id, me.id).run();
      const cnt = await env.DB.prepare('SELECT COUNT(*) AS n FROM feedback_helpful WHERE feedback_id=?').bind(fb.id).first();
      return json({ ok: true, helpful: !ex, helpful_count: cnt.n });
    }
    // edit: chi sua khi phia kia chua gui va trong 24h
    if (fb.from_user !== me.id) return err('Chỉ người gửi mới sửa feedback của mình', 403);
    const other = await env.DB.prepare('SELECT id FROM feedbacks WHERE collab_id=? AND from_user<>?').bind(fb.collab_id, me.id).first();
    if (other) return err('Phía kia đã gửi feedback, không sửa được nữa để giữ công bằng');
    if (Date.now() - Date.parse(String(fb.created_at).replace(' ', 'T') + 'Z') > 24 * 3600 * 1000) return err('Đã quá 24 giờ, không sửa feedback được nữa');
    const criteria = CRITERIA[me.role];
    const ratings = {};
    for (const key of Object.keys(criteria)) {
      const v = +((body.ratings || {})[key]);
      if (!(v >= 1 && v <= 5)) return err('Hãy chấm sao đủ các tiêu chí');
      ratings[key] = v;
    }
    await env.DB.prepare("UPDATE feedbacks SET ratings=?, comment=?, want_again=?, edited_at=datetime('now') WHERE id=?")
      .bind(JSON.stringify(ratings), String(body.comment || '').slice(0, 1000), body.want_again ? 1 : 0, fb.id).run();
    return json({ ok: true });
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
    return json({ ok: true, note: 'Đã ghi nhận yêu cầu hoàn credit vào ví, quản trị viên sẽ xét kèm minh chứng.' });
  }
  if (path === '/api/report-content' && method === 'POST') {
    if (!me) return err('Chưa đăng nhập', 401);
    if (!['user','product','live_job'].includes(body.target_type) || !+body.target_id) return err('Không hợp lệ');
    await env.DB.prepare('INSERT INTO content_reports (reporter_id,target_type,target_id,reason) VALUES (?,?,?,?)')
      .bind(me.id, body.target_type, +body.target_id, String(body.reason || '').slice(0,1000)).run();
    return json({ ok: true });
  }
  const confirmMatch = path.match(/^\/api\/(products|live-jobs)\/(\d+)\/confirm$/);
  if (confirmMatch && method === 'POST') {
    if (!me || me.role !== 'seller') return err('Chỉ nhà bán hàng', 403);
    const table = confirmMatch[1] === 'products' ? 'products' : 'live_jobs';
    const row = await env.DB.prepare('SELECT * FROM ' + table + ' WHERE id=? AND seller_id=?').bind(+confirmMatch[2], me.id).first();
    if (!row) return err('Không tìm thấy mục của bạn', 404);
    if (row.source_label) return err('Cơ hội cộng đồng không áp dụng xác nhận định kỳ.', 403);
    if (body.action === 'stop') {
      await env.DB.prepare(`UPDATE ${table} SET stop_requested_at=datetime('now'),
        confirm_asked_at=CASE WHEN COALESCE(confirm_asked_at,'')='' THEN datetime('now') ELSE confirm_asked_at END,
        delete_after_at=datetime('now','+24 hours') WHERE id=?`).bind(row.id).run();
      return json({ ok: true, note: 'Đã ghi nhận ngừng. Mục này sẽ ẩn khỏi danh sách công khai sau 24 giờ; trong thời gian đó bạn bấm "Còn bán / còn tuyển" để hủy.' });
    }
    await env.DB.prepare(`UPDATE ${table} SET last_confirmed_at=datetime('now'),confirm_asked_at='',delete_after_at='',
      stop_requested_at='',auto_hidden_at='',status='open' WHERE id=?`).bind(row.id).run();
    return json({ ok: true, note: 'Đã xác nhận còn hiệu lực, gia hạn thêm 2 ngày và hiện công khai.' });
  }
  const closeMatch = path.match(/^\/api\/(products|live-jobs)\/(\d+)\/(close|reopen)$/);
  if (closeMatch && method === 'POST') {
    if (!me || me.role !== 'seller') return err('Chỉ nhà bán hàng', 403);
    const table = closeMatch[1] === 'products' ? 'products' : 'live_jobs';
    const row = await env.DB.prepare('SELECT id FROM ' + table + ' WHERE id=? AND seller_id=?').bind(+closeMatch[2], me.id).first();
    if (!row) return err('Không tìm thấy mục của bạn', 404);
    await env.DB.prepare('UPDATE ' + table + ' SET status=?' + (closeMatch[3] === 'reopen' ? ",last_confirmed_at=datetime('now'),confirm_asked_at='',delete_after_at='',stop_requested_at='',auto_hidden_at=''" : '') + ' WHERE id=?').bind(closeMatch[3] === 'close' ? 'closed' : 'open', row.id).run();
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
    await audit(env, me.id, 'admin_activate', me.id, '');
    return json({ ok: true, note: 'Đã kích hoạt quyền admin cho tài khoản của bạn. Tab Quản trị đã mở.' });
  }
  if (path.startsWith('/api/admin/')) {
    if (!me) return err('Hãy đăng nhập trước', 401);
    if (!isAdminUser(env, me)) return err('Chỉ quản trị viên BookAff', 403);
    if (method !== 'GET') await audit(env, me.id, 'admin_action', path, method);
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
      const users = await env.DB.prepare(`SELECT id,role,name,email,tiktok,niche,followers,verified,is_admin,hidden,source_label,created_at,zalo
        FROM users ORDER BY id DESC LIMIT 100`).all();
      const feedbacks = await env.DB.prepare(`SELECT f.id,f.comment,f.reply,f.hidden,f.reported,f.created_at,
        fu.name AS from_name, tu.name AS to_name FROM feedbacks f
        JOIN users fu ON fu.id=f.from_user JOIN users tu ON tu.id=f.to_user ORDER BY f.id DESC LIMIT 100`).all()
        .catch(() => ({ results: [] }));
      const paymentOrders = await env.DB.prepare(`SELECT o.*, u.name AS user_name, u.email AS user_email
        FROM payment_orders o JOIN users u ON u.id=o.user_id ORDER BY o.id DESC LIMIT 100`).all().catch(() => ({ results: [] }));
      const payCfg = await paymentConfig(env);
      stats.pending_payments = paymentOrders.results.filter(o => ['pending','awaiting_review'].includes(o.status)).length;
      stats.paid_revenue_vnd = paymentOrders.results.filter(o => o.status === 'paid').reduce((a, o) => a + (+o.amount_vnd || 0), 0);
      return json({ stats, claims: claims.results, refunds: refunds.results,
        payment_orders: paymentOrders.results, payment_config: { bank: payCfg.bank, packages: payCfg.packages, gateways: payCfg.gateways },
        content_reports: contentReports.results, feedback_reports: feedbackReports.results, users: users.results, feedbacks: feedbacks.results });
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
          avatar_key=CASE WHEN COALESCE(avatar_key,'')='' THEN ? ELSE avatar_key END,
          cover_key=CASE WHEN COALESCE(cover_key,'')='' THEN ? ELSE cover_key END,
          area=CASE WHEN COALESCE(area,'')='' THEN ? ELSE area END,
          followers=MAX(followers,?), avg_views=MAX(avg_views,?), gmv=MAX(gmv,?),
          accepts_live=MAX(accepts_live,?), bio=?, verified=1,
          community_source_url=?, community_source_label=?, claimed_community_id=? WHERE id=?`)
          .bind(community.niche || '', community.tiktok || '', community.avatar_key || '', community.cover_key || '',
            community.area || '', community.followers || 0, community.avg_views || 0,
            community.gmv || 0, community.accepts_live || 0, mergedBio.slice(0, 2000),
            community.source_url || '', community.source_label || '', community.id, claimant.id),
        env.DB.prepare('UPDATE users SET hidden=1 WHERE id=?').bind(community.id),
        env.DB.prepare("UPDATE claim_requests SET status='approved', admin_note=?, reviewed_at=datetime('now') WHERE id=?").bind(note, claim.id),
        env.DB.prepare("UPDATE claim_requests SET status='rejected', admin_note='Hồ sơ đã được gộp cho chủ kênh đã xác minh', reviewed_at=datetime('now') WHERE community_user_id=? AND id<>? AND status='pending'").bind(community.id, claim.id),
      ]);
      await logProfile(env, claim.user_id, ['Nhận hồ sơ cộng đồng (claim)']);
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
          env.DB.prepare(`INSERT OR IGNORE INTO credit_ledger (user_id,delta,balance_after,kind,ref_type,ref_id,note)
            SELECT ?, ?, (SELECT credits FROM users WHERE id=?), 'refund', 'refund_request', ?, 'Hoàn credit mở liên hệ theo yêu cầu'`)
            .bind(rq.user_id, UNLOCK_COST, rq.user_id, String(rq.id)),
          env.DB.prepare('DELETE FROM contact_unlocks WHERE user_id=? AND target_id=?').bind(rq.user_id, rq.target_id),
          env.DB.prepare("UPDATE refund_requests SET status='approved', admin_note=?, reviewed_at=datetime('now') WHERE id=?").bind(note, rq.id),
        ]);
        await notify(env, rq.user_id, 'refund_approved', 'Đã hoàn ' + UNLOCK_COST + ' credit vào ví và đóng quyền xem liên hệ đó.', 'dashboard');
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
    const fbAdmin = path.match(/^\/api\/admin\/feedbacks\/(\d+)\/(hide|restore)$/);
    if (fbAdmin && method === 'POST') {
      const fb = await env.DB.prepare('SELECT * FROM feedbacks WHERE id=?').bind(+fbAdmin[1]).first();
      if (!fb) return err('Không tìm thấy feedback', 404);
      await env.DB.prepare('UPDATE feedbacks SET hidden=? WHERE id=?').bind(fbAdmin[2] === 'hide' ? 1 : 0, fb.id).run();
      return json({ ok: true, hidden: fbAdmin[2] === 'hide' });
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

    const payDecide = path.match(/^\/api\/admin\/payment-orders\/(\d+)\/(approve|reject)$/);
    if (payDecide && method === 'POST') {
      const order = await env.DB.prepare('SELECT * FROM payment_orders WHERE id=?').bind(+payDecide[1]).first();
      if (!order) return err('Không tìm thấy đơn nạp', 404);
      const note = String(body.admin_note || '').slice(0, 500);
      if (payDecide[2] === 'approve') {
        if (!['pending','awaiting_review','paid'].includes(order.status)) return err('Đơn không duyệt được nữa (hiện: ' + order.status + ')');
        const credited = await settlePaidOrder(env, order, order.provider_ref || '', 'admin_approve');
        await env.DB.prepare('UPDATE payment_orders SET reviewed_by=?, reviewed_at=datetime(\'now\'), note=? WHERE id=?').bind(me.id, note, order.id).run();
        await audit(env, me.id, 'payment_admin_approve', order.code, 'credited=' + credited);
        return json({ ok: true, credited, note: credited ? 'Đã duyệt và cộng credit vào ví người dùng.' : 'Đơn đã được cộng credit trước đó, không cộng lại.' });
      }
      if (order.status === 'paid') return err('Đơn đã thanh toán, không từ chối được');
      const ok = await failOrder(env, order, 'rejected', 'admin');
      if (ok) {
        await env.DB.prepare('UPDATE payment_orders SET reviewed_by=?, reviewed_at=datetime(\'now\'), note=? WHERE id=?').bind(me.id, note, order.id).run();
        await notify(env, order.user_id, 'payment_rejected', 'Đơn nạp ' + order.code + ' chưa được duyệt. ' + note, 'wallet');
      }
      return json({ ok: true, note: ok ? 'Đã từ chối đơn nạp.' : 'Đơn đã ở trạng thái ' + order.status });
    }
    if (path === '/api/admin/payment-config' && method === 'POST') {
      const bank = body.bank || {};
      const bin = String(bank.bank_bin || '').replace(/\D/g, '').slice(0, 10);
      const acct = String(bank.account_number || '').replace(/[^0-9A-Za-z]/g, '').slice(0, 30);
      const bankVal = (bin && acct) ? { bank_bin: bin, account_number: acct,
        account_name: String(bank.account_name || '').slice(0, 80).toUpperCase(), bank_name: String(bank.bank_name || '').slice(0, 80) } : null;
      let packages = null;
      if (Array.isArray(body.packages) && body.packages.length) {
        packages = body.packages.slice(0, 10).map((p, i) => ({
          id: String(p.id || ('p' + (i + 1))).slice(0, 20),
          amount_vnd: Math.round(clamp(p.amount_vnd, 10000, 50000000)),
          credits: Math.round(clamp(p.credits, 1, 100000)),
          bonus_credits: Math.round(clamp(p.bonus_credits, 0, 100000)),
        })).filter(p => p.amount_vnd && p.credits);
        if (!packages.length) return err('Gói nạp không hợp lệ');
      }
      const stmts = [env.DB.prepare("INSERT INTO app_settings (key,value,updated_at) VALUES ('payment_bank',?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')")
        .bind(bankVal ? JSON.stringify(bankVal) : '')];
      if (packages) stmts.push(env.DB.prepare("INSERT INTO app_settings (key,value,updated_at) VALUES ('payment_packages',?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')")
        .bind(JSON.stringify(packages)));
      await env.DB.batch(stmts);
      await audit(env, me.id, 'payment_config_update', 'payment', 'bank=' + (bankVal ? 'set' : 'cleared') + ' packages=' + (packages ? packages.length : 'unchanged'));
      return json({ ok: true, note: bankVal ? 'Đã lưu tài khoản nhận VietQR và gói nạp.' : 'Đã xóa cấu hình tài khoản nhận (VietQR hiện chờ cấu hình).' });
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
          rows.map(x => [x.id,x.name,x.seller_name,SEASONS[x.season]||x.season,x.category,x.price,x.commission,x.ads_percent,x.free_sample?'Có':'Không',x.spark?'Có':'Không',x.koc_needed,x.min_followers,x.sold,x.tiktok_link,x.deadline,x.status,url.origin+'/p/'+x.id,x.created_at]));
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

  // Icon Lucide (ISC) SVG inline 18px stroke 2 — thay emoji he thong.
  const ICON_PATHS = {
    'shopping-bag': '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
    'users': '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    'radio': '<path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9"/><path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5"/><circle cx="12" cy="12" r="2"/><path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5"/><path d="M19.1 4.9C23 8.8 23 15.2 19.1 19.1"/>',
    'wallet': '<path d="M21 12V7H5a2 2 0 0 1 0-4h14v4"/><path d="M3 5v14a2 2 0 0 0 2 2h16v-5"/><path d="M18 12a2 2 0 0 0 0 4h4v-4Z"/>',
    'user': '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
    'message-circle': '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
    'bell': '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    'percent': '<line x1="19" x2="5" y1="5" y2="19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>',
    'gift': '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"/>',
    'home': '<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>',
    'search': '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    'plus': '<path d="M5 12h14"/><path d="M12 5v14"/>',
    'bookmark': '<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/>',
    'heart': '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
    'share-2': '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" x2="15.42" y1="13.51" y2="17.49"/><line x1="15.41" x2="8.59" y1="6.51" y2="10.49"/>',
    'headset': '<path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3"/><path d="M21 16v2a4 4 0 0 1-4 4h-5"/>',
    'refresh-cw': '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
    'sun': '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
    'moon': '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
    'shield': '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
    'circle-help': '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
    'log-in': '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" x2="3" y1="12" y2="12"/>',
    'user-plus': '<path d="M2 21a8 8 0 0 1 13.292-6"/><circle cx="10" cy="8" r="5"/><path d="M16 19h6"/><path d="M19 16v6"/>',
    'sliders-horizontal': '<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/>',
    'calendar': '<path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/>',
    'map-pin': '<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
    'badge-check': '<path d="M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z"/><path d="m9 12 2 2 4-4"/>',
    'triangle-alert': '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    'star': '<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.123 2.123 0 0 0 1.597-1.16z"/>',
    'check': '<path d="M20 6 9 17l-5-5"/>',
    'circle-check': '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
    'x': '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    'circle-x': '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>',
    'copy': '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    'phone': '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>',
    'mail': '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
    'eye': '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
    'eye-off': '<path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49"/><path d="M14.084 14.158a3 3 0 0 1-4.242-4.242"/><path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"/><path d="m2 2 20 20"/>',
    'lock': '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    'lock-open': '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>',
    'clock': '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
    'globe': '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
    'clapperboard': '<path d="M20.2 6 3 11l-.9-2.4c-.3-1.1.3-2.2 1.3-2.5l13.5-4c1.1-.3 2.2.3 2.5 1.3Z"/><path d="m6.2 5.3 3.1 3.9"/><path d="m12.4 3.4 3.1 4"/><path d="M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
    'video': '<path d="m16 10 6-3v10l-6-3"/><rect x="2" y="6" width="14" height="12" rx="2"/>',
    'package': '<path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z"/><path d="M12 22V12"/><path d="m3.3 7 7.703 4.734a2 2 0 0 0 1.994 0L20.7 7"/><path d="m7.5 4.27 9 5.15"/>',
    'sparkles': '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/><path d="M20 3v4"/><path d="M22 5h-4"/>',
    'trending-up': '<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/>',
    'landmark': '<line x1="3" x2="21" y1="22" y2="22"/><line x1="6" x2="6" y1="18" y2="11"/><line x1="10" x2="10" y1="18" y2="11"/><line x1="14" x2="14" y1="18" y2="11"/><line x1="18" x2="18" y1="18" y2="11"/><polygon points="12 2 20 7 4 7"/>',
    'calculator': '<rect width="16" height="20" x="4" y="2" rx="2"/><line x1="8" x2="16" y1="6" y2="6"/><line x1="16" x2="16" y1="14" y2="18"/><path d="M8 10h.01"/><path d="M12 10h.01"/><path d="M16 10h.01"/><path d="M8 14h.01"/><path d="M12 14h.01"/><path d="M8 18h.01"/><path d="M12 18h.01"/>',
    'download': '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
    'save': '<path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7"/><path d="M7 3v4a1 1 0 0 0 1 1h7"/>',
    'pencil': '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .62.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
    'trash-2': '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/>',
    'settings': '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
    'printer': '<path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 9V3a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v6"/><rect x="6" y="14" width="12" height="8" rx="1"/>',
    'file-text': '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
    'image': '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
    'arrow-right': '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
    'arrow-left': '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
    'arrow-up': '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
    'arrow-down': '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
    'chevron-down': '<path d="m6 9 6 6 6-6"/>',
    'send': '<path d="M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z"/><path d="m21.854 2.146-10.94 10.939"/>',
    'thumbs-up': '<path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/>',
    'scale': '<path d="m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="M7 21h10"/><path d="M12 3v18"/><path d="M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"/>',
    'coins': '<circle cx="8" cy="8" r="6"/><path d="M18.09 10.37A6 6 0 1 1 10.34 18"/><path d="M7 6h1v4"/><path d="m16.71 13.88.7.71-2.82 2.82"/>',
    'banknote': '<rect width="20" height="12" x="2" y="6" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/>',
    'target': '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
    'rocket': '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>',
    'snowflake': '<line x1="2" x2="22" y1="12" y2="12"/><line x1="12" x2="12" y1="2" y2="22"/><path d="m20 16-4-4 4-4"/><path d="m4 8 4 4-4 4"/><path d="m16 4-4 4-4-4"/><path d="m8 20 4-4 4 4"/>',
    'flag': '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" x2="4" y1="22" y2="15"/>',
    'ban': '<circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/>',
    'hourglass': '<path d="M5 22h14"/><path d="M5 2h14"/><path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"/><path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"/>',
    'rotate-ccw': '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
    'shuffle': '<path d="m18 14 4-4-4-4"/><path d="m18 2 4 4-4 4"/><path d="M2 18h4"/><path d="M2 6h4"/><path d="M12 18h6"/><path d="M12 6h6"/>',
    'inbox': '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
    'minus': '<path d="M5 12h14"/>',
    'wifi': '<path d="M12 20h.01"/><path d="M2 8.82a15 15 0 0 1 4.17-2.65"/><path d="M10.66 5c4.01-.36 8.14.9 11.34 3.76"/><path d="M16.85 11.25a10 10 0 0 1 2.22 1.68"/><path d="M5 13a10 10 0 0 1 5.24-2.76"/><path d="M8.5 16.5a5 5 0 0 1 7 0"/>',
    'shirt': '<path d="M20.38 3.46 16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z"/>',
    'dumbbell': '<path d="M14.4 14.4 9.6 9.6"/><path d="M18.657 21.485a2 2 0 1 1-2.829-2.828l-1.767 1.768a2 2 0 1 1-2.829-2.829l6.364-6.364a2 2 0 1 1 2.829 2.829l1.767-1.768a2 2 0 1 1 2.828 2.829z"/><path d="m21.5 21.5-1.4-1.4"/><path d="M3.9 3.9 2.5 2.5"/><path d="M6.404 12.768a2 2 0 1 1-2.829-2.829l1.768-1.767a2 2 0 1 1-2.829-2.829l2.828-2.828a2 2 0 1 1 2.829 2.829l1.767-1.768a2 2 0 1 1 2.829 2.829z"/>',
    'baby': '<path d="M9 12h.01"/><path d="M15 12h.01"/><path d="M10 16c.5.3 1.2.5 2 .5s1.5-.2 2-.5"/><path d="M19 6.3a9 9 0 0 1 1.8 3.9 2 2 0 0 1 0 3.6 9 9 0 0 1-17.6 0 2 2 0 0 1 0-3.6A9 9 0 0 1 12 3c2 0 3.5 1.1 3.5 2.5s-.9 2.5-2 2.5c-.8 0-1.5-.4-1.5-1"/>',
    'utensils': '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
    'smartphone': '<rect width="14" height="20" x="5" y="2" rx="2" ry="2"/><path d="M12 18h.01"/>',
    'heart-pulse': '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/><path d="M3.22 12H9.5l.5-1 2 4.5 2-7 1.5 3.5h5.27"/>',
    'music': '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
    'gem': '<path d="M6 3h12l4 6-10 13L2 9Z"/><path d="M11 3 8 9l4 13 4-13-3-6"/><path d="M2 9h20"/>',
    'clipboard-list': '<rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M12 11h4"/><path d="M12 16h4"/><path d="M8 11h.01"/><path d="M8 16h.01"/>',
    'user-round': '<circle cx="12" cy="8" r="5"/><path d="M20 21a8 8 0 0 0-16 0"/>',
    'circle': '<circle cx="12" cy="12" r="10"/>',
    'book-open': '<path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/>',
    'link': '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
    'log-out': '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/>',
    'layout-grid': '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
    'ellipsis': '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
    'store': '<path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7"/><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4"/><path d="M2 7h20"/><path d="M22 7v3a2 2 0 0 1-2 2 2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 16 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 12 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 8 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 4 12a2 2 0 0 1-2-2V7"/>'
  };
  function icon(name, cls) {
    const p = ICON_PATHS[name] || ICON_PATHS.sparkles;
    return '<svg class="ico' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + p + '</svg>';
  }
  const $ = (s, el) => (el || document).querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = n => (+n || 0).toLocaleString('vi-VN');
  let me = null, unreadCounts = { notifications: 0, messages: 0 }, seasons = {}, criteria = {}, unlockCost = 2, pipelineStages = [], authStatus = { google_configured: false, facebook_configured: false, linked_providers: [] }, tab = 'products', seasonFilter = '', categoryFilter = '', liveFilter = false, liveCategoryFilter = '';
  let productQ = '', productSort = 'newest', productCommMin = '', productFreeSample = false;
  let userQ = '', userSort = 'newest', userMinFollowers = '', userNiche = '';
  let liveQ = '', liveSort = 'upcoming', liveOnline = '', userAvailDate = '';
  let currentThread = null;
  let rolePref = '';
  try { rolePref = localStorage.getItem('bookaff_role_pref') || ''; } catch (e) {}
  const effRole = () => me ? me.role : (rolePref === 'seller' || rolePref === 'koc' ? rolePref : '');
  window.chooseRole = r => {
    rolePref = r;
    try { localStorage.setItem('bookaff_role_pref', r); } catch (e) {}
    closeQuickView();
    tab = r === 'seller' ? 'koc' : 'products';
    render();
  };
  window.skipRole = () => {
    rolePref = 'skip';
    try { localStorage.setItem('bookaff_role_pref', 'skip'); } catch (e) {}
    closeQuickView(); render();
  };
  window.showRolePicker = () => {
    const root = document.getElementById('modal-root'); if (!root) return;
    root.innerHTML = `<div class="modal-back"><div class="modal" role="dialog" aria-modal="true" aria-label="Chọn vai trò" style="max-width:560px;text-align:center">
      <h3>Bạn là ai trên BookAff?</h3>
      <p class="muted">Chọn để BookAff sắp xếp giao diện đúng nhu cầu của bạn. Đổi lại bất cứ lúc nào bằng nút “Đổi vai trò”.</p>
      <button class="btn-xl btn-block" style="min-height:76px;font-size:20px" onclick="chooseRole('seller')">${icon('shopping-bag')} Tôi là Nhà bán hàng</button>
      <p class="muted" style="margin:2px 0 14px">Đăng sản phẩm & job live, tìm KOC bán hàng cho shop của bạn.</p>
      <button class="btn-xl btn-block" style="min-height:76px;font-size:20px;background:linear-gradient(135deg,#16181d,#3b0a1e)" onclick="chooseRole('koc')">${icon('clapperboard')} Tôi là KOC</button>
      <p class="muted" style="margin:2px 0 14px">Tìm sản phẩm hoa hồng cao, nhận mẫu miễn phí và job livestream.</p>
      <button class="ghost btn-block" onclick="skipRole()">Xem trước đã</button>
    </div></div>`;
  };
  async function api(path, opts) {
    const r = await fetch(path, { headers: { 'content-type': 'application/json' }, ...opts });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(data.error || 'Có lỗi xảy ra'); e.field = data.field || ''; e.status = r.status; throw e; }
    return data;
  }
  const post = (path, body) => api(path, { method: 'POST', body: JSON.stringify(body || {}) });
  function stars(v) { return v == null ? 'Chưa có feedback' : icon('star', 'ico-star') + ' ' + v; }
  const safeHref = u => /^https?:\/\//i.test(String(u || '')) ? esc(u) : '#';
  const pkgKind = { video: icon('clapperboard') + ' Video review', live: icon('radio') + ' Ca livestream', combo: icon('package') + ' Combo', khac: icon('sparkles') + ' Khác' };
  const stageLabel = k => (pipelineStages.find(x => x.key === k) || {}).label || k || 'Đã chốt hợp tác';
  function liveCountdown(j) {
    if (!j.live_at_ms) return '';
    const diff = j.live_at_ms - Date.now();
    if (diff <= 0) return 'Đang live / vừa bắt đầu';
    const h = Math.floor(diff / 3600000), m = Math.round((diff % 3600000) / 60000);
    if (h >= 24) return 'Còn ' + Math.floor(h / 24) + ' ngày ' + (h % 24) + ' giờ nữa';
    if (h >= 1) return 'Còn ' + h + ' giờ ' + m + ' phút nữa';
    return 'Còn ' + Math.max(m, 1) + ' phút nữa';
  }

  // ---------- Dot 8: toast, may tinh hoa hong, lich .ics, KOC phu hop, tim kiem, trang chu, dark mode ----------
  window.toast = (msg, kind) => {
    let root = document.getElementById('toast-root');
    if (!root) { root = document.createElement('div'); root.id = 'toast-root'; document.body.appendChild(root); }
    const el = document.createElement('div');
    el.className = 'toast' + (kind === 'error' || /lỗi|không|thất bại|chưa đủ/i.test(String(msg)) ? ' toast-error' : '');
    el.textContent = String(msg);
    root.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); }, 4200);
  };
  // __BATCH8_PURE_START__
  function calcCommission(price, commissionPct, orders) {
    const p = +price || 0, c = +commissionPct || 0, o = Math.max(0, Math.floor(+orders || 0));
    if (!p || !c) return null;
    return { perOrder: Math.round(p * c / 100), total: Math.round(p * c / 100 * o), orders: o };
  }
  function icsEscape(v) { return String(v || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n'); }
  function buildIcsText(j, origin) {
    const t = String(j.live_at || '').trim();
    let startMs = null;
    if (/Z$|[+-]\d{2}:?\d{2}$/.test(t)) startMs = Date.parse(t);
    else { const m = t.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/); if (m) startMs = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 7, +m[5]); }
    if (!startMs || isNaN(startMs)) return '';
    const dur = Math.min(Math.max(+j.duration_min || 60, 15), 1440);
    const stamp = ms => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const desc = ['Job live trên BookAff', j.seller_name ? 'Nhà bán hàng: ' + j.seller_name : '',
      j.fee ? 'Cát-xê: ' + (+j.fee).toLocaleString('vi-VN') + 'đ' : (jobPayText(j) ? 'Thu nhập: ' + jobPayText(j) : ''),
      j.commission ? 'Hoa hồng live: ' + j.commission + '%' : '',
      (origin || '') + '/j/' + j.id].filter(Boolean).join('\n');
    return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//BookAff//Job Live//VI', 'BEGIN:VEVENT',
      'UID:bookaff-live-' + j.id + '@bookaff', 'DTSTAMP:' + stamp(Date.now()),
      'DTSTART:' + stamp(startMs), 'DTEND:' + stamp(startMs + dur * 60000),
      'SUMMARY:' + icsEscape('Live: ' + (j.title || 'Job live BookAff')),
      'DESCRIPTION:' + icsEscape(desc),
      'LOCATION:' + icsEscape(j.online ? 'Live online' : (j.location || 'Chưa rõ')),
      'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  }
  function groupSearchResults(d) {
    return [
      { key: 'kocs', label: icon('users') + ' KOC', items: (d && d.kocs) || [] },
      { key: 'products', label: icon('shopping-bag') + ' Sản phẩm / cơ hội', items: (d && d.products) || [] },
      { key: 'jobs', label: icon('radio') + ' Job live', items: (d && d.jobs) || [] },
    ].filter(g => g.items.length);
  }
  // __BATCH8_PURE_END__
  function calcHtml(p, prefix) {
    if (!p.price) return '';
    if (!p.commission) return '<p class="muted">' + icon('calculator') + ' Chưa ước tính được hoa hồng: % hoa hồng Chưa rõ.</p>';
    return `<div class="calc-box"><b>${icon('calculator')} Ước tính hoa hồng</b> <span class="muted">(chỉ là ước tính theo giá × ${p.commission}% × số đơn)</span>
      <div class="calc-row">
        <label>Giá bán (đ)<input id="${prefix}-price-${p.id}" type="number" min="0" value="${p.price || ''}" placeholder="${p.price ? '' : 'Giá gốc Chưa rõ — nhập giá dự kiến'}" oninput="calcComm(${p.id},'${prefix}')"></label>
        <label>Số đơn dự kiến<input id="${prefix}-orders-${p.id}" type="number" min="0" value="100" oninput="calcComm(${p.id},'${prefix}')"></label>
      </div><p id="${prefix}-out-${p.id}" class="calc-out"></p></div>`;
  }
  window.calcComm = (id, prefix) => {
    const p = qvCache['product' + id]; if (!p) return;
    const priceEl = document.getElementById(prefix + '-price-' + id);
    const ordersEl = document.getElementById(prefix + '-orders-' + id);
    const out = document.getElementById(prefix + '-out-' + id);
    if (!priceEl || !ordersEl || !out) return;
    const r = calcCommission(priceEl.value, p.commission, ordersEl.value);
    out.innerHTML = r
      ? `≈ <b>${fmt(r.perOrder)}đ/đơn</b> · ${fmt(r.orders)} đơn ≈ <b style="color:#fe2c55">${fmt(r.total)}đ</b> hoa hồng dự kiến`
      : '<span class="muted">Nhập giá bán để xem ước tính (giá gốc hiện Chưa rõ).</span>';
  };
  window.downloadIcs = id => {
    const j = qvCache['live_job' + id]; if (!j) return;
    const text = buildIcsText(j, location.origin);
    if (!text) { toast('Job này chưa rõ giờ live nên chưa thêm vào lịch được.'); return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/calendar;charset=utf-8' }));
    a.download = 'bookaff-live-' + id + '.ics';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast('Đã tải file lịch .ics — mở file để thêm vào lịch điện thoại/máy tính.');
  };
  window.showMatchingKocs = async productId => {
    const root = document.getElementById('modal-root'); if (!root) return;
    root.innerHTML = '<div class="modal-back" onclick="if(event.target===this)closeQuickView()"><div class="modal" role="dialog" aria-modal="true"><h3>' + icon('target') + ' KOC phù hợp</h3><p class="muted">Đang tìm KOC theo ngành hàng...</p></div></div>';
    try {
      const d = await api('/api/products/' + productId + '/matching-kocs');
      root.innerHTML = `<div class="modal-back" onclick="if(event.target===this)closeQuickView()"><div class="modal" role="dialog" aria-modal="true">
        <div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start"><h3>${icon('target')} KOC phù hợp</h3>
        <button class="ghost btn-sm" onclick="closeQuickView()" aria-label="Đóng">${icon('x')} Đóng</button></div>
        <p class="muted">${esc(d.note)}</p>
        ${(d.kocs || []).map(u => `<div class="match-row">${avatarHtml(u.avatar_url, u.name, u.niche, 52)}
          <div style="flex:1"><b>${esc(u.name)}</b> <span class="badge">${esc(u.match_level)}</span>${u.source_label ? ' <span class="badge badge-amber">' + esc(u.source_label) + '</span>' : ''}
          <div class="muted">${esc([u.niche, u.area ? u.area : '', u.followers ? fmt(u.followers) + ' follower' : '', liveLabel(u)].filter(Boolean).join(' · '))}</div>
          ${u.source_label ? '<div class="mini-note" style="font-size:12px;color:#9a3412;background:#ffedd5;border-radius:8px;padding:5px 8px;font-weight:600">Hồ sơ tham khảo — chưa đăng ký trên BookAff</div>' : ''}
          <div>${(u.reasons || []).map(r => '<span class="badge badge-soft">' + esc(r) + '</span>').join(' ')}</div></div>
          <a href="/u/${u.id}" target="_blank" rel="noopener"><button class="ghost">Xem hồ sơ</button></a></div>`).join('')
          || '<p class="muted">Chưa tìm thấy KOC khớp ngành này. Hãy xem toàn bộ danh sách KOC.</p>'}
        <button class="btn-xl btn-block" onclick="closeQuickView();setTab('koc')">Xem tất cả KOC ${icon('arrow-right')}</button>
        <button class="ghost btn-block" onclick="closeQuickView()">Quay lại</button></div></div>`;
    } catch (e) { closeQuickView(); toast(e.message); }
  };
  window.toggleTheme = () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('bookaff_theme', next); } catch (e) {}
    syncThemeBtn();
    toast(next === 'dark' ? 'Đã bật chế độ tối' : 'Đã bật chế độ sáng');
  };
  function syncThemeBtn() {
    const b = document.getElementById('theme-toggle');
    if (b) b.innerHTML = document.documentElement.dataset.theme === 'dark' ? icon('sun') + ' Đổi giao diện: Sáng' : icon('moon') + ' Đổi giao diện: Tối';
  }
  window.goSearchResult = idx => {
    const r = (window.__gsResults || [])[idx]; if (!r) return;
    hideGlobalSearch(); hideGlobalSearch('header-gs-results'); closeHeaderSearch();
    if (r.type === 'koc') { userQ = r.name; tab = 'koc'; }
    else if (r.type === 'product') { productQ = r.name; tab = 'products'; }
    else { liveQ = r.name; tab = 'live'; }
    render().then(() => { const m = document.getElementById('main'); if (m) m.scrollIntoView({ behavior: 'smooth' }); });
  };
  function hideGlobalSearch(id) { const box = document.getElementById(id || 'gs-results'); if (box) { box.innerHTML = ''; box.style.display = 'none'; } }
  let gsTimer = null, gsActive = -1;
  window.onGlobalSearch = (input, boxId) => {
    clearTimeout(gsTimer);
    const q = input.value.trim();
    if (q.length < 2) { hideGlobalSearch(boxId); return; }
    gsTimer = setTimeout(async () => {
      try {
        const d = await api('/api/search?q=' + encodeURIComponent(q));
        const groups = groupSearchResults(d);
        const flat = [];
        const html = groups.map(g => '<div class="gs-group">' + g.label + '</div>' + g.items.map(x => {
          const type = g.key === 'kocs' ? 'koc' : g.key === 'products' ? 'product' : 'job';
          const name = x.name || x.title || '';
          const idx = flat.length; flat.push({ type, id: x.id, name });
          const sub = esc([type === 'koc'
            ? [x.niche, x.followers ? fmt(x.followers) + ' follower' : '', x.accepts_live ? (x.source_label ? 'Có hoạt động live (theo kênh)' : 'Nhận live') : '', x.source_label ? 'Hồ sơ tham khảo — chưa đăng ký' : '']
            : type === 'product'
              ? [canonCat(x.category), x.commission ? 'Hoa hồng ' + x.commission + '%' : '']
              : [canonCat(x.category), x.fee ? 'Cát-xê ' + fmt(x.fee) + 'đ' : '', x.live_at || '']].flat().filter(Boolean).join(' · '));
          return `<button type="button" class="gs-item" data-gs="${idx}" onclick="goSearchResult(${idx})"><b>${esc(name)}</b><small>${sub}</small></button>`;
        }).join('')).join('');
        window.__gsResults = flat; gsActive = -1;
        const box = document.getElementById(boxId || 'gs-results');
        if (!box) return;
        box.innerHTML = html || '<div class="gs-empty">Không tìm thấy KOC, sản phẩm hay job live nào khớp “' + esc(q) + '”.</div>';
        box.style.display = 'block';
      } catch (e) { hideGlobalSearch(boxId); }
    }, 250);
  };
  window.onGlobalSearchKey = (ev, boxId) => {
    const items = [...document.querySelectorAll('#' + (boxId || 'gs-results') + ' .gs-item')];
    if (ev.key === 'Escape') { hideGlobalSearch(boxId); closeHeaderSearch(); ev.target.blur(); return; }
    if (!items.length) return;
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      gsActive = ev.key === 'ArrowDown' ? Math.min(gsActive + 1, items.length - 1) : Math.max(gsActive - 1, 0);
      items.forEach((el, i) => el.classList.toggle('active', i === gsActive));
      items[gsActive].scrollIntoView({ block: 'nearest' });
    } else if (ev.key === 'Enter') {
      ev.preventDefault();
      goSearchResult(gsActive >= 0 ? gsActive : 0);
    }
  };
  window.seeAllCurated = kind => {
    if (kind === 'products') { productSort = 'commission'; tab = 'products'; }
    else if (kind === 'jobs') { liveSort = 'upcoming'; tab = 'live'; }
    else { liveFilter = true; userSort = 'followers'; tab = 'koc'; }
    render().then(() => { const m = document.getElementById('main'); if (m) m.scrollIntoView({ behavior: 'smooth' }); });
  };

  window.toggleHeaderSearch = ev => {
    if (ev) ev.stopPropagation();
    const w = document.getElementById('header-search-wrap'); if (!w) return;
    const open = w.classList.toggle('open');
    const b = document.getElementById('header-search-btn'); if (b) b.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) { const i = document.getElementById('header-search'); if (i) i.focus(); }
    else hideGlobalSearch('header-gs-results');
  };
  window.closeHeaderSearch = () => {
    const w = document.getElementById('header-search-wrap'); if (!w || !w.classList.contains('open')) return;
    w.classList.remove('open'); hideGlobalSearch('header-gs-results');
    const b = document.getElementById('header-search-btn'); if (b) b.setAttribute('aria-expanded', 'false');
  };
  window.toggleMoreMenu = ev => {
    if (ev) ev.stopPropagation();
    const m = document.getElementById('more-menu'); if (!m) return;
    const open = m.classList.toggle('open');
    const b = document.getElementById('more-btn'); if (b) b.setAttribute('aria-expanded', open ? 'true' : 'false');
  };
  window.closeMoreMenu = () => { const m = document.getElementById('more-menu'); if (m) m.classList.remove('open'); };
  window.menuGo = t => { closeMoreMenu(); setTab(t); };
  let filterMeta = { categories: [], niches: [] };
  window.setProductSort = v => { productSort = v; render(); };
  window.toggleFreeSample = () => { productFreeSample = !productFreeSample; render(); };
  window.toggleComm10 = () => { productCommMin = productCommMin === '10' ? '' : '10'; if (productCommMin) productSort = 'commission'; render(); };
  window.setLiveOnline = v => { liveOnline = v; render(); };
  window.setLiveSort = v => { liveSort = v; render(); };
  window.setUserSort = v => { userSort = v; render(); };
  window.setUserNiche = v => { userNiche = v; render(); };
  window.toggleMinFollowers = v => { userMinFollowers = userMinFollowers === v ? '' : v; if (userMinFollowers) userSort = 'followers'; render(); };
  window.openFilterSheet = kind => {
    const root = document.getElementById('modal-root'); if (!root) return;
    let fields = '';
    if (kind === 'products') fields = `
      <label>Từ khóa<input name="q" value="${esc(productQ)}" placeholder="Tìm sản phẩm/ngành..."></label>
      <label>Mùa<select name="season"><option value="">Tất cả mùa</option>${Object.entries(seasons).map(([k, v]) => `<option value="${k}" ${seasonFilter === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <label>Ngành<select name="category"><option value="">Tất cả ngành</option>${filterMeta.categories.map(c => `<option ${categoryFilter === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
      <label>Hoa hồng từ %<input name="comm" type="number" min="0" max="100" value="${esc(productCommMin)}"></label>
      <label class="check-row"><input type="checkbox" name="free" ${productFreeSample ? 'checked' : ''}> Chỉ sản phẩm có mẫu miễn phí</label>
      <label>Sắp xếp<select name="sort">
        <option value="newest" ${productSort === 'newest' ? 'selected' : ''}>Mới nhất</option>
        <option value="commission" ${productSort === 'commission' ? 'selected' : ''}>Hoa hồng cao</option>
        <option value="ads" ${productSort === 'ads' ? 'selected' : ''}>% Ads cao</option>
        <option value="sold" ${productSort === 'sold' ? 'selected' : ''}>Đã bán nhiều</option>
        <option value="price_asc" ${productSort === 'price_asc' ? 'selected' : ''}>Giá thấp đến cao</option>
        <option value="price_desc" ${productSort === 'price_desc' ? 'selected' : ''}>Giá cao đến thấp</option></select></label>`;
    else if (kind === 'live') fields = `
      <label>Từ khóa<input name="q" value="${esc(liveQ)}" placeholder="Tìm job/ngành/địa điểm..."></label>
      <label>Ngành<select name="category"><option value="">Tất cả ngành</option>${filterMeta.categories.map(c => `<option ${liveCategoryFilter === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
      <label>Hình thức<select name="online"><option value="">Online + tại shop</option>
        <option value="1" ${liveOnline === '1' ? 'selected' : ''}>Chỉ live online</option>
        <option value="0" ${liveOnline === '0' ? 'selected' : ''}>Chỉ live tại shop</option></select></label>
      <label>Sắp xếp<select name="sort">
        <option value="upcoming" ${liveSort === 'upcoming' ? 'selected' : ''}>Sắp diễn ra</option>
        <option value="fee" ${liveSort === 'fee' ? 'selected' : ''}>Cát-xê cao</option>
        <option value="commission" ${liveSort === 'commission' ? 'selected' : ''}>Hoa hồng cao</option>
        <option value="newest" ${liveSort === 'newest' ? 'selected' : ''}>Mới nhất</option></select></label>`;
    else fields = `
      <label>Từ khóa<input name="q" value="${esc(userQ)}" placeholder="Tìm tên/TikTok/ngành..."></label>
      <label>Ngành<select name="niche"><option value="">Tất cả ngành</option>${filterMeta.niches.map(n => `<option ${userNiche === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
      <label>Follower từ<input name="minf" type="number" min="0" value="${esc(userMinFollowers)}"></label>
      ${tab === 'koc' ? `<label>Trống lịch ngày<input name="avail" type="date" value="${esc(userAvailDate)}"></label>
      <label class="check-row"><input type="checkbox" name="live" ${liveFilter ? 'checked' : ''}> Chỉ KOC nhận live</label>` : ''}
      <label>Sắp xếp<select name="sort">
        <option value="newest" ${userSort === 'newest' ? 'selected' : ''}>Mới nhất</option>
        <option value="followers" ${userSort === 'followers' ? 'selected' : ''}>Follower cao</option>
        <option value="gmv" ${userSort === 'gmv' ? 'selected' : ''}>GMV cao</option>
        <option value="views" ${userSort === 'views' ? 'selected' : ''}>View cao</option>
        <option value="rating" ${userSort === 'rating' ? 'selected' : ''}>Đánh giá cao</option>
        <option value="performance" ${userSort === 'performance' ? 'selected' : ''}>Hiệu quả đã xác nhận</option></select></label>`;
    root.innerHTML = `<div class="modal-back" onclick="if(event.target===this)closeQuickView()"><div class="modal filter-sheet" role="dialog" aria-modal="true" aria-label="Bộ lọc">
      <div class="sheet-head"><h3>${icon('sliders-horizontal')} Bộ lọc</h3>
      <button class="ghost icon-btn" onclick="closeQuickView()" aria-label="Đóng bộ lọc">${icon('x')}</button></div>
      <form class="sheet-form" onsubmit="return applyFilterSheet(event,'${kind}')">${fields}
        <button class="btn-xl btn-block" type="submit">Áp dụng bộ lọc</button>
        <button class="ghost btn-block" type="button" onclick="clearFilters('${kind}')">${icon('rotate-ccw')} Xóa lọc</button>
      </form></div></div>`;
  };
  window.applyFilterSheet = (ev, kind) => {
    ev.preventDefault();
    const f = Object.fromEntries(new FormData(ev.target));
    if (kind === 'products') { productQ = f.q || ''; seasonFilter = f.season || ''; categoryFilter = f.category || ''; productCommMin = f.comm || ''; productFreeSample = !!f.free; productSort = f.sort || 'newest'; }
    else if (kind === 'live') { liveQ = f.q || ''; liveCategoryFilter = f.category || ''; liveOnline = f.online || ''; liveSort = f.sort || 'upcoming'; }
    else { userQ = f.q || ''; userNiche = f.niche || ''; userMinFollowers = f.minf || ''; userAvailDate = f.avail || ''; liveFilter = !!f.live; userSort = f.sort || 'newest'; }
    closeQuickView(); render(); return false;
  };
  window.clearFilters = kind => {
    if (kind === 'products') { productQ = ''; seasonFilter = ''; categoryFilter = ''; productCommMin = ''; productFreeSample = false; productSort = 'newest'; }
    else if (kind === 'live') { liveQ = ''; liveCategoryFilter = ''; liveOnline = ''; liveSort = 'upcoming'; }
    else { userQ = ''; userNiche = ''; userMinFollowers = ''; userAvailDate = ''; liveFilter = false; userSort = 'newest'; }
    closeQuickView(); render();
  };
  const JOB_CAT_ICONS = { 'Mỹ phẩm & Làm đẹp': 'sparkles', 'Thời trang': 'shirt', 'Gia dụng': 'home', 'Mẹ và bé': 'baby',
    'Thực phẩm': 'utensils', 'Công nghệ': 'smartphone', 'Thể thao': 'dumbbell', 'Phụ kiện': 'gem', 'Sức khỏe': 'heart-pulse',
    'Giải trí & Idol live': 'music', 'Khác': 'radio' };
  function jobIconName(j) {
    const t = String((j && j.title) || '').toLowerCase();
    if (/review|quay video|video|unbox|test sản phẩm/.test(t)) return 'clapperboard';
    if (/mẫu live|host|mc live|dẫn live/.test(t)) return 'user-round';
    if (j && j.online) return 'wifi';
    if (j && j.location) return 'store';
    return JOB_CAT_ICONS[canonCat(j && j.category) || (j && j.category)] || 'radio';
  }
  function jobThumb(j, size) {
    const bg = CAT_COLORS[canonCat(j.category) || j.category] || CAT_COLORS['Khác'];
    const px = size || 56;
    return `<div class="job-thumb" style="width:${px}px;height:${px}px;background:${bg}" aria-hidden="true">${icon(jobIconName(j))}</div>`;
  }
  async function loadHomeCurated() {
    const el = document.getElementById('home-curated'); if (!el) return;
    try {
      const d = await api('/api/home');
      const joinFacts = arr => arr.filter(Boolean).join(' · ');
      const mini = (href, title, sub, badge, media, note, actions, badgeCls) => `<div class="mini-card"><a class="mini-main" href="${href}">${media || ''}${badge ? `<span class="badge ${badgeCls || ''}">${badge}</span>` : ''}<b>${esc(title)}</b>${sub ? `<small>${sub}</small>` : ''}${note ? `<span class="mini-note">${note}</span>` : ''}</a>${actions ? `<div class="mini-actions">${actions}</div>` : ''}</div>`;
      const sec = (title, cards, kind, btn) => cards.length
        ? `<section class="curated-sec"><div class="curated-head"><h3>${title}</h3><button class="see-all" onclick="seeAllCurated('${kind}')">${btn} ${icon('arrow-right')}</button></div><div class="mini-row">${cards.join('')}</div></section>` : '';
      const secProducts = sec(icon('percent') + ' Sản phẩm hoa hồng cao', (d.top_products || []).map(p => productCard(p)), 'products', 'Xem tất cả sản phẩm');
      const secJobs = sec(icon('radio') + (d.jobs_have_time ? ' Job live sắp diễn ra' : ' Job live mới nhất'), (d.jobs || []).map(j => mini('/j/' + j.id, j.title,
          esc(joinFacts([canonCat(j.category), j.online ? 'Online' : (j.location ? j.location : ''), jobScheduleText(j), j.live_at ? new Date(j.live_at).toLocaleString('vi-VN') + (liveCountdown(j) ? ' · ' + liveCountdown(j) : '') : '', relDate(j.created_at)])),
          j.fee ? icon('banknote') + ' Cát-xê ' + fmt(j.fee) + 'đ' : (jobPayText(j) ? icon('banknote') + ' ' + esc(jobPayText(j)) : (j.commission ? 'Hoa hồng live ' + j.commission + '%' : '')),
          jobThumb(j, 56),
          j.source_label ? 'Job cộng đồng — chưa xác thực, liên hệ qua bài gốc' : '',
          favBtn('live_job', j.id, j.is_favorite),
          (j.fee || jobPayText(j)) ? 'badge-pay' : '')), 'jobs', 'Xem tất cả job live');
      const secKocs = sec(icon('clapperboard') + ' KOC có hoạt động live', (d.live_kocs || []).map(u => mini('/u/' + u.id, u.name,
          esc(joinFacts([u.niche, u.area ? u.area : '', u.followers ? fmt(u.followers) + ' follower' : '', liveLabel(u)])),
          u.source_label ? '' : icon('radio') + ' Nhận live',
          avatarHtml(u.source_label ? '' : u.avatar_url, u.name, u.niche, 64),
          u.source_label ? 'Hồ sơ tham khảo — chưa đăng ký trên BookAff' : '',
          '')), 'kocs', 'Xem tất cả KOC live');
      el.innerHTML = secProducts + secJobs;
      const kocEl = document.getElementById('home-kocs'); if (kocEl) kocEl.innerHTML = secKocs;
    } catch (e) { el.innerHTML = ''; const kocEl2 = document.getElementById('home-kocs'); if (kocEl2) kocEl2.innerHTML = ''; }
  }
  function relDate(v) {
    if (!v) return '';
    const ms = Date.parse(String(v).replace(' ', 'T') + (String(v).includes('T') ? '' : 'Z'));
    if (!ms) return '';
    const diff = Date.now() - ms;
    if (diff < 3600000) return 'Vừa đăng';
    if (diff < 86400000) return Math.max(1, Math.floor(diff / 3600000)) + ' giờ trước';
    const d = Math.floor(diff / 86400000);
    if (d === 1) return 'Hôm qua';
    return d + ' ngày trước' + (d > 30 ? ' · Bài đã quá 30 ngày' : '');
  }
  const canonCat = c => { const v = String(c || '').trim(); return (!v || v === 'Chưa nêu' || v === 'Khác') ? '' : v; };
  const liveLabel = u => !u.accepts_live ? '' : (u.source_label ? 'Có hoạt động live (theo kênh)' : icon('radio') + ' Nhận live');
  window.saveOppGuest = () => { toast('Đăng nhập hoặc đăng ký KOC để lưu cơ hội này.'); showAuth('register', 'koc'); };
  function favBtn(type, id, isFav, short) {
    const opp = type === 'product' || type === 'live_job';
    if (!me) return opp ? `<button class="ghost" onclick="saveOppGuest()">${icon('heart')} ${short ? 'Lưu' : 'Lưu cơ hội'}</button>` : '';
    return `<button class="ghost" onclick="toggleFav('${type}',${id})" aria-pressed="${isFav ? 'true' : 'false'}">${icon('heart', isFav ? 'ico-fill' : '')} ${isFav ? (short ? 'Đã lưu' : (opp ? 'Đã lưu cơ hội' : 'Đã lưu')) : (short ? 'Lưu' : (opp ? 'Lưu cơ hội' : 'Lưu'))}</button>`;
  }
  function jobPayText(j) {
    if (j.pay_text) return j.pay_text;
    const m = String(j.description || '').match(/Thu nhập\/cát-xê(?: theo bài đăng)?:\s*([^·]+)/i);
    return m ? m[1].trim() : '';
  }
  function jobScheduleText(j) {
    if (j.schedule_text) return j.schedule_text;
    const m = String(j.description || '').match(/Lịch(?: live)?:\s*([^·]+)/i);
    return m ? m[1].trim() : '';
  }
  function jobPayBadge(j) {
    const pay = jobPayText(j);
    if (j.fee) return '<span class="badge badge-pay">' + icon('banknote') + ' Cát-xê ' + fmt(j.fee) + 'đ</span>';
    if (pay) return '<span class="badge badge-pay">' + icon('banknote') + ' ' + esc(pay) + '</span>';
    return '';
  }
  function favIconBtn(type, id, isFav) {
    if (!me) return `<button class="ghost icon-btn" onclick="saveOppGuest()" aria-label="Lưu cơ hội">${icon('heart')}</button>`;
    return `<button class="ghost icon-btn${isFav ? ' is-fav' : ''}" onclick="toggleFav('${type}',${id})" aria-label="${isFav ? 'Bỏ lưu cơ hội' : 'Lưu cơ hội'}" aria-pressed="${isFav ? 'true' : 'false'}">${icon('heart', isFav ? 'ico-fill' : '')}</button>`;
  }
  function shareBtn(path, title) {
    const t = esc(title || 'BookAff').replace(/'/g, "\\'");
    return `<button class="ghost" onclick="shareMenu('${path}','${t}')">${icon('share-2')} Chia sẻ</button>`;
  }
  function shareIconBtn(path, title) {
    const t = esc(title || 'BookAff').replace(/'/g, "\\'");
    return `<button class="ghost icon-btn" onclick="shareMenu('${path}','${t}')" aria-label="Chia sẻ">${icon('share-2')}</button>`;
  }
  window.shareMenu = (path, title) => {
    const root = document.getElementById('modal-root'); if (!root) { shareNative(path, title); return; }
    const t = esc(title || 'BookAff').replace(/'/g, "\\'");
    root.innerHTML = `<div class="modal-back" onclick="if(event.target===this)closeQuickView()"><div class="modal" role="dialog" aria-modal="true" style="max-width:420px">
      <h3>Chia sẻ</h3>
      <button class="btn-block" onclick="closeQuickView();shareNative('${path}','${t}')">${icon('send')} Chia sẻ qua ứng dụng</button>
      <button class="ghost btn-block" onclick="closeQuickView();shareFb('${path}','${t}')">Facebook</button>
      <button class="ghost btn-block" onclick="closeQuickView();shareZalo('${path}','${t}')">Zalo</button>
      <button class="ghost btn-block" onclick="closeQuickView();copyShare('${path}')">${icon('copy')} Copy link</button>
      <button class="ghost btn-block" onclick="closeQuickView()">Đóng</button></div></div>`;
  };
  window.copyShare = async path => { const url = location.origin + path; try { await navigator.clipboard.writeText(url); toast('Đã copy link: ' + url); } catch (e) { prompt('Copy link chia sẻ:', url); } };
  window.shareText = (path, title) => (title || 'BookAff') + ' — xem trên BookAff, sàn kết nối Nhà bán hàng ↔ KOC TikTok: ' + location.origin + path;
  window.shareNative = async (path, title) => {
    const url = location.origin + path;
    if (navigator.share) { try { await navigator.share({ title: title || 'BookAff', text: shareText(path, title), url }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
    copyShare(path);
  };
  window.shareFb = (path, title) => { window.open('https://www.facebook.com/sharer/sharer.php?u=' + encodeURIComponent(location.origin + path) + '&quote=' + encodeURIComponent(shareText(path, title)), '_blank', 'noopener,width=640,height=560'); };
  window.shareZalo = (path, title) => { window.open('https://zalo.me/share?url=' + encodeURIComponent(location.origin + path) + '&text=' + encodeURIComponent(shareText(path, title)), '_blank', 'noopener,width=640,height=560'); };
  window.toggleFav = async (type, id) => { try { await post('/api/favorites', { target_type: type, target_id: id }); render(); } catch (e) { toast(e.message); } };
  window.reportContent = async (type, id) => { const reason = prompt('Lý do báo cáo nội dung này:'); if (reason != null) { try { await post('/api/report-content', { target_type: type, target_id: id, reason }); toast('Đã gửi báo cáo cho quản trị viên.'); } catch (e) { toast(e.message); } } };
  window.claimProfile = async id => { const proof = prompt('Minh chứng bạn là chủ kênh này (link kênh TikTok, cách xác minh...):'); if (proof) { try { const r = await post('/api/claim', { community_user_id: id, proof }); toast(r.note); } catch (e) { toast(e.message); } } };
  window.refundRequest = async id => { const reason = prompt('Lý do hoàn credit + minh chứng (liên hệ sai, không phản hồi...):'); if (reason) { try { const r = await post('/api/refund-request', { target_id: id, reason }); toast(r.note); } catch (e) { toast(e.message); } } };
  window.openThread = id => { currentThread = id; tab = 'messages'; render(); };
  window.compareList = () => { try { return JSON.parse(localStorage.getItem('bookaff_compare') || '[]'); } catch (e) { return []; } };
  window.toggleCompare = id => {
    const u = qvCache['user' + id]; if (!u) return;
    let list = compareList();
    if (list.some(x => x.id === id)) list = list.filter(x => x.id !== id);
    else {
      if (list.length >= 3) { toast('Chỉ so sánh tối đa 3 KOC. Hãy bỏ bớt một KOC.'); return; }
      list.push({ id: u.id, name: u.name, niche: u.niche, niche_secondary: u.niche_secondary, area: u.area, tiktok: u.tiktok,
        followers: u.followers, avg_views: u.avg_views, gmv: u.gmv, accepts_live: u.accepts_live, rating: u.rating,
        feedback_count: u.feedback_count, want_again_pct: u.want_again_pct, verified: u.verified, source_label: u.source_label,
        packages: (u.packages || []).map(pk => pk.title + ' ' + fmt(pk.price) + 'đ'), avatar_url: u.avatar_url });
    }
    localStorage.setItem('bookaff_compare', JSON.stringify(list));
    toast(list.length ? 'Đã chọn ' + list.length + '/3 KOC để so sánh.' + (list.length >= 2 ? ' Bấm nút So sánh ở đầu mục KOC để xem bảng.' : '') : 'Đã bỏ khỏi danh sách so sánh.');
    if (tab === 'koc') render();
  };
  window.showCompare = () => {
    const list = compareList();
    if (list.length < 2) { toast('Hãy chọn ít nhất 2 KOC bằng nút So sánh KOC trên thẻ KOC.'); return; }
    const rows = [['Ngành', x => esc(x.niche || 'Chưa rõ') + (x.niche_secondary ? ' · ' + esc(x.niche_secondary) : '')],
      ['Khu vực', x => esc(x.area || 'Chưa rõ')], ['TikTok', x => esc(x.tiktok || 'Chưa rõ')],
      ['Follower', x => x.followers ? fmt(x.followers) : 'Chưa rõ'], ['View TB', x => x.avg_views ? fmt(x.avg_views) : 'Chưa rõ'],
      ['GMV', x => x.gmv ? fmt(x.gmv) + 'đ' : 'Chưa rõ'], ['Nhận live', x => x.accepts_live ? icon('radio') + ' Có' : (x.source_label ? 'Chưa rõ' : 'Không')],
      ['Đánh giá', x => x.rating ? icon('star', 'ico-star') + ' ' + x.rating + ' (' + (x.feedback_count || 0) + ' feedback)' : 'Chưa có feedback'],
      ['Muốn hợp tác lại', x => x.want_again_pct != null ? x.want_again_pct + '%' : 'Chưa rõ'],
      ['Gói dịch vụ', x => (x.packages || []).join('<br>') || 'Chưa rõ']];
    document.getElementById('modal-root').innerHTML =
      `<div class="modal-back" onclick="if(event.target===this)closeQuickView()"><div class="modal" role="dialog" aria-modal="true" style="max-width:900px">
        <div style="display:flex;justify-content:space-between;gap:12px"><h3>${icon('scale')} So sánh ${list.length} KOC</h3>
        <button class="ghost btn-sm" onclick="closeQuickView()">${icon('x')} Đóng</button></div>
        <div style="overflow:auto"><table style="border-collapse:collapse;width:100%;min-width:560px">
        <tr><th style="text-align:left;padding:10px;border-bottom:2px solid #eee"></th>${list.map(x => `<th style="text-align:left;padding:10px;border-bottom:2px solid #eee">${esc(x.name)}<br><a href="/u/${x.id}" target="_blank">Xem hồ sơ</a><br><button class="ghost btn-sm" onclick="toggleCompare(${x.id});showCompare()">Bỏ khỏi so sánh</button></th>`).join('')}</tr>
        ${rows.map(([label, fn]) => `<tr><td style="padding:10px;border-bottom:1px solid #eee"><b>${label}</b></td>${list.map(x => `<td style="padding:10px;border-bottom:1px solid #eee">${fn(x)}</td>`).join('')}</tr>`).join('')}
        </table></div></div></div>`;
  };
  window.saveCurrentSearch = async () => {
    if (!me) { showAuth('login'); return; }
    const label = prompt('Tên cho tìm kiếm này:', tab === 'koc' ? 'KOC ' + (userNiche || userQ || '') : tab === 'products' ? 'Sản phẩm ' + (productQ || categoryFilter || '') : 'Tìm kiếm BookAff');
    if (!label) return;
    const query = tab === 'koc' || tab === 'sellers'
      ? { q: userQ, niche: userNiche, min_followers: userMinFollowers, sort: userSort, accepts_live: liveFilter, available_date: userAvailDate }
      : tab === 'products' ? { q: productQ, season: seasonFilter, category: categoryFilter, sort: productSort, commission_min: productCommMin, free_sample: productFreeSample }
      : { q: liveQ, category: liveCategoryFilter, sort: liveSort, online: liveOnline };
    try { await post('/api/saved-searches', { label, tab, query }); toast('Đã lưu tìm kiếm. Xem trong Khu vực của tôi.'); } catch (e) { toast(e.message); }
  };
  window.applySavedSearch = (tabName, query) => {
    const q = query || {};
    if (tabName === 'koc' || tabName === 'sellers') { userQ = q.q || ''; userNiche = q.niche || ''; userMinFollowers = q.min_followers || ''; userSort = q.sort || 'newest'; liveFilter = !!q.accepts_live; userAvailDate = q.available_date || ''; }
    else if (tabName === 'products') { productQ = q.q || ''; seasonFilter = q.season || ''; categoryFilter = q.category || ''; productSort = q.sort || 'newest'; productCommMin = q.commission_min || ''; productFreeSample = !!q.free_sample; }
    else { liveQ = q.q || ''; liveCategoryFilter = q.category || ''; liveSort = q.sort || 'upcoming'; liveOnline = q.online || ''; }
    tab = tabName; render();
  };
  window.deleteSavedSearch = async id => { await post('/api/saved-searches/' + id + '/delete'); render(); };
  const qvCache = {};
  const AV_COLORS = [['#ffe4ea','#c9184a'],['#dbeafe','#1d4ed8'],['#dcfce7','#15803d'],['#fef3c7','#b45309'],['#ede9fe','#6d28d9'],['#cffafe','#0e7490'],['#ffedd5','#c2410c'],['#fce7f3','#be185d']];
  function avatarHtml(url, name, niche, size) {
    if (url) return `<img src="${esc(url)}" alt="" width="${size}" height="${size}" loading="lazy" decoding="async" style="width:${size}px;height:${size}px;object-fit:cover;border-radius:50%;flex:none">`;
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
      <h3>${esc(u.name)} <span class="badge">${roleLabel}</span>${u.role === 'koc' && u.accepts_live ? (u.source_label ? ' <span class="badge" style="background:#fef9c3;color:#854d0e">Có hoạt động live (theo kênh)</span>' : ' <span class="badge" style="background:#dcfce7;color:#15803d">' + icon('radio') + ' Nhận live</span>') : (u.role === 'koc' && !u.source_label ? ' <span class="badge" style="background:#f3f4f6;color:#6b7280">Không nhận live</span>' : '')}${u.verified ? ' <span class="badge" style="background:#dcfce7;color:#15803d">' + icon('check') + ' Đã xác thực</span>' : ''}</h3>
      ${u.source_label ? '<p><span class="badge" style="background:#ffedd5;color:#9a3412">Hồ sơ tham khảo — chưa đăng ký trên BookAff</span></p><p class="muted">Thông tin tổng hợp từ nguồn công khai, chưa xác thực.</p>' : ''}
      ${u.source_url ? `<p><a href="${safeHref(u.source_url)}" target="_blank" rel="noopener">${u.source_label && u.source_label.includes('TikTok') ? 'Xem profile TikTok' : 'Xem bài gốc'}</a></p>` : ''}
      ${[u.niche ? 'Ngành: ' + u.niche : '', u.niche_secondary ? 'Ngành phụ: ' + u.niche_secondary : '', u.area ? u.area : '', u.tiktok ? 'TikTok: ' + u.tiktok : ''].filter(Boolean).length ? '<p class="muted">' + esc([u.niche ? 'Ngành: ' + u.niche : '', u.niche_secondary ? 'Ngành phụ: ' + u.niche_secondary : '', u.area ? u.area : '', u.tiktok ? 'TikTok: ' + u.tiktok : ''].filter(Boolean).join(' · ')) + '</p>' : ''}
      ${(u.packages && u.packages.length) ? '<div class="pkg-box"><b>Gói dịch vụ</b>' + u.packages.map(pk => `<p>${pkgKind[pk.kind] || ''} <b>${esc(pk.title)}</b> — <b style="color:#fe2c55">${fmt(pk.price)}đ</b>${pk.delivery_days ? ' · ' + pk.delivery_days + ' ngày' : ''}${pk.description ? '<br><span class="muted">' + esc(pk.description) + '</span>' : ''}</p>`).join('') + '</div>' : ''}
      ${[u.followers ? 'Follower: <b>' + fmt(u.followers) + '</b>' : '', u.avg_views ? 'View TB: <b>' + fmt(u.avg_views) + '</b>' : '', u.gmv ? 'GMV: <b>' + fmt(u.gmv) + 'đ</b>' : ''].filter(Boolean).length ? '<p>' + [u.followers ? 'Follower: <b>' + fmt(u.followers) + '</b>' : '', u.avg_views ? 'View TB: <b>' + fmt(u.avg_views) + '</b>' : '', u.gmv ? 'GMV: <b>' + fmt(u.gmv) + 'đ</b>' : ''].filter(Boolean).join(' · ') + (u.stats_self_declared ? ' <span class="badge" style="background:#fef9c3;color:#854d0e">Số liệu tự khai</span>' : '') + '</p>' : ''}
      ${u.role === 'seller' && (u.default_commission || u.default_ads || u.policy_note) ? `<p>Chính sách mặc định${u.default_commission ? ': hoa hồng <b>' + u.default_commission + '%</b>' : ''}${u.default_ads ? ' · ads <b>' + u.default_ads + '%</b>' : ''}${u.policy_note ? '<br><span class="muted">' + esc(u.policy_note) + '</span>' : ''}</p>` : ''}
      ${u.role === 'koc' && u.performance && (u.performance.confirmed_videos || u.performance.library_videos) ? `<p>${icon('trending-up')} Hiệu quả đã xác nhận: <b>${fmt(u.performance.confirmed_videos)} video</b> · <b>${fmt(u.performance.confirmed_orders)} đơn</b> · GMV <b>${fmt(u.performance.confirmed_gmv)}đ</b> · ${fmt(u.performance.confirmed_views)} views</p>` : ''}
      ${u.role === 'koc' && u.availability && u.availability.length ? `<p>${icon('calendar')} Lịch trống nhận live: ${u.availability.slice(0, 4).map(a => '<span class="badge" style="background:#dcfce7;color:#15803d">' + esc(a.date.split('-').reverse().join('/')) + ' · ' + esc(a.slot_label || a.slot) + '</span>').join(' ')}</p>` : ''}
      ${u.role === 'seller' ? `<p>Sản phẩm đang đăng: <b>${u.product_count || 0}</b></p>` : ''}
      <p>${stars(u.rating)} (${u.feedback_count || 0} feedback)${u.want_again_pct != null ? ' · ' + u.want_again_pct + '% muốn hợp tác lại' : ''}</p>
      <p class="muted">${esc(u.bio || '')}</p>
      ${u.source_label ? (u.has_source_contact
        ? (u.source_contact_visible && u.zalo
          ? `<p>${icon('phone')} SĐT/Zalo (tự ghi trong bài gốc): <b>${esc(u.zalo)}</b>
             <a href="tel:${esc(u.zalo)}"><button class="ghost btn-sm">${icon('phone')} Gọi</button></a>
             <button class="ghost btn-sm" onclick="copyText('${esc(u.zalo)}','SĐT/Zalo')">${icon('copy')} Sao chép</button>
             <a href="https://zalo.me/${esc(u.zalo)}" target="_blank" rel="noopener"><button class="ghost btn-sm">${icon('message-circle')} Zalo</button></a></p>`
          : '<p class="muted">' + icon('phone') + ' Có SĐT/Zalo — đăng nhập nhà bán hàng để xem</p>')
        : '<p class="muted">Chưa có liên hệ trên BookAff</p>') : (u.contact_unlocked && u.zalo ? `<p>Zalo: <b>${esc(u.zalo)}</b></p>` : (me && me.id !== u.id ? `<button class="btn-block" onclick="unlock(${u.id})">${icon('lock-open')} Mở liên hệ (${unlockCost} credit)</button>` : '<p class="muted">Liên hệ Zalo đang ẩn</p>'))}
      ${u.role === 'seller' ? `<button class="ghost" onclick="showSeller(${u.id})">Xem hồ sơ & sản phẩm của shop</button>` : ''}
      <button class="ghost" onclick="quickView('user',${u.id})">${icon('eye')} Xem nhanh</button>
      <button class="ghost" onclick="showFeedbacks(${u.id})">${icon('star')} Xem feedback</button>
      ${u.role === 'koc' ? `<button class="ghost" onclick="showContents(${u.id})">${icon('clapperboard')} Thư viện nội dung</button> <button class="ghost" onclick="toggleCompare(${u.id})">${icon('scale')} So sánh KOC</button>` : ''}
      ${favBtn('user', u.id, u.is_favorite)} ${shareBtn('/u/' + u.id, u.name + ' — ' + roleLabel + ' trên BookAff')}
      ${me && u.connected && me.id !== u.id ? `<button class="btn-block" onclick="openThread(${u.id})">${icon('message-circle')} Nhắn tin ngay</button>` : ''}
      ${me && me.role === 'seller' && u.role === 'koc' && !u.source_label ? `<button class="btn-block" onclick="showInvite(${u.id})">${icon('mail')} Mời hợp tác</button><div id="invite-${u.id}"></div>` : ''}
      ${me && u.source_label && u.role === 'koc' ? `<button class="ghost" onclick="claimProfile(${u.id})">Đây là kênh của tôi — nhận hồ sơ</button>` : ''}
      ${me && u.contact_unlocked && !u.source_label && me.id !== u.id ? `<button class="ghost btn-sm" onclick="refundRequest(${u.id})">Yêu cầu hoàn credit</button>` : ''}
      ${me && me.id !== u.id ? `<button class="ghost btn-sm" onclick="reportContent('user',${u.id})">Báo cáo</button>` : ''}
      <div id="fb-${u.id}"></div><div id="contents-${u.id}"></div>
    </div>`;
  }
  const CAT_COLORS = { 'Mỹ phẩm & Làm đẹp': '#C2185B', 'Thời trang': '#7C3AED', 'Gia dụng': '#0F766E', 'Mẹ và bé': '#B45309',
    'Thực phẩm': '#15803D', 'Công nghệ': '#1D4ED8', 'Thể thao': '#C2410C', 'Phụ kiện': '#9333EA', 'Sức khỏe': '#047857',
    'Giải trí & Idol live': '#DC2626', 'Khác': '#475569' };
  function brandThumb(p, brand) {
    if (p.image_url) return `<img class="p-thumb" src="${esc(p.image_url)}" alt="" loading="lazy" decoding="async">`;
    if (p.seller_avatar_url) return `<img class="p-thumb" src="${esc(p.seller_avatar_url)}" alt="" loading="lazy" decoding="async">`;
    const initial = esc(String(brand || p.name || 'B').trim().charAt(0).toUpperCase() || 'B');
    const bg = CAT_COLORS[canonCat(p.category) || p.category] || CAT_COLORS['Khác'];
    return `<div class="p-thumb p-thumb-letter" style="background:${bg}" aria-hidden="true">${initial}</div>`;
  }
  function productCard(p) { qvCache['product' + p.id] = p;
    const brand = String(p.brand_name || '').trim() || (!p.source_label ? String(p.seller_name || '').replace(/^\[Cộng đồng\]\s*/, '').trim() : '');
    const season = String(p.season_label || '');
    const badges = [];
    if (p.commission) badges.push(`<span class="badge badge-comm">${icon('percent')} Hoa hồng ${esc(p.commission)}%</span>`);
    if (p.free_sample) badges.push(`<span class="badge badge-free">${icon('gift')} Mẫu free</span>`);
    if (p.min_followers) badges.push(`<span class="badge badge-gray">${icon('users')} ≥${fmt(p.min_followers)} follower</span>`);
    if (season === 'Tết') badges.push(`<span class="badge badge-tet">${icon('sparkles')} Tết</span>`);
    else if (season && season !== 'Quanh năm') badges.push(`<span class="badge badge-gray">${esc(season)}</span>`);
    if (p.status === 'closed') badges.push('<span class="badge badge-gray">Đã đóng đăng ký</span>');
    if (p.my_application) badges.push(`<span class="badge badge-free">${icon('check')} Đã đăng ký: ${esc(p.my_application)}</span>`);
    const when = relDate(p.created_at);
    return `<div class="card p-card">
      <div class="p-top">
        ${brandThumb(p, brand)}
        <div class="p-main">
          ${(brand || p.source_label) ? `<div class="p-brand">${brand ? `<span class="p-brand-name">${esc(brand)}</span>` : ''}${p.source_label ? '<span class="p-unverified">Chưa xác thực</span>' : ''}</div>` : ''}
          <h3 class="p-title">${esc(p.name)}</h3>
          ${badges.length ? `<div class="p-badges">${badges.join('')}</div>` : ''}
          ${when ? `<div class="p-when">${icon('clock')} ${esc(when)}</div>` : ''}
        </div>
      </div>
      <div class="p-foot">
        <span class="p-actions">
          ${favIconBtn('product', p.id, p.is_favorite)}
          ${shareIconBtn('/p/' + p.id, 'Tuyển KOC review: ' + p.name + (p.commission ? ' (hoa hồng ' + p.commission + '%)' : ''))}
          <button class="p-detail" onclick="quickView('product',${p.id})">Chi tiết</button>
        </span>
      </div>
      ${me ? `<div class="p-report"><button class="ghost btn-sm" onclick="reportContent('product',${p.id})">Báo cáo</button></div>` : ''}
    </div>`;
  }
  function liveJobCard(j) { qvCache['live_job' + j.id] = j;
    const when = j.live_at ? new Date(j.live_at).toLocaleString('vi-VN') : '';
    return `<div class="card">
      <h3>${icon('radio')} ${esc(j.title)} <span class="badge">${esc(j.category || 'Job Live')}</span>${j.source_label ? ' <span class="badge" style="background:#ffedd5;color:#9a3412">Job cộng đồng — chưa xác thực</span>' : ''}</h3>
      ${j.source_url ? `<p><a href="${safeHref(j.source_url)}" target="_blank" rel="noopener">Xem bài gốc</a> <span class="muted">— liên hệ nhà tuyển dụng qua bài đăng gốc</span></p>` : ''}
      <div class="seller-box">
        ${j.seller_avatar_url ? avatarHtml(j.seller_avatar_url, j.seller_name, j.seller_niche, 48) : jobThumb(j, 48)}
        <div style="flex:1"><div class="muted" style="font-size:12px">Nhà bán hàng</div>
        <b>${esc(j.seller_name)}</b> ${stars(j.seller_rating)} (${j.seller_feedback_count || 0} feedback)
        <div class="muted">${esc(j.seller_niche || '')}</div></div>
        <button class="ghost" onclick="showSeller(${j.seller_id})">Xem shop</button>
      </div>
      ${jobPayBadge(j) || j.commission ? '<div class="p-badges">' + jobPayBadge(j) + (j.commission && !jobPayText(j) ? '<span class="badge badge-gray">' + icon('percent') + ' Hoa hồng live ' + esc(j.commission) + '%</span>' : '') + '</div>' : ''}
      ${j.product_name ? `<p>Sản phẩm live: <b>${esc(j.product_name)}</b></p>` : ''}
      ${j.live_at ? `<p><span class="badge">${esc(liveCountdown({ live_at_ms: Date.parse(j.live_at) }) || 'Giờ live đã rõ')}</span> <button class="ghost" onclick="downloadIcs(${j.id})">${icon('calendar')} Thêm vào lịch (.ics)</button></p>` : ''}
      ${[when ? '' + when : '', jobScheduleText(j) ? 'Lịch: ' + jobScheduleText(j) : '', j.duration_min ? 'Thời lượng: ' + j.duration_min + ' phút' : '', j.online ? 'Live online' : '', j.location ? '' + j.location : '', relDate(j.created_at) ? 'Đăng ' + relDate(j.created_at) : ''].filter(Boolean).length ? '<p>' + esc([when ? '' + when : '', jobScheduleText(j) ? 'Lịch: ' + jobScheduleText(j) : '', j.duration_min ? 'Thời lượng: ' + j.duration_min + ' phút' : '', j.online ? 'Live online' : '', j.location ? '' + j.location : '', relDate(j.created_at) ? 'Đăng ' + relDate(j.created_at) : ''].filter(Boolean).join(' · ')) + '</p>' : ''}
      ${j.min_followers ? `<p>Follower tối thiểu: <b>${fmt(j.min_followers)}</b></p>` : ''}
      ${j.requirements ? `<p>Yêu cầu: ${esc(j.requirements)}</p>` : ''}
      ${cleanDesc(j.description) ? `<p class="muted">${esc(cleanDesc(j.description))}</p>` : ''}
      <p class="muted">${j.application_count} KOC đã ứng tuyển</p>
      ${j.seller_zalo ? `<p>Zalo nhà bán hàng: <b>${esc(j.seller_zalo)}</b></p>` : ''}
      ${j.status === 'closed' ? '<p><span class="badge" style="background:#f3f4f6;color:#6b7280">Đã đóng ứng tuyển</span></p>' : ''}
      ${j.source_url ? '' : (me && me.role === 'koc' && j.status !== 'closed' ? (j.my_application ? `<p class="badge">Đã ứng tuyển: ${esc(j.my_application)}</p>` : `<button class="btn-block" onclick="showApplyForm('live',${j.id})">${icon('radio')} Ứng tuyển live ngay</button><div id="apply-live-${j.id}"></div>`) : '')}
      <div class="actions"><button class="ghost" onclick="quickView('live_job',${j.id})">${icon('eye')} Xem nhanh</button>
      ${favBtn('live_job', j.id, j.is_favorite)}</div> ${shareBtn('/j/' + j.id, 'Job live: ' + j.title)}
      ${me ? `<button class="ghost btn-sm" onclick="reportContent('live_job',${j.id})">Báo cáo</button>` : ''}
    </div>`;
  }
  window.showApplyForm = (kind, id) => {
    let el = document.getElementById('apply-' + kind + '-' + id);
    if (!el) { // the san pham moi khong con cho form inline: mo modal
      const root = document.getElementById('modal-root'); if (!root) return;
      root.innerHTML = `<div class="modal-back" onclick="if(event.target===this)closeQuickView()"><div class="modal" role="dialog" aria-modal="true"><h3>Đăng ký hợp tác</h3><div id="apply-${kind}-${id}"></div><button class="ghost btn-block" onclick="closeQuickView()">Đóng</button></div></div>`;
      el = document.getElementById('apply-' + kind + '-' + id);
    }
    el.innerHTML = `<form class="form" onsubmit="return doApply(event,'${kind}',${id})">
      <label>Lời nhắn <input name="message" placeholder="Giới thiệu ngắn về kênh của bạn"></label>
      <label>Concept dự kiến <input name="concept" placeholder="Video unbox + test thật 45s / live 2h khung 20h..."></label>
      <label>Báo giá của bạn (đ, để trống nếu chỉ nhận hoa hồng) <input name="quote_price" type="number" min="0" placeholder="Ví dụ: 300000"></label>
      <label>Link video mẫu <input name="sample_link" placeholder="https://www.tiktok.com/@..."></label>
      <button>${icon('rocket')} Gửi ứng tuyển</button></form>`;
  };
  window.doApply = (ev, kind, id) => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target));
    const path = kind === 'product' ? '/api/products/' + id + '/apply' : '/api/live-jobs/' + id + '/apply';
    post(path, f).then(() => { toast('Đã gửi ứng tuyển!'); render(); }).catch(e => toast(e.message)); return false; };
  window.showInvite = async kocId => {
    const d = await api('/api/dashboard');
    const opts = [...(d.my_products || []).filter(p => p.status !== 'closed').map(p => `<option value="product:${p.id}">Sản phẩm: ${esc(p.name)}</option>`),
                  ...(d.my_live_jobs || []).filter(j => j.status !== 'closed').map(j => `<option value="live:${j.id}">Job live: ${esc(j.title)}</option>`)];
    document.getElementById('invite-' + kocId).innerHTML = opts.length
      ? `<form class="form" onsubmit="return doInvite(event,${kocId})"><label>Mời vào <select name="target">${opts.join('')}</select></label>
         <label>Lời nhắn <input name="message" placeholder="Shop muốn mời bạn hợp tác..."></label><button>${icon('mail')} Gửi lời mời hợp tác</button></form>`
      : '<p class="muted">Hãy đăng sản phẩm hoặc job live trước rồi mới mời KOC được.</p>';
  };
  window.doInvite = (ev, kocId) => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target));
    const [kind, id] = f.target.split(':');
    const body = { koc_id: kocId, message: f.message };
    if (kind === 'product') body.product_id = +id; else body.live_job_id = +id;
    post('/api/invites', body).then(() => { toast('Đã gửi lời mời!'); render(); }).catch(e => toast(e.message)); return false; };


  // ---------- Dot 8: Vi & Nap tien (VietQR uu tien) ----------
  let walletSel = { package_id: '', method: 'bank' };
  const orderStatusLabel = st => ({ pending: icon('hourglass') + ' Chờ thanh toán', awaiting_review: icon('file-text') + ' Đã báo chuyển khoản — chờ duyệt',
    paid: icon('circle-check') + ' Đã thanh toán', failed: icon('circle-x') + ' Thất bại', expired: icon('hourglass') + ' Đã hết hạn', cancelled: icon('ban') + ' Đã hủy', rejected: icon('circle-x') + ' Bị từ chối' }[st] || st);
  const methodLabel = m => ({ bank: icon('landmark') + ' VietQR chuyển khoản', momo: icon('wallet') + ' MoMo', vnpay: icon('landmark') + ' VNPay', zalopay: icon('wallet') + ' ZaloPay' }[m] || m);
  window.copyText = async (text, label) => {
    try { await navigator.clipboard.writeText(text); toast('Đã sao chép ' + label + ': ' + text); }
    catch (e) { prompt('Sao chép ' + label + ':', text); }
  };
  window.selectPackage = id => { walletSel.package_id = id;
    document.querySelectorAll('.pkg-card').forEach(el => el.classList.toggle('selected', el.dataset.pkg === id)); };
  window.selectMethod = m => { walletSel.method = m;
    document.querySelectorAll('.method-card').forEach(el => el.classList.toggle('selected', el.dataset.method === m)); };
  function orderDetailHtml(o, payUrl) {
    let h = `<div class="card order-detail"><h3>Đơn nạp ${esc(o.code)} — ${orderStatusLabel(o.status)}</h3>
      <p>Số tiền: <b style="font-size:20px">${fmt(o.amount_vnd)}đ</b> · Nhận: <b>${fmt(o.total_credits)} credit</b>${o.bonus_credits ? ' (gồm tặng thêm ' + fmt(o.bonus_credits) + ')' : ''} · ${methodLabel(o.method)}</p>`;
    if (o.method === 'bank' && ['pending','awaiting_review'].includes(o.status)) {
      if (o.bank_configured && o.vietqr_url) {
        h += `<div class="vietqr-box"><img src="${esc(o.vietqr_url)}" alt="Mã VietQR nạp credit BookAff" width="280" height="280">
          <div class="vietqr-info">
          <p>${icon('landmark')} Ngân hàng: <b>${esc(o.bank.bank_name || 'VietQR / Napas')}</b></p>
          <p>Số tài khoản: <b>${esc(o.bank.account_number)}</b> <button class="ghost btn-sm" onclick="copyText('${esc(o.bank.account_number)}','số tài khoản')">${icon('copy')} Sao chép</button></p>
          <p>Chủ tài khoản: <b>${esc(o.bank.account_name || 'Chưa rõ')}</b></p>
          <p>Số tiền: <b>${fmt(o.amount_vnd)}đ</b> <button class="ghost btn-sm" onclick="copyText('${o.amount_vnd}','số tiền')">${icon('copy')} Sao chép</button></p>
          <p>Nội dung chuyển khoản: <b>${esc(o.transfer_content)}</b> <button class="ghost btn-sm" onclick="copyText('${esc(o.transfer_content)}','nội dung')">${icon('copy')} Sao chép</button></p>
          <p class="muted">Quét QR bằng app ngân hàng — số tiền và nội dung đã điền sẵn. Chuyển đúng nội dung để đối chiếu nhanh.</p>
          </div></div>`;
      } else {
        h += '<p class="badge badge-amber" style="font-size:15px;padding:10px 16px">' + icon('hourglass') + ' Đang chờ cấu hình tài khoản nhận — chưa chuyển tiền cho tới khi BookAff hiện thông tin tài khoản tại đây.</p>';
      }
      if (o.expires_at && o.status === 'pending') h += `<p>${icon('hourglass')} Đơn hết hạn sau: <b class="order-countdown" data-expires="${esc(o.expires_at)}">đang tính...</b></p>`;
      if (o.status === 'pending') h += `<button class="btn-xl btn-block" onclick="walletOrderAction(${o.id},'transferred')">${icon('circle-check')} Tôi đã chuyển khoản</button>`;
      if (o.status === 'awaiting_review') h += '<p class="muted">Quản trị viên sẽ đối chiếu sao kê và cộng credit. Bạn nhận thông báo ngay khi xong.</p>';
    }
    if (payUrl) h += `<a href="${esc(payUrl)}"><button class="btn-xl btn-block">${icon('arrow-right')} Mở cổng thanh toán để trả ${fmt(o.amount_vnd)}đ</button></a>`;
    if (['pending','awaiting_review'].includes(o.status))
      h += `<div class="actions"><button class="ghost" onclick="walletOrderAction(${o.id},'check')">${icon('refresh-cw')} Kiểm tra trạng thái</button>
        <button class="ghost btn-sm" onclick="walletOrderAction(${o.id},'cancel')">Hủy đơn</button></div>`;
    return h + '</div>';
  }
  window.createWalletOrder = async () => {
    if (!walletSel.package_id) { toast('Hãy chọn gói nạp trước.'); return; }
    try {
      const r = await post('/api/wallet/orders', { package_id: walletSel.package_id, method: walletSel.method });
      toast(r.note);
      const el = document.getElementById('wallet-order-result');
      if (el) { el.innerHTML = orderDetailHtml(r.order, r.pay_url || ''); startOrderCountdowns(); el.scrollIntoView({ behavior: 'smooth' }); }
      if (r.pay_url && walletSel.method !== 'bank') setTimeout(() => { location.href = r.pay_url; }, 900);
    } catch (e) { toast(e.message); }
  };
  window.walletOrderAction = async (id, action) => {
    try {
      const r = await post('/api/wallet/orders/' + id + '/' + action);
      toast(r.note || ('Trạng thái đơn: ' + orderStatusLabel(r.status || '')));
      render();
    } catch (e) { toast(e.message); }
  };
  function startOrderCountdowns() {
    document.querySelectorAll('.order-countdown').forEach(el => {
      const end = Date.parse(String(el.dataset.expires).replace(' ', 'T') + 'Z');
      const tick = () => {
        const diff = end - Date.now();
        if (!el.isConnected) return;
        if (diff <= 0) { el.textContent = 'đã hết hạn — hãy tạo đơn mới'; return; }
        const h = Math.floor(diff / 3600000), m = Math.floor(diff % 3600000 / 60000), sec = Math.floor(diff % 60000 / 1000);
        el.textContent = h + ' giờ ' + m + ' phút ' + sec + ' giây';
        setTimeout(tick, 1000);
      };
      tick();
    });
  }
  window.adminPayDecide = async (id, action) => {
    const note = prompt(action === 'approve' ? 'Ghi chú duyệt (không bắt buộc):' : 'Lý do từ chối (gửi cho người dùng):') || '';
    try { const r = await post('/api/admin/payment-orders/' + id + '/' + action, { admin_note: note }); toast(r.note); render(); }
    catch (e) { toast(e.message); }
  };
  window.savePaymentConfig = ev => {
    ev.preventDefault();
    const f = Object.fromEntries(new FormData(ev.target));
    const packages = [];
    for (let i = 0; i < 5; i++) {
      if (+f['amount_' + i] > 0) packages.push({ id: f['id_' + i], amount_vnd: +f['amount_' + i], credits: +f['credits_' + i], bonus_credits: +f['bonus_' + i] || 0 });
    }
    post('/api/admin/payment-config', { bank: { bank_bin: f.bank_bin, bank_name: f.bank_name, account_number: f.account_number, account_name: f.account_name }, packages })
      .then(r => { toast(r.note); render(); }).catch(e => toast(e.message));
    return false;
  };
  function quickActionsHtml(inDashboard) {
    const qa = (ico, title, sub, fn) => `<button class="qa-card" onclick="${fn}"><span class="qa-ico">${icon(ico)}</span><span>${title}<small>${sub}</small></span></button>`;
    let items = [];
    if (!me && effRole() === 'seller') items = [
      qa('users', 'Tìm KOC', 'KOC nổi bật & nhận live', "setTab('koc')"),
      qa('shopping-bag', 'Đăng sản phẩm', 'Đăng ký nhà bán, hiện ngay', "showAuth('register','seller')"),
      qa('radio', 'Đăng job live', 'Tuyển host livestream', "showAuth('register','seller')"),
      qa('store', 'Đăng ký nhà bán hàng', 'Tặng 10 credit', "showAuth('register','seller')"),
    ];
    else if (!me && effRole() === 'koc') items = [
      qa('percent', 'Tìm sản phẩm', 'Hoa hồng cao, mẫu miễn phí', "setTab('products')"),
      qa('radio', 'Nhận job live', 'Ca live đang tuyển host', "setTab('live')"),
      qa('user', 'Hồ sơ của tôi', 'Đăng ký KOC để ứng tuyển', "showAuth('register','koc')"),
      qa('user-plus', 'Đăng ký KOC', 'Tặng 10 credit', "showAuth('register','koc')"),
    ];
    else if (!me) items = [
      qa('users', 'Tìm KOC', 'Xem hồ sơ KOC bán hàng', "setTab('koc')"),
      qa('radio', 'Xem job live', 'Việc livestream đang tuyển', "setTab('live')"),
      qa('gift', 'Cơ hội hợp tác', 'Sản phẩm đang tuyển KOC', "setTab('products')"),
      qa('user-plus', 'Đăng ký miễn phí', 'Tặng 10 credit', "showAuth('register')"),
    ];
    else if (me.role === 'seller') items = [
      qa('shopping-bag', 'Đăng sản phẩm', 'Tuyển KOC review', "goPost('product')"),
      qa('radio', 'Đăng job live', 'Tuyển host livestream', "goPost('live')"),
      qa('users', 'Tìm KOC', 'Lọc theo ngành, follower', "setTab('koc')"),
      qa('message-circle', 'Tin nhắn', 'Trao đổi với đối tác', "setTab('messages')"),
    ];
    else items = [
      qa('percent', 'Tìm sản phẩm', 'Đăng ký review nhận hoa hồng', "setTab('products')"),
      qa('radio', 'Ứng tuyển job live', 'Ca live đang tuyển host', "setTab('live')"),
      qa('calendar', 'Lịch trống của tôi', 'Đánh dấu ngày nhận live', "setTab('dashboard')"),
      qa('message-circle', 'Tin nhắn', 'Trao đổi với nhà bán hàng', "setTab('messages')"),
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
    document.body.classList.toggle('role-seller', effRole() === 'seller');
    document.body.classList.toggle('role-koc', effRole() === 'koc');
    const hero = document.getElementById('hero-actions');
    if (hero) hero.innerHTML = !me && effRole() === 'seller'
      ? `<button class="btn-xl btn-hero-koc" onclick="setTab('koc')">${icon('clapperboard')} Tìm KOC cho shop</button>
         <button class="btn-xl btn-hero-seller" onclick="showAuth('register','seller')">${icon('plus')} Đăng sản phẩm tuyển KOC</button>`
      : !me && effRole() === 'koc'
      ? `<button class="btn-xl btn-hero-koc" onclick="setTab('products')">${icon('shopping-bag')} Tìm sản phẩm hoa hồng cao</button>
         <button class="btn-xl btn-hero-seller" onclick="setTab('live')">${icon('radio')} Nhận job live</button>`
      : !me
      ? `<button class="btn-xl btn-hero-koc" onclick="showAuth('register','koc')">${icon('clapperboard')} Tôi là KOC — nhận việc review & live</button>
         <button class="btn-xl btn-hero-seller" onclick="showAuth('register','seller')">${icon('shopping-bag')} Tôi là nhà bán hàng — tuyển KOC</button>`
      : (me.role === 'seller'
        ? `<button class="btn-xl btn-hero-koc" onclick="goPost('product')">${icon('plus')} Đăng sản phẩm tuyển KOC</button>
           <button class="btn-xl btn-hero-seller" onclick="goPost('live')">${icon('radio')} Đăng job live</button>`
        : `<button class="btn-xl btn-hero-koc" onclick="setTab('products')">${icon('shopping-bag')} Tìm sản phẩm để review</button>
           <button class="btn-xl btn-hero-seller" onclick="setTab('live')">${icon('radio')} Ứng tuyển job live</button>`);
    const fab = document.getElementById('fab');
    if (fab) fab.innerHTML = me && me.role === 'seller'
      ? `<div id="fab-menu"><button onclick="goPost('product')">${icon('plus')} Đăng sản phẩm</button><button onclick="goPost('live')">${icon('radio')} Đăng job live</button></div>
         <button id="fab-main" onclick="toggleFab()">${icon('plus')} Đăng tin nhanh</button>`
      : (me && me.role === 'koc' ? `<button id="fab-main" onclick="setTab('live')">${icon('radio')} Tìm job live</button>` : '');
    document.body.classList.toggle('has-fab', !!(fab && fab.innerHTML));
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
  let qvPushed = false, qvDirect = '';
  window.closeQuickView = () => {
    const r = document.getElementById('modal-root');
    const wasQv = !!(r && r.dataset.qv === '1');
    if (r) { r.innerHTML = ''; delete r.dataset.qv; }
    if (wasQv && qvDirect) { const t = qvDirect; qvDirect = ''; qvPushed = false; history.replaceState({}, '', '/?tab=' + t); tab = t; render(); return; }
    if (wasQv && qvPushed) { qvPushed = false; history.back(); }
  };
  window.addEventListener('popstate', e => {
    const r = document.getElementById('modal-root');
    const st = e.state && e.state.bookaffQv;
    if (st) {
      const [type, id] = String(st).split(':');
      if (qvCache[type + id]) { qvPushed = true; quickView(type, +id, true); return; }
    }
    if (r && r.dataset.qv === '1' && !/^\/(p|j)\/\d+$/.test(location.pathname)) {
      r.innerHTML = ''; delete r.dataset.qv; qvPushed = false;
    }
  });
  function cleanDesc(desc) {
    let t = String(desc || '');
    t = t.replace(/\s*·?\s*(Cơ hội hợp tác từ cộng đồng|Chưa xác thực, lấy từ bài đăng group Facebook)[^.]*\.\s*Liên hệ qua bài gốc\.?/g, '');
    t = t.replace(/\s*Liên hệ qua bài gốc\.?/g, '');
    const drop = /^(Thương hiệu(\/shop)?|Hoa hồng: bài đăng chưa nêu rõ|% ads: bài đăng chưa nêu rõ|Ngày đăng bài gốc|Lịch( live)?|Thu nhập\/cát-xê( theo bài đăng)?)\b/;
    return t.split(' · ').map(x => x.trim()).filter(x => x && !drop.test(x)).join(' · ').trim();
  }
  function isOldClient(x) { const ms = Date.parse(String(x.created_at || '').replace(' ', 'T') + 'Z'); return !!ms && Date.now() - ms > 30 * 86400000; }
  function postedDate(x) {
    const m = String(x.description || '').match(/Ngày đăng bài gốc:\s*(\d{4})-(\d{2})-(\d{2})/);
    if (m) return 'Đăng ngày ' + m[3] + '/' + m[2];
    const c = String(x.created_at || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    return c ? 'Đăng ngày ' + c[3] + '/' + c[2] : '';
  }
  window.quickView = (type, id, fromPop) => {
    const x = qvCache[type + id]; if (!x) return;
    let title = '', body = '', cta = '';
    if (type === 'user') {
      title = esc(x.name);
      body = `<p><span class="badge">${x.role === 'koc' ? 'KOC' : 'Nhà bán hàng'}</span>${x.accepts_live ? ' <span class="badge">' + esc(liveLabel(x)) + '</span>' : ''}${x.source_label ? ' <span class="badge">Hồ sơ tham khảo — chưa đăng ký trên BookAff</span>' : ''}</p>
        <p class="muted">${esc(x.niche || '')}${x.area ? ' · ' + esc(x.area) : ''}${x.tiktok ? ' · TikTok ' + esc(x.tiktok) : ''}</p>
        <p>Follower: <b>${fmt(x.followers)}</b> · View TB: <b>${fmt(x.avg_views)}</b> · GMV: <b>${fmt(x.gmv)}đ</b></p>
        <p>${stars(x.rating)} (${x.feedback_count || 0} feedback)</p>
        ${x.bio ? '<p>' + esc(x.bio) + '</p>' : ''}
        ${x.source_label ? '<p class="muted">Hồ sơ tham khảo tổng hợp từ nguồn công khai, chưa xác thực.</p>' : ''}`;
      cta = `<a href="/u/${x.id}" target="_blank" rel="noopener"><button class="btn-xl btn-block">Mở trang hồ sơ đầy đủ ${icon('arrow-right')}</button></a>`;
    } else if (type === 'product') {
      title = esc(x.name);
      const brandName = String(x.brand_name || '').trim() || (!x.source_label ? String(x.seller_name || '').replace(/^\[Cộng đồng\]\s*/, '').trim() : '');
      const dBadges = [];
      if (x.commission) dBadges.push('<span class="badge badge-comm">' + icon('percent') + ' Hoa hồng ' + esc(x.commission) + '%</span>');
      if (x.ads_percent) dBadges.push('<span class="badge badge-gray">Ads ' + esc(x.ads_percent) + '%</span>');
      if (x.free_sample) dBadges.push('<span class="badge badge-free">' + icon('gift') + ' Mẫu free</span>');
      if (x.min_followers) dBadges.push('<span class="badge badge-gray">' + icon('users') + ' ≥' + fmt(x.min_followers) + ' follower</span>');
      if (x.season_label === 'Tết') dBadges.push('<span class="badge badge-tet">' + icon('sparkles') + ' Tết</span>');
      else if (x.season_label && x.season_label !== 'Quanh năm') dBadges.push('<span class="badge badge-gray">' + esc(x.season_label) + '</span>');
      if (x.spark) dBadges.push('<span class="badge badge-gray">Spark Ads</span>');
      if (isOldClient(x)) dBadges.push('<span class="badge badge-gray">Bài đã quá 30 ngày</span>');
      body = `${x.image_url ? '<img class="detail-media" src="' + esc(x.image_url) + '" alt="">' : ''}
        ${(brandName || x.source_label || postedDate(x)) ? '<p class="detail-brand">' + (brandName ? '<b>' + esc(brandName) + '</b>' : '') + (x.source_label ? '<span class="p-unverified">Chưa xác thực</span>' : '') + (postedDate(x) ? '<span class="detail-date">' + esc(postedDate(x)) + '</span>' : '') + '</p>' : ''}
        ${x.category ? '<p class="muted">' + esc(x.category) + '</p>' : ''}
        ${dBadges.length ? '<div class="p-badges">' + dBadges.join('') + '</div>' : ''}
        ${cleanDesc(x.description) ? '<p class="muted">' + esc(cleanDesc(x.description)) + '</p>' : ''}
        ${(() => { const reqs = [
            x.min_followers ? 'Follower tối thiểu: <b>' + fmt(x.min_followers) + '</b>' : '',
            (x.min_gmv || x.gmv_required) ? 'GMV yêu cầu: <b>' + fmt(x.min_gmv || x.gmv_required) + 'đ</b>' : '',
            x.koc_needed ? 'Số KOC cần: <b>' + fmt(x.koc_needed) + '</b>' : '',
            x.deadline ? 'Hạn đăng ký: <b>' + esc(String(x.deadline).split('-').reverse().join('/')) + '</b>' : '',
            x.price ? 'Giá sản phẩm: <b>' + fmt(x.price) + 'đ</b>' : '',
            x.sold ? 'Đã bán: <b>' + fmt(x.sold) + '</b>' : '',
            x.requirements ? 'Điều kiện quay / nội dung: ' + esc(x.requirements) : '',
            x.key_message ? 'Key message: ' + esc(x.key_message) : '',
            x.dos_donts ? 'Lưu ý nên / không nên: ' + esc(x.dos_donts) : '',
            x.content_rights ? 'Quyền sử dụng nội dung: ' + esc(x.content_rights) : '',
          ].filter(Boolean);
          return reqs.length ? '<div class="req-box"><b>' + icon('clipboard-list') + ' Yêu cầu</b><ul>' + reqs.map(r => '<li>' + r + '</li>').join('') + '</ul></div>' : ''; })()}` + calcHtml(x, 'qvcalc');
      const primaryP = x.source_url
        ? `<a href="${safeHref(x.source_url)}" target="_blank" rel="noopener"><button class="btn-xl btn-block">Xem bài gốc để liên hệ ${icon('arrow-right')}</button></a>`
        : (x.my_application
          ? `<p><span class="badge badge-free">${icon('check')} Đã đăng ký: ${esc(x.my_application)}</span></p>`
          : (me && me.role === 'koc' && x.status !== 'closed'
            ? `<button class="btn-xl btn-block" onclick="closeQuickView();showApplyForm('product',${x.id});var el=document.getElementById('apply-product-${x.id}');if(el)el.scrollIntoView({behavior:'smooth',block:'center'})">${icon('check')} Đăng ký review sản phẩm này</button>`
            : `<button class="btn-xl btn-block" onclick="closeQuickView();showAuth('register','koc')">${icon('check')} Đăng ký review sản phẩm này</button>`));
      cta = '<div class="detail-cta">' + primaryP
        + '<div class="detail-cta-row">' + favBtn('product', x.id, x.is_favorite, true) + shareBtn('/p/' + x.id, x.name + ' — BookAff') + '</div></div>';
    } else {
      title = '' + esc(x.title);
      const jobBrand = String(x.seller_name || '').replace(/^\[Cộng đồng\]\s*/, '').trim();
      body = `<p><span class="badge">${esc(x.category || 'Job Live')}</span>${x.source_label ? ' <span class="p-unverified">Chưa xác thực</span>' : ''}${isOldClient(x) ? ' <span class="badge badge-gray">Bài đã quá 30 ngày</span>' : ''}</p>
        <p class="detail-brand">${jobBrand && jobBrand !== 'Cộng đồng' ? '<b>' + esc(jobBrand) + '</b>' : ''}${x.location ? '<span class="muted">' + esc(x.location) + '</span>' : ''}${x.online ? '<span class="muted">Online</span>' : ''}${postedDate(x) ? '<span class="detail-date">' + esc(postedDate(x)) + '</span>' : ''}</p>
        ${jobPayBadge(x) || x.commission ? '<div class="p-badges">' + jobPayBadge(x) + (x.commission && !jobPayText(x) ? '<span class="badge badge-gray">' + icon('percent') + ' Hoa hồng live ' + esc(x.commission) + '%</span>' : '') + '</div>' : ''}
        ${cleanDesc(x.description) ? '<p class="muted">' + esc(cleanDesc(x.description)) + '</p>' : ''}
        ${(() => { const reqs = [
            x.min_followers ? 'Follower tối thiểu: <b>' + fmt(x.min_followers) + '</b>' : '',
            jobScheduleText(x) ? 'Lịch live: <b>' + esc(jobScheduleText(x)) + '</b>' : '',
            x.live_at ? 'Giờ live: <b>' + esc(new Date(x.live_at).toLocaleString('vi-VN')) + '</b>' : '',
            x.duration_min ? 'Thời lượng: <b>' + fmt(x.duration_min) + ' phút</b>' : '',
            x.online ? 'Hình thức: <b>Live online</b>' : (x.location ? 'Địa điểm: <b>' + esc(x.location) + '</b>' : ''),
            x.product_name ? 'Sản phẩm live: <b>' + esc(x.product_name) + '</b>' : '',
            x.requirements ? 'Điều kiện / yêu cầu host: ' + esc(x.requirements) : '',
          ].filter(Boolean);
          return reqs.length ? '<div class="req-box"><b>' + icon('clipboard-list') + ' Yêu cầu</b><ul>' + reqs.map(r => '<li>' + r + '</li>').join('') + '</ul></div>' : ''; })()}`;
      const primaryJ = x.source_url
        ? `<a href="${safeHref(x.source_url)}" target="_blank" rel="noopener"><button class="btn-xl btn-block">Xem bài gốc để liên hệ ${icon('arrow-right')}</button></a>`
        : (x.my_application
          ? `<p><span class="badge badge-free">${icon('check')} Đã ứng tuyển: ${esc(x.my_application)}</span></p>`
          : (me && me.role === 'koc' && x.status !== 'closed'
            ? `<button class="btn-xl btn-block" onclick="closeQuickView();showApplyForm('live',${x.id})">${icon('radio')} Ứng tuyển live ngay</button>`
            : `<button class="btn-xl btn-block" onclick="closeQuickView();showAuth('register','koc')">${icon('radio')} Ứng tuyển live ngay</button>`));
      cta = '<div class="detail-cta">' + primaryJ
        + '<div class="detail-cta-row">' + favBtn('live_job', x.id, x.is_favorite, true) + shareBtn('/j/' + x.id, 'Job live: ' + x.title + ' — BookAff') + '</div></div>';
    }
    const modalRoot = document.getElementById('modal-root'); if (!modalRoot) return;
    if (type === 'product' || type === 'live_job') {
      const path = (type === 'product' ? '/p/' : '/j/') + id;
      if (!fromPop && location.pathname !== path) history.pushState({ bookaffQv: type + ':' + id }, '', path);
      qvPushed = true; modalRoot.dataset.qv = '1';
    } else delete modalRoot.dataset.qv;
    modalRoot.innerHTML =
      `<div class="modal-back" onclick="if(event.target===this)closeQuickView()"><div class="modal" role="dialog" aria-modal="true">
        <div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start"><h3>${title}</h3>
        <button class="ghost btn-sm" onclick="closeQuickView()" aria-label="Đóng">${icon('x')} Đóng</button></div>
        ${body}${cta}
      </div></div>`;
    if (type === 'product') calcComm(id, 'qvcalc');
  };
  if (!window.__bookaffChrome) {
    window.__bookaffChrome = true;
    document.addEventListener('click', e => {
      const wrap = document.querySelector('.more-wrap');
      if (wrap && !wrap.contains(e.target)) closeMoreMenu();
      const hs = document.getElementById('header-search-wrap');
      if (hs && !hs.contains(e.target)) closeHeaderSearch();
      const acct = document.querySelector('.account-chip');
      if (acct && acct.contains(e.target)) return;
    });
    document.addEventListener('keydown', e => {
      const tag = (e.target && e.target.tagName) || '';
      if (e.key === 'Escape') { closeHeaderSearch(); closeQuickView(); closeMoreMenu(); }
      if ((e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(tag)) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) {
        e.preventDefault();
        const wrap = document.getElementById('header-search-wrap');
        if (wrap && !wrap.classList.contains('open')) toggleHeaderSearch();
        const input = document.getElementById('header-search') || document.querySelector('#main .filter-search input[name=q]');
        if (input) input.focus();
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
      ? `${me.role === 'seller' ? '<button class="btn-post-head" onclick="goPost(\'product\')">' + icon('plus') + ' Đăng sản phẩm</button>' : ''}
         <button class="ghost icon-btn head-ico" data-tab="messages" onclick="setTab('messages')" aria-label="Tin nhắn${unreadCounts.messages ? ' (' + unreadCounts.messages + ' chưa đọc)' : ''}">${icon('message-circle')}${unreadCounts.messages ? '<span class="ico-badge">' + (unreadCounts.messages > 99 ? '99+' : unreadCounts.messages) + '</span>' : ''}</button>
         <button class="ghost icon-btn head-ico" data-tab="notifications" onclick="setTab('notifications')" aria-label="Thông báo${unreadCounts.notifications ? ' (' + unreadCounts.notifications + ' chưa đọc)' : ''}">${icon('bell')}${unreadCounts.notifications ? '<span class="ico-badge">' + (unreadCounts.notifications > 99 ? '99+' : unreadCounts.notifications) + '</span>' : ''}</button>
         <button class="ghost credits-head" onclick="setTab('wallet')" aria-label="Ví credit">${icon('coins')} <b>${fmt(me.credits)}</b></button>
         <button class="account-chip" onclick="toggleMoreMenu(event)" aria-label="Menu tài khoản">${avatarHtml(me.avatar_url, me.name, me.niche, 36)}<span class="account-name">${esc(me.name)}</span>${icon('chevron-down')}</button>`
      : `<span class="guest-actions"><button class="ghost btn-login-head" onclick="showAuth('login')">Đăng nhập</button> <button class="btn-register-head" onclick="showAuth('register')">Đăng ký</button></span>`;
    const more = document.getElementById('more-menu');
    if (more) more.innerHTML = `
      ${me ? `<div class="more-user">${avatarHtml(me.avatar_url, me.name, me.niche, 40)}<div><b>${esc(me.name)}</b><small>${me.role === 'seller' ? 'Nhà bán hàng' : 'KOC'} · ${fmt(me.credits)} credit</small></div></div>
      <button class="more-item" onclick="closeMoreMenu();showProfile()">${icon('user')} Hồ sơ của tôi</button>
      <button class="more-item" data-tab="dashboard" onclick="menuGo('dashboard')">${icon('layout-grid')} Khu vực của tôi</button>
      <button class="more-item" data-tab="wallet" id="wallet-nav" onclick="menuGo('wallet')">${icon('wallet')} Ví & Nạp tiền</button>
      ${me.role === 'seller' ? `<button class="more-item" onclick="closeMoreMenu();goPost('product')">${icon('plus')} Đăng sản phẩm</button>
      <button class="more-item" onclick="closeMoreMenu();goPost('live')">${icon('radio')} Đăng job live</button>` : ''}
      ${me.is_admin ? `<button class="more-item" data-tab="admin" id="admin-nav" onclick="menuGo('admin')">${icon('shield')} Quản trị</button>` : ''}`
      : `<button class="more-item more-guest-auth" onclick="closeMoreMenu();showAuth('login')">${icon('log-in')} Đăng nhập</button>
      <button class="more-item more-guest-auth" onclick="closeMoreMenu();showAuth('register')">${icon('user-plus')} Đăng ký miễn phí</button>
      <button class="more-item" onclick="closeMoreMenu();showRolePicker()">${icon('shuffle')} Đổi vai trò</button>`}
      <button class="more-item" data-tab="sellers" onclick="menuGo('sellers')">${icon('store')} Nhà bán hàng</button>
      <button class="more-item" data-tab="messages" onclick="menuGo('messages')">${icon('message-circle')} Tin nhắn</button>
      <button class="more-item" data-tab="notifications" onclick="menuGo('notifications')">${icon('bell')} Thông báo</button>
      <button class="more-item" data-tab="faq" onclick="menuGo('faq')">${icon('circle-help')} Hỏi đáp</button>
      <button class="more-item" id="theme-toggle" onclick="toggleTheme()" aria-label="Đổi giao diện sáng/tối">${icon('moon')} Đổi giao diện: Tối</button>
      ${me ? `<button class="more-item" onclick="closeMoreMenu();logout()">${icon('log-out')} Đăng xuất</button>` : ''}`;
    document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    updateChrome();
    const adminNav = document.getElementById('admin-nav');
    if (adminNav) adminNav.style.display = me && me.is_admin ? '' : 'none';
    for (const wid of ['wallet-nav', 'wallet-bottom']) { const w = document.getElementById(wid); if (w) w.style.display = me ? '' : 'none'; }
    const bn = document.getElementById('bottom-nav'); if (bn) bn.style.gridTemplateColumns = me ? 'repeat(5,1fr)' : 'repeat(4,1fr)';
    const main = $('#main');
    const curated = document.getElementById('home-curated');
    if (curated) curated.style.display = tab === 'products' ? '' : 'none';
    const homeKocs = document.getElementById('home-kocs'); if (homeKocs) homeKocs.style.display = tab === 'products' ? '' : 'none';
    syncThemeBtn();
    if (['products','koc','sellers','live'].includes(tab)) main.innerHTML = skeletonHtml(6, tab);
    try {
      if (tab === 'products') {
        const qs = new URLSearchParams(); if (seasonFilter) qs.set('season', seasonFilter); if (categoryFilter) qs.set('category', categoryFilter);
        if (productQ) qs.set('q', productQ); if (productSort) qs.set('sort', productSort);
        if (productCommMin) qs.set('commission_min', productCommMin); if (productFreeSample) qs.set('free_sample', '1');
        const data = await api('/api/products?' + qs);
        filterMeta.categories = data.categories || [];
        main.innerHTML = `<h2>Sản phẩm</h2>
          <form class="filter-search" onsubmit="return setProductSearch(event)">
            <span class="filter-search-ico">${icon('search')}</span>
            <input name="q" type="search" placeholder="Tìm sản phẩm, ngành, brand..." value="${esc(productQ)}" aria-label="Tìm sản phẩm">
            <input type="hidden" name="comm" value="${esc(productCommMin)}">
            <input type="hidden" name="sort" value="${esc(productSort)}">
            ${productFreeSample ? '<input type="hidden" name="free" value="1">' : ''}
            <button type="submit">Tìm</button>
          </form>
          <div class="filter-bar" role="group" aria-label="Bộ lọc sản phẩm">
            <button class="chip chip-filter-btn" onclick="openFilterSheet('products')">${icon('sliders-horizontal')} Bộ lọc</button>
            <button class="chip ${!seasonFilter ? 'active' : ''}" onclick="setSeason('')">Tất cả mùa</button>
            ${Object.entries(seasons).map(([k, v]) => `<button class="chip ${seasonFilter === k ? 'active' : ''}" onclick="setSeason('${k}')">${v}</button>`).join('')}
            <select class="chip-select ${categoryFilter ? 'active' : ''}" onchange="setCategory(this.value)" aria-label="Ngành"><option value="">Tất cả ngành</option>
            ${data.categories.map(c => `<option ${categoryFilter === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
            <button class="chip ${productFreeSample ? 'active' : ''}" onclick="toggleFreeSample()" aria-pressed="${productFreeSample}">${icon('gift')} Mẫu free</button>
            <button class="chip ${productCommMin === '10' ? 'active' : ''}" onclick="toggleComm10()" aria-pressed="${productCommMin === '10'}">${icon('percent')} Hoa hồng từ 10%</button>
            <select class="chip-select" onchange="setProductSort(this.value)" aria-label="Sắp xếp">
              <option value="newest" ${productSort === 'newest' ? 'selected' : ''}>Mới nhất</option>
              <option value="commission" ${productSort === 'commission' ? 'selected' : ''}>Hoa hồng cao</option>
              <option value="ads" ${productSort === 'ads' ? 'selected' : ''}>% Ads cao</option>
              <option value="sold" ${productSort === 'sold' ? 'selected' : ''}>Đã bán nhiều</option>
              <option value="price_asc" ${productSort === 'price_asc' ? 'selected' : ''}>Giá thấp đến cao</option>
              <option value="price_desc" ${productSort === 'price_desc' ? 'selected' : ''}>Giá cao đến thấp</option>
            </select>
            ${me ? '<button class="chip" onclick="saveCurrentSearch()">' + icon('save') + ' Lưu tìm kiếm</button>' : ''}
            <span class="filter-count">${fmt(data.total ?? data.products.length)} kết quả</span>
          </div>
          ${me && me.role === 'seller' ? '<button class="btn-xl btn-block" onclick="showProductForm()">' + icon('plus') + ' Đăng sản phẩm tuyển KOC — hiện ngay, không chờ duyệt</button><div id="product-form"></div>' : (!me ? '<button class="btn-xl btn-block" onclick="showAuth(\'register\',\'seller\')">' + icon('shopping-bag') + ' Tôi là nhà bán hàng — đăng sản phẩm tuyển KOC</button>' : '')}
          <div class="grid grid-products" id="list-grid">${data.products.map(productCard).join('') || '<div class="card empty-state"><div class="empty-ico">' + icon('shopping-bag') + '</div><h3>Chưa có sản phẩm nào</h3><p class="muted">Nhà bán hàng hãy đăng sản phẩm đầu tiên kèm % hoa hồng và % ads để KOC đăng ký review.</p>' + (me ? '' : '<button onclick="showAuth(\'register\',\'seller\')">Đăng ký nhà bán hàng</button>') + '</div>'}</div>
          ${loadMoreHtml('products', data, data.products.length)}`;
      } else if (tab === 'live') {
        const qs = new URLSearchParams(); if (liveCategoryFilter) qs.set('category', liveCategoryFilter);
        if (liveQ) qs.set('q', liveQ); if (liveSort) qs.set('sort', liveSort); if (liveOnline !== '') qs.set('online', liveOnline);
        const data = await api('/api/live-jobs?' + qs);
        filterMeta.categories = data.categories || [];
        main.innerHTML = `<h2>${icon('radio')} Job Live</h2>
          <p class="muted">Nhà bán hàng đăng job livestream, KOC nhận live ứng tuyển. Duyệt xong hai bên hợp tác và feedback 2 chiều như sản phẩm.</p>
          <form class="filter-search" onsubmit="return setLiveSearch(event)">
            <span class="filter-search-ico">${icon('search')}</span>
            <input name="q" type="search" placeholder="Tìm job, ngành, địa điểm..." value="${esc(liveQ)}" aria-label="Tìm job live">
            <input type="hidden" name="online" value="${esc(liveOnline)}">
            <input type="hidden" name="sort" value="${esc(liveSort)}">
            <button type="submit">Tìm</button>
          </form>
          <div class="filter-bar" role="group" aria-label="Bộ lọc job live">
            <button class="chip chip-filter-btn" onclick="openFilterSheet('live')">${icon('sliders-horizontal')} Bộ lọc</button>
            <button class="chip ${liveOnline === '' ? 'active' : ''}" onclick="setLiveOnline('')">Tất cả</button>
            <button class="chip ${liveOnline === '1' ? 'active' : ''}" onclick="setLiveOnline('1')">${icon('globe')} Live online</button>
            <button class="chip ${liveOnline === '0' ? 'active' : ''}" onclick="setLiveOnline('0')">${icon('map-pin')} Tại shop</button>
            <select class="chip-select ${liveCategoryFilter ? 'active' : ''}" onchange="setLiveCategory(this.value)" aria-label="Ngành"><option value="">Tất cả ngành</option>
            ${data.categories.map(c => `<option ${liveCategoryFilter === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
            <button class="chip ${liveSort === 'fee' ? 'active' : ''}" onclick="setLiveSort('fee')">${icon('banknote')} Cát-xê cao</button>
            <select class="chip-select" onchange="setLiveSort(this.value)" aria-label="Sắp xếp">
              <option value="upcoming" ${liveSort === 'upcoming' ? 'selected' : ''}>Sắp diễn ra</option>
              <option value="fee" ${liveSort === 'fee' ? 'selected' : ''}>Cát-xê cao</option>
              <option value="commission" ${liveSort === 'commission' ? 'selected' : ''}>Hoa hồng cao</option>
              <option value="newest" ${liveSort === 'newest' ? 'selected' : ''}>Mới nhất</option></select>
            ${me ? '<button class="chip" onclick="saveCurrentSearch()">' + icon('save') + ' Lưu tìm kiếm</button>' : ''}
            <span class="filter-count">${fmt(data.total ?? data.jobs.length)} kết quả</span>
          </div>
          ${me && me.role === 'seller' ? '<button class="btn-xl btn-block" onclick="showLiveForm()">' + icon('radio') + ' Đăng job live tuyển host</button><div id="live-form"></div>' : ''}
          <div class="grid" id="list-grid">${data.jobs.map(liveJobCard).join('') || '<div class="card empty-state"><div class="empty-ico">' + icon('radio') + '</div><h3>Chưa có job live nào</h3><p class="muted">Nhà bán hàng hãy đăng job live đầu tiên để tuyển host.</p></div>'}</div>
          ${loadMoreHtml('live', data, data.jobs.length)}`;
      } else if (tab === 'koc' || tab === 'sellers') {
        const role = tab === 'koc' ? 'koc' : 'seller';
        const uqs = new URLSearchParams({ role });
        if (role === 'koc' && liveFilter) uqs.set('accepts_live', '1');
        if (userQ) uqs.set('q', userQ); if (userSort) uqs.set('sort', userSort);
        if (userMinFollowers) uqs.set('min_followers', userMinFollowers); if (userNiche) uqs.set('niche', userNiche);
        if (role === 'koc' && userAvailDate) uqs.set('available_date', userAvailDate);
        const data = await api('/api/users?' + uqs);
        filterMeta.niches = data.niches || [];
        main.innerHTML = `<h2>${role === 'koc' ? 'KOC' : 'Nhà bán hàng'} (${data.total ?? data.users.length})</h2>
          <form class="filter-search" onsubmit="return setUserSearch(event)">
            <span class="filter-search-ico">${icon('search')}</span>
            <input name="q" type="search" placeholder="Tìm tên, TikTok, ngành..." value="${esc(userQ)}" aria-label="Tìm hồ sơ">
            <input type="hidden" name="niche" value="${esc(userNiche)}">
            <input type="hidden" name="minf" value="${esc(userMinFollowers)}">
            <input type="hidden" name="sort" value="${esc(userSort)}">
            ${role === 'koc' ? `<input type="hidden" name="avail" value="${esc(userAvailDate)}">` : ''}
            <button type="submit">Tìm</button>
          </form>
          <div class="filter-bar" role="group" aria-label="Bộ lọc hồ sơ">
            <button class="chip chip-filter-btn" onclick="openFilterSheet('users')">${icon('sliders-horizontal')} Bộ lọc</button>
            ${role === 'koc' ? `<button class="chip ${liveFilter ? 'active' : ''}" onclick="setLiveFilter(${liveFilter ? 'false' : 'true'})" aria-pressed="${liveFilter}">${icon('radio')} Nhận live</button>` : ''}
            <select class="chip-select ${userNiche ? 'active' : ''}" onchange="setUserNiche(this.value)" aria-label="Ngành"><option value="">Tất cả ngành</option>
              ${(data.niches || []).map(n => `<option ${userNiche === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
            ${role === 'koc' ? `<button class="chip ${userMinFollowers === '100000' ? 'active' : ''}" onclick="toggleMinFollowers('100000')">${icon('users')} Từ 100K follower</button>
            <button class="chip ${userMinFollowers === '1000000' ? 'active' : ''}" onclick="toggleMinFollowers('1000000')">${icon('star')} Từ 1 triệu follower</button>
            <button class="chip ${userSort === 'performance' ? 'active' : ''}" onclick="setUserSort('performance')">${icon('trending-up')} Hiệu quả đã xác nhận</button>` : ''}
            <select class="chip-select" onchange="setUserSort(this.value)" aria-label="Sắp xếp">
              <option value="newest" ${userSort === 'newest' ? 'selected' : ''}>Mới nhất</option>
              <option value="followers" ${userSort === 'followers' ? 'selected' : ''}>Follower cao</option>
              <option value="gmv" ${userSort === 'gmv' ? 'selected' : ''}>GMV cao</option>
              <option value="views" ${userSort === 'views' ? 'selected' : ''}>View cao</option>
              <option value="rating" ${userSort === 'rating' ? 'selected' : ''}>Đánh giá cao</option>
              <option value="performance" ${userSort === 'performance' ? 'selected' : ''}>Hiệu quả đã xác nhận</option></select>
            ${me ? '<button class="chip" onclick="saveCurrentSearch()">' + icon('save') + ' Lưu tìm kiếm</button>' : ''}
            ${role === 'koc' ? `<button class="chip" onclick="showCompare()">${icon('scale')} So sánh (${compareList().length}/3)</button>` : ''}
            <span class="filter-count">${fmt(data.total ?? data.users.length)} kết quả</span>
          </div>
          <div class="grid" id="list-grid">${data.users.map(userCard).join('') || '<div class="card empty-state"><div class="empty-ico">' + icon('search') + '</div><h3>Chưa có hồ sơ phù hợp</h3><p class="muted">Thử bỏ bớt bộ lọc, hoặc đăng ký tài khoản để xuất hiện tại đây.</p>' + (me ? '' : '<button onclick="showAuth(\'register\')">Đăng ký ngay</button>') + '</div>'}</div>
          ${loadMoreHtml('users', data, data.users.length)}`;
      } else if (tab === 'dashboard') {
        if (!me) { main.innerHTML = '<p>Hãy đăng nhập để xem khu vực của bạn.</p>'; return; }
        const d = await api('/api/dashboard');
        let html = '<h2>Khu vực của tôi</h2>' + quickActionsHtml(true);
        if (!me.is_admin) html += `<div class="card"><h4>${icon('shield')} Kích hoạt quản trị (chỉ chủ BookAff)</h4>
          <p class="muted">Nếu bạn là chủ BookAff, nhập mã kích hoạt admin dùng 1 lần để mở tab Quản trị (duyệt nhận hồ sơ, hoàn credit, báo cáo, badge xác thực).</p>
          <form class="filters" onsubmit="return activateAdmin(event)"><input name="code" placeholder="Mã kích hoạt admin" autocomplete="off"><button>Kích hoạt admin</button></form></div>`;
        else html += '<div class="card"><h4>' + icon('shield') + ' Bạn là quản trị viên</h4><button onclick="setTab(\'admin\')">Mở tab Quản trị</button></div>';
        if (d.stats) html += `<div class="grid">
          <div class="card"><h4>${icon('star')} Đánh giá</h4><p style="font-size:22px"><b>${d.stats.rating ?? '—'}</b></p><p class="muted">${d.stats.feedback_count} feedback${d.stats.want_again_pct != null ? ' · ' + d.stats.want_again_pct + '% muốn hợp tác lại' : ''}</p></div>
          <div class="card"><h4>${icon('users')} Hợp tác</h4><p style="font-size:22px"><b>${d.stats.collaborations}</b></p><p class="muted">tổng số hợp tác đã chốt</p></div>
          <div class="card"><h4>${icon('coins')} Ví credit</h4><p style="font-size:22px"><b>${d.stats.credits}</b></p><p class="muted">mở liên hệ tốn ${unlockCost} credit</p><button onclick="setTab('wallet')">${icon('wallet')} Ví & Nạp tiền</button></div>
          ${d.stats.performance ? `<div class="card"><h4>${icon('trending-up')} Hiệu quả đã xác nhận</h4><p style="font-size:22px"><b>${fmt(d.stats.performance.confirmed_orders)} đơn</b></p><p class="muted">${fmt(d.stats.performance.confirmed_videos)} video · GMV ${fmt(d.stats.performance.confirmed_gmv)}đ · ${fmt(d.stats.performance.confirmed_views)} views</p></div>` : ''}
          <div class="card"><h4>${icon('bell')} Thông báo chưa đọc</h4><p style="font-size:22px"><b>${d.stats.unread_notifications}</b></p><button class="ghost" onclick="setTab('notifications')">Xem thông báo</button></div>
        </div><div id="suggestions"></div>`;

        if (d.onboarding) {
          const ob = d.onboarding;
          html += `<div class="card"><h3>${icon('rocket')} Hoàn thiện hồ sơ: ${ob.percent}% (${ob.done}/${ob.total})</h3>
            <div style="background:#eef0f3;border-radius:999px;height:14px;overflow:hidden"><div style="background:#fe2c55;height:100%;width:${ob.percent}%"></div></div>
            ${ob.next_step ? '<p>' + icon('arrow-right') + ' Bước tiếp theo: <b>' + esc(ob.next_step.label) + '</b> — ' + esc(ob.next_step.hint) + '</p>' : '<p>' + icon('sparkles') + ' Hồ sơ đã hoàn thiện 100%!</p>'}
            <p>${ob.items.map(i => `<span class="badge" style="${i.done ? 'background:#dcfce7;color:#15803d' : 'background:#f3f4f6;color:#6b7280'}">${i.done ? '' : '○'} ${esc(i.label)}</span>`).join(' ')}</p>
            <button class="ghost" onclick="showProfile()">Sửa hồ sơ</button></div>`;
        }
        if (d.referral) {
          const rf = d.referral;
          const refUrl = location.origin + rf.link_path;
          html += `<div class="card"><h3>${icon('gift')} Giới thiệu bạn bè — thưởng credit</h3>
            <p>Bạn bè đăng ký qua link của bạn thì <b>cả hai nhận ${rf.reward_each} credit</b> (credit, không phải tiền mặt).</p>
            <p>Mã giới thiệu: <b>${esc(rf.code)}</b> · Đã giới thiệu: <b>${rf.total}</b> người · Đã nhận: <b>${rf.credits_earned} credit</b></p>
            <div class="filters"><input readonly value="${esc(refUrl)}" style="flex:1;min-width:220px">
            <button onclick="copyShare('${esc(rf.link_path)}')">Copy link giới thiệu</button>
            <button class="ghost" onclick="shareFb('${esc(rf.link_path)}','Tham gia BookAff cùng mình')">Chia sẻ Facebook</button>
            <button class="ghost" onclick="shareZalo('${esc(rf.link_path)}','Tham gia BookAff cùng mình')">Chia sẻ Zalo</button></div>
            ${rf.referees && rf.referees.length ? '<p class="muted">Đã tham gia: ' + rf.referees.map(x => esc(x.name) + ' (' + (x.role === 'koc' ? 'KOC' : 'Nhà bán hàng') + ')').join(', ') + '</p>' : ''}</div>`;
        }
        html += `<div class="card"><h3>${icon('target')} Cảnh báo ${me.role === 'koc' ? 'việc phù hợp' : 'KOC phù hợp'}</h3>
          <p class="muted">${me.role === 'koc'
            ? 'Lưu ngành bạn muốn nhận việc: có sản phẩm mới khớp ngành/hoa hồng sẽ báo trong mục Thông báo. Bật "Nhận job live" để nhận thêm cảnh báo job live.'
            : 'Lưu tiêu chí KOC bạn cần: có KOC mới đăng ký/cập nhật hồ sơ khớp sẽ báo trong mục Thông báo.'}</p>
          <form class="filters" onsubmit="return doAlert(event)">
            <input name="niche" placeholder="Ngành hàng (để trống = mọi ngành)" value="${esc(me.niche || '')}">
            <input name="follower_threshold" type="number" min="0" placeholder="${me.role === 'koc' ? 'Yêu cầu follower tối đa' : 'KOC follower từ'}" style="width:190px">
            ${me.role === 'koc' ? '<input name="min_commission" type="number" min="0" max="100" step="0.1" placeholder="Hoa hồng từ %" style="width:150px">' : ''}
            <label><input type="checkbox" name="accepts_live" ${me.role === 'koc' && me.accepts_live ? 'checked' : ''}> ${me.role === 'koc' ? 'Nhận job live' : 'KOC phải nhận live'}</label>
            <button>Lưu cảnh báo</button></form>
          ${(d.alerts || []).map(a => `<p>${a.active ? '' : ''} Ngành: <b>${esc(a.niche || 'Mọi ngành')}</b>
            ${a.follower_threshold ? ' · Follower ' + (me.role === 'koc' ? 'yêu cầu ≤ ' : '≥ ') + fmt(a.follower_threshold) : ''}
            ${a.min_commission ? ' · Hoa hồng ≥ ' + a.min_commission + '%' : ''}${a.accepts_live ? ' · Nhận live' : ''}
            <button class="ghost btn-sm" onclick="toggleAlert(${a.id})">${a.active ? 'Tắt' : 'Bật'}</button>
            <button class="ghost btn-sm" onclick="deleteAlert(${a.id})">Xóa</button></p>`).join('') || '<p class="muted">Chưa có cảnh báo nào.</p>'}
          </div>`;
        if (me.role === 'koc') {
          const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
          const maxD = new Date(Date.now() + 7 * 3600000 + 30 * 86400000).toISOString().slice(0, 10);
          html += `<div class="card"><h3>${icon('calendar')} Lịch trống nhận live (30 ngày tới)</h3>
            <p class="muted">Đánh dấu ngày/khung giờ bạn trống để shop lọc KOC theo ngày và mời live. Đánh dấu lịch sẽ tự bật "Nhận live".</p>
            <form class="filters" onsubmit="return doAvailability(event)">
              <input name="date" type="date" required min="${today}" max="${maxD}">
              <select name="slot">${Object.entries(d.avail_slots || {}).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select>
              <input name="note" placeholder="Ghi chú (live tại nhà, có đèn ring...)">
              <button>Đánh dấu trống</button></form>
            ${(d.availability || []).map(a => `<p>${icon('circle-check')} <b>${esc(a.date.split('-').reverse().join('/'))}</b> · ${esc(a.slot_label || a.slot)}${a.note ? ' · <span class="muted">' + esc(a.note) + '</span>' : ''}
              <button class="ghost btn-sm" onclick="deleteAvailability(${a.id})">Xóa</button></p>`).join('') || '<p class="muted">Chưa đánh dấu lịch trống nào.</p>'}
            </div>`;
        }
        if (d.invites && d.invites.length) html += '<h3>' + icon('mail') + ' Lời mời hợp tác</h3>' + d.invites.map(i => `<div class="card">
          <b>${esc(me.role === 'koc' ? i.seller_name : i.koc_name)}</b> — ${i.product_name ? 'Sản phẩm: ' + esc(i.product_name) : 'Job live: ' + esc(i.job_title || '')}
          ${i.message ? '<br><span class="muted">' + esc(i.message) + '</span>' : ''} — trạng thái: <b>${esc(i.status)}</b>
          ${me.role === 'koc' && i.status === 'pending' ? `<br><button onclick="answerInvite(${i.id},'accept')">${icon('circle-check')} Chấp nhận hợp tác</button> <button class="ghost" onclick="answerInvite(${i.id},'decline')">Từ chối</button>` : ''}</div>`).join('');
        html += '<h3>' + icon('calendar') + ' Lịch live của tôi</h3>' + ((d.my_live_schedule && d.my_live_schedule.length)
          ? d.my_live_schedule.map(j => `<div class="card">${icon('radio')} <b>${esc(j.title)}</b> <span class="badge">${esc(liveCountdown(j))}</span>
            <br><span class="muted">${icon('clock')} ${esc(j.live_at_label || j.live_at || 'Chưa chốt giờ')}${j.duration_min ? ' · ' + j.duration_min + ' phút' : ''}${j.online ? ' · Online' : (j.location ? ' · ' + esc(j.location) : '')}${j.partner_name ? ' · Đối tác: ' + esc(j.partner_name) : ''}</span>
            <br><span class="muted">BookAff sẽ nhắc bạn trong mục Thông báo trước giờ live 24 giờ và 2 giờ.</span>
            <br><button class="ghost" onclick="copyShare('/j/${j.id}')">${icon('share-2')} Chia sẻ job</button></div>`).join('')
          : '<p class="muted">Chưa có lịch live nào đã chốt. Khi hợp tác job live được duyệt, lịch sẽ hiện tại đây và BookAff nhắc trước giờ live.</p>');
        if (d.favorites && d.favorites.length) html += '<h3>' + icon('heart') + ' Cơ hội đã lưu</h3>' + d.favorites.map(f => `<div class="card"><b>${esc(f.label)}</b> <span class="muted">${esc(f.sub || '')}</span>
          <button class="ghost btn-sm" onclick="toggleFav('${f.target_type}',${f.target_id})">Bỏ lưu</button></div>`).join('');
        if (d.saved_searches && d.saved_searches.length) html += '<h3>' + icon('save') + ' Tìm kiếm đã lưu</h3>' + d.saved_searches.map(x =>
          `<div class="card"><b>${esc(x.label)}</b> <span class="muted">${esc({products:'Sản phẩm',koc:'KOC',sellers:'Nhà bán hàng',live:'Job Live'}[x.tab] || x.tab)} · ${esc(x.created_at || '')}</span>
           <button onclick="applySavedSearch('${esc(x.tab)}', ${esc(JSON.stringify(x.query))})">Mở tìm kiếm</button>
           <button class="ghost btn-sm" onclick="deleteSavedSearch(${x.id})">Xóa</button></div>`).join('');
        if (d.claim_requests && d.claim_requests.length) html += '<h3>Nhận hồ sơ cộng đồng</h3>' + d.claim_requests.map(c => `<div class="card">${esc(c.community_name)} — trạng thái: <b>${esc(c.status)}</b></div>`).join('');
        if (d.refund_requests && d.refund_requests.length) html += '<h3>Yêu cầu hoàn credit</h3>' + d.refund_requests.map(r => `<div class="card">Liên hệ #${r.target_id} — trạng thái: <b>${esc(r.status)}</b></div>`).join('');
        if (me.role === 'seller') {
          window.__myProducts = d.my_products;
          const confirmItems = [
            ...(d.my_products || []).filter(x => !x.source_label && (x.confirm_asked_at || x.auto_hidden_at)).map(x => ({ kind: 'products', id: x.id, name: x.name, label: 'Sản phẩm', hidden: !!x.auto_hidden_at, stopped: !!x.stop_requested_at, deleteAfter: x.delete_after_at })),
            ...(d.my_live_jobs || []).filter(x => !x.source_label && (x.confirm_asked_at || x.auto_hidden_at)).map(x => ({ kind: 'live-jobs', id: x.id, name: x.title, label: 'Job live', hidden: !!x.auto_hidden_at, stopped: !!x.stop_requested_at, deleteAfter: x.delete_after_at })),
          ];
          if (confirmItems.length) html += '<div class="confirm-banner"><h3>' + icon('bell') + ' Cần xác nhận còn hiệu lực</h3>'
            + confirmItems.map(x => `<div class="confirm-item"><p><b>${esc(x.label)}: ${esc(x.name)}</b><br><span class="muted">${x.hidden
                ? 'Đã ẩn khỏi danh sách công khai vì chưa xác nhận. Bấm Còn bán / còn tuyển để hiện lại ngay.'
                : (x.stopped ? 'Bạn đã báo ngừng, mục này sẽ ẩn sau 24 giờ. Đổi ý thì bấm Còn bán / còn tuyển.'
                             : 'Còn bán, còn hàng, còn tuyển không? Không xác nhận trong 24 giờ mục này sẽ được ẩn khỏi danh sách công khai.')}</span></p>
              <div class="confirm-actions">
                <button onclick="confirmListing('${x.kind}',${x.id},'still')">${icon('check')} Còn bán / còn tuyển</button>
                ${x.hidden || x.stopped ? '' : `<button class="ghost" onclick="confirmListing('${x.kind}',${x.id},'stop')">${icon('ban')} Ngừng rồi</button>`}
              </div></div>`).join('') + '</div>';
          html += '<h3>Sản phẩm của tôi & đăng ký của KOC</h3><button class="btn-xl btn-block" onclick="goPost(\'product\')">' + icon('plus') + ' Đăng sản phẩm mới — hiện ngay, không chờ duyệt</button>' + (d.my_products.map(p => `<div class="card">
            ${p.image_key ? `<img src="/img/${esc(p.image_key)}" alt="" loading="lazy" style="width:100%;height:150px;object-fit:cover;border-radius:10px">` : ''}
            <h4>${esc(p.name)} <span class="badge">${esc(p.season_label)}</span> ${p.auto_hidden_at ? '<span class="badge" style="background:#fee2e2;color:#b91c1c">Đã ẩn — chờ xác nhận còn bán</span>' : (p.status === 'closed' ? '<span class="badge">Đã đóng</span>' : '<span class="badge" style="background:#dcfce7;color:#15803d">Đang hiện ở mục Sản phẩm</span>')}</h4>
            ${p.commission || p.ads_percent || p.price ? '<p>' + [p.commission ? 'Hoa hồng <b style="color:#fe2c55">' + p.commission + '%</b>' : '', p.ads_percent ? 'Ads <b style="color:#2563eb">' + p.ads_percent + '%</b>' : '', p.price ? 'Giá ' + fmt(p.price) + 'đ' : ''].filter(Boolean).join(' · ') + '</p>' : ''}
            <div class="actions">
            <button onclick="editMyProduct(${p.id})">${icon('pencil')} Sửa sản phẩm</button>
            <button class="ghost" onclick="duplicateProduct(${p.id})">${icon('copy')} Nhân bản</button>
            <button class="ghost" onclick="toggleClose('products',${p.id},${p.status === 'closed' ? 'true' : 'false'})">${p.status === 'closed' ? 'Mở lại đăng ký' : 'Đóng đăng ký'}</button>
            <button class="ghost" onclick="showSuggestions(${p.id})">Gợi ý KOC phù hợp</button></div>
            <div id="edit-product-${p.id}"></div><div id="sug-${p.id}"></div>
            ${p.applications.map(a => `<p>KOC <b>${esc(a.koc_name)}</b> (${esc(a.tiktok || '')}, ${fmt(a.followers)} follower, GMV ${fmt(a.gmv)}đ, ${stars(a.koc_rating)}) — ${esc(a.message || '')} — trạng thái: <b>${esc(a.status)}</b>
            ${a.concept ? '<br>Concept: ' + esc(a.concept) : ''}${a.quote_price ? '<br>Báo giá KOC: <b>' + fmt(a.quote_price) + 'đ</b>' : ''}${a.sample_link ? '<br><a href="' + safeHref(a.sample_link) + '" target="_blank" rel="noopener">Video mẫu</a>' : ''} ${a.status === 'pending' ? `<button onclick="decide(${a.id},'approve')">${icon('circle-check')} Duyệt hợp tác</button> <button class="ghost" onclick="decide(${a.id},'reject')">Từ chối</button>` : ''}</p>`).join('') || '<p class="muted">Chưa có KOC đăng ký.</p>'}</div>`).join('') || '<p class="muted">Chưa đăng sản phẩm nào.</p>');
          html += '<h3>Job live của tôi & ứng tuyển của KOC</h3>' + (d.my_live_jobs.map(j => `<div class="card"><h4>${icon('radio')} ${esc(j.title)} ${j.auto_hidden_at ? '<span class="badge" style="background:#fee2e2;color:#b91c1c">Đã ẩn — chờ xác nhận còn tuyển</span>' : (j.status === 'closed' ? '<span class="badge">Đã đóng</span>' : '')}
            <button class="ghost btn-sm" onclick="toggleClose('live-jobs',${j.id},${j.status === 'closed' ? 'true' : 'false'})">${j.status === 'closed' ? 'Mở lại ứng tuyển' : 'Đóng ứng tuyển'}</button></h4>
            ${j.live_at || j.fee || j.commission ? '<p class="muted">' + [j.live_at ? esc(j.live_at) : '', j.fee ? 'Cát-xê ' + fmt(j.fee) + 'đ' : '', j.commission ? 'Hoa hồng live ' + j.commission + '%' : ''].filter(Boolean).join(' · ') + '</p>' : ''}
            ${j.applications.map(a => `<p>KOC <b>${esc(a.koc_name)}</b> (${esc(a.tiktok || '')}, ${fmt(a.followers)} follower, ${a.accepts_live ? 'Nhận live' : 'Không nhận live'}, ${stars(a.koc_rating)}) — ${esc(a.message || '')} — trạng thái: <b>${esc(a.status)}</b>
            ${a.concept ? '<br>Concept: ' + esc(a.concept) : ''}${a.quote_price ? '<br>Báo giá KOC: <b>' + fmt(a.quote_price) + 'đ</b>' : ''}${a.sample_link ? '<br><a href="' + safeHref(a.sample_link) + '" target="_blank" rel="noopener">Video mẫu</a>' : ''} ${a.status === 'pending' ? `<button onclick="decideLive(${a.id},'approve')">${icon('circle-check')} Duyệt live</button> <button class="ghost" onclick="decideLive(${a.id},'reject')">Từ chối</button>` : ''}</p>`).join('') || '<p class="muted">Chưa có KOC ứng tuyển.</p>'}</div>`).join('') || '<p class="muted">Chưa đăng job live nào.</p>');
        } else {
          html += '<h3>Đăng ký review của tôi</h3>' + (d.my_applications.map(a => `<div class="card"><b>${esc(a.product_name)}</b> (${esc(a.season_label)}) — ${esc(a.seller_name)} — trạng thái: <b>${esc(a.status)}</b></div>`).join('') || '<p class="muted">Chưa đăng ký sản phẩm nào.</p>');
          html += '<h3>Ứng tuyển job live của tôi</h3>' + (d.my_live_applications.map(a => `<div class="card">${icon('radio')} <b>${esc(a.job_title)}</b> — ${esc(a.seller_name)} — ${esc(a.live_at || '')} — trạng thái: <b>${esc(a.status)}</b></div>`).join('') || '<p class="muted">Chưa ứng tuyển job live nào.</p>');
        }
        html += '<h3>Hợp tác & feedback 2 chiều</h3>' + (d.collaborations.map(c => {
          const myDone = me.role === 'seller' ? c.seller_done : c.koc_done;
          const crit = criteria[me.role] || {};
          let fb = '';
          if (!c.both_done) fb = `<p class="muted">Chờ hai bên xác nhận hoàn thành (bạn: ${myDone ? 'đã xong' : 'chưa'}, đối tác: ${(me.role === 'seller' ? c.koc_done : c.seller_done) ? 'đã xong' : 'chưa'}).</p>` + (!myDone ? `<button class="btn-block" onclick="completeCollab(${c.id})">${icon('flag')} Xác nhận hoàn thành</button>` : '');
          else if (!c.my_feedback) fb = `<form onsubmit="return sendFeedback(event,${c.id})">
            ${Object.entries(crit).map(([k, label]) => `<label>${label} <select name="${k}">${[5,4,3,2,1].map(v => `<option value="${v}">${v} sao</option>`).join('')}</select></label>`).join('')}
            <label>Nhận xét <input name="comment" placeholder="Nhận xét của bạn"></label>
            <label><input type="checkbox" name="want_again" checked> Muốn hợp tác lại</label>
            <button>Gửi feedback kín</button><p class="muted">Feedback chỉ hiện công khai khi đủ cả hai bên gửi.</p></form>`;
          else if (!c.feedback_public) fb = '<p class="muted">Đã gửi feedback kín. Đang chờ phía kia gửi để hiện công khai.' +
            (c.my_feedback.can_edit ? ' Bạn sửa được trong 24 giờ, trước khi phía kia gửi.' : '') + '</p>' +
            (c.my_feedback.can_edit ? `<form onsubmit="return editFeedback(event,${c.my_feedback.id})">
              ${Object.entries(crit).map(([k, label]) => `<label>${label} <select name="${k}">${[5,4,3,2,1].map(v => `<option value="${v}" ${c.my_feedback.ratings[k] === v ? 'selected' : ''}>${v} sao</option>`).join('')}</select></label>`).join('')}
              <label>Nhận xét <input name="comment" value="${esc(c.my_feedback.comment || '')}"></label>
              <label><input type="checkbox" name="want_again" ${c.my_feedback.want_again ? 'checked' : ''}> Muốn hợp tác lại</label>
              <button class="ghost">${icon('pencil')} Sửa feedback kín</button></form>` : '');
          else fb = `<p><span class="badge">Đã hợp tác thật</span> Feedback của đối tác về bạn: ${esc(c.partner_feedback.comment || '')} (muốn hợp tác lại: ${c.partner_feedback.want_again ? 'Có' : 'Không'})</p>
            ${c.partner_feedback.reply ? '<p>' + icon('message-circle') + ' Phản hồi của bạn: ' + esc(c.partner_feedback.reply) + '</p>' : ''}
            <form class="filters" onsubmit="return replyFeedback(event,${c.partner_feedback.id})">
              <input name="reply" required placeholder="Phản hồi công khai của bạn..." value="${esc(c.partner_feedback.reply || '')}" style="flex:1;min-width:220px">
              <button>${c.partner_feedback.reply ? 'Cập nhật phản hồi' : 'Phản hồi công khai'}</button></form>
            <button class="ghost btn-sm" onclick="reportFeedback(${c.partner_feedback.id})">Báo cáo feedback sai sự thật</button>`;
          const stageIdx = pipelineStages.findIndex(x => x.key === (c.pipeline_stage || 'agreed'));
          const timeline = '<div class="timeline">' + pipelineStages.map((x, i) =>
            `<span class="${i <= stageIdx ? 'done' : ''}">${i <= stageIdx ? '' : '○'} ${esc(x.label)}</span>`).join('<span class="arrow">' + icon('arrow-right') + '</span>') + '</div>';
          const myStages = me.role === 'seller' ? ['sample_sent','revision','completed'] : ['draft_submitted','published','completed'];
          const stageForm = `<form class="filters" onsubmit="return updateStage(event,${c.id})">
            <select name="stage">${myStages.map(k => `<option value="${k}">${esc(stageLabel(k))}</option>`).join('')}</select>
            <input name="note" placeholder="Ghi chú tiến độ (mã vận đơn, link draft...)">
            <input name="content_rights" placeholder="Quyền dùng nội dung (Spark Ads 30 ngày...)" value="${esc(c.content_rights || '')}">
            <button>Cập nhật tiến độ</button></form>
            ${c.events && c.events.length ? '<p class="muted">' + c.events.map(e => esc(e.created_at) + ' · ' + esc(e.actor_name) + ': ' + esc(stageLabel(e.stage)) + (e.note ? ' — ' + esc(e.note) : '')).join('<br>') + '</p>' : ''}`;
          const perfList = (c.performance_reports || []).map(pr => `<p>${icon('clapperboard')} <a href="${safeHref(pr.video_url)}" target="_blank" rel="noopener">${esc(pr.title || pr.video_url)}</a>
            · ${fmt(pr.views)} views · ${fmt(pr.orders_count)} đơn · GMV ${fmt(pr.gmv)}đ — <b>${pr.status === 'confirmed' ? 'Đã xác nhận' : pr.status === 'rejected' ? 'Chưa xác nhận' : 'Chờ shop xác nhận'}</b>
            ${pr.content_rights ? '<br><span class="muted">Quyền dùng nội dung: ' + esc(pr.content_rights) + '</span>' : ''}
            ${me.role === 'seller' && pr.status === 'pending' ? `<br><button onclick="decidePerformance(${pr.id},'confirm')">Xác nhận hiệu quả</button> <button class="ghost" onclick="decidePerformance(${pr.id},'reject')">Chưa xác nhận</button>` : ''}</p>`).join('');
          const perfForm = me.role === 'koc' ? `<form class="form" onsubmit="return submitPerformance(event,${c.id})">
            <b>Báo cáo hiệu quả tự khai</b>
            <label>Link video TikTok <input name="video_url" required placeholder="https://www.tiktok.com/@.../video/..."></label>
            <label>Tiêu đề video <input name="title"></label>
            <label>Views <input name="views" type="number" min="0" placeholder="Ví dụ: 50000"></label>
            <label>Số đơn <input name="orders_count" type="number" min="0" placeholder="Ví dụ: 120"></label>
            <label>GMV (đ) <input name="gmv" type="number" min="0" placeholder="Ví dụ: 15000000"></label>
            <label>Quyền dùng nội dung <input name="content_rights" placeholder="Shop được chạy Spark Ads 30 ngày..."></label>
            <label>Ghi chú <input name="note"></label>
            <button>Nộp báo cáo hiệu quả</button>
            <p class="muted">Số liệu tự khai, chỉ hiện trên hồ sơ sau khi nhà bán hàng xác nhận.</p></form>` : '';
          return `<div class="card"><h4>${esc(c.product_name)}</h4>
            <p>Đối tác: <b>${esc(c.partner.name)}</b>${c.partner.zalo ? ' · Zalo: <b>' + esc(c.partner.zalo) + '</b>' : ''}</p>
            <p><b>Tiến độ:</b> ${esc(stageLabel(c.pipeline_stage))}</p>${timeline}${stageForm}
            ${c.content_rights ? '<p>' + icon('file-text') + ' Quyền dùng nội dung: ' + esc(c.content_rights) + '</p>' : ''}
            ${perfList ? '<h4>Báo cáo hiệu quả</h4>' + perfList : ''}${perfForm}${fb}</div>`;
        }).join('') || '<p class="muted">Chưa có hợp tác nào.</p>');
        main.innerHTML = html;
      } else if (tab === 'messages') {
        if (!me) { main.innerHTML = '<p>Hãy đăng nhập để nhắn tin. Hai bên nhắn được sau khi mở liên hệ hoặc chốt hợp tác.</p>'; return; }
        const d = await api('/api/messages');
        let html = '<h2>' + icon('message-circle') + ' Tin nhắn</h2>' + (d.threads.map(t => `<div class="card"><b>${esc(t.name)}</b> <span class="badge">${t.role === 'koc' ? 'KOC' : 'Nhà bán hàng'}</span>
          ${t.unread ? '<span class="badge">' + t.unread + ' tin mới</span>' : ''}<p class="muted">${esc(t.last)}</p>
          <button class="btn-block" onclick="openThread(${t.user_id})">${icon('message-circle')} Mở hội thoại</button></div>`).join('') || '<p class="muted">Chưa có hội thoại nào. Mở liên hệ hoặc chốt hợp tác để nhắn tin.</p>');
        if (currentThread) {
          const th = await api('/api/messages/' + currentThread);
          html += `<h3>Hội thoại với ${esc(th.partner ? th.partner.name : '')}${th.partner && th.partner.zalo ? ' · Zalo: <b>' + esc(th.partner.zalo) + '</b>' : ''}</h3>
            <div class="card">${th.messages.map(m => `<p style="text-align:${m.from_user === me.id ? 'right' : 'left'}"><span style="display:inline-block;background:${m.from_user === me.id ? '#ffe4ea' : '#eef0f3'};border-radius:12px;padding:8px 12px">${esc(m.body)}</span><br><span class="muted" style="font-size:12px">${esc(m.created_at)}</span></p>`).join('') || '<p class="muted">Chưa có tin nhắn, hãy chào đối tác!</p>'}
            <form class="filters" onsubmit="return sendMessage(event,${currentThread})"><input name="body" required placeholder="Nhập tin nhắn..." style="flex:1"><button>${icon('send')} Gửi tin nhắn</button></form></div>`;
        }
        main.innerHTML = html;
      } else if (tab === 'notifications') {
        if (!me) { main.innerHTML = '<p>Hãy đăng nhập để xem thông báo.</p>'; return; }
        const d = await api('/api/notifications');
        main.innerHTML = '<h2>' + icon('bell') + ' Thông báo</h2>' + (d.unread ? '<button onclick="markRead()">' + icon('check') + ' Đánh dấu đã đọc tất cả</button>' : '') +
          (d.notifications.map(n => `<div class="card" style="${n.read_at ? '' : 'border-left:4px solid #fe2c55'}">${esc(n.text)}<br><span class="muted">${esc(n.created_at)}</span>
            <button class="ghost" onclick="setTab('${esc(n.tab || 'dashboard')}')">Xem</button></div>`).join('') || '<p class="muted">Chưa có thông báo.</p>');
      } else if (tab === 'admin') {
        if (!me || !me.is_admin) { main.innerHTML = '<p>Chỉ quản trị viên BookAff. Chủ web kích hoạt admin trong Khu vực của tôi bằng mã dùng 1 lần.</p>'; return; }
        const d = await api('/api/admin/overview');
        const st = d.stats;
        let html = '<h2>' + icon('shield') + ' Quản trị BookAff</h2><div class="grid">' +
          [['KOC', st.koc], ['Nhà bán hàng', st.sellers], ['Hồ sơ cộng đồng', st.community_users], ['Sản phẩm', st.products],
           ['Job live', st.live_jobs], ['Hợp tác', st.collaborations], ['Feedback', st.feedbacks], ['Báo cáo hiệu quả đã xác nhận', st.confirmed_reports],
           ['Claim chờ duyệt', st.pending_claims], ['Hoàn credit chờ duyệt', st.pending_refunds],
           ['Báo cáo nội dung chờ', st.pending_content_reports], ['Báo cáo feedback chờ', st.pending_feedback_reports]]
          .map(([k, v]) => `<div class="card"><h4>${k}</h4><p style="font-size:24px"><b>${fmt(v)}</b></p></div>`).join('') + '</div>';
        html += '<h3>' + icon('wallet') + ' Đơn nạp tiền (' + (st.pending_payments || 0) + ' chờ xử lý · đã thu ' + fmt(st.paid_revenue_vnd || 0) + 'đ)</h3>' +
          ((d.payment_orders || []).map(o => `<div class="card"><b>${esc(o.code)}</b> · ${esc(o.user_name)} (${esc(o.user_email)}) · ${methodLabel(o.method)}
            <p><b>${fmt(o.amount_vnd)}đ</b> ${icon('arrow-right')} ${fmt(o.credits + o.bonus_credits)} credit · <span class="badge">${orderStatusLabel(o.status)}</span></p>
            <p class="muted">${esc(o.created_at)}${o.method === 'bank' ? ' · Nội dung chuyển khoản: <b>BOOKAFF ' + esc(o.code) + '</b>' : ''}</p>
            ${['pending','awaiting_review'].includes(o.status) ? `<button class="btn-xl" onclick="adminPayDecide(${o.id},'approve')">${icon('circle-check')} Duyệt — cộng credit</button>
              <button class="ghost" onclick="adminPayDecide(${o.id},'reject')">Từ chối</button>` : ''}
            </div>`).join('') || '<p class="muted">Chưa có đơn nạp nào.</p>');
        const pc = d.payment_config || { bank: null, packages: [], gateways: {} };
        html += `<h3>${icon('settings')} Cấu hình thanh toán</h3><div class="card">
          <p>Trạng thái cổng: VietQR <b>${pc.bank ? 'Đã cấu hình tài khoản nhận' : 'Chờ cấu hình tài khoản nhận'}</b> ·
          MoMo <b>${pc.gateways.momo && pc.gateways.momo.configured ? 'Đã bật' : 'Sắp mở (chưa có merchant)'}</b> ·
          VNPay <b>${pc.gateways.vnpay && pc.gateways.vnpay.configured ? 'Đã bật' : 'Sắp mở (chưa có merchant)'}</b> ·
          ZaloPay <b>${pc.gateways.zalopay && pc.gateways.zalopay.configured ? 'Đã bật' : 'Sắp mở (chưa có merchant)'}</b></p>
          <p class="muted">MoMo/VNPay/ZaloPay bật bằng biến môi trường Cloudflare (merchant credentials qua kênh bảo mật, không nhập tại đây).</p>
          <form class="form" style="max-width:none" onsubmit="return savePaymentConfig(event)">
            <b>${icon('landmark')} Tài khoản nhận VietQR</b>
            <label>Mã BIN ngân hàng (6 số, vd Vietcombank 970436, MB 970422, Techcombank 970407, ACB 970416, BIDV 970418, VietinBank 970415, Agribank 970405, TPBank 970423, VPBank 970432, Sacombank 970403)
              <input name="bank_bin" value="${esc(pc.bank ? pc.bank.bank_bin : '')}" placeholder="970436"></label>
            <label>Tên ngân hàng <input name="bank_name" value="${esc(pc.bank ? pc.bank.bank_name || '' : '')}" placeholder="Vietcombank"></label>
            <label>Số tài khoản nhận <input name="account_number" value="${esc(pc.bank ? pc.bank.account_number : '')}" placeholder="Số tài khoản của chủ BookAff"></label>
            <label>Chủ tài khoản (không dấu) <input name="account_name" value="${esc(pc.bank ? pc.bank.account_name || '' : '')}" placeholder="NGUYEN VAN A"></label>
            <b>Gói nạp (giá VND / credit / tặng thêm)</b>
            ${pc.packages.map((p, i) => `<div class="filters"><input type="hidden" name="id_${i}" value="${esc(p.id)}">
              <input name="amount_${i}" type="number" value="${p.amount_vnd}" aria-label="Giá gói ${i + 1}">
              <input name="credits_${i}" type="number" value="${p.credits}" aria-label="Credit gói ${i + 1}">
              <input name="bonus_${i}" type="number" value="${p.bonus_credits || 0}" aria-label="Tặng thêm gói ${i + 1}"></div>`).join('')}
            <button class="btn-xl">${icon('save')} Lưu cấu hình thanh toán</button>
          </form></div>`;
        html += `<h3>${icon('inbox')} Xuất dữ liệu CSV (mở bằng Excel)</h3><div class="card">
          <p class="muted">File CSV không chứa email, Zalo hay mật khẩu của người dùng.</p>
          <div class="filters">
          <a href="/api/admin/export/koc.csv"><button>${icon('arrow-down')} KOC</button></a>
          <a href="/api/admin/export/sellers.csv"><button>${icon('arrow-down')} Nhà bán hàng</button></a>
          <a href="/api/admin/export/products.csv"><button>${icon('arrow-down')} Sản phẩm</button></a>
          <a href="/api/admin/export/live-jobs.csv"><button>${icon('arrow-down')} Job live</button></a>
          <a href="/api/admin/export/collaborations.csv"><button>${icon('arrow-down')} Hợp tác</button></a>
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
          ${u.verified ? '<span class="badge">' + icon('check') + ' Đã xác thực</span>' : ''}${u.is_admin ? '<span class="badge">Admin</span>' : ''}${u.hidden ? '<span class="badge">Đang ẩn</span>' : ''}
          ${u.source_label ? '<span class="badge">' + esc(u.source_label) + '</span>' : ''}
          <p class="muted">#${u.id} · ${esc(u.email)} · ${esc(u.tiktok || '')} · ${esc(u.niche || '')} · ${fmt(u.followers)} follower · ${esc(u.created_at)}</p>
          ${u.verified ? `<button class="ghost btn-sm" onclick="adminUser(${u.id},'unverify')">Gỡ xác thực</button>` : `<button onclick="adminUser(${u.id},'verify')">Cấp badge xác thực</button>`}
          ${u.hidden ? `<button class="ghost btn-sm" onclick="adminUser(${u.id},'unhide')">Hiện lại</button>` : `<button class="ghost btn-sm" onclick="adminUser(${u.id},'hide')">Ẩn hồ sơ</button>`}
          </div>`).join('');
        main.innerHTML = html;
      } else if (tab === 'wallet') {
        if (!me) { main.innerHTML = '<div class="card empty-state"><div class="empty-ico">' + icon('wallet') + '</div><h3>Đăng nhập để dùng Ví & Nạp tiền</h3><p class="muted">Nạp credit bằng VietQR, MoMo, VNPay hoặc ZaloPay để mở liên hệ đối tác.</p><button class="btn-xl" onclick="showAuth(\'login\')">Đăng nhập</button></div>'; return; }
        const w = await api('/api/wallet');
        me.credits = w.balance;
        if (!walletSel.package_id && w.packages.length) walletSel.package_id = (w.packages[1] || w.packages[0]).id;
        const methods = [
          { key: 'bank', ico: icon('landmark'), name: 'VietQR chuyển khoản', sub: w.bank_configured ? 'Quét QR bằng app ngân hàng — khuyên dùng' : 'Đang chờ cấu hình tài khoản nhận', on: true, hot: true },
          { key: 'momo', ico: icon('wallet'), name: 'MoMo', sub: w.gateways.momo.configured ? 'Thanh toán ví MoMo, cộng credit tự động' : 'Sắp mở', on: w.gateways.momo.configured },
          { key: 'vnpay', ico: icon('landmark'), name: 'VNPay', sub: w.gateways.vnpay.configured ? 'Thẻ ATM / QR ngân hàng, cộng credit tự động' : 'Sắp mở', on: w.gateways.vnpay.configured },
          { key: 'zalopay', ico: icon('wallet'), name: 'ZaloPay', sub: w.gateways.zalopay.configured ? 'Thanh toán ví ZaloPay, cộng credit tự động' : 'Sắp mở', on: w.gateways.zalopay.configured },
        ];
        main.innerHTML = `<h2>${icon('wallet')} Ví & Nạp tiền</h2>
          <div class="wallet-balance"><div><span>Số dư credit</span><b>${fmt(w.balance)} credit</b></div>
            <div class="wallet-services">${w.services.map(sv => '<p>' + icon('lock-open') + ' ' + esc(sv.label) + ': <b>' + sv.credits + ' credit</b>/lượt</p>').join('')}
            <p class="muted" style="color:#e5e7eb">Credit dùng trong BookAff, không quy đổi tiền mặt.</p></div></div>
          <h3>1. Chọn gói nạp</h3>
          <div class="pkg-grid">${w.packages.map(p => `<button type="button" class="pkg-card ${walletSel.package_id === p.id ? 'selected' : ''}" data-pkg="${esc(p.id)}" onclick="selectPackage('${esc(p.id)}')">
            <b>${fmt(p.amount_vnd)}đ</b><span>Nhận <strong>${fmt(p.credits + (p.bonus_credits || 0))} credit</strong></span>
            ${p.bonus_credits ? '<span class="badge">' + icon('gift') + ' Tặng thêm ' + fmt(p.bonus_credits) + ' credit</span>' : '<span class="muted">1.000đ = 1 credit</span>'}
            </button>`).join('')}</div>
          <h3>2. Chọn phương thức thanh toán</h3>
          <div class="method-grid">${methods.map(m => `<button type="button" class="method-card ${m.hot ? 'method-hot' : ''} ${walletSel.method === m.key ? 'selected' : ''}" data-method="${m.key}"
            ${m.on ? `onclick="selectMethod('${m.key}')"` : 'disabled aria-disabled="true"'}>
            <span class="method-ico">${m.ico}</span><span><b>${m.name}</b>${m.hot ? ' <span class="badge">Khuyên dùng</span>' : ''}<small>${m.sub}</small></span>
            ${m.on ? '' : '<span class="badge badge-soft">Sắp mở</span>'}</button>`).join('')}</div>
          <button class="btn-xl btn-block" style="min-height:68px;font-size:20px" onclick="createWalletOrder()">${icon('wallet')} Tạo đơn nạp tiền</button>
          <div id="wallet-order-result">${(w.orders.find(o => ['pending','awaiting_review'].includes(o.status)) ? orderDetailHtml(w.orders.find(o => ['pending','awaiting_review'].includes(o.status)), '') : '')}</div>
          <h3>Đơn nạp gần đây</h3>
          ${w.orders.map(o => `<div class="card"><b>${esc(o.code)}</b> · ${methodLabel(o.method)} · <b>${fmt(o.amount_vnd)}đ</b> ${icon('arrow-right')} ${fmt(o.total_credits)} credit
            <span class="badge">${orderStatusLabel(o.status)}</span><p class="muted">${esc(o.created_at)}${o.paid_at ? ' · Đã cộng credit: ' + esc(o.paid_at) : ''}</p>
            ${['pending','awaiting_review'].includes(o.status) ? `<div class="actions"><button class="ghost" onclick="walletOrderAction(${o.id},'check')">${icon('refresh-cw')} Kiểm tra trạng thái</button>${o.method === 'bank' && o.status === 'pending' ? `<button onclick="walletOrderAction(${o.id},'transferred')">${icon('circle-check')} Tôi đã chuyển khoản</button>` : ''}<button class="ghost btn-sm" onclick="walletOrderAction(${o.id},'cancel')">Hủy đơn</button></div>` : ''}
            </div>`).join('') || '<p class="muted">Chưa có đơn nạp nào.</p>'}
          <h3>Lịch sử giao dịch credit</h3>
          <div class="card">${w.ledger.map(l => `<p class="ledger-row"><span>${l.delta > 0 ? '' : ''} <b>${l.delta > 0 ? '+' : ''}${fmt(l.delta)} credit</b> — ${esc(l.note || l.kind)}<br><small class="muted">${esc(l.created_at)}</small></span><span class="muted">Số dư: ${fmt(l.balance_after)}</span></p>`).join('') || '<p class="muted">Chưa có giao dịch.</p>'}</div>
          <p class="muted">Hoàn credit: dịch vụ lỗi/liên hệ sai được xét hoàn vào ví theo mục Hỏi đáp. Credit không quy đổi thành tiền mặt.</p>`;
        startOrderCountdowns();
      } else if (tab === 'faq') {
        main.innerHTML = `<h2>Hỏi đáp & điều khoản</h2>
        <div class="card"><h3>BookAff hoạt động thế nào?</h3><p>Nhà bán hàng đăng sản phẩm (theo mùa, % hoa hồng, % ads) hoặc job live. KOC ứng tuyển kèm concept + báo giá, hoặc nhà bán hàng chủ động mời KOC. Duyệt/chấp nhận xong hai bên nhắn tin trong BookAff, tự thỏa thuận và thanh toán trực tiếp. Sau hợp tác, hai bên feedback kín — đủ hai bên mới hiện công khai.</p></div>
        <div class="card"><h3>Credit & thanh toán</h3><p>Mở liên hệ Zalo tốn ${unlockCost} credit. Đăng ký mới được tặng 10 credit, giới thiệu bạn bè cả hai nhận thêm 5 credit. Nạp thêm credit trong <b>Ví & Nạp tiền</b>: VietQR chuyển khoản (khuyên dùng), MoMo, VNPay, ZaloPay khi cổng đã mở. Gói nạp và % tặng thêm hiện rõ trước khi tạo đơn; số tiền/credit do hệ thống tính, đơn có mã riêng và thời hạn.</p>
        <p>Chuyển khoản VietQR: chuyển đúng số tiền + nội dung mã đơn, bấm "Tôi đã chuyển khoản", quản trị viên đối chiếu sao kê rồi cộng credit và gửi thông báo. Thanh toán qua cổng tự động: credit tự cộng khi cổng xác nhận thành công.</p>
        <p><b>Hoàn credit:</b> liên hệ sai/không phản hồi hoặc dịch vụ lỗi được xét hoàn credit vào ví kèm minh chứng. Credit chỉ dùng trong BookAff, không quy đổi thành tiền mặt; chính sách hoàn tiền mặt (nếu có) sẽ được BookAff công bố riêng khi chốt.</p></div>
        <div class="card"><h3>Hồ sơ cộng đồng chưa xác thực là gì?</h3><p>Một số hồ sơ KOC/job live được tổng hợp từ nguồn công khai (group Facebook, TikTok), ghi rõ nguồn và chưa đăng ký BookAff. BookAff không hiển thị liên hệ của họ; hãy liên hệ qua link nguồn. Nếu đó là kênh của bạn, bấm "Đây là kênh của tôi — nhận hồ sơ" để gửi minh chứng.</p></div>
        <div class="card"><h3>Điều khoản sử dụng</h3><p>Không đăng thông tin sai sự thật, không mạo danh người khác, không spam. BookAff là nền tảng kết nối, không giữ tiền job và không chịu trách nhiệm về thỏa thuận/thanh toán giữa hai bên. Nội dung vi phạm có thể bị báo cáo và gỡ.</p></div>
        <div class="card"><h3>Tiến độ hợp tác & báo cáo hiệu quả</h3><p>Sau khi chốt, hai bên cập nhật pipeline: đã gửi mẫu ${icon('arrow-right')} KOC nộp draft ${icon('arrow-right')} shop góp ý/sửa ${icon('arrow-right')} đã đăng ${icon('arrow-right')} hoàn thành. KOC nộp link video kèm views/đơn/GMV tự khai; số liệu chỉ hiện trên hồ sơ KOC sau khi nhà bán hàng xác nhận. Video đã xác nhận tự vào thư viện nội dung của KOC kèm quyền sử dụng đã ghi.</p></div>
        <div class="card"><h3>Cảnh báo việc/KOC phù hợp, lịch trống, giới thiệu bạn bè</h3><p>Trong Khu vực của tôi: KOC lưu cảnh báo ngành/hoa hồng/nhận live để nhận thông báo khi có sản phẩm/job live mới khớp; nhà bán hàng lưu tiêu chí để được báo khi có KOC mới khớp. KOC đánh dấu lịch trống nhận live trong 30 ngày tới, shop lọc KOC theo ngày trống ở mục KOC. Mỗi tài khoản có link giới thiệu riêng: bạn bè đăng ký qua link thì cả hai nhận thêm 5 credit.</p></div>
        <div class="card"><h3>Cài BookAff lên màn hình chính</h3><p>BookAff là web app (PWA): trên điện thoại, mở menu trình duyệt và chọn "Thêm vào màn hình chính" / "Cài đặt ứng dụng" để dùng như app.</p></div>
        <div class="card"><h3>Chống spam</h3><p>Đăng ký/đăng bài/nhắn tin có giới hạn tần suất theo tài khoản và IP; vượt giới hạn sẽ tạm khóa ít phút. Email/Zalo không hiển thị công khai.</p></div>
        <div class="card"><h3>Liên hệ & CSKH</h3><p>Cần hỗ trợ đăng ký, đăng sản phẩm/job live, mở liên hệ, nạp credit hoặc báo lỗi? Nhắn trực tiếp cho BookAff qua Zalo hoặc Facebook, BookAff phản hồi sớm nhất có thể. Bấm nút <b>${icon('headset')} hỗ trợ</b> tròn ở góc phải dưới màn hình để quét mã QR Zalo bằng điện thoại.</p>
        <p><a href="https://zalo.me/0794348386" target="_blank" rel="noopener"><button class="btn-block" style="background:linear-gradient(135deg,#0068ff,#00a2ff)">${icon('message-circle')} Chat Zalo · 0794348386</button></a></p>
        <p><a href="https://m.me/61593267052822" target="_blank" rel="noopener"><button class="btn-block" style="background:linear-gradient(135deg,#1877f2,#0d5fd1)">${icon('message-circle')} Chat Facebook / Messenger</button></a></p></div>
        <div class="card"><h3>Bảo mật</h3><p>Email và Zalo không hiển thị công khai. Zalo chỉ hiện cho người đã mở liên hệ hoặc đã chốt hợp tác. Mật khẩu được hash, phiên đăng nhập dùng cookie HttpOnly.</p></div>`;
      }
    } catch (e) { main.innerHTML = '<p class="error">' + esc(e.message) + '</p>'; }
    enhanceInputs();
  }
  function enhanceInputs() {
    document.querySelectorAll('input').forEach(inp => {
      const name = inp.name || '';
      if (inp.type === 'number') inp.inputMode = (inp.step && inp.step !== '1') ? 'decimal' : 'numeric';
      if (name === 'email') { inp.autocomplete = 'email'; inp.inputMode = 'email'; inp.enterKeyHint = 'next'; }
      if (name === 'name') inp.autocomplete = 'name';
      if (name === 'zalo') { inp.type = 'tel'; inp.autocomplete = 'tel'; inp.inputMode = 'tel'; }
      if (name === 'tiktok_link' || name === 'video_url' || name === 'sample_link') { inp.type = 'url'; inp.inputMode = 'url'; }
      if (name === 'q') { inp.type = 'search'; inp.enterKeyHint = 'search'; }
      if (name === 'password' && !inp.autocomplete) inp.autocomplete = 'current-password';
    });
    document.querySelectorAll('img').forEach(img => { img.loading = img.loading || 'lazy'; img.decoding = 'async'; });
    document.querySelectorAll('[id^="calc-out-"]').forEach(el => calcComm(+el.id.replace('calc-out-', ''), 'calc'));
  }
  let listPager = {};
  function skeletonHtml(n, kind) {
    if (kind === 'products') return '<div class="grid grid-products" aria-busy="true">' + Array.from({ length: n || 6 }, () =>
      '<div class="card p-card skeleton-card"><div class="p-top"><div class="sk p-thumb"></div><div class="p-main"><div class="sk sk-line" style="width:45%"></div><div class="sk sk-line"></div><div class="sk sk-line" style="width:70%"></div><div class="sk sk-line" style="width:55%;height:26px;border-radius:999px"></div></div></div><div class="p-foot"><div class="sk sk-line" style="width:30%;margin:0"></div><div class="sk sk-btn" style="width:130px;height:48px;margin:0"></div></div></div>').join('') + '</div>';
    return '<div class="grid" aria-busy="true">' + Array.from({ length: n || 6 }, () =>
      '<div class="card skeleton-card"><div class="sk sk-img"></div><div class="sk sk-line" style="width:70%"></div><div class="sk sk-line"></div><div class="sk sk-line" style="width:45%"></div><div class="sk sk-btn"></div></div>').join('') + '</div>';
  }
  function loadMoreHtml(kind, data, shown) {
    listPager[kind] = { offset: (data.offset || 0) + shown, total: data.total || shown, hasMore: !!data.has_more };
    return data.has_more
      ? `<button class="btn-xl btn-block" id="load-more-${kind}" onclick="loadMore('${kind}')">${icon('arrow-down')} Xem thêm (${shown}/${data.total})</button>`
      : (data.total > shown ? '' : '');
  }
  window.loadMore = async kind => {
    const pager = listPager[kind];
    const btn = document.getElementById('load-more-' + kind);
    const grid = document.getElementById('list-grid');
    if (!pager || !grid) return;
    if (btn) { btn.disabled = true; btn.textContent = 'Đang tải thêm...'; }
    try {
      let data, items, cardFn;
      if (kind === 'products') {
        const qs = new URLSearchParams(); if (seasonFilter) qs.set('season', seasonFilter); if (categoryFilter) qs.set('category', categoryFilter);
        if (productQ) qs.set('q', productQ); if (productSort) qs.set('sort', productSort);
        if (productCommMin) qs.set('commission_min', productCommMin); if (productFreeSample) qs.set('free_sample', '1');
        qs.set('offset', pager.offset);
        data = await api('/api/products?' + qs); items = data.products; cardFn = productCard;
      } else if (kind === 'live') {
        const qs = new URLSearchParams(); if (liveCategoryFilter) qs.set('category', liveCategoryFilter);
        if (liveQ) qs.set('q', liveQ); if (liveSort) qs.set('sort', liveSort); if (liveOnline !== '') qs.set('online', liveOnline);
        qs.set('offset', pager.offset);
        data = await api('/api/live-jobs?' + qs); items = data.jobs; cardFn = liveJobCard;
      } else {
        const role = tab === 'koc' ? 'koc' : 'seller';
        const uqs = new URLSearchParams({ role });
        if (role === 'koc' && liveFilter) uqs.set('accepts_live', '1');
        if (userQ) uqs.set('q', userQ); if (userSort) uqs.set('sort', userSort);
        if (userMinFollowers) uqs.set('min_followers', userMinFollowers); if (userNiche) uqs.set('niche', userNiche);
        if (role === 'koc' && userAvailDate) uqs.set('available_date', userAvailDate);
        uqs.set('offset', pager.offset);
        data = await api('/api/users?' + uqs); items = data.users; cardFn = userCard;
      }
      grid.insertAdjacentHTML('beforeend', items.map(cardFn).join(''));
      pager.offset += items.length; pager.hasMore = !!data.has_more;
      if (btn) {
        if (data.has_more) { btn.disabled = false; btn.textContent = 'Xem thêm (' + pager.offset + '/' + data.total + ')'; }
        else btn.remove();
      }
      enhanceInputs();
    } catch (e) { if (btn) { btn.disabled = false; btn.textContent = 'Xem thêm'; } toast(e.message); }
  };
  window.setTab = t => { tab = t; render();
    if (me && (t === 'messages' || t === 'notifications')) {
      api('/api/me').then(d => { const u = d.unread || { notifications: 0, messages: 0 };
        if (u.notifications !== unreadCounts.notifications || u.messages !== unreadCounts.messages) { unreadCounts = u; render(); } }).catch(() => {});
    } };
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
    post('/api/alerts', f).then(r => { toast(r.note); render(); }).catch(e => toast(e.message)); return false; };
  window.deleteAlert = async id => { await post('/api/alerts/' + id + '/delete'); render(); };
  window.toggleAlert = async id => { await post('/api/alerts/' + id + '/toggle'); render(); };
  window.doAvailability = ev => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target));
    post('/api/availability', f).then(r => { toast(r.note); render(); }).catch(e => toast(e.message)); return false; };
  window.deleteAvailability = async id => { await post('/api/availability/' + id + '/delete'); render(); };
  window.answerInvite = async (id, action) => { try { await post('/api/invites/' + id + '/' + action); toast(action === 'accept' ? 'Đã chấp nhận hợp tác! Vào mục Tin nhắn để trao đổi.' : 'Đã từ chối lời mời.'); render(); } catch (e) { toast(e.message); } };
  window.toggleClose = async (kind, id, isClosed) => { await post('/api/' + kind + '/' + id + '/' + (isClosed ? 'reopen' : 'close')); render(); };
  window.sendMessage = (ev, to) => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target));
    post('/api/messages', { to_user: to, body: f.body }).then(() => render()).catch(e => toast(e.message)); return false; };
  window.markRead = async () => { await post('/api/notifications/read'); unreadCounts.notifications = 0; render(); };
  window.showSuggestions = async productId => {
    const d = await api('/api/suggestions?product_id=' + productId);
    document.getElementById('sug-' + productId).innerHTML = '<p><b>KOC gợi ý</b> <span class="muted">(theo ngành: ' + esc(d.based_on) + ')</span></p><div class="grid">' +
      d.kocs.map(userCard).join('') + '</div>';
  };
  window.applyLive = async id => { try { await post('/api/live-jobs/' + id + '/apply', { message: 'Em nhận live ạ, em có kinh nghiệm livestream bán hàng.' }); toast('Đã ứng tuyển job live!'); render(); } catch (e) { toast(e.message); } };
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
      <div class="grid grid-products">${productsData.products.map(productCard).join('') || '<p class="muted">Shop chưa đăng sản phẩm.</p>'}</div>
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
      <label>Thời lượng (phút, để trống nếu chưa rõ) <input name="duration_min" type="number" min="15" placeholder="Ví dụ: 120"></label>
      <label><input type="checkbox" name="online" checked> Live online (KOC live tại nhà)</label>
      <label>Địa điểm (nếu live tại shop) <input name="location" placeholder="Địa chỉ shop / studio"></label>
      <label>Cát-xê cố định (đ, để trống nếu chưa rõ) <input name="fee" type="number" min="0" placeholder="Ví dụ: 500000"></label>
      <label>% hoa hồng live (để trống nếu chưa rõ) <input name="commission" type="number" min="0" max="100" step="0.1" placeholder="Ví dụ: 5"></label>
      <label>Follower tối thiểu (để trống nếu không yêu cầu) <input name="min_followers" type="number" min="0" placeholder="Ví dụ: 1000"></label>
      <label>Yêu cầu <input name="requirements" placeholder="Có kinh nghiệm live, nói rõ ràng..."></label>
      <label>Mô tả <input name="description"></label>
      <button>${icon('radio')} Đăng job live tuyển host</button></form>`;
  };
  window.doLiveJob = ev => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target));
    f.online = !!f.online;
    post('/api/live-jobs', f).then(() => { toast('Đã đăng job live!'); render(); }).catch(e => toast(e.message)); return false; };
  window.unlock = async id => { try { const r = await post('/api/unlock', { target_id: id }); me.credits = r.credits; toast('Đã mở liên hệ!'); render(); }
    catch (e) {
      if (/Không đủ credit/.test(e.message)) {
        document.getElementById('modal-root').innerHTML = `<div class="modal-back" onclick="if(event.target===this)closeQuickView()"><div class="modal" role="dialog" aria-modal="true" style="text-align:center">
          <div style="font-size:48px">${icon('coins')}</div><h3>Chưa đủ credit để mở liên hệ</h3>
          <p>Mở liên hệ cần <b>${unlockCost} credit</b>, ví của bạn còn <b>${fmt(me.credits || 0)} credit</b>.</p>
          <p class="muted">Gói gợi ý: nạp 50.000đ nhận 50 credit, hoặc 100.000đ nhận 105 credit (tặng thêm 5) qua VietQR.</p>
          <button class="btn-xl btn-block" onclick="closeQuickView();setTab('wallet')">${icon('wallet')} Nạp tiền ngay bằng VietQR</button>
          <button class="ghost btn-block" onclick="closeQuickView()">Để sau</button></div></div>`;
      } else toast(e.message);
    } };
  window.topup = () => setTab('wallet');
  window.logout = async () => { await post('/api/logout'); me = null; tab = 'products'; render(); };
  window.applyProduct = async id => { try { await post('/api/products/' + id + '/apply', { message: 'Em muốn đăng ký review sản phẩm này ạ.' }); toast('Đã đăng ký review!'); render(); } catch (e) { toast(e.message); } };
  window.decide = async (id, action) => { await post('/api/applications/' + id + '/' + action); render(); };
  window.completeCollab = async id => { await post('/api/collaborations/' + id + '/complete'); render(); };
  window.updateStage = (ev, id) => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target));
    post('/api/collaborations/' + id + '/stage', f).then(() => { toast('Đã cập nhật tiến độ, đối tác đã nhận thông báo.'); render(); }).catch(e => toast(e.message)); return false; };
  window.submitPerformance = (ev, id) => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target));
    post('/api/collaborations/' + id + '/performance', f).then(() => { toast('Đã nộp báo cáo hiệu quả, chờ nhà bán hàng xác nhận.'); render(); }).catch(e => toast(e.message)); return false; };
  window.decidePerformance = async (id, action) => { try { await post('/api/performance/' + id + '/' + action); render(); } catch (e) { toast(e.message); } };
  window.activateAdmin = ev => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target));
    post('/api/admin/activate', f).then(async r => { const d = await api('/api/me'); me = d.user; toast(r.note); tab = 'admin'; render(); }).catch(e => toast(e.message)); return false; };
  window.adminDecide = async (kind, id, action, hideTarget) => {
    const note = prompt('Ghi chú quản trị (không bắt buộc):') || '';
    try { await post('/api/admin/' + kind + '/' + id + '/' + action, { admin_note: note, hide_target: !!hideTarget }); toast('Đã xử lý.'); render(); }
    catch (e) { toast(e.message); } };
  window.adminUser = async (id, action) => { try { await post('/api/admin/users/' + id + '/' + action); render(); } catch (e) { toast(e.message); } };
  window.showContents = async id => {
    const d = await api('/api/users/' + id);
    const el = document.getElementById('contents-' + id); if (!el) return;
    el.innerHTML = '<p><b>' + icon('clapperboard') + ' Thư viện nội dung</b>' + (d.performance ? ' <span class="muted">(' + fmt(d.performance.confirmed_videos) + ' video hợp tác đã xác nhận · ' + fmt(d.performance.confirmed_orders) + ' đơn · GMV ' + fmt(d.performance.confirmed_gmv) + 'đ)</span>' : '') + '</p>' +
      ((d.contents || []).map(c => `<div class="fb"><a href="${safeHref(c.video_url)}" target="_blank" rel="noopener">${esc(c.title || c.video_url)}</a>
        <span class="badge">${esc(c.source || '')}</span>
        ${c.product_name ? '<br><span class="muted">Sản phẩm: ' + esc(c.product_name) + '</span>' : ''}
        ${c.views != null ? '<br><span class="muted">' + fmt(c.views) + ' views · ' + fmt(c.orders_count) + ' đơn · GMV ' + fmt(c.gmv) + 'đ</span>' : ''}
        ${c.rights_note ? '<br><span class="muted">Quyền dùng nội dung: ' + esc(c.rights_note) + '</span>' : ''}</div>`).join('') || '<p class="muted">Chưa có video trong thư viện.</p>');
  };
  window.reportFeedback = async id => { const reason = prompt('Lý do báo cáo feedback sai sự thật:'); if (reason != null) { await post('/api/feedbacks/' + id + '/report', { reason }); toast('Đã gửi báo cáo cho quản trị viên.'); } };
  window.sendFeedback = (ev, id) => {
    ev.preventDefault();
    const f = new FormData(ev.target); const ratings = {};
    for (const k of Object.keys(criteria[me.role] || {})) ratings[k] = +f.get(k);
    post('/api/collaborations/' + id + '/feedback', { ratings, comment: f.get('comment'), want_again: !!f.get('want_again') })
      .then(r => { toast(r.public_now ? 'Đủ feedback hai bên — đã hiện công khai trên hồ sơ!' : 'Đã gửi feedback kín, chờ phía kia.'); render(); })
      .catch(e => toast(e.message));
    return false;
  };
  window.fbFilters = {};
  window.showFeedbacks = async (id) => {
    const f = fbFilters[id] || {};
    const qs = new URLSearchParams({ user_id: id });
    if (f.from_role) qs.set('from_role', f.from_role);
    if (f.stars) qs.set('stars', f.stars);
    if (f.sort) qs.set('sort', f.sort);
    const d = await api('/api/feedbacks?' + qs);
    const critAll = { ...(criteria.seller || {}), ...(criteria.koc || {}) };
    const st = d.stats || {};
    const critHtml = (st.criteria_stats || []).filter(c => c.count).map(c =>
      `<p>${esc(c.label)}: <b>${icon('star')} ${c.avg}</b> <span class="muted">(${c.count} lượt)</span>
       <span style="display:inline-block;vertical-align:middle;background:#eef0f3;border-radius:999px;width:130px;height:10px;overflow:hidden"><span style="display:block;background:#fe2c55;height:100%;width:${c.avg / 5 * 100}%"></span></span></p>`).join('');
    const distHtml = st.distribution ? '<p class="muted">Phân bổ sao: ' + [5,4,3,2,1].map(v => v + '' + (st.distribution[v] || 0)).join(' · ') + '</p>' : '';
    $('#fb-' + id).innerHTML = `<p><b>${icon('star')} Feedback</b> — ${stars(st.rating)} (${st.feedback_count || 0})${st.want_again_pct != null ? ', ' + st.want_again_pct + '% muốn hợp tác lại' : ''}${st.helpful_total ? ' · ' + st.helpful_total + ' lượt thấy hữu ích' : ''}</p>
      ${critHtml}${distHtml}
      <form class="filters" onsubmit="return filterFeedbacks(event,${id})">
        <select name="from_role"><option value="">Mọi vai đánh giá</option>
          <option value="seller" ${f.from_role === 'seller' ? 'selected' : ''}>Nhà bán hàng đánh giá</option>
          <option value="koc" ${f.from_role === 'koc' ? 'selected' : ''}>KOC đánh giá</option></select>
        <select name="stars"><option value="">Mọi mức sao</option>
          ${[5,4,3,2,1].map(v => `<option value="${v}" ${String(f.stars) === String(v) ? 'selected' : ''}>${v} sao</option>`).join('')}</select>
        <select name="sort">
          <option value="newest" ${f.sort === 'newest' || !f.sort ? 'selected' : ''}>Mới nhất</option>
          <option value="helpful" ${f.sort === 'helpful' ? 'selected' : ''}>Hữu ích nhất</option>
          <option value="highest" ${f.sort === 'highest' ? 'selected' : ''}>Sao cao nhất</option>
          <option value="lowest" ${f.sort === 'lowest' ? 'selected' : ''}>Sao thấp nhất</option>
          <option value="oldest" ${f.sort === 'oldest' ? 'selected' : ''}>Cũ nhất</option></select>
        <button class="ghost">Lọc feedback</button></form>` +
      (d.feedbacks.map(x => `<div class="fb"><span class="badge">Đã hợp tác thật</span> <b>${esc(x.from_name)}</b> (${x.from_role === 'seller' ? 'Nhà bán hàng' : 'KOC'}) · ${esc(x.product_name)} · ${icon('star')} ${x.avg}
        <br><span class="muted">${esc(x.created_at || '')}${x.edited_at ? ' · đã sửa' : ''}</span><br>
        ${Object.entries(x.ratings).map(([k, v]) => esc(critAll[k] || k) + ': ' + v + ' sao').join(' · ')}<br>${esc(x.comment || '')}
        <br><span class="muted">Muốn hợp tác lại: ${x.want_again ? 'Có' : 'Không'}</span>
        ${x.reply ? '<div style="background:#f9fafb;border-radius:10px;padding:10px;margin-top:8px">' + icon('message-circle') + ' <b>Phản hồi của người được đánh giá:</b> ' + esc(x.reply) + '</div>' : ''}
        <br>${me && me.id !== x.from_user ? `<button class="ghost btn-sm" onclick="helpfulFeedback(${x.id},${id})">${x.my_helpful ? 'Đã thấy hữu ích' : 'Hữu ích'} (${x.helpful_count || 0})</button>` : `<span class="muted">${icon('thumbs-up')} ${x.helpful_count || 0} lượt hữu ích</span>`}
        ${me && me.id === id ? `<form class="filters" onsubmit="return replyFeedback(event,${x.id},${id})">
          <input name="reply" required placeholder="Phản hồi công khai của bạn..." value="${esc(x.reply || '')}" style="flex:1;min-width:200px">
          <button class="ghost">${x.reply ? 'Cập nhật phản hồi' : 'Phản hồi'}</button></form>` : ''}
        ${me && me.id !== x.from_user ? `<button class="ghost btn-sm" onclick="reportFeedback(${x.id})">Báo cáo sai sự thật</button>` : ''}</div>`).join('')
        || '<p class="muted">Chưa có feedback công khai phù hợp bộ lọc. Feedback chỉ hiện khi đủ hai bên gửi sau hợp tác thật.</p>');
  };
  window.filterFeedbacks = (ev, id) => { ev.preventDefault(); fbFilters[id] = Object.fromEntries(new FormData(ev.target)); showFeedbacks(id); return false; };
  window.helpfulFeedback = async (fbId, userId) => { try { await post('/api/feedbacks/' + fbId + '/helpful'); showFeedbacks(userId); } catch (e) { toast(e.message); } };
  window.replyFeedback = (ev, fbId, userId) => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target));
    post('/api/feedbacks/' + fbId + '/reply', f).then(() => { toast('Đã đăng phản hồi công khai.'); if (userId) showFeedbacks(userId); else render(); }).catch(e => toast(e.message)); return false; };
  window.editFeedback = (ev, fbId) => { ev.preventDefault(); const fd = new FormData(ev.target); const ratings = {};
    for (const k of Object.keys(criteria[me.role] || {})) ratings[k] = +fd.get(k);
    post('/api/feedbacks/' + fbId + '/edit', { ratings, comment: fd.get('comment'), want_again: !!fd.get('want_again') })
      .then(() => { toast('Đã sửa feedback kín.'); render(); }).catch(e => toast(e.message)); return false; };
  // ---------- Dang ky / Dang nhap dang modal (dot 22/12) ----------
  function socialButtonsHtml(role) {
    const refCode = new URLSearchParams(location.search).get('ref') || '';
    const qs = '?role=' + encodeURIComponent(role || '') + (refCode ? '&ref=' + encodeURIComponent(refCode) : '');
    const btn = (provider, configured, cls, ico, label) => configured
      ? `<a class="btn-social ${cls}" href="/auth/${provider}/start${qs}"><span class="social-ico ${provider === 'google' ? 'google-ico' : ''}">${ico}</span> Đăng nhập bằng ${label}</a>`
      : `<button type="button" class="btn-social ${cls} btn-social-disabled" disabled aria-disabled="true" title="Đăng nhập ${label} sắp mở"><span class="social-ico ${provider === 'google' ? 'google-ico' : ''}">${ico}</span> Đăng nhập bằng ${label} <span class="soon-badge">Sắp có</span></button>`;
    return `<div class="social-auth">
      ${btn('google', authStatus.google_configured, 'btn-google', 'G', 'Google')}
      ${btn('facebook', authStatus.facebook_configured, 'btn-facebook', 'f', 'Facebook')}
      <div class="auth-divider"><span>hoặc bằng email</span></div></div>`;
  }
  let authState = { role: '', busy: false, referralApplied: false, referralReward: 0 };
  window.closeAuth = () => {
    const root = document.getElementById('modal-root');
    if (root) root.innerHTML = '';
    document.body.classList.remove('auth-open');
    authState.busy = false;
  };
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && document.querySelector('.auth-modal')) closeAuth();
  });
  function authShell(title, sub, body) {
    return `<div class="modal-back auth-back" onclick="if(event.target===this)closeAuth()"><div class="modal auth-modal" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <button type="button" class="auth-close" aria-label="Đóng" onclick="closeAuth()">${icon('x')}</button>
      <div class="auth-logo">Book<span>Aff</span></div>
      <h3>${esc(title)}</h3>${sub ? `<p class="muted auth-sub">${sub}</p>` : ''}${body}</div></div>`;
  }
  function pwField(name, label, autocomplete, placeholder) {
    return `<label>${label}<span class="pw-wrap"><input name="${name}" type="password" autocomplete="${autocomplete}" placeholder="${placeholder || ''}"><button type="button" class="pw-eye" aria-label="Hiện hoặc ẩn mật khẩu" onclick="togglePw(this)">${icon('eye')}</button></span><span class="field-error" data-err="${name}"></span></label>`;
  }
  window.togglePw = btn => {
    const inp = btn.parentElement.querySelector('input');
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    btn.innerHTML = icon(show ? 'eye-off' : 'eye');
    btn.setAttribute('aria-label', show ? 'Ẩn mật khẩu' : 'Hiện mật khẩu');
    inp.focus();
  };
  function setFieldErr(form, field, msg) {
    if (!form || !field) return false;
    const slot = form.querySelector('[data-err="' + field + '"]');
    const inp = form.querySelector('[name="' + field + '"]');
    if (slot) { slot.textContent = msg; slot.classList.add('show'); }
    if (inp && inp.type !== 'hidden') { inp.classList.add('invalid'); inp.focus(); }
    return !!slot;
  }
  function clearFieldErrs(form) {
    form.querySelectorAll('.field-error').forEach(el => { el.textContent = ''; el.classList.remove('show'); });
    form.querySelectorAll('.invalid').forEach(el => el.classList.remove('invalid'));
    const g = form.querySelector('.auth-general-error');
    if (g) { g.textContent = ''; g.classList.remove('show'); }
  }
  function authServerError(form, e) {
    if (e && e.field && setFieldErr(form, e.field, e.message)) return;
    const g = form.querySelector('.auth-general-error');
    if (g) { g.textContent = (e && e.message) || 'Có lỗi xảy ra, hãy thử lại.'; g.classList.add('show'); }
    else toast((e && e.message) || 'Có lỗi xảy ra');
  }
  const EMAIL_RE_CLIENT = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  window.selectAuthRole = r => {
    authState.role = r;
    document.querySelectorAll('.role-card').forEach(c => {
      const on = c.dataset.role === r;
      c.classList.toggle('selected', on);
      c.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    const hidden = document.querySelector('#auth-form [name="role"]');
    if (hidden) hidden.value = r;
    const slot = document.querySelector('#auth-form [data-err="role"]');
    if (slot) { slot.textContent = ''; slot.classList.remove('show'); }
  };
  window.toggleRefBox = () => {
    const box = document.getElementById('auth-ref-box');
    const btn = document.getElementById('auth-ref-toggle');
    if (box) box.hidden = !box.hidden;
    if (btn) btn.hidden = true;
    const inp = document.querySelector('#auth-form [name="ref"]');
    if (inp && box && !box.hidden) inp.focus();
  };
  window.showAuth = (mode, role) => {
    const root = document.getElementById('modal-root');
    if (!root) return;
    if (mode === 'register') authState.role = (role === 'koc' || role === 'seller') ? role : '';
    const refCode = new URLSearchParams(location.search).get('ref') || '';
    let body = '';
    if (mode === 'login') {
      body = `${socialButtonsHtml(role)}
        <form class="auth-form" id="auth-form" novalidate onsubmit="return doLogin(event)">
          <label>Email<input name="email" type="email" autocomplete="email" inputmode="email" placeholder="ten@gmail.com"><span class="field-error" data-err="email"></span></label>
          ${pwField('password', 'Mật khẩu', 'current-password', 'Mật khẩu của bạn')}
          <div class="auth-row"><button type="button" class="auth-link" onclick="showAuth('forgot')">Quên mật khẩu?</button></div>
          <p class="auth-general-error" role="alert"></p>
          <button class="btn-xl btn-block" id="auth-submit">${icon('log-in')} Đăng nhập</button>
          <p class="auth-switch">Chưa có tài khoản? <button type="button" class="auth-link" onclick="showAuth('register')">Đăng ký</button></p>
        </form>`;
      root.innerHTML = authShell('Đăng nhập', 'Chào mừng bạn quay lại BookAff.', body);
    } else if (mode === 'forgot') {
      body = `<form class="auth-form" id="auth-form" novalidate onsubmit="return doForgot(event)">
          <label>Email đã đăng ký<input name="email" type="email" autocomplete="email" inputmode="email" placeholder="ten@gmail.com"><span class="field-error" data-err="email"></span></label>
          <p class="auth-general-error" role="alert"></p>
          <p class="auth-success" id="forgot-done" hidden></p>
          <button class="btn-xl btn-block" id="auth-submit">${icon('mail')} Gửi link đặt lại mật khẩu</button>
          <p class="auth-switch"><button type="button" class="auth-link" onclick="showAuth('login')">Quay lại đăng nhập</button></p>
        </form>`;
      root.innerHTML = authShell('Quên mật khẩu', 'Nhập email đã đăng ký, BookAff sẽ gửi link đặt lại mật khẩu (dùng một lần, hết hạn sau 45 phút).', body);
    } else {
      const roleCard = (r, ico, title, desc) => `<button type="button" class="role-card ${authState.role === r ? 'selected' : ''}" data-role="${r}" aria-pressed="${authState.role === r}" onclick="selectAuthRole('${r}')">${icon(ico)}<b>${title}</b><small>${desc}</small></button>`;
      body = `${socialButtonsHtml(authState.role)}
        <form class="auth-form" id="auth-form" novalidate onsubmit="return doRegister(event)">
          <input type="hidden" name="role" value="${esc(authState.role)}">
          <div class="role-cards" role="group" aria-label="Chọn vai trò">
            ${roleCard('koc', 'clapperboard', 'Tôi là KOC', 'Nhận mẫu, review & live bán hàng')}
            ${roleCard('seller', 'shopping-bag', 'Tôi là Nhà bán hàng', 'Đăng sản phẩm, tuyển KOC')}
          </div>
          <span class="field-error" data-err="role"></span>
          <label>Tên hiển thị<input name="name" autocomplete="name" placeholder="Tên của bạn hoặc tên shop"><span class="field-error" data-err="name"></span></label>
          <label>Email<input name="email" type="email" autocomplete="email" inputmode="email" placeholder="ten@gmail.com"><span class="field-error" data-err="email"></span></label>
          ${pwField('password', 'Mật khẩu', 'new-password', 'Ít nhất 8 ký tự')}
          ${refCode ? '' : '<button type="button" class="auth-link auth-ref-btn" id="auth-ref-toggle" onclick="toggleRefBox()">Có mã giới thiệu?</button>'}
          <div id="auth-ref-box" ${refCode ? '' : 'hidden'}>
            <label>Mã giới thiệu (cả hai nhận thêm 5 credit)<input name="ref" value="${esc(refCode)}" placeholder="Ví dụ BA1A2B3"><span class="field-error" data-err="ref"></span></label>
          </div>
          <p class="auth-terms">Đăng ký nghĩa là bạn đồng ý với <a href="/dieu-khoan" target="_blank" rel="noopener">Điều khoản sử dụng</a> và <a href="/bao-mat" target="_blank" rel="noopener">Chính sách bảo mật</a> của BookAff.</p>
          <p class="auth-general-error" role="alert"></p>
          <button class="btn-xl btn-block" id="auth-submit">${icon('rocket')} Đăng ký ngay — tặng 10 credit</button>
          <p class="auth-switch">Đã có tài khoản? <button type="button" class="auth-link" onclick="showAuth('login')">Đăng nhập</button></p>
        </form>`;
      root.innerHTML = authShell('Đăng ký BookAff', 'Miễn phí. Chọn vai trò rồi tạo tài khoản trong 1 phút.', body);
    }
    document.body.classList.add('auth-open');
    setTimeout(() => {
      enhanceInputs();
      const first = root.querySelector('#auth-form input:not([type="hidden"])');
      if (first && window.innerWidth > 640) first.focus();
    }, 0);
  };
  function setAuthBusy(form, busy, label) {
    authState.busy = busy;
    const btn = form.querySelector('#auth-submit');
    if (btn) { btn.disabled = busy; if (label) btn.innerHTML = label; }
  }
  window.doLogin = async ev => {
    ev.preventDefault();
    if (authState.busy) return false;
    const form = ev.target;
    clearFieldErrs(form);
    const f = Object.fromEntries(new FormData(form));
    if (!EMAIL_RE_CLIENT.test(String(f.email || '').trim())) { setFieldErr(form, 'email', 'Email chưa đúng định dạng, ví dụ ten@gmail.com.'); return false; }
    if (!f.password) { setFieldErr(form, 'password', 'Hãy nhập mật khẩu.'); return false; }
    setAuthBusy(form, true, 'Đang đăng nhập...');
    try {
      const r = await post('/api/login', { email: String(f.email).trim(), password: f.password });
      me = r.user;
      rolePref = me.role;
      try { localStorage.setItem('bookaff_role_pref', me.role); } catch (e) {}
      closeAuth();
      tab = 'dashboard';
      await render();
      toast('Đăng nhập thành công. Chào ' + me.name + '!');
    } catch (e) {
      setAuthBusy(form, false, icon('log-in') + ' Đăng nhập');
      authServerError(form, e);
    }
    return false;
  };
  window.doForgot = async ev => {
    ev.preventDefault();
    if (authState.busy) return false;
    const form = ev.target;
    clearFieldErrs(form);
    const f = Object.fromEntries(new FormData(form));
    if (!EMAIL_RE_CLIENT.test(String(f.email || '').trim())) { setFieldErr(form, 'email', 'Email chưa đúng định dạng, ví dụ ten@gmail.com.'); return false; }
    setAuthBusy(form, true, 'Đang gửi...');
    try {
      const r = await post('/api/forgot-password', { email: String(f.email).trim() });
      const done = document.getElementById('forgot-done');
      if (done) { done.textContent = r.message || 'Nếu email tồn tại, link đặt lại đã được gửi.'; done.hidden = false; }
      setAuthBusy(form, false, icon('mail') + ' Gửi lại link');
    } catch (e) {
      setAuthBusy(form, false, icon('mail') + ' Gửi link đặt lại mật khẩu');
      authServerError(form, e);
    }
    return false;
  };
  window.doRegister = async ev => {
    ev.preventDefault();
    if (authState.busy) return false;
    const form = ev.target;
    clearFieldErrs(form);
    const f = Object.fromEntries(new FormData(form));
    f.role = authState.role || f.role || '';
    f.name = String(f.name || '').trim();
    f.email = String(f.email || '').trim();
    f.ref = String(f.ref || '').trim();
    if (!f.role) { setFieldErr(form, 'role', 'Hãy chọn bạn là KOC hay Nhà bán hàng trước đã.'); document.querySelector('.role-cards')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); return false; }
    if (!f.name) { setFieldErr(form, 'name', 'Hãy nhập tên hiển thị của bạn.'); return false; }
    if (!EMAIL_RE_CLIENT.test(f.email)) { setFieldErr(form, 'email', 'Email chưa đúng định dạng, ví dụ ten@gmail.com.'); return false; }
    if (!f.password || f.password.length < 8) { setFieldErr(form, 'password', 'Mật khẩu cần ít nhất 8 ký tự.'); return false; }
    setAuthBusy(form, true, 'Đang tạo tài khoản...');
    try {
      const r = await post('/api/register', f);
      me = r.user;
      authState.referralApplied = !!r.referral_applied;
      authState.referralReward = r.referral_reward || 0;
      rolePref = me.role;
      try { localStorage.setItem('bookaff_role_pref', me.role); } catch (e) {}
      authState.busy = false;
      showProfileStep();
    } catch (e) {
      setAuthBusy(form, false, icon('rocket') + ' Đăng ký ngay — tặng 10 credit');
      if (e && e.field === 'ref') { const box = document.getElementById('auth-ref-box'); if (box) box.hidden = false; }
      authServerError(form, e);
    }
    return false;
  };
  // Buoc 2 sau dang ky: hoan thien ho so theo vai tro
  const AUTH_CATEGORIES = ['Mỹ phẩm & Làm đẹp', 'Thời trang', 'Gia dụng', 'Mẹ và bé', 'Thực phẩm', 'Công nghệ', 'Thể thao', 'Phụ kiện', 'Sức khỏe', 'Giải trí & Idol live', 'Khác'];
  function nicheSelect(label) {
    return `<label>${label}<select name="niche" data-progress><option value="">Chọn ngành</option>${AUTH_CATEGORIES.map(c => `<option>${esc(c)}</option>`).join('')}</select></label>`;
  }
  window.formatThousands = el => {
    const digits = String(el.value || '').replace(/\D/g, '').slice(0, 15);
    el.value = digits ? Number(digits).toLocaleString('vi-VN') : '';
  };
  const parseNumInput = v => { const n = Number(String(v ?? '').replace(/\D/g, '')); return Number.isFinite(n) ? n : 0; };
  window.updateProfileProgress = () => {
    const form = document.getElementById('profile-step-form');
    if (!form) return;
    const fields = [...form.querySelectorAll('[data-progress]')];
    const done = fields.filter(el => String(el.value || '').trim()).length;
    const pct = fields.length ? Math.round(done / fields.length * 100) : 0;
    const fill = document.getElementById('profile-progress-fill');
    const text = document.getElementById('profile-progress-text');
    if (fill) fill.style.width = pct + '%';
    if (text) text.textContent = 'Hoàn thiện hồ sơ: ' + pct + '% (' + done + '/' + fields.length + ')';
  };
  window.showProfileStep = () => {
    const root = document.getElementById('modal-root');
    if (!root || !me) return;
    const isKoc = me.role === 'koc';
    const fields = isKoc
      ? `<label>TikTok @kênh<input name="tiktok" data-progress placeholder="@tenkenh"><span class="field-error" data-err="tiktok"></span></label>
         <div class="auth-grid2">
           <label>Follower (tự khai)<input name="followers" data-progress type="number" min="0" inputmode="numeric" placeholder="Ví dụ: 50000"></label>
           <label>View trung bình (tự khai)<input name="avg_views" data-progress type="number" min="0" inputmode="numeric" placeholder="Ví dụ: 20000"></label>
         </div>
         <label>GMV 30 ngày (đ, tự khai)<input name="gmv" data-progress type="text" inputmode="numeric" placeholder="Ví dụ: 72.000.000" oninput="formatThousands(this)"></label>
         ${nicheSelect('Ngách / ngành chính')}
         <label>Khu vực<input name="area" data-progress placeholder="Hà Nội, TP.HCM, online toàn quốc..."></label>
         <label>Zalo<input name="zalo" data-progress type="tel" inputmode="tel" placeholder="Số Zalo của bạn"></label>
         <label class="check-row"><input type="checkbox" name="accepts_live"> ${icon('radio')} Tôi có nhận livestream (nhận job live)</label>`
      : `<label>Tên shop<input name="name" data-progress value="${esc(me.name)}" placeholder="Tên shop của bạn"><span class="field-error" data-err="name"></span></label>
         <label>Link shop TikTok / Shopee<input name="shop_url" data-progress type="url" inputmode="url" placeholder="https://www.tiktok.com/@tenshop"><span class="field-error" data-err="shop_url"></span></label>
         ${nicheSelect('Ngành hàng')}
         <label>Khu vực kho<input name="area" data-progress placeholder="Hà Nội, TP.HCM, Bình Dương..."></label>
         <label>Zalo<input name="zalo" data-progress type="tel" inputmode="tel" placeholder="Số Zalo của shop"></label>
         <label>Giới thiệu shop<textarea name="bio" data-progress rows="3" placeholder="Sản phẩm chủ lực, chính sách gửi mẫu, hoa hồng..."></textarea></label>`;
    const body = `<div class="progress-track"><div id="profile-progress-fill"></div></div>
      <p class="muted" id="profile-progress-text">Hoàn thiện hồ sơ: 0%</p>
      <form class="auth-form" id="profile-step-form" novalidate oninput="updateProfileProgress()" onsubmit="return doProfileStep(event)">
        ${fields}
        <p class="muted">${isKoc ? 'Số liệu follower/view/GMV là số liệu tự khai, sẽ gắn nhãn “Số liệu tự khai” trên hồ sơ. ' : ''}Zalo mặc định ẩn, chỉ hiện khi đối tác mở liên hệ hoặc chốt hợp tác. Đổi được trong Hồ sơ của tôi.</p>
        <p class="auth-general-error" role="alert"></p>
        <button class="btn-xl btn-block" id="auth-submit">${icon('save')} Lưu hồ sơ</button>
        <button type="button" class="ghost btn-block" onclick="finishAuth(false)">Để sau</button>
      </form>`;
    root.innerHTML = authShell('Hoàn thiện hồ sơ', isKoc
      ? 'Hồ sơ đầy đủ giúp nhà bán hàng tin tưởng và mời bạn review/live nhiều hơn. Bỏ qua cũng được.'
      : 'Hồ sơ shop đầy đủ giúp KOC yên tâm đăng ký review sản phẩm của bạn. Bỏ qua cũng được.', body);
    document.body.classList.add('auth-open');
    setTimeout(() => { enhanceInputs(); updateProfileProgress(); }, 0);
  };
  window.doProfileStep = async ev => {
    ev.preventDefault();
    if (authState.busy) return false;
    const form = ev.target;
    clearFieldErrs(form);
    const f = Object.fromEntries(new FormData(form));
    const payload = { ...me };
    for (const k of ['name', 'tiktok', 'niche', 'area', 'zalo', 'bio', 'shop_url']) if (f[k] !== undefined) payload[k] = String(f[k]).trim();
    for (const k of ['followers', 'avg_views', 'gmv']) if (f[k] !== undefined) payload[k] = parseNumInput(f[k]);
    payload.accepts_live = !!f.accepts_live;
    if (payload.shop_url && !/^https?:\/\//i.test(payload.shop_url)) { setFieldErr(form, 'shop_url', 'Link shop cần bắt đầu bằng https:// (link TikTok Shop hoặc Shopee của bạn).'); return false; }
    setAuthBusy(form, true, 'Đang lưu hồ sơ...');
    try {
      const r = await api('/api/profile', { method: 'PUT', body: JSON.stringify(payload) });
      me = r.user;
      authState.busy = false;
      finishAuth(true);
    } catch (e) {
      setAuthBusy(form, false, icon('save') + ' Lưu hồ sơ');
      authServerError(form, e);
    }
    return false;
  };
  window.finishAuth = async saved => {
    closeAuth();
    if (authState.referralApplied) toast('Đăng ký qua link giới thiệu thành công: bạn được thưởng thêm ' + authState.referralReward + ' credit!');
    authState.referralApplied = false;
    if (!me) { render(); return; }
    if (me.role === 'seller') {
      tab = 'products';
      await render();
      showProductForm();
      const el = document.getElementById('product-form');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      toast(saved ? 'Đã lưu hồ sơ shop! Đăng sản phẩm đầu tiên ngay tại đây — hiện ngay, không chờ admin duyệt.' : 'Đăng ký xong! Đăng sản phẩm đầu tiên ngay tại đây — hiện ngay ở mục Sản phẩm, không chờ admin duyệt.');
    } else {
      tab = 'products';
      await render();
      toast(saved ? 'Đã lưu hồ sơ KOC! Tìm sản phẩm hoa hồng cao và đăng ký review ngay.' : 'Đăng ký xong! Tìm sản phẩm hoa hồng cao và đăng ký review ngay, hoàn thiện hồ sơ sau cũng được.');
    }
  };
  window.showProfile = async () => {
    const prefs = me.notify_prefs || {};
    const prefLabels = { messages: 'Tin nhắn', invites: 'Lời mời / duyệt ứng tuyển', feedback: 'Feedback', alerts: 'Cảnh báo việc/KOC phù hợp', live: 'Nhắc lịch live', referral: 'Giới thiệu bạn bè', unlock: 'Mở liên hệ', system: 'Hệ thống (claim, hoàn credit, báo cáo)' };
    $('#main').innerHTML = `<h2>${icon('user')} Hồ sơ của tôi</h2>
      <div id="profile-completeness" class="card">Đang tải mức hoàn thiện hồ sơ...</div>
      <form class="form" style="max-width:none" onsubmit="return doProfile(event)">
      <h3>1️⃣ Thông tin cơ bản</h3>
      <label>Tên hiển thị <input name="name" required value="${esc(me.name)}"></label>
      <label>Ngành chính <input name="niche" value="${esc(me.niche || '')}" placeholder="Mỹ phẩm, thời trang nam..."></label>
      <label>Ngành phụ <input name="niche_secondary" value="${esc(me.niche_secondary || '')}" placeholder="Gia dụng, mẹ bé... (cách nhau bằng dấu phẩy)"></label>
      <label>Khu vực <input name="area" value="${esc(me.area || '')}" placeholder="Hà Nội, TP.HCM, online toàn quốc..."></label>
      ${me.role === 'seller' ? `<label>Link shop TikTok / Shopee <input name="shop_url" type="url" value="${esc(me.shop_url || '')}" placeholder="https://www.tiktok.com/@tenshop"></label>` : ''}
      <label>Giới thiệu <textarea name="bio" rows="3" placeholder="Thế mạnh, kinh nghiệm, phong cách review/live...">${esc(me.bio || '')}</textarea></label>
      <h3>2️⃣ Kênh TikTok & số liệu tự khai</h3>
      <label>TikTok (handle hoặc link kênh) <input name="tiktok" value="${esc(me.tiktok || '')}" placeholder="@tenkenh hoặc https://www.tiktok.com/@tenkenh"></label>
      <label>Follower (tự khai) <input name="followers" type="number" min="0" value="${me.followers || ''}" placeholder="Ví dụ: 50000"></label>
      <label>View trung bình (tự khai) <input name="avg_views" type="number" min="0" value="${me.avg_views || ''}" placeholder="Ví dụ: 20000"></label>
      <label>GMV 30 ngày — đ (tự khai) <input name="gmv" type="text" inputmode="numeric" value="${me.gmv ? Number(me.gmv).toLocaleString('vi-VN') : ''}" placeholder="Ví dụ: 72.000.000" oninput="formatThousands(this)"></label>
      <p class="muted">Số liệu bạn tự cập nhật sẽ gắn nhãn “Số liệu tự khai” trên hồ sơ. Hiệu quả đã xác nhận chỉ tính từ báo cáo được nhà bán hàng xác nhận.</p>
      ${me.role === 'koc' ? `<label><input type="checkbox" name="accepts_live" ${me.accepts_live ? 'checked' : ''}> ${icon('radio')} Tôi có nhận livestream (nhận job live)</label>
      <p class="muted">Lịch trống nhận live: đánh dấu trong <button type="button" class="ghost btn-sm" onclick="setTab('dashboard')">Khu vực của tôi</button></p>` : ''}
      <h3>3️⃣ Liên hệ & hiển thị</h3>
      <label>Zalo <input name="zalo" value="${esc(me.zalo || '')}" placeholder="Số Zalo của bạn"></label>
      <label>Ai xem được Zalo <select name="contact_visibility">
        <option value="hidden" ${me.contact_visibility !== 'public' && me.contact_visibility !== 'unlocked' ? 'selected' : ''}>Ẩn — chỉ hiện khi đối tác mở liên hệ / chốt hợp tác</option>
        <option value="unlocked" ${me.contact_visibility === 'unlocked' ? 'selected' : ''}>Hiện cho người đã mở liên hệ / đã hợp tác</option>
        <option value="public" ${me.contact_visibility === 'public' ? 'selected' : ''}>Công khai cho mọi người xem hồ sơ</option></select></label>
      ${me.role === 'seller' ? `<h3>4️⃣ Chính sách hợp tác mặc định của shop</h3>
      <label>% hoa hồng mặc định <input name="default_commission" type="number" min="0" max="100" step="0.1" value="${me.default_commission || ''}" placeholder="Ví dụ: 15"></label>
      <label>% ads mặc định <input name="default_ads" type="number" min="0" max="100" step="0.1" value="${me.default_ads || ''}" placeholder="Ví dụ: 5"></label>
      <label>Chính sách hợp tác <textarea name="policy_note" rows="3" placeholder="Gửi mẫu miễn phí, thanh toán hoa hồng qua TikTok Shop, hỗ trợ Spark Ads...">${esc(me.policy_note || '')}</textarea></label>` : ''}
      <button class="btn-xl">${icon('save')} Lưu hồ sơ</button></form>
      <div class="form" style="max-width:none"><h3>${icon('image')} Ảnh đại diện & ảnh bìa</h3>
      ${me.avatar_url ? `<p><img src="${esc(me.avatar_url)}" alt="" style="width:96px;height:96px;object-fit:cover;border-radius:50%"></p>` : ''}
      <label>Ảnh đại diện${me.role === 'seller' ? ' / logo shop' : ''} (JPG/PNG/WebP, tối đa 5MB, hiển thị cắt tròn)
      <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" onchange="uploadAvatar(this)"></label>
      ${me.cover_url ? `<p><img src="${esc(me.cover_url)}" alt="" style="width:100%;max-height:180px;object-fit:cover;border-radius:12px"></p>` : ''}
      <label>Ảnh bìa trang hồ sơ chia sẻ (JPG/PNG/WebP, tối đa 5MB)
      <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" onchange="uploadCover(this)"></label>
      <p>Trang hồ sơ công khai: <a href="/u/${me.id}" target="_blank">/u/${me.id}</a>
      <button class="ghost" onclick="copyShare('/u/${me.id}')">${icon('share-2')} Copy link chia sẻ</button>
      <a href="/u/${me.id}" target="_blank"><button class="ghost" type="button">${icon('printer')} Mở trang in / QR hồ sơ</button></a></p></div>
      <div class="card"><h3>${icon('eye')} Xem trước như người ngoài thấy</h3>
      <p class="muted">Đây là thẻ hồ sơ người khác nhìn thấy (không có email, Zalo chỉ hiện nếu bạn để công khai).</p>
      <div id="profile-preview">Đang tải...</div></div>
      ${me.role === 'koc' ? `<h3>${icon('clapperboard')} Thư viện nội dung của tôi</h3><div id="my-contents">Đang tải...</div>
      <form class="form" onsubmit="return doContent(event)">
        <label>Link video TikTok <input name="video_url" required placeholder="https://www.tiktok.com/@.../video/..."></label>
        <label>Tiêu đề <input name="title"></label>
        <label>Sản phẩm/thương hiệu <input name="product_name"></label>
        <label>Quyền dùng nội dung <input name="rights_note" placeholder="Shop được chạy Spark Ads 30 ngày..."></label>
        <button>Thêm video vào thư viện</button></form>` : ''}
      ${me.role === 'koc' ? `<h3>${icon('banknote')} Gói dịch vụ của tôi</h3><div id="my-packages">Đang tải...</div>
      <form class="form" onsubmit="return doPackage(event)">
        <label>Tên gói <input name="title" required placeholder="1 video review gắn giỏ hàng"></label>
        <label>Loại <select name="kind"><option value="video">${icon('clapperboard')} Video review</option><option value="live">${icon('radio')} Ca livestream</option><option value="combo">${icon('package')} Combo</option><option value="khac">${icon('sparkles')} Khác</option></select></label>
        <label>Giá (đ) <input name="price" type="number" value="300000"></label>
        <label>Thời gian giao (ngày) <input name="delivery_days" type="number" value="3"></label>
        <label>Mô tả gói <input name="description" placeholder="Video 45s, gắn giỏ, sửa 1 lần..."></label>
        <button>Thêm gói dịch vụ</button></form>` : ''}
      <div class="card"><h3>${icon('clock')} Lịch sử cập nhật hồ sơ</h3><div id="profile-history">Đang tải...</div></div>
      <form class="form" onsubmit="return doNotifyPrefs(event)"><h3>${icon('bell')} Cài đặt thông báo</h3>
      ${Object.entries(prefLabels).map(([k, label]) => `<label><input type="checkbox" name="${k}" ${prefs[k] !== false ? 'checked' : ''}> ${label}</label>`).join('')}
      <button>Lưu cài đặt thông báo</button></form>
      <div class="form" style="max-width:none"><h3>${icon('share-2')} Đăng nhập bằng Google / Facebook</h3>
      <p>${(authStatus.linked_providers || []).includes('google') ? 'Đã liên kết Google' : 'Chưa liên kết Google'} ·
         ${(authStatus.linked_providers || []).includes('facebook') ? 'Đã liên kết Facebook' : 'Chưa liên kết Facebook'}</p>
      <p class="muted">Liên kết xong, lần sau bấm Đăng nhập bằng Google/Facebook là vào đúng tài khoản này.</p>
      <a class="btn-social btn-google" href="/auth/google/start"><span class="social-ico google-ico">G</span> ${(authStatus.linked_providers || []).includes('google') ? 'Đã liên kết Google' : 'Liên kết Google'}</a>
      <a class="btn-social btn-facebook" href="/auth/facebook/start"><span class="social-ico">f</span> ${(authStatus.linked_providers || []).includes('facebook') ? 'Đã liên kết Facebook' : 'Liên kết Facebook'}</a></div>
      <form class="form" onsubmit="return doChangePassword(event)"><h3>${icon('lock')} Đổi mật khẩu</h3>
      ${(authStatus.linked_providers || []).length ? '<p class="muted">Tài khoản đăng nhập bằng Google/Facebook: để trống mật khẩu hiện tại nếu bạn chưa từng đặt mật khẩu.</p>' : ''}
      <label>Mật khẩu hiện tại <input name="current_password" type="password" autocomplete="current-password"></label>
      <label>Mật khẩu mới <input name="new_password" type="password" required minlength="8" autocomplete="new-password" placeholder="Ít nhất 8 ký tự"></label>
      <button>Đổi mật khẩu</button></form>
      <form class="form" onsubmit="return doDeleteAccount(event)"><h3>${icon('triangle-alert')} Xóa tài khoản</h3>
      <p class="muted">Tài khoản sẽ bị ẩn khỏi BookAff, sản phẩm/job live đóng, không đăng nhập lại được. Feedback hợp tác thật cũ giữ ẩn danh. Gõ <b>XOA</b> và nhập mật khẩu để xác nhận.</p>
      <label>Gõ XOA để xác nhận <input name="confirm" required placeholder="XOA"></label>
      <label>Mật khẩu <input name="password" type="password" autocomplete="current-password"></label>
      <button class="ghost">Xóa tài khoản của tôi</button></form>`;
    if (me.role === 'koc') { loadMyPackages(); loadMyContents(); }
    try {
      const d = await api('/api/profile/preview');
      const ob = d.onboarding;
      const comp = document.getElementById('profile-completeness');
      if (comp && ob) comp.innerHTML = `<h3>${icon('rocket')} Hoàn thiện hồ sơ: ${ob.percent}% (${ob.done}/${ob.total})</h3>
        <div style="background:#eef0f3;border-radius:999px;height:14px;overflow:hidden"><div style="background:#fe2c55;height:100%;width:${ob.percent}%"></div></div>
        ${ob.next_step ? '<p>' + icon('arrow-right') + ' Bước tiếp theo: <b>' + esc(ob.next_step.label) + '</b> — ' + esc(ob.next_step.hint) + '</p>' : '<p>' + icon('sparkles') + ' Hồ sơ đã hoàn thiện 100%!</p>'}
        <p>${ob.items.map(i => `<span class="badge" style="${i.done ? 'background:#dcfce7;color:#15803d' : 'background:#f3f4f6;color:#6b7280'}">${i.done ? '' : '○'} ${esc(i.label)}</span>`).join(' ')}</p>`;
      const pv = document.getElementById('profile-preview');
      if (pv && d.preview) pv.innerHTML = '<div class="grid">' + userCard(d.preview) + '</div>';
      const hist = document.getElementById('profile-history');
      if (hist) hist.innerHTML = (d.history || []).map(h => `<p>${icon('clock')} <span class="muted">${esc(h.created_at)}</span> — Đã cập nhật: <b>${esc(h.changes)}</b></p>`).join('') || '<p class="muted">Chưa có lịch sử cập nhật.</p>';
    } catch (e) {}
  };
  window.doNotifyPrefs = ev => { ev.preventDefault(); const fd = new FormData(ev.target); const prefs = {};
    for (const k of ['messages','invites','feedback','alerts','live','referral','unlock','system']) prefs[k] = !!fd.get(k);
    post('/api/account/notification-prefs', { prefs }).then(r => { me.notify_prefs = r.notify_prefs; toast('Đã lưu cài đặt thông báo.'); }).catch(e => toast(e.message)); return false; };
  window.doChangePassword = ev => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target));
    post('/api/account/password', f).then(r => { toast(r.note); showProfile(); }).catch(e => toast(e.message)); return false; };
  window.doDeleteAccount = ev => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target));
    if (!confirm('Bạn chắc chắn muốn xóa tài khoản? Hành động này không hoàn tác được.')) return false;
    post('/api/account/delete', f).then(r => { toast(r.note); me = null; tab = 'products'; render(); }).catch(e => toast(e.message)); return false; };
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
    post('/api/contents', f).then(() => { toast('Đã thêm video vào thư viện!'); showProfile(); }).catch(e => toast(e.message)); return false; };
  window.deleteContent = async id => { await post('/api/contents/' + id + '/delete'); showProfile(); };
  window.doPackage = ev => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target));
    post('/api/packages', f).then(() => { toast('Đã thêm gói dịch vụ!'); showProfile(); }).catch(e => toast(e.message)); return false; };
  window.deletePackage = async id => { await post('/api/packages/' + id + '/delete'); showProfile(); };
  window.uploadCover = async input => { const file = input.files[0]; if (!file) return;
    const up = await fetch('/api/upload?kind=cover', { method: 'POST', headers: { 'content-type': file.type }, body: file });
    const d = await up.json().catch(() => ({}));
    toast(up.ok ? 'Đã cập nhật ảnh bìa! Xem tại trang hồ sơ chia sẻ của bạn.' : 'Upload lỗi: ' + (d.error || up.status)); if (up.ok) { me.cover_url = d.url; showProfile(); } };
  window.uploadAvatar = async input => { const file = input.files[0]; if (!file) return;
    const up = await fetch('/api/upload?kind=avatar', { method: 'POST', headers: { 'content-type': file.type }, body: file });
    const d = await up.json().catch(() => ({}));
    toast(up.ok ? 'Đã cập nhật ảnh đại diện!' : 'Upload lỗi: ' + (d.error || up.status)); if (up.ok) { me.avatar_url = d.url; showProfile(); } };
  window.doProfile = ev => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target)); f.accepts_live = !!f.accepts_live;
    api('/api/profile', { method: 'PUT', body: JSON.stringify(f) }).then(r => { me = r.user; toast('Đã lưu hồ sơ' + (r.changes && r.changes.length ? ': ' + r.changes.join(', ') : '') + '.'); showProfile(); }).catch(e => toast(e.message)); return false; };
  window.showProductForm = (existing, containerId) => {
    const p = existing || {};
    const target = document.getElementById(containerId || 'product-form');
    if (!target) return;
    const val = (k, d) => esc(p[k] ?? d ?? '');
    target.innerHTML = `<form class="form" style="max-width:none" onsubmit="return doProduct(event, ${p.id || 0})" oninput="previewProduct(this)">
      <h3>${p.id ? 'Sửa sản phẩm' : 'Đăng sản phẩm tuyển KOC'}</h3>
      <p class="muted">Chỉ cần điền phần chính là đăng được. Sản phẩm <b>hiện ngay ở mục Sản phẩm, không chờ admin duyệt</b>. Bạn tự sửa, đóng/mở lại, nhân bản bất cứ lúc nào trong Khu vực của tôi.</p>
      <label>Tên sản phẩm * <input name="name" required value="${val('name')}" placeholder="Áo hoodie nỉ bông dày dặn..."></label>
      <label>Ảnh sản phẩm (JPG/PNG/WebP, tối đa 5MB) <input name="image" type="file" accept="image/jpeg,image/png,image/webp,image/gif" onchange="previewProduct(this.form)"></label>
      ${p.image_key ? `<p><img src="/img/${esc(p.image_key)}" alt="" style="width:100%;max-height:180px;object-fit:cover;border-radius:12px"><br><span class="muted">Ảnh hiện tại — chọn ảnh mới nếu muốn thay.</span></p>` : ''}
      <label>Ngành hàng <input name="category" value="${val('category')}" placeholder="Thời trang nam, mỹ phẩm..."></label>
      <label>Giá bán (đ, để trống nếu chưa rõ) <input name="price" type="number" min="0" value="${val('price')}" placeholder="Ví dụ: 199000"></label>
      <label>% hoa hồng cho KOC * <input name="commission" type="number" min="0" max="100" step="0.1" required value="${val('commission', me.default_commission || '')}" placeholder="Ví dụ: 15"></label>
      <label>% ads hỗ trợ KOC (để trống nếu chưa nêu) <input name="ads_percent" type="number" min="0" max="100" step="0.1" value="${val('ads_percent', me.default_ads || '')}" placeholder="Ví dụ: 5"></label>
      <div class="card" style="background:#f9fafb"><b>${icon('eye')} Xem trước thẻ sản phẩm</b><div id="product-preview"></div></div>
      <details class="advanced-box" ${p.id ? 'open' : ''}><summary>${icon('settings')} Phần nâng cao (mùa, mẫu miễn phí, Spark Ads, yêu cầu...) — bấm để mở</summary>
      <label>Mùa bán <select name="season">${Object.entries(seasons).map(([k, v]) => `<option value="${k}" ${p.season === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <label><input type="checkbox" name="free_sample" ${p.free_sample ? 'checked' : ''}> ${icon('gift')} Gửi mẫu miễn phí cho KOC</label>
      <label><input type="checkbox" name="spark" ${p.spark ? 'checked' : ''}> ${icon('sparkles')} Hỗ trợ Spark Ads</label>
      <label>Số KOC cần (để trống nếu chưa rõ) <input name="koc_needed" type="number" min="1" value="${val('koc_needed')}" placeholder="Ví dụ: 20"></label>
      <label>Follower tối thiểu của KOC (để trống nếu không yêu cầu) <input name="min_followers" type="number" min="0" value="${val('min_followers')}" placeholder="Ví dụ: 1000"></label>
      <label>Lượt đã bán (để trống nếu chưa rõ) <input name="sold" type="number" min="0" value="${val('sold')}" placeholder="Ví dụ: 500"></label>
      <label>Link TikTok Shop <input name="tiktok_link" value="${val('tiktok_link')}" placeholder="https://..."></label>
      <label>Hạn đăng ký <input name="deadline" type="date" value="${val('deadline')}"></label>
      <label>Yêu cầu <input name="requirements" value="${val('requirements')}" placeholder="Video 30-45s, gắn giỏ hàng..."></label>
      <label>Thông điệp chính (key message) <input name="key_message" value="${val('key_message')}" placeholder="Nhấn mạnh chất vải dày, không xù..."></label>
      <label>Lưu ý nội dung (nên / không nên) <input name="dos_donts" value="${val('dos_donts')}" placeholder="Không so sánh trực tiếp đối thủ..."></label>
      <label>Quyền dùng nội dung <input name="content_rights" value="${val('content_rights')}" placeholder="Shop được chạy Spark Ads 30 ngày..."></label>
      <label>Mô tả <textarea name="description" rows="3" placeholder="Giới thiệu sản phẩm, điểm bán hàng...">${val('description')}</textarea></label>
      </details>
      <button class="btn-xl">${p.id ? 'Lưu thay đổi — cập nhật ngay' : 'Đăng sản phẩm ngay — không chờ duyệt'}</button></form>`;
    const form = target.querySelector('form');
    if (form) previewProduct(form);
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  window.previewProduct = form => {
    const el = form && form.querySelector('#product-preview');
    if (!el) return;
    const fd = new FormData(form);
    const file = fd.get('image');
    const img = file && file.size ? `<img src="${URL.createObjectURL(file)}" alt="" style="width:100%;height:180px;object-fit:cover;border-radius:10px">` : '';
    el.innerHTML = `${img}<h4 style="margin:8px 0">${esc(fd.get('name') || 'Tên sản phẩm của bạn')} <span class="badge">${esc(seasons[fd.get('season')] || 'Quanh năm')}</span></h4>
      <p class="muted">Ngành: ${esc(fd.get('category') || 'Chưa rõ')} · Nhà bán hàng: <b>${esc(me.name)}</b></p>
      ${fd.get('price') ? '<p>Giá: <b>' + fmt(+fd.get('price')) + 'đ</b></p>' : ''}
      ${fd.get('commission') || fd.get('ads_percent') ? '<p style="font-size:16px">' + [fd.get('commission') ? 'Hoa hồng: <b style="color:#fe2c55">' + esc(fd.get('commission')) + '%</b>' : '', fd.get('ads_percent') ? 'Ads: <b style="color:#2563eb">' + esc(fd.get('ads_percent')) + '%</b>' : ''].filter(Boolean).join(' · ') + '</p>' : ''}
      <p>${fd.get('free_sample') ? 'Mẫu miễn phí' : 'Không gửi mẫu'} · ${fd.get('spark') ? 'Hỗ trợ Spark Ads' : 'Không Spark Ads'} ${fd.get('koc_needed') ? ' · Cần ' + esc(fd.get('koc_needed')) + ' KOC' : ''}</p>`;
  };
  window.editMyProduct = id => {
    const p = (window.__myProducts || []).find(x => x.id === id);
    if (p) showProductForm(p, 'edit-product-' + id);
  };
  window.confirmListing = async (kind, id, action) => {
    try { const r = await post('/api/' + kind + '/' + id + '/confirm', { action }); toast(r.note || 'Đã ghi nhận.'); render(); }
    catch (e) { toast(e.message); }
  };
  window.duplicateProduct = async id => {
    try { const r = await post('/api/products/' + id + '/duplicate'); toast(r.note || 'Đã nhân bản sản phẩm!'); tab = 'products'; render(); }
    catch (e) { toast(e.message); }
  };
  window.doProduct = (ev, editId) => { ev.preventDefault(); const fd = new FormData(ev.target); const f = Object.fromEntries(fd);
    const file = fd.get('image'); delete f.image;
    f.free_sample = !!f.free_sample; f.spark = !!f.spark;
    const req = editId ? api('/api/products/' + editId, { method: 'PUT', body: JSON.stringify(f) }) : post('/api/products', f);
    req.then(async r => {
      const pid = r.id || editId;
      if (file && file.size) {
        const up = await fetch('/api/upload?kind=product&product_id=' + pid, { method: 'POST', headers: { 'content-type': file.type }, body: file });
        const d = await up.json().catch(() => ({}));
        if (!up.ok) toast('Đã lưu sản phẩm nhưng upload ảnh lỗi: ' + (d.error || up.status));
      }
      toast(r.note || 'Đã đăng sản phẩm, hiện ngay ở mục Sản phẩm!');
      tab = 'products'; render();
    }).catch(e => toast(e.message)); return false; };
  (async () => {
    let d;
    try { d = await api('/api/me'); } catch (e) { d = { user: null, seasons: {}, criteria: {}, unlock_cost: 2, pipeline: [] }; }
    me = d.user; unreadCounts = d.unread || { notifications: 0, messages: 0 }; seasons = d.seasons; criteria = d.criteria; unlockCost = d.unlock_cost; pipelineStages = d.pipeline || [];
    if (d.auth) authStatus = d.auth;
    const params = new URLSearchParams(location.search);
    const qTab = params.get('tab');
    if (['products','koc','sellers','live','dashboard','messages','notifications','faq','admin','wallet'].includes(qTab)) tab = qTab;
    else if (!me && rolePref === 'seller') tab = 'koc';
    await render();
    const directDetail = window.__BOOKAFF_DETAIL__;
    if (directDetail && directDetail.data) {
      qvCache[directDetail.type + directDetail.data.id] = directDetail.data;
      qvDirect = directDetail.type === 'product' ? 'products' : 'live';
      tab = qvDirect;
      quickView(directDetail.type, directDetail.data.id, true);
    }
    if (!me && !rolePref) {
      let roleShown = false;
      const maybeRole = () => {
        if (roleShown || me || rolePref) return;
        const root = document.getElementById('modal-root');
        if (root && root.innerHTML.trim()) return; // khong chong modal khac, cho lan kich hoat sau
        roleShown = true; showRolePicker();
      };
      const onScrollRole = () => { if (window.scrollY > 600) { window.removeEventListener('scroll', onScrollRole); maybeRole(); } };
      window.addEventListener('scroll', onScrollRole, { passive: true });
      setTimeout(maybeRole, 10000);
    }
    if (params.get('auth') === 'linked') toast('Đã liên kết tài khoản Google/Facebook thành công!');
    if (!me && params.get('auth') === 'login') showAuth('login');
    if (!me && params.get('auth') === 'register') showAuth('register', params.get('role') || '');
    if (params.get('pay') === 'ok') toast('Thanh toán thành công! Credit sẽ vào ví ngay khi cổng xác nhận xong.');
    if (params.get('pay') === 'fail') toast('Thanh toán chưa thành công. Vào Ví & Nạp tiền để kiểm tra đơn.');
    if (params.get('post') === '1' && me && me.role === 'seller') {
      tab = 'products'; await render(); showProductForm();
      if (params.get('auth') === 'welcome') toast('Chào nhà bán hàng! Đăng sản phẩm đầu tiên ngay tại đây — hiện ngay ở mục Sản phẩm, không chờ admin duyệt.');
    } else if (params.get('auth') === 'welcome' && me) toast('Chào mừng bạn đến BookAff! Hãy hoàn thiện hồ sơ trong Khu vực của tôi.');
    api('/api/stats').then(r => { const el = document.getElementById('site-stats'); if (el && r.stats) el.innerHTML = [['KOC', r.stats.koc], ['KOC có hoạt động live', r.stats.koc_live], ['Job live đang mở', r.stats.live_jobs], ['Cơ hội / sản phẩm', r.stats.products], ['Hợp tác đã chốt', r.stats.collaborations]].filter(([k, v]) => k !== 'Hợp tác đã chốt' || v > 0).map(([k, v]) => '<div class="stat-chip"><b>' + fmt(v) + '</b><span>' + k + '</span></div>').join(''); }).catch(() => {});
    loadHomeCurated();
    syncThemeBtn();
  })();
}


// ---------- Trang chia sẻ công khai /u/:id /p/:id /j/:id (SEO + OG) ----------

// ---------- CSKH: Zalo + Facebook cua chu BookAff (Quang chu dong cong khai) ----------
const SUPPORT_ZALO_PHONE = '0794348386';
const SUPPORT_ZALO_URL = 'https://zalo.me/0794348386';
const SUPPORT_FB_URL = 'https://m.me/61593267052822'; // Messenger Nguyen Quang Hung (fb_user_id tu facebook-cli me)
const SUPPORT_QR_SVG = '<svg class="cskh-qr-svg" viewBox="-4 -4 33 33" width="168" height="168" role="img" aria-label="Mã QR mở Zalo BookAff 0794348386"><rect x="-4" y="-4" width="33" height="33" fill="#fff"/><path d="M0 0h7v1h-7zM9 0h1v1h-1zM12 0h1v1h-1zM14 0h1v1h-1zM18 0h7v1h-7zM0 1h1v1h-1zM6 1h1v1h-1zM9 1h7v1h-7zM18 1h1v1h-1zM24 1h1v1h-1zM0 2h1v1h-1zM2 2h3v1h-3zM6 2h1v1h-1zM8 2h4v1h-4zM14 2h2v1h-2zM18 2h1v1h-1zM20 2h3v1h-3zM24 2h1v1h-1zM0 3h1v1h-1zM2 3h3v1h-3zM6 3h1v1h-1zM8 3h1v1h-1zM11 3h3v1h-3zM15 3h2v1h-2zM18 3h1v1h-1zM20 3h3v1h-3zM24 3h1v1h-1zM0 4h1v1h-1zM2 4h3v1h-3zM6 4h1v1h-1zM8 4h1v1h-1zM10 4h1v1h-1zM13 4h2v1h-2zM18 4h1v1h-1zM20 4h3v1h-3zM24 4h1v1h-1zM0 5h1v1h-1zM6 5h1v1h-1zM8 5h1v1h-1zM10 5h3v1h-3zM15 5h2v1h-2zM18 5h1v1h-1zM24 5h1v1h-1zM0 6h7v1h-7zM8 6h1v1h-1zM10 6h1v1h-1zM12 6h1v1h-1zM14 6h1v1h-1zM16 6h1v1h-1zM18 6h7v1h-7zM8 7h2v1h-2zM11 7h1v1h-1zM14 7h1v1h-1zM16 7h1v1h-1zM0 8h1v1h-1zM2 8h5v1h-5zM12 8h2v1h-2zM18 8h5v1h-5zM0 9h1v1h-1zM4 9h2v1h-2zM8 9h5v1h-5zM14 9h1v1h-1zM19 9h1v1h-1zM23 9h1v1h-1zM0 10h4v1h-4zM6 10h2v1h-2zM9 10h1v1h-1zM14 10h3v1h-3zM18 10h1v1h-1zM20 10h2v1h-2zM23 10h2v1h-2zM1 11h1v1h-1zM4 11h2v1h-2zM10 11h3v1h-3zM15 11h4v1h-4zM20 11h1v1h-1zM24 11h1v1h-1zM0 12h4v1h-4zM5 12h2v1h-2zM8 12h2v1h-2zM12 12h2v1h-2zM15 12h1v1h-1zM17 12h4v1h-4zM22 12h3v1h-3zM0 13h1v1h-1zM3 13h2v1h-2zM7 13h1v1h-1zM12 13h1v1h-1zM14 13h1v1h-1zM16 13h1v1h-1zM19 13h1v1h-1zM21 13h1v1h-1zM23 13h1v1h-1zM0 14h1v1h-1zM4 14h5v1h-5zM12 14h2v1h-2zM15 14h3v1h-3zM19 14h3v1h-3zM23 14h2v1h-2zM0 15h1v1h-1zM4 15h1v1h-1zM7 15h2v1h-2zM11 15h1v1h-1zM14 15h3v1h-3zM18 15h3v1h-3zM24 15h1v1h-1zM0 16h1v1h-1zM3 16h4v1h-4zM8 16h2v1h-2zM13 16h1v1h-1zM16 16h5v1h-5zM22 16h1v1h-1zM8 17h5v1h-5zM14 17h3v1h-3zM20 17h2v1h-2zM0 18h7v1h-7zM12 18h1v1h-1zM14 18h1v1h-1zM16 18h1v1h-1zM18 18h1v1h-1zM20 18h1v1h-1zM22 18h3v1h-3zM0 19h1v1h-1zM6 19h1v1h-1zM8 19h2v1h-2zM12 19h1v1h-1zM16 19h1v1h-1zM20 19h2v1h-2zM0 20h1v1h-1zM2 20h3v1h-3zM6 20h1v1h-1zM8 20h1v1h-1zM11 20h1v1h-1zM13 20h1v1h-1zM15 20h6v1h-6zM22 20h1v1h-1zM0 21h1v1h-1zM2 21h3v1h-3zM6 21h1v1h-1zM8 21h11v1h-11zM20 21h5v1h-5zM0 22h1v1h-1zM2 22h3v1h-3zM6 22h1v1h-1zM8 22h1v1h-1zM16 22h1v1h-1zM21 22h2v1h-2zM24 22h1v1h-1zM0 23h1v1h-1zM6 23h1v1h-1zM9 23h4v1h-4zM15 23h3v1h-3zM19 23h3v1h-3zM24 23h1v1h-1zM0 24h7v1h-7zM8 24h3v1h-3zM13 24h1v1h-1zM15 24h1v1h-1zM17 24h1v1h-1zM19 24h6v1h-6z" fill="#16181d"/></svg>'; // QR tu tao local (segno), giai ma kiem chung = https://zalo.me/0794348386
const SUPPORT_CSS = `
#cskh-btn{position:fixed;right:18px;bottom:20px;z-index:72;width:48px;height:48px;min-height:48px;padding:0;border:0;border-radius:50%;justify-content:center;background:linear-gradient(135deg,#0068ff,#00a2ff);color:#fff;font:700 16px 'Be Vietnam Pro',system-ui,sans-serif;cursor:pointer;box-shadow:0 12px 28px rgba(0,104,255,.45);display:inline-flex;align-items:center;gap:8px}
#cskh-btn:hover{filter:brightness(1.07)}
body.has-fab #cskh-btn{bottom:96px}
#cskh-panel{position:fixed;right:18px;bottom:80px;z-index:73;width:min(340px,calc(100vw - 24px));max-height:calc(100dvh - 120px);overflow:auto;background:#fff;color:#16181d;border-radius:20px;box-shadow:0 24px 60px rgba(0,0,0,.35);padding:20px;display:none;font-family:'Be Vietnam Pro',system-ui,-apple-system,'Segoe UI',Roboto,sans-serif}
body.has-fab #cskh-panel{bottom:156px}
#cskh-panel.open{display:block}
#cskh-panel h3{margin:0 36px 6px 0;font-size:21px}
#cskh-panel .cskh-sub{margin:0 0 14px;color:#6b7280;font-size:14.5px;line-height:1.45}
#cskh-close{position:absolute;top:10px;right:10px;width:40px;height:40px;min-height:40px;padding:0;border:0;border-radius:50%;background:#f3f4f6;color:#374151;font-size:19px;cursor:pointer}
.cskh-action{display:flex;align-items:center;justify-content:center;gap:8px;min-height:58px;padding:14px 16px;border-radius:15px;color:#fff!important;text-decoration:none;font-weight:800;font-size:16.5px;text-align:center;margin:10px 0}
.cskh-zalo{background:linear-gradient(135deg,#0068ff,#00a2ff);box-shadow:0 8px 20px rgba(0,104,255,.35)}
.cskh-fb{background:linear-gradient(135deg,#1877f2,#0d5fd1);box-shadow:0 8px 20px rgba(24,119,242,.35)}
.cskh-copy{width:100%;min-height:48px;padding:11px 14px;border:1.5px solid #d1d5db;border-radius:13px;background:#fff;color:#16181d;font:600 15px 'Be Vietnam Pro',system-ui,sans-serif;cursor:pointer}
.cskh-qr{text-align:center;margin-top:16px;padding-top:14px;border-top:1px solid #eef0f3}
.cskh-qr-svg{border-radius:12px;border:1px solid #e5e7eb;background:#fff;max-width:100%;height:auto}
.cskh-qr p{margin:8px 0 0;color:#6b7280;font-size:13.5px}
.footer-contact{margin-top:8px;font-size:14px}
.footer-contact a{font-weight:700}
html[data-theme="dark"] #cskh-panel{background:#1a1d24;color:#e5e7eb}
html[data-theme="dark"] #cskh-panel .cskh-sub,html[data-theme="dark"] .cskh-qr p{color:#9ca3af}
html[data-theme="dark"] #cskh-close{background:#23262e;color:#e5e7eb}
html[data-theme="dark"] .cskh-copy{background:#23262e;color:#f9fafb;border-color:#3a3f4b}
html[data-theme="dark"] .cskh-qr{border-top-color:#2a2e37}
@media (max-width:640px){
  #cskh-btn{right:12px;bottom:calc(80px + env(safe-area-inset-bottom))}
  body.has-fab #cskh-btn{bottom:calc(156px + env(safe-area-inset-bottom))}
  #cskh-panel{right:12px;bottom:calc(140px + env(safe-area-inset-bottom));max-height:calc(100dvh - 156px)}
  body.has-fab #cskh-panel{bottom:calc(216px + env(safe-area-inset-bottom));max-height:calc(100dvh - 232px)}
}
@media print{#cskh-btn,#cskh-panel{display:none!important}}
`;
function supportWidgetHtml() {
  return `<button id="cskh-btn" type="button" onclick="toggleSupport()" aria-expanded="false" aria-controls="cskh-panel" aria-label="Chăm sóc khách hàng">${lucide('headset')}</button>
<div id="cskh-panel" role="dialog" aria-label="Hỗ trợ BookAff">
  <button id="cskh-close" type="button" onclick="toggleSupport()" aria-label="Đóng hỗ trợ">${lucide('x')}</button>
  <h3>${lucide('headset')} Hỗ trợ BookAff</h3>
  <p class="cskh-sub">Nhắn tin, BookAff phản hồi sớm nhất có thể.</p>
  <a class="cskh-action cskh-zalo" href="${SUPPORT_ZALO_URL}" target="_blank" rel="noopener">${lucide('message-circle')} Chat Zalo · ${SUPPORT_ZALO_PHONE}</a>
  <button class="cskh-copy" type="button" onclick="copySupportPhone(this)">${lucide('copy')} Sao chép số Zalo</button>
  <a class="cskh-action cskh-fb" href="${SUPPORT_FB_URL}" target="_blank" rel="noopener">${lucide('message-circle')} Chat Facebook / Messenger</a>
  <div class="cskh-qr">${SUPPORT_QR_SVG}<p>Quét QR bằng điện thoại để mở Zalo BookAff<br><b>${SUPPORT_ZALO_PHONE}</b></p></div>
</div>
<script>(function(){window.toggleSupport=function(){var p=document.getElementById('cskh-panel');var b=document.getElementById('cskh-btn');if(!p)return;var open=p.classList.toggle('open');if(b)b.setAttribute('aria-expanded',open?'true':'false');};window.copySupportPhone=function(btn){var done=function(){var t=btn.textContent;btn.textContent='${lucide('circle-check')} Đã sao chép ${SUPPORT_ZALO_PHONE}';setTimeout(function(){btn.textContent=t;},2000);};if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText('${SUPPORT_ZALO_PHONE}').then(done).catch(done);}else{var i=document.createElement('input');i.value='${SUPPORT_ZALO_PHONE}';document.body.appendChild(i);i.select();try{document.execCommand('copy');}catch(e){}i.remove();done();}};document.addEventListener('click',function(e){var p=document.getElementById('cskh-panel');if(p&&p.classList.contains('open')&&e.target.closest&&!e.target.closest('#cskh-panel,#cskh-btn')){p.classList.remove('open');var b=document.getElementById('cskh-btn');if(b)b.setAttribute('aria-expanded','false');}});document.addEventListener('keydown',function(e){if(e.key==='Escape'){var p=document.getElementById('cskh-panel');if(p)p.classList.remove('open');}});})();</script>`;
}
function supportFooterHtml() {
  return `<div class="footer-contact">CSKH BookAff: <a href="${SUPPORT_ZALO_URL}" target="_blank" rel="noopener">${lucide('message-circle')} Chat Zalo ${SUPPORT_ZALO_PHONE}</a> · <a href="${SUPPORT_FB_URL}" target="_blank" rel="noopener">${lucide('message-circle')} Chat Facebook / Messenger</a></div>`;
}

function sharePage(title, desc, bodyHtml, canonical, opts = {}) {
  const t = escHtml(title), d = escHtml(desc);
  const img = opts.image ? escHtml(opts.image) : '';
  return new Response(`<!doctype html><html lang="vi"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@400;500;600;700&display=swap">
<link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="#16181d">
<title>${t} | BookAff</title><meta name="description" content="${d}">
<link rel="canonical" href="${escHtml(canonical)}">
<meta property="og:title" content="${t} | BookAff"><meta property="og:description" content="${d}">
<meta property="og:type" content="${escHtml(opts.type || 'website')}"><meta property="og:url" content="${escHtml(canonical)}">
<meta property="og:site_name" content="BookAff"><meta property="og:locale" content="vi_VN">
${img ? `<meta property="og:image" content="${img}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${img}">` : '<meta name="twitter:card" content="summary">'}
<meta name="twitter:title" content="${t} | BookAff"><meta name="twitter:description" content="${d}">
${opts.jsonLd ? `<script type="application/ld+json">${JSON.stringify(opts.jsonLd).replace(/</g, '\\u003c')}</script>` : ''}
<style>
*{box-sizing:border-box}body{font-family:'Be Vietnam Pro',system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;margin:0;background:#f6f7f9;color:#16181d}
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
@media print{.topbar,.cta{display:none}body{background:#fff}.card{box-shadow:none}main{max-width:none}}
@media(max-width:640px){.cover{height:120px}h1{font-size:23px}.body{padding:0 16px 20px}.cta a.btn{flex:1;text-align:center}}

/* ===== Dot 8: tim kiem, trang chu chon loc, toast, calc, dark mode ===== */
html{scroll-behavior:smooth}
.gs-wrap{position:relative;margin-top:20px}
.gs-label{display:block;font-weight:800;margin-bottom:8px;font-size:16px}
#global-search{width:100%;min-height:60px;font-size:17px;border-radius:16px;border:2px solid rgba(255,255,255,.4)}
#gs-results{position:absolute;left:0;right:0;top:calc(100% + 8px);z-index:75;background:#fff;color:#16181d;border-radius:16px;box-shadow:0 20px 50px rgba(0,0,0,.35);overflow:auto;max-height:70vh;padding:8px;text-align:left}
.gs-group{font-weight:800;padding:10px 12px 4px;color:#c9184a}
.gs-item{display:block;width:100%;text-align:left;background:#fff;color:#16181d;box-shadow:none;border-radius:12px;min-height:56px;padding:10px 14px;font-size:16px}
.gs-item small{display:block;color:#6b7280;font-weight:500;font-size:13px}
.gs-item:hover,.gs-item.active{background:#ffe4ea;transform:none;box-shadow:none}
.gs-empty{padding:16px;color:#6b7280}
.curated-sec{margin:26px 0}
.curated-head{display:flex;justify-content:space-between;align-items:center;gap:14px;flex-wrap:wrap}
.curated-head h3{margin:0;font-size:24px}
.mini-row{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:12px;margin-top:12px}
.mini-card{display:flex;flex-direction:column;gap:7px;background:#fff;color:#16181d;border:1px solid #eef0f3;border-radius:16px;padding:16px;text-decoration:none;box-shadow:0 2px 10px rgba(0,0,0,.06);transition:transform .15s,box-shadow .15s}
.mini-card:hover{transform:translateY(-2px);box-shadow:0 10px 26px rgba(0,0,0,.12)}
.mini-card b{font-size:16px;line-height:1.35;color:#16181d}
.mini-card small{color:#6b7280;font-size:13px;line-height:1.45}
.mini-card .badge{align-self:flex-start}
.seller-box{display:flex;gap:10px;align-items:center;background:#f9fafb;border:1px solid #eef0f3;border-radius:10px;padding:10px;margin:8px 0}
.pkg-box{background:#fff7ed;border:1px solid #fed7aa;border-radius:10px;padding:10px;margin:8px 0}
.calc-box{background:#f0fdf4;border:1px solid #bbf7d0;border-radius:12px;padding:12px;margin:10px 0}
.calc-row{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:8px}
.calc-row label{display:flex;flex-direction:column;gap:4px;font-size:13px;font-weight:700}
.calc-out{margin:8px 0 0;font-size:15px}
.match-row{display:flex;gap:12px;align-items:center;border:1px solid #eef0f3;border-radius:14px;padding:12px;margin:10px 0}
.badge-amber{background:#ffedd5;color:#9a3412}
.badge-soft{background:#eef0f3;color:#374151}
#toast-root{position:fixed;left:50%;transform:translateX(-50%);bottom:calc(96px + env(safe-area-inset-bottom));z-index:120;display:flex;flex-direction:column;gap:8px;align-items:center;width:min(560px,92vw);pointer-events:none}
.toast{background:#16181d;color:#fff;border-radius:14px;padding:14px 20px;font-size:15px;font-weight:600;box-shadow:0 14px 36px rgba(0,0,0,.35);opacity:0;transform:translateY(10px);transition:opacity .25s,transform .25s;text-align:center;max-width:100%}
.toast.show{opacity:1;transform:translateY(0)}
.toast-error{background:#b91c1c}
.filters{position:sticky;top:66px;z-index:30;background:rgba(244,245,248,.96);padding:10px;border-radius:14px;backdrop-filter:blur(6px)}
form.filters{top:122px}
@media (max-width:640px){.filters{top:60px}form.filters{top:118px}.calc-row{grid-template-columns:1fr}.curated-head h3{font-size:21px}.curated-head .btn-xl{width:100%}}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}*{animation:none!important;transition:none!important}.card:hover,.mini-card:hover,button:hover{transform:none}}
/* Dark mode */
html[data-theme="dark"] body{background:#0f1115;color:#e5e7eb}
html[data-theme="dark"] nav{background:rgba(22,24,29,.97);border-bottom-color:#2a2e37}
html[data-theme="dark"] nav button,html[data-theme="dark"] .filters button{background:#23262e;color:#d1d5db}
html[data-theme="dark"] nav button:hover{background:#3b0a1e;color:#fda4af}
html[data-theme="dark"] nav button.active{background:#fe2c55;color:#fff}
html[data-theme="dark"] .card,html[data-theme="dark"] .form,html[data-theme="dark"] .modal,html[data-theme="dark"] .qa-card,html[data-theme="dark"] .mini-card{background:#1a1d24;color:#e5e7eb;border-color:#2a2e37;box-shadow:0 2px 12px rgba(0,0,0,.45)}
html[data-theme="dark"] .mini-card b{color:#f9fafb}
html[data-theme="dark"] .mini-card small,html[data-theme="dark"] .muted,html[data-theme="dark"] .qa-card small{color:#9ca3af}
html[data-theme="dark"] button.ghost,html[data-theme="dark"] .chip{background:#23262e;color:#e5e7eb;border-color:#3a3f4b}
html[data-theme="dark"] button.ghost:hover,html[data-theme="dark"] .chip:hover{border-color:#fe2c55;color:#fda4af}
html[data-theme="dark"] button.btn-sm{color:#9ca3af}
html[data-theme="dark"] input,html[data-theme="dark"] select,html[data-theme="dark"] textarea{background:#23262e;color:#f9fafb;border-color:#3a3f4b}
html[data-theme="dark"] .filters{background:rgba(15,17,21,.96)}
html[data-theme="dark"] .seller-box{background:#23262e;border-color:#2a2e37}
html[data-theme="dark"] .pkg-box{background:#2a2118;border-color:#7c4a12}
html[data-theme="dark"] .calc-box{background:#12261a;border-color:#166534}
html[data-theme="dark"] .badge{background:#3b0a1e;color:#fda4af}
html[data-theme="dark"] .badge-soft{background:#23262e;color:#d1d5db}
html[data-theme="dark"] .empty-state{border-color:#3a3f4b}
html[data-theme="dark"] .sk{background:linear-gradient(100deg,#23262e 40%,#2e323d 50%,#23262e 60%);background-size:200% 100%}
html[data-theme="dark"] #bottom-nav{background:#16181d;border-top-color:#2a2e37}
html[data-theme="dark"] #bottom-nav button{color:#9ca3af;background:none}
html[data-theme="dark"] #bottom-nav button.active{background:#3b0a1e;color:#fda4af}
html[data-theme="dark"] #gs-results{background:#1a1d24;color:#e5e7eb}
html[data-theme="dark"] .gs-item{background:#1a1d24;color:#e5e7eb}
html[data-theme="dark"] .gs-item:hover,html[data-theme="dark"] .gs-item.active{background:#3b0a1e}
html[data-theme="dark"] .gs-item small,html[data-theme="dark"] .gs-empty{color:#9ca3af}
html[data-theme="dark"] .match-row{border-color:#2a2e37}
html[data-theme="dark"] .timeline span{background:#23262e;border-color:#3a3f4b;color:#9ca3af}
html[data-theme="dark"] .fb{border-top-color:#2a2e37}
html[data-theme="dark"] .btn-google{background:#23262e;color:#f9fafb;border-color:#3a3f4b}
html[data-theme="dark"] .advanced-box{border-color:#3a3f4b}
html[data-theme="dark"] footer{color:#9ca3af}
html[data-theme="dark"] .kbd{background:#23262e;border-color:#3a3f4b;color:#e5e7eb}

/* ===== Dot 8: Vi & Nap tien ===== */
.wallet-balance{display:flex;justify-content:space-between;gap:18px;flex-wrap:wrap;background:linear-gradient(125deg,#16181d,#3b0a1e 60%,#fe2c55 135%);color:#fff;border-radius:20px;padding:24px;margin:14px 0;box-shadow:0 14px 34px rgba(22,24,29,.28)}
.wallet-balance span{font-size:14px;color:#e5e7eb}
.wallet-balance b{display:block;font-size:38px;line-height:1.1}
.wallet-services p{margin:4px 0}
.pkg-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin:12px 0}
.pkg-card{display:flex;flex-direction:column;gap:7px;align-items:flex-start;background:#fff;color:#16181d;border:2px solid #e5e7eb;border-radius:16px;padding:18px;min-height:118px;box-shadow:0 2px 10px rgba(0,0,0,.05);text-align:left}
.pkg-card b{font-size:24px}
.pkg-card.selected{border-color:#fe2c55;background:#fff1f4;box-shadow:0 10px 26px rgba(254,44,85,.2)}
.method-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px;margin:12px 0}
.method-card{display:flex;gap:14px;align-items:center;background:#fff;color:#16181d;border:2px solid #e5e7eb;border-radius:16px;padding:18px;min-height:88px;box-shadow:0 2px 10px rgba(0,0,0,.05);text-align:left;font-size:17px}
.method-card small{display:block;color:#6b7280;font-weight:500;font-size:13px;margin-top:3px}
.method-card .method-ico{font-size:34px}
.method-card.selected{border-color:#fe2c55;background:#fff1f4;box-shadow:0 10px 26px rgba(254,44,85,.2)}
.method-card.method-hot{border-width:3px;min-height:104px;font-size:19px}
.method-card:disabled{opacity:.55;cursor:not-allowed;transform:none}
.vietqr-box{display:flex;gap:20px;flex-wrap:wrap;align-items:flex-start;margin:14px 0}
.vietqr-box img{border-radius:16px;border:1px solid #e5e7eb;background:#fff;max-width:100%;height:auto}
.vietqr-info{flex:1;min-width:260px;font-size:16px}
.order-detail{border:2px solid #fe2c55}
.ledger-row{display:flex;justify-content:space-between;gap:14px;border-top:1px solid #eef0f3;padding:10px 0;margin:0}
html[data-theme="dark"] .pkg-card,html[data-theme="dark"] .method-card{background:#1a1d24;color:#e5e7eb;border-color:#2a2e37}
html[data-theme="dark"] .pkg-card.selected,html[data-theme="dark"] .method-card.selected{background:#2a0f1c;border-color:#fe2c55}
html[data-theme="dark"] .method-card small{color:#9ca3af}
html[data-theme="dark"] .ledger-row{border-top-color:#2a2e37}
@media (max-width:640px){.pkg-grid{grid-template-columns:1fr 1fr}.method-grid{grid-template-columns:1fr}.wallet-balance b{font-size:32px}}

/* He thong thiet ke: tokens + font (trang chia se) */
:root{--brand:#FE2C55;--brand-2:#25F4EE;--ink:#111318;--muted:#6B7280;--line:#ECEDF0;--bg:#F7F7F9;--card:#FFFFFF;--success:#16A34A;--warn:#F59E0B}
body{font-size:15px;background:var(--bg);color:var(--ink)}
.ico{width:18px;height:18px;flex:none;vertical-align:-3px}
.ico-star{color:var(--warn);fill:var(--warn)}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;box-shadow:0 1px 2px rgba(0,0,0,.04),0 4px 16px rgba(0,0,0,.04)}
h1{font-size:26px;font-weight:700}h2{font-size:22px;font-weight:700;display:flex;align-items:center;gap:8px}
h2 .ico{width:22px;height:22px;color:var(--brand)}
.badge{border-radius:999px;display:inline-flex;align-items:center;gap:4px;font-weight:600}
.badge .ico{width:14px;height:14px}
a{color:#C9184A}
a.btn{background:var(--brand);border-radius:12px;box-shadow:0 4px 14px rgba(254,44,85,.25)}
a.btn.ghost{background:var(--card);color:var(--ink);border:1.5px solid var(--line)}
.price{color:var(--brand)}
.stat{border:1px solid var(--line);border-radius:12px;background:var(--bg)}
.item{border-top:1px solid var(--line)}
.pkg{border:1px solid var(--line);border-radius:12px;background:var(--bg)}

${SUPPORT_CSS}</style></head><body><main>
<div class="topbar"><a class="logo" href="/">Book<span>Aff</span></a><a href="/">← Về trang chủ</a></div>
<div class="card">${bodyHtml}</div>
<p class="muted" style="text-align:center;margin-top:16px">BookAff — sàn kết nối Nhà bán hàng ↔ KOC TikTok Affiliate · feedback kín 2 chiều</p>
<div style="text-align:center">${supportFooterHtml()}</div>
</main>${supportWidgetHtml()}</body></html>`,
    { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300' } });
}
function tiktokUrl(handle) {
  const h = String(handle || '').trim().replace(/^@/, '');
  return /^[A-Za-z0-9._]{2,30}$/.test(h) ? 'https://www.tiktok.com/@' + h : '';
}

// ---------- OG image dong (SVG) cho /p /j /u ----------
function ogWrap(text, max) {
  const words = String(text || '').split(/\s+/).filter(Boolean); const lines = []; let cur = '';
  for (const w of words) { if ((cur + ' ' + w).trim().length > max && cur) { lines.push(cur); cur = w; if (lines.length === 3) break; } else cur = (cur + ' ' + w).trim(); }
  if (cur && lines.length < 3) lines.push(cur);
  return lines.length ? lines : ['BookAff'];
}
function ogSvg(title, sub, badge) {
  const lines = ogWrap(title, 30);
  const tspans = lines.map((l, i) => `<tspan x="70" dy="${i ? 64 : 0}">${escHtml(l)}</tspan>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">`
    + `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#16181d"/><stop offset=".62" stop-color="#3b0a1e"/><stop offset="1" stop-color="#fe2c55"/></linearGradient></defs>`
    + `<rect width="1200" height="630" fill="url(#g)"/>`
    + `<text x="70" y="105" font-family="Arial,Helvetica,sans-serif" font-size="44" font-weight="bold" fill="#ffffff">Book<tspan fill="#fe2c55">Aff</tspan></text>`
    + (badge ? `<rect x="70" y="150" width="${Math.min(1060, 44 + badge.length * 21)}" height="52" rx="26" fill="#fe2c55"/><text x="92" y="186" font-family="Arial,Helvetica,sans-serif" font-size="30" font-weight="bold" fill="#ffffff">${escHtml(badge)}</text>` : '')
    + `<text x="70" y="${badge ? 300 : 260}" font-family="Arial,Helvetica,sans-serif" font-size="54" font-weight="bold" fill="#ffffff">${tspans}</text>`
    + (sub ? `<text x="70" y="545" font-family="Arial,Helvetica,sans-serif" font-size="34" fill="#f3f4f6">${escHtml(String(sub).slice(0, 72))}</text>` : '')
    + `<text x="70" y="592" font-family="Arial,Helvetica,sans-serif" font-size="26" fill="#d1d5db">San ket noi Nha ban hang va KOC TikTok Affiliate</text></svg>`;
  return new Response(svg, { headers: { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'public, max-age=86400' } });
}
function isOldPost(createdAt) {
  const ms = Date.parse(String(createdAt || '').replace(' ', 'T') + 'Z');
  return !!ms && Date.now() - ms > 30 * 86400000;
}
async function ogRoute(env, url) {
  const m = url.pathname.match(/^\/og\/(p|j|u)\/(\d+)\.svg$/);
  if (!m) return null;
  const id = +m[2];
  if (m[1] === 'p') {
    const pr = await env.DB.prepare('SELECT name,brand_name,commission,ads_percent,free_sample,category FROM products WHERE id=?').bind(id).first();
    if (!pr) return new Response('Not found', { status: 404 });
    const sub = [pr.brand_name, canonCategory(pr.category) === 'Khác' ? '' : canonCategory(pr.category), pr.free_sample ? 'Mau mien phi' : ''].filter(Boolean).join(' · ');
    return ogSvg(pr.name, sub, pr.commission ? 'Hoa hong ' + pr.commission + '%' + (pr.ads_percent ? ' · Ads ' + pr.ads_percent + '%' : '') : 'Tuyen KOC review');
  }
  if (m[1] === 'j') {
    const j = await env.DB.prepare('SELECT title,category,fee,commission,location,online,description FROM live_jobs WHERE id=?').bind(id).first();
    if (!j) return new Response('Not found', { status: 404 });
    const sub = [canonCategory(j.category) === 'Khác' ? '' : canonCategory(j.category), j.online ? 'Live online' : j.location].filter(Boolean).join(' · ');
    const payT = parseJobMeta(j.description).pay_text;
    return ogSvg(j.title, sub, j.fee ? 'Cat-xe ' + j.fee.toLocaleString('vi-VN') + 'd' : (payT ? payT.slice(0, 48) : (j.commission ? 'Hoa hong live ' + j.commission + '%' : 'Job livestream')));
  }
  const u = await env.DB.prepare('SELECT name,role,niche,followers,source_label FROM users WHERE id=? AND COALESCE(hidden,0)=0').bind(id).first();
  if (!u) return new Response('Not found', { status: 404 });
  const sub = [u.niche, u.followers ? u.followers.toLocaleString('vi-VN') + ' follower' : '', u.source_label ? 'Ho so tham khao — chua dang ky' : ''].filter(Boolean).join(' · ');
  return ogSvg(u.name, sub, u.role === 'koc' ? 'KOC TikTok' : 'Nha ban hang');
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
    const desc = [role + (u.niche ? ' ' + u.niche : ''), u.area ? 'tại ' + u.area : '', u.followers ? u.followers.toLocaleString('vi-VN') + ' follower' : '', stats.rating ? '' + stats.rating + ' (' + stats.feedback_count + ' feedback)' : '', u.accepts_live ? (u.source_label ? 'Có hoạt động live (theo kênh)' : 'Nhận livestream') : '', u.source_label ? 'Hồ sơ tham khảo — chưa đăng ký trên BookAff' : ''].filter(Boolean).join(' · ') + ' — kết nối trên BookAff';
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
    const pkgKind = { video: lucide('clapperboard') + ' Video review', live: lucide('radio') + ' Ca livestream', combo: lucide('package') + ' Combo', khac: lucide('sparkles') + ' Khác' };
    const cover = u.cover_key ? origin + '/img/' + u.cover_key : '';
    const avatar = u.avatar_key ? origin + '/img/' + u.avatar_key : '';
    const tt = tiktokUrl(u.tiktok);
    const initial = escHtml(String(u.name || 'B').trim().charAt(0).toUpperCase());
    const body = `
      <div class="cover"${cover ? ` style="background-image:url('${escHtml(cover)}')"` : ''}></div>
      <div class="body">
      ${avatar ? `<img class="avatar" src="${escHtml(avatar)}" alt="${escHtml(u.name)}">` : `<div class="avatar">${initial}</div>`}
      <h1>${escHtml(u.name)}</h1>
      <p><span class="badge">${role}</span>${u.verified ? '<span class="badge green">' + lucide('check') + ' Đã xác thực</span>' : ''}${isKoc && u.accepts_live ? (u.source_label ? '<span class="badge amber">Có hoạt động live (theo kênh)</span>' : '<span class="badge green">' + lucide('radio') + ' Nhận livestream</span>') : ''}${u.source_label ? '<span class="badge amber">Hồ sơ tham khảo — chưa đăng ký trên BookAff</span>' : '<span class="badge gray">Đã đăng ký BookAff</span>'}</p>
      ${[u.niche ? 'Ngành: ' + u.niche : '', u.niche_secondary ? 'Ngành phụ: ' + u.niche_secondary : '', u.area ? u.area : '', u.tiktok ? 'TikTok: ' + u.tiktok : ''].filter(Boolean).length ? '<p class="muted">' + escHtml([u.niche ? 'Ngành: ' + u.niche : '', u.niche_secondary ? 'Ngành phụ: ' + u.niche_secondary : '', u.area ? u.area : '', u.tiktok ? 'TikTok: ' + u.tiktok : ''].filter(Boolean).join(' · ')) + '</p>' : ''}
      <div class="stats">
        ${u.followers ? '<div class="stat"><b>' + u.followers.toLocaleString('vi-VN') + '</b><span>Follower</span></div>' : ''}
        ${u.avg_views ? '<div class="stat"><b>' + u.avg_views.toLocaleString('vi-VN') + '</b><span>View trung bình</span></div>' : ''}
        ${u.gmv ? '<div class="stat"><b>' + u.gmv.toLocaleString('vi-VN') + 'đ</b><span>GMV</span></div>' : ''}
        ${stats.rating ? '<div class="stat"><b>' + lucide('star') + ' ' + stats.rating + '</b><span>' + stats.feedback_count + ' feedback' + (stats.want_again_pct != null ? ' · ' + stats.want_again_pct + '% hợp tác lại' : '') + '</span></div>' : ''}
        ${perf && (perf.confirmed_videos || perf.confirmed_orders) ? `<div class="stat"><b>${perf.confirmed_orders.toLocaleString('vi-VN')} đơn</b><span>Hiệu quả đã xác nhận · ${perf.confirmed_videos} video</span></div>` : ''}
        ${!isKoc ? `<div class="stat"><b>${products.length}</b><span>Sản phẩm đang đăng</span></div><div class="stat"><b>${jobs.length}</b><span>Job live</span></div>` : ''}
      </div>
      ${u.stats_self_declared ? '<p><span class="badge amber">Số liệu follower/view/GMV do chủ hồ sơ tự khai</span></p>' : ''}
      ${!isKoc && (u.default_commission || u.default_ads || u.policy_note) ? '<h2>Chính sách hợp tác mặc định</h2>' + ((u.default_commission || u.default_ads) ? '<p>' + [u.default_commission ? 'Hoa hồng: <b>' + u.default_commission + '%</b>' : '', u.default_ads ? 'Ads: <b>' + u.default_ads + '%</b>' : ''].filter(Boolean).join(' · ') + '</p>' : '') + (u.policy_note ? '<p>' + escHtml(u.policy_note).replace(/\n/g, '<br>') + '</p>' : '') : ''}
      ${u.bio ? '<h2>Giới thiệu</h2><p>' + escHtml(u.bio).replace(/\n/g, '<br>') + '</p>' : ''}
      ${u.source_label ? '<p class="muted">Hồ sơ cộng đồng tổng hợp từ nguồn công khai, chưa đăng ký BookAff — thông tin chưa xác thực.' + (u.zalo ? ' Có SĐT/Zalo tự ghi trong bài gốc — đăng nhập nhà bán hàng trên BookAff để xem.' : ' Không hiển thị liên hệ.') + ' Chủ kênh có thể nhận hồ sơ trên BookAff.</p>' : ''}
      ${availability.length ? '<h2>' + lucide('calendar') + ' Lịch trống nhận live</h2><p>' + availability.map(a => '<span class="badge green">' + escHtml(a.date.split('-').reverse().join('/')) + ' · ' + escHtml(a.slot_label || a.slot) + '</span>').join(' ') + '</p>' : ''}
      ${packages.length ? '<h2>Gói dịch vụ</h2>' + packages.map(pk => `<div class="pkg">${pkgKind[pk.kind] || ''} <b>${escHtml(pk.title)}</b> — <span class="price">${(pk.price || 0).toLocaleString('vi-VN')}đ</span>${pk.delivery_days ? ' · giao ' + pk.delivery_days + ' ngày' : ''}${pk.description ? '<br><span class="muted">' + escHtml(pk.description) + '</span>' : ''}</div>`).join('') : ''}
      ${contents.length ? '<h2>Thư viện video</h2>' + contents.slice(0, 12).map(c => `<div class="item">${lucide('clapperboard')} <a href="${escHtml(safeUrl(c.video_url))}" rel="noopener" target="_blank">${escHtml(c.title || c.video_url)}</a> <span class="badge gray">${escHtml(c.source || '')}</span>${c.product_name ? '<br><span class="muted">' + escHtml(c.product_name) + '</span>' : ''}${c.rights_note ? '<br><span class="muted">Quyền dùng nội dung: ' + escHtml(c.rights_note) + '</span>' : ''}</div>`).join('') : ''}
      ${products.length ? '<h2>Sản phẩm đang tuyển KOC</h2>' + products.map(pr => `<div class="item"><a href="/p/${pr.id}"><b>${escHtml(pr.name)}</b></a> <span class="badge">${escHtml(SEASONS[pr.season] || pr.season)}</span><br><span class="muted">${escHtml(pr.category || '')} · ${pr.commission ? 'Hoa hồng <b>' + pr.commission + '%</b>' : ''}${pr.commission && pr.ads_percent ? ' · ' : ''}${pr.ads_percent ? 'Ads <b>' + pr.ads_percent + '%</b>' : ''}${pr.status === 'closed' ? ' · Đã đóng' : ''}</span></div>`).join('') : ''}
      ${jobs.length ? '<h2>Job live của shop</h2>' + jobs.map(j => `<div class="item">${lucide('radio')} <a href="/j/${j.id}"><b>${escHtml(j.title)}</b></a><br><span class="muted">${escHtml(j.category || '')}${j.live_at ? ' · ' + escHtml(fmtLiveAt(j.live_at)) : ''}${j.fee ? ' · Cát-xê ' + j.fee.toLocaleString('vi-VN') + 'đ' : ''}${j.status === 'closed' ? ' · Đã đóng' : ''}</span></div>`).join('') : ''}
      ${feedbacks.length ? '<h2>Feedback từ đối tác đã hợp tác thật</h2>' + feedbacks.map(f => `<div class="item"><span class="badge green">Đã hợp tác thật</span> <b>${escHtml(f.from_name)}</b><br>${escHtml(f.comment || '')}<br><span class="muted">Muốn hợp tác lại: ${f.want_again ? 'Có' : 'Không'}</span>${f.reply ? '<br>' + lucide('message-circle') + ' <b>Phản hồi:</b> ' + escHtml(f.reply) : ''}</div>`).join('') : ''}
      <div class="cta">
        <a class="btn" href="/?tab=${isKoc ? 'koc' : 'sellers'}">${u.source_label ? 'Mở BookAff để kết nối' : (isKoc ? 'Mời KOC này hợp tác trên BookAff' : 'Xem shop trên BookAff')}</a>
        ${tt ? `<a class="btn ghost" href="${escHtml(tt)}" rel="noopener" target="_blank">Xem TikTok</a>` : ''}
        ${safeUrl(u.source_url) ? `<a class="btn ghost" href="${escHtml(safeUrl(u.source_url))}" rel="noopener" target="_blank">Xem nguồn gốc</a>` : ''}
        <a class="btn ghost" href="https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(origin + '/u/' + id)}" rel="noopener" target="_blank">Chia sẻ Facebook</a>
        <a class="btn ghost" href="https://zalo.me/share?url=${encodeURIComponent(origin + '/u/' + id)}" rel="noopener" target="_blank">Chia sẻ Zalo</a>
        <a class="btn ghost" href="#" onclick="window.print();return false">${lucide('printer')} In / lưu PDF hồ sơ</a>
      </div>
      <div style="text-align:center;margin-top:22px">
        <img src="https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(origin + '/u/' + id)}" alt="Mã QR hồ sơ BookAff" width="180" height="180" loading="lazy">
        <p class="muted">Quét mã QR để mở hồ sơ này trên BookAff<br>${escHtml(origin + '/u/' + id)}</p>
      </div>
      </div>`;
    return sharePage(u.name + ' — ' + role, desc, body, origin + '/u/' + id, {
      image: cover || avatar || origin + '/og/u/' + id + '.svg', type: 'profile',
      jsonLd: { '@context': 'https://schema.org', '@type': isKoc ? 'Person' : 'Organization', name: u.name, description: desc, url: origin + '/u/' + id, ...(tt ? { sameAs: [tt] } : {}) },
    });
  }
  // /p/:id va /j/:id mo truc tiep: dung chung header/menu trang chinh + hop chi tiet (SPA),
  // kem the OG rieng tung trang de chia se Zalo/Facebook dep.
  const viewer = await currentUser(req, env).catch(() => null);
  if (m[1] === 'p') {
    const pr = await env.DB.prepare('SELECT p.*, u.name AS seller_name, u.avatar_key AS seller_avatar_key FROM products p JOIN users u ON u.id=p.seller_id WHERE p.id=?').bind(id).first();
    if (!pr) return new Response('Không tìm thấy sản phẩm', { status: 404 });
    const desc = [pr.commission ? 'Hoa hồng ' + pr.commission + '%' : '', pr.ads_percent ? 'Ads ' + pr.ads_percent + '%' : '', pr.free_sample ? 'Mẫu miễn phí' : '', canonCategory(pr.category) === 'Khác' ? '' : canonCategory(pr.category), (pr.brand_name || String(pr.seller_name || '').replace(/^\[Cộng đồng\]\s*/, 'Cộng đồng ')) + ' tuyển KOC review trên BookAff'].filter(Boolean).join(' · ');
    const [favP, myApp] = await Promise.all([
      favoriteIds(env, viewer, 'product'),
      viewer ? env.DB.prepare('SELECT status FROM applications WHERE product_id=? AND koc_id=?').bind(id, viewer.id).first().catch(() => null) : Promise.resolve(null),
    ]);
    const { image_key, seller_avatar_key, ...rest } = pr;
    const data = decorateProduct({ ...rest, category: canonCategory(pr.category), seller_name: String(pr.seller_name || '').replace(/^\[Cộng đồng\]\s*/, 'Cộng đồng '),
      image_url: image_key ? '/img/' + image_key : '', seller_avatar_url: seller_avatar_key ? '/img/' + seller_avatar_key : '',
      season_label: SEASONS[pr.season] || pr.season, is_favorite: favP.has(pr.id), my_application: myApp ? myApp.status : null });
    return new Response(page({ title: pr.name + ' | BookAff', desc, canonical: origin + '/p/' + id,
      image: image_key ? origin + '/img/' + image_key : origin + '/og/p/' + id + '.svg',
      detail: { type: 'product', data } }),
      { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-cache' } });
  }
  const j = await env.DB.prepare('SELECT j.*, u.name AS seller_name, u.avatar_key AS seller_avatar_key FROM live_jobs j JOIN users u ON u.id=j.seller_id WHERE j.id=?').bind(id).first();
  if (!j) return new Response('Không tìm thấy job live', { status: 404 });
  const jMeta = parseJobMeta(j.description);
  const desc = ['Job live' + (canonCategory(j.category) === 'Khác' ? '' : ' ' + canonCategory(j.category)), j.fee ? 'Cát-xê ' + j.fee.toLocaleString('vi-VN') + 'đ' : (jMeta.pay_text ? 'Thu nhập: ' + jMeta.pay_text : ''), j.commission ? 'Hoa hồng ' + j.commission + '%' : '', jMeta.schedule_text ? 'Lịch: ' + jMeta.schedule_text : ''].filter(Boolean).join(' · ') + ' trên BookAff';
  const [favJ, myJobApp] = await Promise.all([
    favoriteIds(env, viewer, 'live_job'),
    viewer ? env.DB.prepare('SELECT status FROM live_applications WHERE job_id=? AND koc_id=?').bind(id, viewer.id).first().catch(() => null) : Promise.resolve(null),
  ]);
  const { seller_avatar_key: jAvatarKey, ...jRest } = j;
  const jData = decorateJob({ ...jRest, category: canonCategory(j.category), seller_name: String(j.seller_name || '').replace(/^\[Cộng đồng\]\s*/, 'Cộng đồng '),
    seller_avatar_url: jAvatarKey ? '/img/' + jAvatarKey : '', live_at_ms: parseLiveAt(j.live_at),
    is_favorite: favJ.has(j.id), my_application: myJobApp ? myJobApp.status : null });
  return new Response(page({ title: j.title + ' | BookAff', desc, canonical: origin + '/j/' + id,
    image: origin + '/og/j/' + id + '.svg', detail: { type: 'live_job', data: jData } }),
    { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-cache' } });
}

async function sitemapRoute(env, url) {
  const origin = url.origin;
  const urls = [{ loc: origin + '/', priority: '1.0' },
    { loc: origin + '/dieu-khoan', priority: '0.3' }, { loc: origin + '/bao-mat', priority: '0.3' }];
  const users = await env.DB.prepare('SELECT id, created_at FROM users WHERE COALESCE(hidden,0)=0 ORDER BY id LIMIT 1000').all();
  for (const u of users.results) urls.push({ loc: origin + '/u/' + u.id, priority: '0.8' });
  const products = await env.DB.prepare("SELECT id FROM products WHERE status='open' AND created_at >= datetime('now','-30 days') ORDER BY id LIMIT 1000").all();
  for (const x of products.results) urls.push({ loc: origin + '/p/' + x.id, priority: '0.7' });
  const jobs = await env.DB.prepare("SELECT id FROM live_jobs WHERE status='open' AND created_at >= datetime('now','-30 days') ORDER BY id LIMIT 1000").all();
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
  const js = "const C='bookaff-v7-batch8';"
    + "self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(['/','/manifest.webmanifest','/icon-192.png'])).then(()=>self.skipWaiting()))});"
    + "self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==C).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});"
    + "self.addEventListener('fetch',e=>{const u=new URL(e.request.url);"
    + "if(e.request.method!=='GET'||u.pathname.startsWith('/api/')||u.pathname.startsWith('/img/'))return;"
    + "e.respondWith(fetch(e.request).then(r=>{const cp=r.clone();caches.open(C).then(c=>c.put(e.request,cp));return r;}).catch(()=>caches.match(e.request).then(r=>r||caches.match('/'))))});";
  return new Response(js, { headers: { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': 'no-cache', 'service-worker-allowed': '/' } });
}

// ---------- Trang dieu khoan / bao mat / dat lai mat khau ----------
function legalShell(title, desc, bodyHtml) {
  return new Response(`<!doctype html><html lang="vi"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@400;500;600;700&display=swap">
<title>${escHtml(title)} | BookAff</title><meta name="description" content="${escHtml(desc)}">
<script>try{var t=localStorage.getItem('bookaff_theme');if(t==='dark'||t==='light')document.documentElement.dataset.theme=t;else if(window.matchMedia&&matchMedia('(prefers-color-scheme: dark)').matches)document.documentElement.dataset.theme='dark';}catch(e){}</script>
<style>
:root{--brand:#FE2C55;--ink:#111318;--muted:#6B7280;--line:#ECEDF0;--bg:#F7F7F9;--card:#FFFFFF}
*{box-sizing:border-box}body{font-family:'Be Vietnam Pro',system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;font-size:15px;background:var(--bg);color:var(--ink);margin:0;line-height:1.65}
header{position:sticky;top:0;background:rgba(255,255,255,.92);backdrop-filter:blur(10px);border-bottom:1px solid var(--line);z-index:10}
.head{max-width:880px;margin:0 auto;padding:12px 16px;display:flex;align-items:center;gap:18px;flex-wrap:wrap}
.logo{font-size:23px;font-weight:800;color:var(--ink);text-decoration:none}.logo span{color:var(--brand)}
nav{display:flex;gap:16px;flex-wrap:wrap}nav a{color:var(--ink);text-decoration:none;font-weight:600}
nav a:hover{color:var(--brand)}
main{max-width:880px;margin:0 auto;padding:28px 16px 12px}
article{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:28px 24px;box-shadow:0 1px 2px rgba(0,0,0,.04),0 4px 16px rgba(0,0,0,.04)}
h1{font-size:26px;margin:0 0 6px}h2{font-size:19px;margin:26px 0 8px}
p,li{color:#374151}ul{padding-left:20px}.muted{color:var(--muted);font-size:14px}
a{color:#e11d48;font-weight:600}
footer{max-width:880px;margin:0 auto;padding:22px 16px 34px;text-align:center;color:var(--muted);font-size:14px}
.ico{width:18px;height:18px;vertical-align:-3px}
html[data-theme="dark"]{--ink:#e5e7eb;--bg:#0F1115;--card:#171A21;--line:#2a2e37}
html[data-theme="dark"] header{background:rgba(15,17,21,.92)}
html[data-theme="dark"] p,html[data-theme="dark"] li{color:#c7ccd6}
@media(max-width:640px){article{padding:22px 16px}h1{font-size:23px}}
</style></head><body>
<header><div class="head"><a class="logo" href="/">Book<span>Aff</span></a>
<nav><a href="/?tab=products">Sản phẩm</a><a href="/?tab=koc">KOC</a><a href="/?tab=live">Job Live</a><a href="/?auth=login">Đăng nhập</a><a href="/?auth=register">Đăng ký</a></nav></div></header>
<main><article>${bodyHtml}</article></main>
<footer>BookAff — sàn kết nối Nhà bán hàng ↔ KOC TikTok Affiliate · <a href="/dieu-khoan">Điều khoản sử dụng</a> · <a href="/bao-mat">Chính sách bảo mật</a>${supportFooterHtml()}</footer>
</body></html>`,
    { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300, stale-while-revalidate=3600', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin' } });
}
function termsPage() {
  return legalShell('Điều khoản sử dụng', 'Điều khoản sử dụng BookAff: kết nối nhà bán hàng và KOC TikTok Affiliate, credit, feedback hai chiều.', `
<h1>Điều khoản sử dụng BookAff</h1>
<p class="muted">Cập nhật lần cuối: 22/12/2026. Khi đăng ký và sử dụng BookAff, bạn đồng ý với các điều khoản dưới đây.</p>
<h2>1. BookAff là gì</h2>
<p>BookAff là nền tảng kết nối <b>nhà bán hàng</b> (shop bán trên TikTok Shop/Shopee) với <b>KOC</b> làm affiliate: nhà bán đăng sản phẩm kèm % hoa hồng, % ads và job livestream; KOC tạo hồ sơ, đăng ký review/nhận live; hai bên trao đổi, chốt hợp tác và đánh giá lẫn nhau sau khi hợp tác thật. BookAff không phải bên mua bán hàng hóa, không giữ tiền hàng và không bảo lãnh doanh số, hoa hồng hay chất lượng sản phẩm.</p>
<h2>2. Tài khoản và vai trò</h2>
<ul>
<li>Bạn đăng ký với vai trò KOC hoặc Nhà bán hàng, dùng email thật của mình và tự bảo mật mật khẩu. Mọi hoạt động từ tài khoản của bạn được coi là do bạn thực hiện.</li>
<li>Thông tin hồ sơ (kênh TikTok, follower, view, GMV...) do bạn tự khai và chịu trách nhiệm về tính trung thực; BookAff gắn nhãn “Số liệu tự khai” cho các số này.</li>
<li>Không mạo danh người khác, không tạo tài khoản giả để tự đánh giá, tự ứng tuyển hoặc thao túng điểm feedback.</li>
</ul>
<h2>3. Hồ sơ cộng đồng chưa xác thực</h2>
<p>BookAff hiển thị một số hồ sơ KOC, cơ hội hợp tác và job live sưu tầm từ nguồn công khai (bài đăng nhóm Facebook, kênh TikTok công khai), gắn nhãn rõ “Hồ sơ tham khảo — chưa đăng ký trên BookAff” / “Chưa xác thực” kèm link bài gốc. Những hồ sơ này chưa xác nhận nhận việc qua BookAff. Chủ hồ sơ có thể đăng ký tài khoản và gửi yêu cầu nhận hồ sơ (claim) kèm bằng chứng để tự quản lý. Nếu bạn là chủ hồ sơ và muốn gỡ/sửa thông tin, hãy liên hệ CSKH ở cuối trang.</p>
<h2>4. Đăng sản phẩm, job live và xác nhận còn hiệu lực</h2>
<ul>
<li>Nhà bán chịu trách nhiệm về thông tin sản phẩm/job mình đăng: giá, % hoa hồng, % ads, mẫu miễn phí, điều kiện tuyển và lịch live phải đúng thực tế.</li>
<li>Cứ 2 ngày, BookAff hỏi nhà bán sản phẩm/job còn bán, còn hàng, còn tuyển không. Nếu nhà bán báo ngừng hoặc không xác nhận trong 24 giờ kể từ lúc hỏi, bài sẽ tự ẩn khỏi danh sách công khai (khôi phục lại được khi xác nhận còn hiệu lực).</li>
<li>Bài đăng quá 30 ngày tự ẩn khỏi danh sách công khai để tránh thông tin cũ.</li>
</ul>
<h2>5. Credit, ví và thanh toán</h2>
<ul>
<li>Credit dùng cho các dịch vụ trên BookAff, ví dụ mở thông tin liên hệ đối tác. Đăng ký mới được tặng credit dùng thử theo chương trình tại thời điểm đăng ký.</li>
<li>Nạp credit qua các phương thức hiển thị trong mục Ví &amp; Nạp tiền (VietQR, MoMo, VNPay, ZaloPay khi đã kích hoạt). Đơn nạp chỉ cộng credit khi thanh toán được xác nhận.</li>
<li>Credit đã dùng cho dịch vụ đã thực hiện (ví dụ đã mở liên hệ) không hoàn lại, trừ trường hợp lỗi hệ thống được BookAff xác nhận; khi đó BookAff hoàn credit vào ví.</li>
<li>Tiền hàng, hoa hồng affiliate và cát-xê livestream do nhà bán và KOC tự thỏa thuận, thanh toán trực tiếp qua TikTok Shop hoặc giữa hai bên; BookAff không thu hộ các khoản này.</li>
</ul>
<h2>6. Hợp tác và feedback hai chiều</h2>
<ul>
<li>Chỉ hai bên của một hợp tác đã chốt trên BookAff mới đánh giá được nhau. Feedback gửi kín và chỉ công khai khi cả hai bên đã gửi, để hạn chế trả đũa.</li>
<li>Feedback phải dựa trên trải nghiệm hợp tác thật. BookAff có thể ẩn feedback sai sự thật, xúc phạm hoặc vi phạm pháp luật sau khi xem xét báo cáo.</li>
<li>Trách nhiệm về nội dung video/live, quyền sử dụng hình ảnh, gửi mẫu, giao hàng và thanh toán thuộc về nhà bán và KOC theo thỏa thuận của hai bên và quy định của TikTok/TikTok Shop.</li>
</ul>
<h2>7. Nội dung cấm</h2>
<p>Không đăng nội dung lừa đảo, hàng giả/hàng cấm, cam kết thu nhập sai sự thật, thông tin cá nhân của người khác khi chưa được phép, spam hoặc nội dung vi phạm pháp luật Việt Nam và chính sách TikTok. BookAff có thể ẩn nội dung, khóa tính năng hoặc xóa tài khoản vi phạm mà không cần báo trước trong trường hợp nghiêm trọng.</p>
<h2>8. Liên hệ và hỗ trợ</h2>
<p>Cần hỗ trợ, báo cáo nội dung sai hoặc yêu cầu gỡ hồ sơ cộng đồng, bạn nhắn CSKH BookAff qua Zalo/Facebook ở cuối trang này.</p>
<h2>9. Thay đổi điều khoản</h2>
<p>BookAff có thể cập nhật điều khoản khi tính năng thay đổi. Bản mới có hiệu lực khi đăng tại trang này; việc tiếp tục sử dụng sau khi cập nhật nghĩa là bạn chấp nhận bản mới.</p>`);
}
function privacyPage() {
  return legalShell('Chính sách bảo mật', 'Chính sách bảo mật BookAff: dữ liệu thu thập, hiển thị SĐT/Zalo theo quyền, quyền xóa tài khoản.', `
<h1>Chính sách bảo mật BookAff</h1>
<p class="muted">Cập nhật lần cuối: 22/12/2026.</p>
<h2>1. Dữ liệu BookAff thu thập</h2>
<ul>
<li><b>Tài khoản:</b> tên hiển thị, email, mật khẩu (lưu dạng băm một chiều kèm muối, không lưu mật khẩu gốc), vai trò KOC/Nhà bán hàng.</li>
<li><b>Hồ sơ:</b> ngành hàng, khu vực, kênh TikTok, link shop, giới thiệu, ảnh đại diện/ảnh bìa bạn tải lên và số liệu tự khai (follower, view trung bình, GMV).</li>
<li><b>Hoạt động:</b> sản phẩm/job bạn đăng, ứng tuyển, lời mời, tin nhắn trong web, thông báo, feedback hợp tác, lịch sử credit và đơn nạp tiền.</li>
<li><b>Kỹ thuật:</b> cookie phiên đăng nhập, nhật ký chống spam (địa chỉ IP được băm) và nhật ký kiểm toán cho thao tác nhạy cảm như mở liên hệ, duyệt quản trị.</li>
</ul>
<h2>2. Hiển thị số điện thoại / Zalo theo quyền</h2>
<ul>
<li>Zalo bạn nhập trong hồ sơ mặc định <b>ẩn</b>: chỉ hiện cho đối tác đã mở liên hệ bằng credit hoặc đã chốt hợp tác với bạn. Bạn đổi mức hiển thị (ẩn / người đã mở liên hệ / công khai) trong Hồ sơ của tôi bất cứ lúc nào.</li>
<li>Email đăng nhập không hiển thị công khai và không nằm trong dữ liệu hồ sơ công khai.</li>
<li>Hồ sơ cộng đồng chưa đăng ký: nếu bài gốc công khai có SĐT/Zalo, BookAff chỉ cho nhà bán hàng đã đăng nhập xem để liên hệ tuyển dụng; khách và tài khoản KOC không thấy số. Chủ hồ sơ có thể yêu cầu gỡ qua CSKH.</li>
</ul>
<h2>3. Mục đích sử dụng</h2>
<p>Dữ liệu dùng để vận hành kết nối KOC ↔ nhà bán hàng: hiển thị hồ sơ/sản phẩm/job, gợi ý và cảnh báo việc phù hợp, nhắn tin, thông báo, tính credit, chống spam/gian lận và cải thiện chất lượng nền tảng. BookAff không bán dữ liệu cá nhân của bạn cho bên thứ ba.</p>
<h2>4. Chia sẻ với bên thứ ba</h2>
<p>BookAff chỉ chia sẻ dữ liệu ở mức cần thiết với nhà cung cấp hạ tầng (lưu trữ, cơ sở dữ liệu, gửi email) và cổng thanh toán khi bạn nạp credit, hoặc khi pháp luật yêu cầu. Đăng nhập Google/Facebook (khi mở) chỉ nhận tên, email và ảnh đại diện từ nhà cung cấp theo quyền bạn cấp.</p>
<h2>5. Bảo mật</h2>
<p>Mật khẩu băm PBKDF2 kèm muối, cookie phiên HttpOnly, kiểm tra quyền ở máy chủ cho mọi thao tác, giới hạn tần suất chống dò mật khẩu/spam, link đặt lại mật khẩu dùng một lần và hết hạn ngắn. Không hệ thống nào an toàn tuyệt đối; hãy dùng mật khẩu riêng cho BookAff và báo ngay cho CSKH nếu nghi ngờ tài khoản bị xâm nhập.</p>
<h2>6. Quyền của bạn</h2>
<ul>
<li>Xem và sửa hồ sơ, đổi mật khẩu, cài đặt thông báo và mức hiển thị Zalo trong tài khoản.</li>
<li><b>Xóa tài khoản</b> trong Hồ sơ của tôi: hồ sơ bị ẩn khỏi BookAff, sản phẩm/job đóng, không đăng nhập lại được; feedback hợp tác thật cũ được giữ ẩn danh để bảo vệ độ tin cậy của đối tác.</li>
<li>Yêu cầu gỡ/sửa hồ sơ cộng đồng mang tên bạn, hoặc hỏi về dữ liệu của mình, qua CSKH Zalo/Facebook ở cuối trang.</li>
</ul>
<h2>7. Cookie</h2>
<p>BookAff dùng cookie phiên đăng nhập và lưu lựa chọn giao diện/vai trò trên trình duyệt của bạn. Tắt cookie sẽ khiến bạn không đăng nhập được.</p>
<h2>8. Liên hệ</h2>
<p>Mọi câu hỏi về bảo mật, bạn nhắn CSKH BookAff qua Zalo/Facebook ở cuối trang này.</p>`);
}
function resetPasswordPage() {
  return new Response(`<!doctype html><html lang="vi"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@400;500;600;700&display=swap">
<title>Đặt lại mật khẩu | BookAff</title>
<script>try{var t=localStorage.getItem('bookaff_theme');if(t==='dark'||t==='light')document.documentElement.dataset.theme=t;else if(window.matchMedia&&matchMedia('(prefers-color-scheme: dark)').matches)document.documentElement.dataset.theme='dark';}catch(e){}</script>
<style>
:root{--brand:#FE2C55;--ink:#111318;--muted:#6B7280;--line:#ECEDF0;--bg:#F7F7F9;--card:#FFFFFF}
*{box-sizing:border-box}body{font-family:'Be Vietnam Pro',system-ui,sans-serif;font-size:15px;background:var(--bg);color:var(--ink);margin:0;padding:24px 16px}
.wrap{max-width:460px;margin:6vh auto;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:30px 24px;box-shadow:0 1px 2px rgba(0,0,0,.04),0 4px 16px rgba(0,0,0,.04)}
.logo{font-size:24px;font-weight:800}.logo span{color:var(--brand)}
h1{font-size:23px;margin:10px 0 6px}.muted{color:var(--muted)}
form{display:flex;flex-direction:column;gap:12px;margin-top:16px}
label{display:flex;flex-direction:column;gap:5px;font-weight:600}
input{padding:12px 14px;border:1.5px solid #d1d5db;border-radius:12px;font-size:16px;min-height:52px;font-family:inherit;width:100%;background:#fff;color:#111318}
input.invalid{border-color:#dc2626}
.pw-wrap{position:relative;display:block}.pw-wrap input{padding-right:54px}
.pw-eye{position:absolute;right:4px;top:50%;transform:translateY(-50%);width:44px;height:44px;border:0;background:none;cursor:pointer;color:#6B7280;display:flex;align-items:center;justify-content:center}
.ico{width:18px;height:18px}
.field-error{display:none;color:#dc2626;font-size:13px;font-weight:600}.field-error.show{display:block}
.btn{display:flex;align-items:center;justify-content:center;width:100%;min-height:60px;border:0;border-radius:12px;background:var(--brand);color:#fff;font-size:17px;font-weight:700;cursor:pointer;font-family:inherit;text-decoration:none}
.btn:disabled{opacity:.65;cursor:wait}
.err{display:none;color:#b91c1c;background:#fef2f2;border:1px solid #fecaca;border-radius:12px;padding:12px 14px;font-weight:600}
.err.show{display:block}
.ok{display:none;color:#15803d;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:12px;padding:12px 14px;font-weight:600}
.ok.show{display:block}
html[data-theme="dark"]{--ink:#e5e7eb;--bg:#0F1115;--card:#171A21;--line:#2a2e37}
html[data-theme="dark"] input{background:#1d2129;color:#e5e7eb;border-color:#2a2e37}
</style></head><body>
<div class="wrap"><div class="logo">Book<span>Aff</span></div>
<h1>Đặt lại mật khẩu</h1>
<p class="muted">Nhập mật khẩu mới ít nhất 8 ký tự. Link này dùng một lần; đặt xong, các phiên đăng nhập cũ sẽ bị đăng xuất.</p>
<form id="reset-form" novalidate>
<label>Mật khẩu mới<span class="pw-wrap"><input name="password" type="password" autocomplete="new-password" placeholder="Ít nhất 8 ký tự"><button type="button" class="pw-eye" aria-label="Hiện hoặc ẩn mật khẩu" onclick="togglePw(this)">${lucide('eye')}</button></span><span class="field-error" data-err="password"></span></label>
<label>Nhập lại mật khẩu mới<span class="pw-wrap"><input name="password2" type="password" autocomplete="new-password" placeholder="Nhập lại mật khẩu mới"><button type="button" class="pw-eye" aria-label="Hiện hoặc ẩn mật khẩu" onclick="togglePw(this)">${lucide('eye')}</button></span><span class="field-error" data-err="password2"></span></label>
<p class="err" id="reset-err" role="alert"></p>
<p class="ok" id="reset-ok"></p>
<button class="btn" id="reset-btn" type="submit">Đặt mật khẩu mới</button>
<a class="btn" id="login-link" href="/?auth=login" style="display:none;background:#111318">Đăng nhập BookAff</a>
</form></div>
<script>
function togglePw(btn){var inp=btn.parentElement.querySelector('input');var show=inp.type==='password';inp.type=show?'text':'password';btn.setAttribute('aria-label',show?'Ẩn mật khẩu':'Hiện mật khẩu');inp.focus();}
document.getElementById('reset-form').addEventListener('submit',async function(ev){
  ev.preventDefault();
  var form=ev.target,btn=document.getElementById('reset-btn'),errBox=document.getElementById('reset-err'),okBox=document.getElementById('reset-ok');
  form.querySelectorAll('.field-error').forEach(function(el){el.textContent='';el.classList.remove('show');});
  form.querySelectorAll('.invalid').forEach(function(el){el.classList.remove('invalid');});
  errBox.classList.remove('show');okBox.classList.remove('show');
  var pw=form.password.value,pw2=form.password2.value;
  function fieldErr(name,msg){var s=form.querySelector('[data-err="'+name+'"]');if(s){s.textContent=msg;s.classList.add('show');}form[name].classList.add('invalid');form[name].focus();}
  if(pw.length<8){fieldErr('password','Mật khẩu mới cần ít nhất 8 ký tự.');return;}
  if(pw!==pw2){fieldErr('password2','Hai lần nhập mật khẩu chưa khớp.');return;}
  var token=new URLSearchParams(location.search).get('token')||'';
  btn.disabled=true;btn.textContent='Đang đặt mật khẩu...';
  try{
    var r=await fetch('/api/reset-password',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({token:token,password:pw})});
    var data=await r.json().catch(function(){return{};});
    if(!r.ok)throw new Error(data.error||'Có lỗi xảy ra, hãy thử lại.');
    okBox.textContent=data.message||'Đã đặt mật khẩu mới. Hãy đăng nhập lại.';
    okBox.classList.add('show');
    btn.style.display='none';
    document.getElementById('login-link').style.display='flex';
  }catch(e){
    errBox.textContent=e.message;errBox.classList.add('show');
    btn.disabled=false;btn.textContent='Đặt mật khẩu mới';
  }
});
</script></body></html>`,
    { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin' } });
}

function page(opts = {}) {
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@400;500;600;700&display=swap">
<title>${escHtml(opts.title || 'BookAff — Kết nối Nhà bán hàng & KOC TikTok')}</title>
<meta name="description" content="${escHtml(opts.desc || 'BookAff kết nối nhà bán hàng TikTok Shop với KOC affiliate: sản phẩm % hoa hồng + % ads theo mùa, job live, feedback 2 chiều.')}">
${opts.canonical ? `<link rel="canonical" href="${escHtml(opts.canonical)}">` : ''}
<meta property="og:title" content="${escHtml(opts.title || 'BookAff — Kết nối Nhà bán hàng & KOC TikTok')}">
<meta property="og:description" content="${escHtml(opts.desc || 'Đăng sản phẩm tuyển KOC review, đăng job live, feedback 2 chiều sau hợp tác.')}">
<meta property="og:type" content="${escHtml(opts.type || 'website')}"><meta property="og:site_name" content="BookAff"><meta property="og:locale" content="vi_VN">
${opts.canonical ? `<meta property="og:url" content="${escHtml(opts.canonical)}">` : ''}
${opts.image ? `<meta property="og:image" content="${escHtml(opts.image)}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">` : ''}
<meta name="twitter:card" content="${opts.image ? 'summary_large_image' : 'summary'}">
<meta name="twitter:title" content="${escHtml(opts.title || 'BookAff — Kết nối Nhà bán hàng & KOC TikTok')}">
<meta name="twitter:description" content="${escHtml(opts.desc || 'Đăng sản phẩm tuyển KOC review, đăng job live, feedback 2 chiều sau hợp tác.')}">
${opts.image ? `<meta name="twitter:image" content="${escHtml(opts.image)}">` : ''}
<meta name="theme-color" content="#16181d">
<script>try{var t=localStorage.getItem('bookaff_theme');if(t==='dark'||t==='light')document.documentElement.dataset.theme=t;else if(window.matchMedia&&matchMedia('(prefers-color-scheme: dark)').matches)document.documentElement.dataset.theme='dark';}catch(e){}</script>
<link rel="manifest" href="/manifest.webmanifest">
<link rel="apple-touch-icon" href="/icon-192.png">
<meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="BookAff"><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Crect width='100' height='100' rx='20' fill='%2316181d'/%3E%3Ctext x='50' y='68' font-size='58' font-family='Arial' font-weight='bold' fill='%23fe2c55' text-anchor='middle'%3EB%3C/text%3E%3C/svg%3E">
<style>
*{box-sizing:border-box}
body{font-family:'Be Vietnam Pro',system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;margin:0;background:#f4f5f8;color:#16181d;line-height:1.5;padding-bottom:96px}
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
.skeleton-card{pointer-events:none}
.sk{background:linear-gradient(100deg,#eef0f3 40%,#f8f9fb 50%,#eef0f3 60%);background-size:200% 100%;animation:sk-shimmer 1.2s infinite;border-radius:10px;margin:10px 0}
.sk-img{height:150px}.sk-line{height:16px}.sk-btn{height:52px;border-radius:14px}
@keyframes sk-shimmer{to{background-position:-200% 0}}
.empty-state .empty-ico{font-size:44px}
.filters{display:flex;gap:10px;flex-wrap:wrap;margin:12px 0;align-items:center}
.form{display:flex;flex-direction:column;gap:12px;max-width:560px;background:#fff;padding:22px;border-radius:18px;margin:14px 0;box-shadow:0 2px 12px rgba(0,0,0,.07)}
.form label{display:flex;flex-direction:column;gap:5px;font-size:15px;font-weight:600}
.form>button{min-height:58px;font-size:17px;width:100%;margin-top:6px}
.social-auth{max-width:560px;margin:14px 0 4px;display:flex;flex-direction:column;gap:12px}
.btn-social{display:flex;align-items:center;justify-content:center;gap:12px;min-height:62px;padding:16px 22px;border-radius:16px;font-size:17px;font-weight:800;text-decoration:none;box-shadow:0 4px 14px rgba(0,0,0,.12)}
.btn-google{background:#fff;color:#16181d;border:1.5px solid #d1d5db}
.btn-facebook{background:#1877f2;color:#fff}
.social-ico{display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:50%;background:rgba(255,255,255,.25);font-size:19px;font-weight:900}
.google-ico{background:#fff;color:#4285f4;border:1px solid #e5e7eb}
.auth-divider{display:flex;align-items:center;gap:12px;color:#6b7280;font-size:14px;margin:4px 0}
.auth-divider:before,.auth-divider:after{content:'';flex:1;border-top:1.5px solid #e5e7eb}
/* ===== Dang ky/Dang nhap modal ===== */
body.auth-open{overflow:hidden}
.auth-back{align-items:center;z-index:90}
.auth-modal{max-width:480px;position:relative;padding:28px 24px}
.auth-modal h3{margin:2px 0 4px}
.auth-sub{margin:0 0 6px}
.auth-logo{font-size:24px;font-weight:800;letter-spacing:-.02em}
.auth-logo span{color:var(--brand,#FE2C55)}
.auth-close{position:absolute;top:10px;right:10px;width:44px;height:44px;min-height:44px;padding:0;border-radius:50%;background:#f3f4f6;color:#374151;box-shadow:none;display:flex;align-items:center;justify-content:center}
.auth-close:hover{transform:none;background:#e5e7eb}
.auth-form{display:flex;flex-direction:column;gap:12px;margin-top:14px}
.auth-form label{display:flex;flex-direction:column;gap:5px;font-size:15px;font-weight:600}
.auth-form input,.auth-form select,.auth-form textarea{width:100%;box-sizing:border-box}
.auth-form .check-row{flex-direction:row;align-items:center;gap:10px;min-height:44px}
.auth-form .check-row input{width:24px;flex:none}
.role-cards{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.role-card{display:flex;flex-direction:column;align-items:flex-start;gap:4px;text-align:left;background:#fff;color:#111318;border:2px solid #ECEDF0;border-radius:16px;padding:16px;min-height:104px;box-shadow:0 1px 2px rgba(0,0,0,.04),0 4px 16px rgba(0,0,0,.04)}
.role-card .ico{width:26px;height:26px;color:var(--brand,#FE2C55)}
.role-card b{font-size:16px}
.role-card small{color:#6B7280;font-weight:500;line-height:1.4}
.role-card:hover{transform:translateY(-2px)}
.role-card.selected{border-color:var(--brand,#FE2C55);background:#fff1f4;box-shadow:0 0 0 3px rgba(254,44,85,.18)}
.field-error{display:none;color:#dc2626;font-size:13px;font-weight:600}
.field-error.show{display:block}
.auth-form input.invalid{border-color:#dc2626}
.pw-wrap{position:relative;display:block}
.pw-wrap input{padding-right:54px}
.pw-eye{position:absolute;right:4px;top:50%;transform:translateY(-50%);width:44px;height:44px;min-height:44px;padding:0;background:none;color:#6B7280;box-shadow:none;display:flex;align-items:center;justify-content:center}
.pw-eye:hover{transform:translateY(-50%)}
.auth-link{background:none;color:var(--brand,#FE2C55);box-shadow:none;padding:6px 2px;min-height:44px;font-size:15px;font-weight:700}
.auth-link:hover{transform:none;text-decoration:underline}
.auth-row{display:flex;justify-content:flex-end;margin-top:-6px}
.auth-ref-btn{align-self:flex-start}
.auth-terms{font-size:13.5px;color:#6B7280;line-height:1.55;margin:0}
.auth-switch{text-align:center;color:#6B7280;margin:0}
.auth-general-error{display:none;color:#b91c1c;background:#fef2f2;border:1px solid #fecaca;border-radius:12px;padding:12px 14px;font-weight:600;margin:0}
.auth-general-error.show{display:block}
.auth-success{color:#15803d;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:12px;padding:12px 14px;font-weight:600;margin:0}
.btn-social-disabled{opacity:.55;filter:grayscale(.35);cursor:not-allowed;width:100%;font-family:inherit}
.btn-social-disabled:hover{transform:none}
.soon-badge{background:#FEF3C7;color:#92400E;border-radius:999px;padding:2px 10px;font-size:12.5px;font-weight:800}
.auth-grid2{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.progress-track{background:#eef0f3;border-radius:999px;height:12px;overflow:hidden;margin:10px 0 6px}
#profile-progress-fill{background:var(--brand,#FE2C55);height:100%;width:0;transition:width .25s}
#auth-submit:disabled{opacity:.65;cursor:wait}
html[data-theme="dark"] .auth-modal{background:#171A21;color:#e5e7eb}
html[data-theme="dark"] .role-card{background:#1d2129;color:#e5e7eb;border-color:#2a2e37}
html[data-theme="dark"] .role-card.selected{background:#2a1420;border-color:var(--brand,#FE2C55)}
html[data-theme="dark"] .auth-close{background:#232833;color:#e5e7eb}
html[data-theme="dark"] .auth-general-error{background:#2a1414;border-color:#7f1d1d;color:#fca5a5}
html[data-theme="dark"] .auth-success{background:#0f2417;border-color:#14532d;color:#86efac}
html[data-theme="dark"] .progress-track{background:#232833}
@media (max-width:640px){
  .auth-back{padding:0;align-items:stretch}
  .auth-modal{max-width:none;width:100%;height:100dvh;max-height:100dvh;border-radius:0;padding:24px 18px calc(24px + env(safe-area-inset-bottom))}
  .auth-grid2{grid-template-columns:1fr}
  .role-card{min-height:96px;padding:14px}
}

.advanced-box{border:1.5px dashed #d1d5db;border-radius:14px;padding:14px;display:flex;flex-direction:column;gap:12px}
.advanced-box summary{cursor:pointer;font-weight:800;font-size:16px;min-height:44px;display:flex;align-items:center}
.advanced-box label{display:flex;flex-direction:column;gap:5px;font-size:15px;font-weight:600}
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
html,body{overflow-x:hidden;max-width:100%}
img{max-width:100%}
.card,.form,.hero{overflow-wrap:break-word}
#bottom-nav{display:none;top:auto;height:auto}
body.role-seller #bottom-nav button[data-tab="koc"],body.role-koc #bottom-nav button[data-tab="products"],body.role-koc #bottom-nav button[data-tab="live"]{color:#c9184a;font-weight:900}
@media (max-width:640px){
  body{padding-bottom:calc(150px + env(safe-area-inset-bottom))}
  main{padding:14px 12px calc(84px + env(safe-area-inset-bottom))}main h2{font-size:24px}
  .grid{grid-template-columns:minmax(0,1fr)}
  header{padding:10px 12px;position:sticky;top:0;z-index:45}header h1{font-size:23px}
  #head-actions{width:auto;margin-left:auto}#head-actions button{min-height:48px}
  #head-actions .btn-xl{min-height:52px;padding:12px 16px;font-size:15px}
  nav:not(#bottom-nav){display:none}
  #bottom-nav{display:grid;grid-template-columns:repeat(5,1fr);position:fixed;left:0;right:0;bottom:0;top:auto;height:64px;z-index:70;
    background:#fff;border-top:1px solid #e5e7eb;box-shadow:0 -4px 18px rgba(0,0,0,.10);
    padding:4px 4px calc(4px + env(safe-area-inset-bottom))}
  #bottom-nav button{background:none;color:#6b7280;box-shadow:none;border-radius:12px;min-height:0;height:100%;padding:6px 2px;
    font-size:11.5px;font-weight:700;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px}
  #bottom-nav button span{font-size:21px;line-height:1}
  #bottom-nav button.active{background:#ffe4ea;color:#c9184a}
  .hero{padding:22px 16px;border-radius:18px}.hero h2{font-size:25px}
  #hero-actions button{flex:1 1 100%;min-height:62px}
  .stat-chip{flex:1 1 40%}
  .form{max-width:none;padding:16px}
  .form>button,.btn-social{width:100%;min-height:62px;font-size:17px}
  input,select,textarea{font-size:16px;min-height:52px;width:100%;min-width:0}
  input[type=checkbox]{width:24px;min-height:24px}
  .filters{display:grid;grid-template-columns:1fr 1fr;gap:8px}
  .filters input,.filters select{max-width:100%;min-width:0;width:100%}
  .filters button{min-height:52px}
  .chip-row{flex-wrap:nowrap;overflow-x:auto;padding-bottom:6px;-webkit-overflow-scrolling:touch;scrollbar-width:none}
  .chip-row::-webkit-scrollbar{display:none}
  .chip{white-space:nowrap;flex:none}
  .card{padding:16px}
  .card .actions{display:grid;grid-template-columns:1fr 1fr}
  .card .actions button{min-height:52px;width:100%}
  .btn-block{min-height:60px;font-size:17px}
  #quick-actions,.quick-grid{grid-template-columns:1fr 1fr}
  .qa-card{min-height:70px;padding:13px;font-size:15px}
  #fab{right:12px;bottom:calc(84px + env(safe-area-inset-bottom))}
  #fab-main{min-height:60px;font-size:17px;padding:14px 22px}
  #back-top{left:12px;bottom:calc(84px + env(safe-area-inset-bottom))}
  .modal-back{padding:0}.modal{border-radius:20px 20px 0 0;max-height:92dvh;padding-bottom:calc(24px + env(safe-area-inset-bottom))}
  footer{padding-bottom:16px}
}
@media (max-width:380px){
  #quick-actions,.quick-grid{grid-template-columns:1fr}
  .filters{grid-template-columns:1fr}
  .card .actions{grid-template-columns:1fr}
  #head-actions span{display:none}
}
/* ===== Dot 8: tim kiem, trang chu chon loc, toast, calc, dark mode ===== */
html{scroll-behavior:smooth}
.gs-wrap{position:relative;margin-top:20px}
.gs-label{display:block;font-weight:800;margin-bottom:8px;font-size:16px}
#global-search{width:100%;min-height:60px;font-size:17px;border-radius:16px;border:2px solid rgba(255,255,255,.4)}
#gs-results{position:absolute;left:0;right:0;top:calc(100% + 8px);z-index:75;background:#fff;color:#16181d;border-radius:16px;box-shadow:0 20px 50px rgba(0,0,0,.35);overflow:auto;max-height:70vh;padding:8px;text-align:left}
.gs-group{font-weight:800;padding:10px 12px 4px;color:#c9184a}
.gs-item{display:block;width:100%;text-align:left;background:#fff;color:#16181d;box-shadow:none;border-radius:12px;min-height:56px;padding:10px 14px;font-size:16px}
.gs-item small{display:block;color:#6b7280;font-weight:500;font-size:13px}
.gs-item:hover,.gs-item.active{background:#ffe4ea;transform:none;box-shadow:none}
.gs-empty{padding:16px;color:#6b7280}
.curated-sec{margin:26px 0}
.curated-head{display:flex;justify-content:space-between;align-items:center;gap:14px;flex-wrap:wrap}
.curated-head h3{margin:0;font-size:24px}
.mini-row{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;margin-top:14px}
.curated-head .btn-xl{min-height:48px;padding:12px 20px;font-size:15px;border-radius:12px;flex:none}
a.mini-card{text-decoration:none}
.mini-card .mini-main{display:flex;flex-direction:column;gap:7px;color:inherit;text-decoration:none;flex:1}
.mini-card .mini-img{width:100%;aspect-ratio:16/10;object-fit:cover;border-radius:10px;background:#eef0f3}
.mini-card .mini-note{font-size:12px;color:#9a3412;background:#ffedd5;border-radius:8px;padding:5px 8px;font-weight:600}
.mini-card .mini-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:4px}
html[data-theme="dark"] .mini-card .mini-note{background:#3a2410;color:#fdba74}
@media (max-width:900px){.mini-row{grid-template-columns:repeat(2,minmax(0,1fr))}}
.mini-card{display:flex;flex-direction:column;gap:7px;background:#fff;color:#16181d;border:1px solid #eef0f3;border-radius:16px;padding:16px;text-decoration:none;box-shadow:0 2px 10px rgba(0,0,0,.06);transition:transform .15s,box-shadow .15s}
.mini-card:hover{transform:translateY(-2px);box-shadow:0 10px 26px rgba(0,0,0,.12)}
.mini-card b{font-size:16px;line-height:1.35;color:#16181d}
.mini-card small{color:#6b7280;font-size:13px;line-height:1.45}
.mini-card .badge{align-self:flex-start}
.seller-box{display:flex;gap:10px;align-items:center;background:#f9fafb;border:1px solid #eef0f3;border-radius:10px;padding:10px;margin:8px 0}
.pkg-box{background:#fff7ed;border:1px solid #fed7aa;border-radius:10px;padding:10px;margin:8px 0}
.calc-box{background:#f0fdf4;border:1px solid #bbf7d0;border-radius:12px;padding:12px;margin:10px 0}
.calc-row{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:8px}
.calc-row label{display:flex;flex-direction:column;gap:4px;font-size:13px;font-weight:700}
.calc-out{margin:8px 0 0;font-size:15px}
.match-row{display:flex;gap:12px;align-items:center;border:1px solid #eef0f3;border-radius:14px;padding:12px;margin:10px 0}
.badge-amber{background:#ffedd5;color:#9a3412}
.badge-soft{background:#eef0f3;color:#374151}
#toast-root{position:fixed;left:50%;transform:translateX(-50%);bottom:calc(96px + env(safe-area-inset-bottom));z-index:120;display:flex;flex-direction:column;gap:8px;align-items:center;width:min(560px,92vw);pointer-events:none}
.toast{background:#16181d;color:#fff;border-radius:14px;padding:14px 20px;font-size:15px;font-weight:600;box-shadow:0 14px 36px rgba(0,0,0,.35);opacity:0;transform:translateY(10px);transition:opacity .25s,transform .25s;text-align:center;max-width:100%}
.toast.show{opacity:1;transform:translateY(0)}
.toast-error{background:#b91c1c}
.filters{position:sticky;top:66px;z-index:30;background:rgba(244,245,248,.96);padding:10px;border-radius:14px;backdrop-filter:blur(6px)}
form.filters{top:122px}
@media (max-width:640px){.filters{top:60px}form.filters{top:118px}.calc-row{grid-template-columns:1fr}.curated-head h3{font-size:21px}.curated-head .btn-xl{width:auto}}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}*{animation:none!important;transition:none!important}.card:hover,.mini-card:hover,button:hover{transform:none}}
/* Dark mode */
html[data-theme="dark"] body{background:#0f1115;color:#e5e7eb}
html[data-theme="dark"] nav{background:rgba(22,24,29,.97);border-bottom-color:#2a2e37}
html[data-theme="dark"] nav button,html[data-theme="dark"] .filters button{background:#23262e;color:#d1d5db}
html[data-theme="dark"] nav button:hover{background:#3b0a1e;color:#fda4af}
html[data-theme="dark"] nav button.active{background:#fe2c55;color:#fff}
html[data-theme="dark"] .card,html[data-theme="dark"] .form,html[data-theme="dark"] .modal,html[data-theme="dark"] .qa-card,html[data-theme="dark"] .mini-card{background:#1a1d24;color:#e5e7eb;border-color:#2a2e37;box-shadow:0 2px 12px rgba(0,0,0,.45)}
html[data-theme="dark"] .mini-card b{color:#f9fafb}
html[data-theme="dark"] .mini-card small,html[data-theme="dark"] .muted,html[data-theme="dark"] .qa-card small{color:#9ca3af}
html[data-theme="dark"] button.ghost,html[data-theme="dark"] .chip{background:#23262e;color:#e5e7eb;border-color:#3a3f4b}
html[data-theme="dark"] button.ghost:hover,html[data-theme="dark"] .chip:hover{border-color:#fe2c55;color:#fda4af}
html[data-theme="dark"] button.btn-sm{color:#9ca3af}
html[data-theme="dark"] input,html[data-theme="dark"] select,html[data-theme="dark"] textarea{background:#23262e;color:#f9fafb;border-color:#3a3f4b}
html[data-theme="dark"] .filters{background:rgba(15,17,21,.96)}
html[data-theme="dark"] .seller-box{background:#23262e;border-color:#2a2e37}
html[data-theme="dark"] .pkg-box{background:#2a2118;border-color:#7c4a12}
html[data-theme="dark"] .calc-box{background:#12261a;border-color:#166534}
html[data-theme="dark"] .badge{background:#3b0a1e;color:#fda4af}
html[data-theme="dark"] .badge-soft{background:#23262e;color:#d1d5db}
html[data-theme="dark"] .empty-state{border-color:#3a3f4b}
html[data-theme="dark"] .sk{background:linear-gradient(100deg,#23262e 40%,#2e323d 50%,#23262e 60%);background-size:200% 100%}
html[data-theme="dark"] #bottom-nav{background:#16181d;border-top-color:#2a2e37}
html[data-theme="dark"] #bottom-nav button{color:#9ca3af;background:none}
html[data-theme="dark"] #bottom-nav button.active{background:#3b0a1e;color:#fda4af}
html[data-theme="dark"] #gs-results{background:#1a1d24;color:#e5e7eb}
html[data-theme="dark"] .gs-item{background:#1a1d24;color:#e5e7eb}
html[data-theme="dark"] .gs-item:hover,html[data-theme="dark"] .gs-item.active{background:#3b0a1e}
html[data-theme="dark"] .gs-item small,html[data-theme="dark"] .gs-empty{color:#9ca3af}
html[data-theme="dark"] .match-row{border-color:#2a2e37}
html[data-theme="dark"] .timeline span{background:#23262e;border-color:#3a3f4b;color:#9ca3af}
html[data-theme="dark"] .fb{border-top-color:#2a2e37}
html[data-theme="dark"] .btn-google{background:#23262e;color:#f9fafb;border-color:#3a3f4b}
html[data-theme="dark"] .advanced-box{border-color:#3a3f4b}
html[data-theme="dark"] footer{color:#9ca3af}
html[data-theme="dark"] .kbd{background:#23262e;border-color:#3a3f4b;color:#e5e7eb}

/* ===== Dot 8: Vi & Nap tien ===== */
.wallet-balance{display:flex;justify-content:space-between;gap:18px;flex-wrap:wrap;background:linear-gradient(125deg,#16181d,#3b0a1e 60%,#fe2c55 135%);color:#fff;border-radius:20px;padding:24px;margin:14px 0;box-shadow:0 14px 34px rgba(22,24,29,.28)}
.wallet-balance span{font-size:14px;color:#e5e7eb}
.wallet-balance b{display:block;font-size:38px;line-height:1.1}
.wallet-services p{margin:4px 0}
.pkg-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin:12px 0}
.pkg-card{display:flex;flex-direction:column;gap:7px;align-items:flex-start;background:#fff;color:#16181d;border:2px solid #e5e7eb;border-radius:16px;padding:18px;min-height:118px;box-shadow:0 2px 10px rgba(0,0,0,.05);text-align:left}
.pkg-card b{font-size:24px}
.pkg-card.selected{border-color:#fe2c55;background:#fff1f4;box-shadow:0 10px 26px rgba(254,44,85,.2)}
.method-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px;margin:12px 0}
.method-card{display:flex;gap:14px;align-items:center;background:#fff;color:#16181d;border:2px solid #e5e7eb;border-radius:16px;padding:18px;min-height:88px;box-shadow:0 2px 10px rgba(0,0,0,.05);text-align:left;font-size:17px}
.method-card small{display:block;color:#6b7280;font-weight:500;font-size:13px;margin-top:3px}
.method-card .method-ico{font-size:34px}
.method-card.selected{border-color:#fe2c55;background:#fff1f4;box-shadow:0 10px 26px rgba(254,44,85,.2)}
.method-card.method-hot{border-width:3px;min-height:104px;font-size:19px}
.method-card:disabled{opacity:.55;cursor:not-allowed;transform:none}
.vietqr-box{display:flex;gap:20px;flex-wrap:wrap;align-items:flex-start;margin:14px 0}
.vietqr-box img{border-radius:16px;border:1px solid #e5e7eb;background:#fff;max-width:100%;height:auto}
.vietqr-info{flex:1;min-width:260px;font-size:16px}
.order-detail{border:2px solid #fe2c55}
.ledger-row{display:flex;justify-content:space-between;gap:14px;border-top:1px solid #eef0f3;padding:10px 0;margin:0}
html[data-theme="dark"] .pkg-card,html[data-theme="dark"] .method-card{background:#1a1d24;color:#e5e7eb;border-color:#2a2e37}
html[data-theme="dark"] .pkg-card.selected,html[data-theme="dark"] .method-card.selected{background:#2a0f1c;border-color:#fe2c55}
html[data-theme="dark"] .method-card small{color:#9ca3af}
html[data-theme="dark"] .ledger-row{border-top-color:#2a2e37}
@media (max-width:640px){.pkg-grid{grid-template-columns:1fr 1fr}.method-grid{grid-template-columns:1fr}.wallet-balance b{font-size:32px}}

/* ===== He thong thiet ke BookAff (dot 1/2/5): tokens, Be Vietnam Pro, Lucide, the san pham ===== */
:root{--brand:#FE2C55;--brand-2:#25F4EE;--ink:#111318;--muted:#6B7280;--line:#ECEDF0;--bg:#F7F7F9;--card:#FFFFFF;--success:#16A34A;--warn:#F59E0B;
  --brand-soft:#FFE4EA;--brand-ink:#C9184A;--shadow-card:0 1px 2px rgba(0,0,0,.04),0 4px 16px rgba(0,0,0,.04);
  --shadow-hover:0 2px 4px rgba(0,0,0,.06),0 10px 28px rgba(0,0,0,.10)}
html[data-theme="dark"]{--bg:#0F1115;--card:#171A21;--ink:#F3F4F6;--muted:#9CA3AF;--line:#262B36;--brand-soft:#3B0A1E;--brand-ink:#FDA4AF;
  --shadow-card:0 1px 2px rgba(0,0,0,.35),0 4px 16px rgba(0,0,0,.35);--shadow-hover:0 2px 4px rgba(0,0,0,.4),0 10px 28px rgba(0,0,0,.5)}
body{font-size:15px;background:var(--bg);color:var(--ink)}
main{padding:24px 20px}
main h2{font-size:22px;font-weight:700}
main h3{font-size:18px;font-weight:600}
.hero h2{font-size:32px;font-weight:700}
.hero{border-radius:16px;padding:32px}
.ico{width:18px;height:18px;flex:none;vertical-align:-3px}
.ico-star{color:var(--warn);fill:var(--warn)}
.ico-fill{fill:currentColor}
button{display:inline-flex;align-items:center;justify-content:center;gap:8px;border-radius:12px;background:var(--brand);
  box-shadow:0 4px 14px rgba(254,44,85,.25);transition:transform .2s,box-shadow .2s,filter .2s,background .2s,color .2s,border-color .2s}
button:hover{box-shadow:0 7px 18px rgba(254,44,85,.32)}
.btn-xl{border-radius:12px}
button.ghost{background:var(--card);color:var(--ink);border:1.5px solid var(--line)}
button.ghost:hover{border-color:var(--brand);color:var(--brand-ink);box-shadow:var(--shadow-card)}
button:focus-visible,a:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible{outline:3px solid rgba(254,44,85,.45);outline-offset:2px}
a{color:var(--brand-ink)}
html[data-theme="dark"] a{color:#FDA4AF}
nav{background:var(--card);border-bottom:1px solid var(--line)}
nav button{background:transparent;color:var(--muted);border-radius:999px}
nav button:hover{background:var(--brand-soft);color:var(--brand-ink)}
nav button.active{background:var(--brand);color:#fff;box-shadow:0 4px 12px rgba(254,44,85,.3)}
.filters button{background:var(--card);color:var(--muted);border:1.5px solid var(--line)}
.filters button.active{background:var(--brand);color:#fff;border-color:var(--brand)}
.chip{background:var(--card);border:1.5px solid var(--line);color:var(--ink)}
.chip:hover{border-color:var(--brand);color:var(--brand-ink)}
.card,.form,.qa-card,.mini-card,.pkg-card,.method-card{background:var(--card);color:var(--ink);border:1px solid var(--line);
  border-radius:16px;box-shadow:var(--shadow-card);transition:transform .2s,box-shadow .2s,border-color .2s}
.card{padding:16px}
.card:hover,.mini-card:hover{transform:translateY(-2px);box-shadow:var(--shadow-hover)}
.card h3,.card h4,.mini-card b{font-size:16px;font-weight:600;line-height:1.35}
.mini-card{padding:16px}
.mini-card small{color:var(--muted)}
.badge{border-radius:999px;background:var(--brand-soft);color:var(--brand-ink);font-weight:600;display:inline-flex;align-items:center;gap:4px}
.badge .ico{width:14px;height:14px;vertical-align:-2px}
.badge-gray{background:#F3F4F6;color:#4B5563}
.badge-free{background:#DCFCE7;color:#15803D}
.badge-tet{background:#FEF3C7;color:#92400E}
.badge-comm{background:var(--brand);color:#fff;font-size:13px;font-weight:700;padding:5px 12px}
html[data-theme="dark"] .badge-gray{background:#23262E;color:#D1D5DB}
html[data-theme="dark"] .badge-free{background:#12261A;color:#4ADE80}
html[data-theme="dark"] .badge-tet{background:#2A2118;color:#FBBF24}
html[data-theme="dark"] .badge-comm{background:var(--brand);color:#fff}
.muted{color:var(--muted)}
input,select,textarea{border:1.5px solid var(--line);border-radius:12px;background:var(--card);color:var(--ink)}
input[type=checkbox]{accent-color:var(--brand)}
.grid{gap:16px}
.curated-sec{margin:32px 0}
.curated-head h3{display:flex;align-items:center;gap:8px;font-size:22px;font-weight:700}
.curated-head h3 .ico{width:22px;height:22px;color:var(--brand)}
.qa-card .qa-ico{display:inline-flex;color:var(--brand)}
.qa-card .qa-ico .ico{width:26px;height:26px}
.empty-state .empty-ico{color:var(--muted)}
.empty-state .empty-ico .ico{width:44px;height:44px}
.method-card .method-ico{display:inline-flex;color:var(--brand)}
.method-card .method-ico .ico{width:32px;height:32px}
.pkg-card.selected,.method-card.selected{border-color:var(--brand);background:var(--brand-soft)}
.seller-box{background:var(--bg);border:1px solid var(--line);border-radius:12px}
.gs-group{color:var(--brand-ink);display:flex;align-items:center;gap:6px}
.gs-item{background:var(--card);color:var(--ink)}
.gs-item:hover,.gs-item.active{background:var(--brand-soft)}
#gs-results{background:var(--card);color:var(--ink)}
.filters{background:rgba(247,247,249,.96)}
html[data-theme="dark"] body{background:var(--bg);color:var(--ink)}
html[data-theme="dark"] nav{background:var(--card);border-bottom-color:var(--line)}
html[data-theme="dark"] nav button,html[data-theme="dark"] .filters button{background:transparent;color:var(--muted)}
html[data-theme="dark"] nav button:hover{background:var(--brand-soft);color:var(--brand-ink)}
html[data-theme="dark"] nav button.active{background:var(--brand);color:#fff}
html[data-theme="dark"] .card,html[data-theme="dark"] .form,html[data-theme="dark"] .modal,html[data-theme="dark"] .qa-card,
html[data-theme="dark"] .mini-card,html[data-theme="dark"] .pkg-card,html[data-theme="dark"] .method-card{background:var(--card);color:var(--ink);border-color:var(--line)}
html[data-theme="dark"] .mini-card b{color:var(--ink)}
html[data-theme="dark"] button.ghost,html[data-theme="dark"] .chip{background:var(--card);color:var(--ink);border-color:var(--line)}
html[data-theme="dark"] input,html[data-theme="dark"] select,html[data-theme="dark"] textarea{background:#1E222B;color:var(--ink);border-color:var(--line)}
html[data-theme="dark"] .filters{background:rgba(15,17,21,.96)}
html[data-theme="dark"] #bottom-nav{background:var(--card);border-top-color:var(--line)}
html[data-theme="dark"] #bottom-nav button{color:var(--muted)}
html[data-theme="dark"] #bottom-nav button.active{background:var(--brand-soft);color:var(--brand-ink)}
html[data-theme="dark"] #gs-results,html[data-theme="dark"] .gs-item{background:var(--card);color:var(--ink)}
html[data-theme="dark"] .seller-box{background:#1E222B;border-color:var(--line)}
/* The san pham (muc 5) */
.grid-products{grid-template-columns:1fr}
@media (min-width:641px){.grid-products{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (min-width:1025px){.grid-products{grid-template-columns:repeat(3,minmax(0,1fr))}}
.p-card{display:flex;flex-direction:column;gap:12px}
.p-top{display:flex;gap:12px;align-items:flex-start}
.p-thumb{width:96px;height:96px;aspect-ratio:1/1;object-fit:cover;border-radius:12px;flex:none;background:var(--line)}
.p-thumb-letter{display:flex;align-items:center;justify-content:center;color:#fff;font-size:40px;font-weight:700}
.p-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:6px}
.p-brand{font-size:13px;font-weight:500;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.p-title{margin:0;font-size:16px;font-weight:600;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.p-badges{display:flex;flex-wrap:wrap;gap:6px}
.p-when{font-size:12.5px;color:var(--muted);display:flex;align-items:center;gap:4px}
.p-when .ico{width:14px;height:14px}
.p-foot{margin-top:auto;display:flex;align-items:center;justify-content:space-between;gap:8px}
.p-unverified{font-size:12.5px;color:var(--muted)}
.p-actions{display:inline-flex;align-items:center;gap:8px;margin-left:auto}
.p-detail{min-height:48px;padding:12px 20px;font-size:15px;font-weight:700;border-radius:12px}
.icon-btn{width:44px;height:44px;min-height:44px;padding:0;border-radius:12px}
.icon-btn .ico{width:20px;height:20px}
.icon-btn.is-fav{color:var(--brand);border-color:var(--brand)}
.p-report{text-align:right}
.p-report .btn-sm{min-height:36px}
.mini-row .p-card{height:100%}
@media (max-width:640px){
  .hero{padding:24px 16px}.hero h2{font-size:26px}
  main{padding:16px 12px calc(84px + env(safe-area-inset-bottom))}
  main h2{font-size:22px}
  .p-thumb{width:84px;height:84px}
  .p-detail{min-height:48px;flex:none}
  .card .actions{display:flex;flex-wrap:wrap}
  #bottom-nav button .ico{width:22px;height:22px}
  #bottom-nav button.active{color:var(--brand);background:var(--brand-soft)}
  .mini-row .p-thumb{width:64px;height:64px}
  .mini-row .p-detail{padding:12px 14px}
}
@media (prefers-reduced-motion:reduce){.card,.mini-card,button{transition:none}.card:hover,.mini-card:hover,button:hover{transform:none}}
/* ===== He thong thiet ke dot 3/4/6/7/8: header, hero, khoi noi bat, bo loc ===== */
:root{--header-h:64px}
html{scroll-padding-top:calc(var(--header-h) + 12px)}
.site-header{position:sticky;top:0;z-index:50;padding:0;color:var(--ink);
  background:rgba(255,255,255,.88);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);
  border-bottom:1px solid var(--line)}
html[data-theme="dark"] .site-header{background:rgba(15,17,21,.88)}
.header-inner{max-width:1140px;margin:0 auto;height:var(--header-h);padding:0 20px;
  display:flex;align-items:center;gap:16px}
.site-header .logo{text-decoration:none;color:var(--ink);flex:none}
.site-header h1{font-size:24px;font-weight:700;margin:0;letter-spacing:-.5px}
.site-header h1 span{color:var(--brand)}
.main-nav{display:flex;align-items:center;gap:2px;padding:0;background:transparent;border:0;box-shadow:none;
  position:static;flex:1;min-width:0;overflow-x:auto;scrollbar-width:none;flex-wrap:nowrap}
.main-nav::-webkit-scrollbar{display:none}
.main-nav button{position:relative;background:transparent;color:var(--muted);border-radius:0;box-shadow:none;
  min-height:44px;padding:10px 9px;font-size:15px;font-weight:600;white-space:nowrap}
.main-nav button:hover{background:transparent;color:var(--ink);box-shadow:none;transform:none}
.main-nav button.active{background:transparent;color:var(--ink);box-shadow:none}
.main-nav button.active::after{content:'';position:absolute;left:9px;right:9px;bottom:2px;height:3px;border-radius:999px;background:var(--brand)}
html[data-theme="dark"] .main-nav{background:transparent;border-bottom:0}
html[data-theme="dark"] .main-nav button{background:transparent;color:var(--muted)}
html[data-theme="dark"] .main-nav button:hover{background:transparent;color:var(--ink)}
html[data-theme="dark"] .main-nav button.active{background:transparent;color:var(--ink)}
.header-search{position:relative;flex:0 1 240px;min-width:150px}
.header-search-ico{position:absolute;left:12px;top:50%;transform:translateY(-50%);color:var(--muted);display:inline-flex;pointer-events:none}
.header-search input{width:100%;min-height:42px;height:42px;padding:9px 12px 9px 38px;font-size:14px;border-radius:999px;background:var(--bg)}
.gs-results-box{position:absolute;left:0;right:0;top:calc(100% + 8px);z-index:75;background:var(--card);color:var(--ink);
  border:1px solid var(--line);border-radius:16px;box-shadow:0 20px 50px rgba(0,0,0,.28);overflow:auto;max-height:70vh;padding:8px;text-align:left;min-width:280px}
#head-actions{display:flex;gap:8px;align-items:center;flex:none}
.guest-actions{display:inline-flex;gap:8px;align-items:center}
.btn-login-head{min-height:44px;padding:10px 18px;font-size:15px}
.btn-register-head{min-height:44px;padding:10px 20px;font-size:15px;font-weight:700;border-radius:12px}
.btn-post-head{min-height:44px;padding:10px 18px;font-size:15px;font-weight:700}
.credits-head{min-height:44px;padding:10px 14px;font-size:15px}
.account-chip{background:transparent;color:var(--ink);box-shadow:none;min-height:44px;padding:4px 8px;border-radius:999px;font-size:15px;font-weight:600}
.account-chip:hover{background:var(--brand-soft);box-shadow:none;transform:none}
.account-name{max-width:130px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.more-wrap{position:relative;flex:none}
#more-btn{width:44px;height:44px}
.more-menu{display:none;position:absolute;right:0;top:calc(100% + 10px);z-index:80;width:min(300px,calc(100vw - 24px));
  background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:16px;
  box-shadow:0 20px 50px rgba(0,0,0,.28);padding:8px;flex-direction:column;gap:2px}
.more-menu.open{display:flex}
.more-user{display:flex;gap:12px;align-items:center;padding:10px 12px;border-bottom:1px solid var(--line);margin-bottom:6px}
.more-user small{display:block;color:var(--muted);font-size:13px}
.more-item{display:flex;align-items:center;justify-content:flex-start;gap:10px;width:100%;text-align:left;
  background:transparent;color:var(--ink);box-shadow:none;min-height:44px;padding:10px 12px;
  font-size:15px;font-weight:600;border-radius:12px}
.more-item:hover{background:var(--brand-soft);color:var(--brand-ink);box-shadow:none;transform:none}
.more-item.active{color:var(--brand-ink);background:var(--brand-soft)}
.more-guest-auth{display:none}
/* Hero (muc 4) */
.hero{position:relative;overflow:hidden;color:#fff;
  background:radial-gradient(560px 300px at 108% -12%,rgba(37,244,238,.30),rgba(37,244,238,0) 62%),
  linear-gradient(125deg,#111318 0%,#3A0B1A 100%)}
html[data-theme="dark"] .hero{background:radial-gradient(560px 300px at 108% -12%,rgba(37,244,238,.24),rgba(37,244,238,0) 62%),
  linear-gradient(125deg,#111318 0%,#3A0B1A 100%)}
.hero-desc-short{display:none}
/* Khoi noi bat (muc 6) */
.curated-head{flex-wrap:nowrap}
.see-all{background:transparent;color:var(--brand-ink);box-shadow:none;min-height:44px;padding:10px 6px;
  font-size:14px;font-weight:600;white-space:nowrap;border-radius:8px}
.see-all:hover{background:transparent;color:var(--brand);box-shadow:none;transform:none;text-decoration:underline}
.see-all .ico{width:16px;height:16px}
.mini-row{grid-template-columns:repeat(3,minmax(0,1fr))}
@media (max-width:1024px){.mini-row{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:640px){
  .mini-row{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;gap:12px;padding:2px 2px 12px;
    -webkit-overflow-scrolling:touch;scrollbar-width:none;margin-left:-12px;margin-right:-12px;padding-left:12px;padding-right:12px}
  .mini-row::-webkit-scrollbar{display:none}
  .mini-row>*{flex:0 0 82%;scroll-snap-align:start}
  .curated-sec{margin:24px 0}
}
/* Bo loc (muc 7) */
.filter-search{position:relative;display:flex;gap:8px;margin:12px 0}
.filter-search-ico{position:absolute;left:16px;top:50%;transform:translateY(-50%);color:var(--muted);display:inline-flex;pointer-events:none}
.filter-search input[type=search]{flex:1;min-width:0;min-height:56px;padding:14px 16px 14px 46px;font-size:16px;border-radius:14px}
.filter-search button{min-height:56px;padding:14px 26px;font-size:16px;flex:none}
.filter-bar{position:sticky;top:var(--header-h);z-index:35;display:flex;align-items:center;gap:8px;
  overflow-x:auto;scrollbar-width:none;padding:10px 2px;margin:0 0 8px;
  background:rgba(247,247,249,.92);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px)}
.filter-bar::-webkit-scrollbar{display:none}
html[data-theme="dark"] .filter-bar{background:rgba(15,17,21,.92)}
.filter-bar .chip{flex:none;white-space:nowrap;min-height:44px}
.filter-bar .chip.active{background:var(--brand);border-color:var(--brand);color:#fff}
.chip-select{flex:none;min-height:44px;padding:10px 14px;font-size:14px;font-weight:600;border-radius:999px;
  border:1.5px solid var(--line);background:var(--card);color:var(--ink);width:auto}
.chip-select.active{border-color:var(--brand);color:var(--brand-ink);background:var(--brand-soft)}
.filter-count{flex:none;color:var(--muted);font-size:13px;font-weight:600;margin-left:auto;padding-left:8px;white-space:nowrap}
.filters{top:calc(var(--header-h) + 8px)}
form.filters{top:calc(var(--header-h) + 64px)}
.sheet-head{display:flex;justify-content:space-between;align-items:center;gap:12px}
.sheet-head h3{display:flex;align-items:center;gap:8px;margin:0}
.sheet-form{display:flex;flex-direction:column;gap:12px;margin-top:14px}
.sheet-form label{display:flex;flex-direction:column;gap:5px;font-size:15px;font-weight:600}
.sheet-form .check-row{flex-direction:row;align-items:center;gap:10px;min-height:44px}
.sheet-form input,.sheet-form select{width:100%;min-height:52px}
.sheet-form input[type=checkbox]{width:24px;min-height:24px;flex:none}
/* Chi tiet nho (muc 8) */
button:active,.chip:active,.see-all:active,.more-item:active{transform:scale(.985)}
button:focus-visible,a:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible{outline:3px solid rgba(254,44,85,.55);outline-offset:2px}
@media (max-width:1100px){.account-name,.credits-head{display:none}.header-search{flex-basis:190px}}
@media (max-width:900px){.btn-post-head{display:none}}
@media (max-width:640px){
  :root{--header-h:56px}
  .header-inner{padding:0 12px;gap:10px}
  .site-header h1{font-size:21px}
  .main-nav{display:none}
  .header-search{flex:1;min-width:0}
  .header-search input{height:42px;font-size:16px;padding-left:36px}
  .gs-results-box{position:fixed;left:12px;right:12px;top:calc(var(--header-h) + 6px);min-width:0}
  .guest-actions{display:none}
  .more-guest-auth{display:flex}
  #head-actions button{min-height:44px}
  .hero{padding:18px 16px;margin-bottom:16px}
  .hero h2{font-size:26px;margin:6px 0 8px}
  .hero-desc-long{display:none}
  .hero-desc-short{display:block;font-size:15px;margin:0 0 4px}
  .hero .hero-badge{font-size:12px;padding:4px 10px}
  #site-stats{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;margin:14px -16px 2px;padding:0 16px 4px}
  #site-stats::-webkit-scrollbar{display:none}
  .stat-chip{flex:0 0 auto;min-width:104px;padding:8px 12px}
  .stat-chip b{font-size:20px}
  #hero-actions{gap:10px;margin-top:14px}
  #hero-actions button{flex:1 1 100%;min-height:54px}
  .gs-wrap{margin-top:14px}
  .gs-label{font-size:14px;margin-bottom:6px}
  #global-search{min-height:52px}
  button{min-height:44px}
  button.btn-sm{min-height:44px}
  .p-report .btn-sm{min-height:44px}
  #bottom-nav button{min-height:44px}
  #bottom-nav button.active{color:var(--brand)}
  .filter-search input[type=search]{min-height:54px}
  .filter-search button{padding:14px 20px}
  .modal.filter-sheet{border-radius:20px 20px 0 0}
}
@media (prefers-reduced-motion:reduce){.mini-row{scroll-behavior:auto}}
/* ===== Sua tiep 22/12: header search icon, the gon, CSKH tron, modal yeu cau, icon job ===== */
.header-search{position:relative;flex:none;min-width:0}
#header-search-btn{width:44px;height:44px;border-radius:50%}
.header-search-box{display:none;position:absolute;right:0;top:50%;transform:translateY(-50%);width:min(340px,62vw);z-index:76}
.header-search.open .header-search-box{display:block}
.header-search-box input{width:100%;min-height:44px;height:44px;padding:10px 14px 10px 40px;font-size:15px;border-radius:999px;background:var(--card);box-shadow:0 12px 32px rgba(0,0,0,.22)}
.header-search-box .header-search-ico{left:14px}
.header-search-box .gs-results-box{top:calc(100% + 8px);min-width:min(340px,calc(100vw - 24px))}
.p-brand{display:flex;align-items:center;gap:8px}
.p-brand-name{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.p-unverified{flex:none;font-size:11.5px;font-weight:600;color:var(--muted);border:1px solid var(--line);border-radius:999px;padding:2px 8px;white-space:nowrap}
.p-detail{white-space:nowrap;flex:none}
.head-ico{position:relative;border-radius:50%}
.head-ico.active{color:var(--brand);border-color:var(--brand)}
.ico-badge{position:absolute;top:-5px;right:-5px;min-width:19px;height:19px;padding:0 5px;border-radius:999px;background:var(--brand);color:#fff;font-size:11px;font-weight:800;line-height:19px;text-align:center;box-shadow:0 2px 6px rgba(254,44,85,.4)}
.detail-media{width:100%;max-height:300px;object-fit:cover;border-radius:14px;margin-bottom:12px}
.detail-brand{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.detail-date{color:var(--muted);font-size:13px}
.req-box li{white-space:normal}
.p-actions{margin-left:auto}
.confirm-banner{border:1.5px solid var(--warn);background:#fffbeb;border-radius:16px;padding:16px;margin:0 0 20px}
html[data-theme="dark"] .confirm-banner{background:#2a2110}
.confirm-banner h3{display:flex;align-items:center;gap:8px;margin:0 0 12px}
.confirm-item{border-top:1px solid var(--line);padding:12px 0}
.confirm-actions{display:flex;gap:10px;flex-wrap:wrap}
.confirm-actions button{flex:1 1 200px;min-height:56px;font-size:16px}
.req-box{border:1px solid var(--line);border-radius:12px;padding:12px 16px;margin:12px 0;background:var(--bg)}
.req-box b{display:flex;align-items:center;gap:8px}
.req-box ul{margin:8px 0 0;padding-left:20px;display:flex;flex-direction:column;gap:5px}
.job-thumb{border-radius:14px;flex:none;display:flex;align-items:center;justify-content:center;color:#fff}
.badge-pay{background:var(--brand);color:#fff;font-size:13px;font-weight:700;padding:5px 12px}
html[data-theme="dark"] .badge-pay{background:var(--brand);color:#fff}
.detail-cta{display:flex;flex-direction:column;gap:10px;margin-top:14px}
.detail-cta>a{display:block}
.detail-cta-row{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.detail-cta-row button{width:100%;min-height:48px}
.req-box li{line-height:1.55}
.req-box li b{display:inline}
.job-thumb .ico{width:26px;height:26px}
.mini-card .job-thumb{margin-bottom:2px}
#cskh-btn .ico{width:22px;height:22px}
@media (max-width:640px){
  #header-search-btn{display:none}
  .header-search{flex:1;min-width:0}
  .header-search-box{display:block;position:relative;right:auto;top:auto;transform:none;width:auto}
  .header-search-box input{height:42px;min-height:42px;font-size:16px;box-shadow:none;background:var(--bg)}
  .header-search-box .gs-results-box{position:fixed;left:12px;right:12px;top:calc(var(--header-h) + 6px);min-width:0}
}
${SUPPORT_CSS}</style></head><body>
<header class="site-header"><div class="header-inner">
  <a class="logo" href="/" onclick="event.preventDefault();setTab('products');window.scrollTo({top:0,behavior:'smooth'})" aria-label="BookAff trang chủ"><h1>Book<span>Aff</span></h1></a>
  <nav class="main-nav" aria-label="Điều hướng chính">
    <button data-tab="products" onclick="setTab('products')">${lucide('shopping-bag')} Sản phẩm</button>
    <button data-tab="koc" onclick="setTab('koc')">${lucide('users')} KOC</button>
    <button data-tab="sellers" onclick="setTab('sellers')">${lucide('store')} Nhà bán hàng</button>
    <button data-tab="live" onclick="setTab('live')">${lucide('radio')} Job Live</button>
  </nav>
  <div class="header-search" id="header-search-wrap">
    <button id="header-search-btn" class="ghost icon-btn" type="button" onclick="toggleHeaderSearch(event)" aria-label="Mở tìm kiếm" aria-expanded="false">${lucide('search')}</button>
    <div class="header-search-box">
      <span class="header-search-ico">${lucide('search')}</span>
      <input id="header-search" type="search" autocomplete="off" placeholder="Tìm KOC, sản phẩm, job live..." aria-label="Tìm kiếm nhanh"
        oninput="onGlobalSearch(this,'header-gs-results')" onkeydown="onGlobalSearchKey(event,'header-gs-results')">
      <div id="header-gs-results" class="gs-results-box" style="display:none"></div>
    </div>
  </div>
  <div id="head-actions"></div>
  <div class="more-wrap">
    <button id="more-btn" class="ghost icon-btn" onclick="toggleMoreMenu(event)" aria-label="Menu thêm" aria-haspopup="true" aria-expanded="false">${lucide('ellipsis')}</button>
    <div id="more-menu" class="more-menu" role="menu"></div>
  </div>
</div></header>
<main>
  <div class="hero"><span class="hero-badge">${lucide('radio')} Sàn kết nối affiliate TikTok</span>
  <h2>Kết nối Nhà bán hàng ↔ KOC TikTok Affiliate</h2>
  <p class="hero-desc-long">Nhà bán hàng đăng sản phẩm theo mùa với % hoa hồng + % ads rõ ràng, đăng job livestream. KOC đăng ký review, hai bên hợp tác trực tiếp và feedback kín 2 chiều sau khi hoàn thành.</p>
  <p class="hero-desc-short">Sản phẩm % hoa hồng rõ ràng, job live và feedback 2 chiều cho nhà bán hàng & KOC TikTok.</p>
  <div id="site-stats"></div>
  <div id="hero-actions"></div>
  </div>
  <div id="home-curated"></div>
  <div id="main">Đang tải...</div>
  <div id="home-kocs"></div>
</main>
<footer>BookAff — sàn kết nối Nhà bán hàng ↔ KOC TikTok Affiliate · feedback kín 2 chiều · <a href="/dieu-khoan">Điều khoản sử dụng</a> · <a href="/bao-mat">Chính sách bảo mật</a> · Bấm <span class="kbd">/</span> hoặc <span class="kbd">Ctrl</span>+<span class="kbd">K</span> để tìm kiếm nhanh${supportFooterHtml()}</footer>
<nav id="bottom-nav" aria-label="Điều hướng chính">
  <button data-tab="products" onclick="setTab('products')"><span>${lucide('shopping-bag')}</span>Sản phẩm</button>
  <button data-tab="koc" onclick="setTab('koc')"><span>${lucide('users')}</span>KOC</button>
  <button data-tab="live" onclick="setTab('live')"><span>${lucide('radio')}</span>Job Live</button>
  <button data-tab="wallet" id="wallet-bottom" style="display:none" onclick="setTab('wallet')"><span>${lucide('wallet')}</span>Ví tiền</button>
  <button data-tab="dashboard" onclick="setTab('dashboard')"><span>${lucide('user')}</span>Của tôi</button>
</nav>
<div id="fab"></div>
<button id="back-top" onclick="window.scrollTo({top:0,behavior:'smooth'})" aria-label="Cuộn lên đầu trang">${lucide('arrow-up')}</button>
${supportWidgetHtml()}
<div id="modal-root"></div><div id="toast-root" aria-live="polite"></div>
${opts.detail ? `<script>window.__BOOKAFF_DETAIL__=${JSON.stringify(opts.detail).replace(/</g, '\\u003c')};</script>` : ''}
<script>(${clientApp.toString()})();</script>
<script>if('serviceWorker' in navigator){window.addEventListener('load',()=>navigator.serviceWorker.register('/sw.js').catch(()=>{}));}</script>
</body></html>`;
}

export const __test = { decorateUser, matchScore, canonCategory, CATEGORIES, SEASONS, vnpaySignData, momoCreateRaw, momoIpnRaw, zaloCreateData, zaloQueryData, phpUrlEncode, settlePaidOrder, failOrder, DEFAULT_PACKAGES };
export default {
  async fetch(req, env) {
    const res = await handleFetch(req, env);
    return withSecurityHeaders(res);
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runListingLifecycle(env, true));
  },
};
async function handlePayCallback(req, env, url) {
  const path = url.pathname;
  const redirectWallet = ok => new Response(null, { status: 302, headers: { location: '/?tab=wallet&pay=' + (ok ? 'ok' : 'fail') } });
  try {
    if (path === '/pay/ipn/vnpay' || path === '/pay/return/vnpay') {
      const params = Object.fromEntries(url.searchParams.entries());
      const isIpn = path.includes('/ipn/');
      const reply = (code, msg) => isIpn ? json({ RspCode: code, Message: msg }) : redirectWallet(code === '00');
      if (!env.VNPAY_HASH_SECRET) return reply('99', 'Gateway not configured');
      const expected = await hmacHex('SHA-512', env.VNPAY_HASH_SECRET, vnpaySignData(params));
      if (!timingSafeEq(expected.toLowerCase(), String(params.vnp_SecureHash || '').toLowerCase())) {
        await audit(env, null, 'payment_bad_signature', params.vnp_TxnRef || '', 'vnpay');
        return reply('97', 'Invalid signature');
      }
      const order = await env.DB.prepare('SELECT * FROM payment_orders WHERE code=?').bind(params.vnp_TxnRef || '').first();
      if (!order) return reply('01', 'Order not found');
      if (+params.vnp_Amount !== order.amount_vnd * 100) {
        await audit(env, order.user_id, 'payment_amount_mismatch', order.code, 'vnpay amount=' + params.vnp_Amount);
        return reply('04', 'Invalid amount');
      }
      if (order.status === 'paid') return reply('02', 'Order already confirmed');
      if (params.vnp_ResponseCode === '00' && (!params.vnp_TransactionStatus || params.vnp_TransactionStatus === '00')) {
        await settlePaidOrder(env, order, params.vnp_TransactionNo || '', isIpn ? 'vnpay_ipn' : 'vnpay_return');
        return reply('00', 'Confirm Success');
      }
      await failOrder(env, order, 'failed', 'vnpay');
      return reply('00', 'Confirm Success');
    }
    if (path === '/pay/ipn/momo' || path === '/pay/return/momo') {
      const isIpn = path.includes('/ipn/');
      const data = isIpn ? await req.json().catch(() => ({})) : Object.fromEntries(url.searchParams.entries());
      const reply = ok => isIpn ? json({ resultCode: ok ? 0 : 1, message: ok ? 'success' : 'failed' }) : redirectWallet(ok);
      if (!env.MOMO_SECRET_KEY) return reply(false);
      const raw = momoIpnRaw({ accessKey: String(env.MOMO_ACCESS_KEY), amount: data.amount, extraData: data.extraData || '',
        message: data.message || '', orderId: data.orderId, orderInfo: data.orderInfo || '', orderType: data.orderType || '',
        partnerCode: data.partnerCode, payType: data.payType || '', requestId: data.requestId,
        responseTime: data.responseTime, resultCode: data.resultCode, transId: data.transId });
      const expected = await hmacHex('SHA-256', env.MOMO_SECRET_KEY, raw);
      if (!timingSafeEq(expected.toLowerCase(), String(data.signature || '').toLowerCase())) {
        await audit(env, null, 'payment_bad_signature', data.orderId || '', 'momo');
        return reply(false);
      }
      const order = await env.DB.prepare('SELECT * FROM payment_orders WHERE code=?').bind(data.orderId || '').first();
      if (!order) return reply(false);
      if (+data.amount !== order.amount_vnd) {
        await audit(env, order.user_id, 'payment_amount_mismatch', order.code, 'momo amount=' + data.amount);
        return reply(false);
      }
      if (+data.resultCode === 0) await settlePaidOrder(env, order, String(data.transId || ''), isIpn ? 'momo_ipn' : 'momo_return');
      else await failOrder(env, order, 'failed', 'momo');
      return reply(+data.resultCode === 0);
    }
    if (path === '/pay/ipn/zalopay') {
      const data = await req.json().catch(() => ({}));
      if (!env.ZALOPAY_KEY2) return json({ return_code: -1, return_message: 'gateway not configured' });
      const expected = await hmacHex('SHA-256', env.ZALOPAY_KEY2, String(data.data || ''));
      if (!timingSafeEq(expected.toLowerCase(), String(data.mac || '').toLowerCase())) {
        await audit(env, null, 'payment_bad_signature', '', 'zalopay');
        return json({ return_code: -1, return_message: 'mac not equal' });
      }
      let parsed = {};
      try { parsed = JSON.parse(data.data); } catch (e) { return json({ return_code: -1, return_message: 'bad data' }); }
      const order = await env.DB.prepare('SELECT * FROM payment_orders WHERE provider_ref=?').bind(parsed.app_trans_id || '').first();
      if (!order) return json({ return_code: -1, return_message: 'order not found' });
      if (+parsed.amount !== order.amount_vnd) {
        await audit(env, order.user_id, 'payment_amount_mismatch', order.code, 'zalopay amount=' + parsed.amount);
        return json({ return_code: -1, return_message: 'invalid amount' });
      }
      await settlePaidOrder(env, order, String(parsed.zp_trans_id || ''), 'zalopay_callback');
      return json({ return_code: 1, return_message: 'success' });
    }
  } catch (e) {
    console.error('pay callback error', e && e.message);
    if (path.includes('/return/')) return redirectWallet(false);
    return json({ return_code: 0, RspCode: '99', Message: 'Unknown error', message: 'retry' }, 200);
  }
  return null;
}

async function handleFetch(req, env) {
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
    if (url.pathname.startsWith('/auth/')) {
      try { const authRes = await handleOAuth(req, env, url); if (authRes) return authRes; }
      catch (e) { return authPage('Đăng nhập chưa hoàn tất', '<p>Hệ thống đăng nhập đang gặp lỗi. Hãy thử lại hoặc đăng nhập bằng email.</p><a class="btn btn-koc" href="/">Về BookAff</a>', 500); }
    }
    if (url.pathname.startsWith('/pay/')) { const payRes = await handlePayCallback(req, env, url); if (payRes) return payRes; }
    if (url.pathname === '/dieu-khoan') return termsPage();
    if (url.pathname === '/bao-mat') return privacyPage();
    if (url.pathname === '/dat-lai-mat-khau') return resetPasswordPage();
    const og = await ogRoute(env, url).catch(() => null);
    if (og) return og;
    const share = await shareRoute(req, env, url).catch(() => null);
    if (share) return share;
    if (url.pathname.startsWith('/api/')) {
      try { return await api(req, env, url); }
      catch (e) { console.error('api error', e && e.message); return err('Lỗi hệ thống, hãy thử lại sau.', 500); }
    }
    return new Response(page(), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=30, stale-while-revalidate=300', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin' } });
}
