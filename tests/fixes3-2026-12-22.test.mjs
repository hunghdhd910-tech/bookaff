// Sua tiep 22/12 dot 3: /p /j dung chung header+hop chi tiet + OG, gon chi tiet,
// koc_needed null, header icon tin nhan/thong bao + badge, khoi KOC live o chu cai + xuong duoi,
// footer Messenger message-circle.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
const pageHtml = src.split('function page(opts')[1];

test('muc 1: /p /j truc tiep dung chung header/menu + hop chi tiet + OG', () => {
  assert.ok(src.includes('function page(opts = {})'));
  assert.ok(src.includes("detail: { type: 'product', data }"));
  assert.ok(src.includes("detail: { type: 'live_job', data: jData }"));
  assert.ok(src.includes('window.__BOOKAFF_DETAIL__'));
  assert.ok(src.includes('qvDirect'));
  // OG tung trang
  assert.ok(src.includes('property="og:title"'));
  assert.ok(src.includes('property="og:description"'));
  assert.ok(src.includes('property="og:image"'));
  assert.ok(src.includes('name="twitter:card"'));
  assert.ok(src.includes('rel="canonical"'));
  assert.ok(src.includes("origin + '/og/p/' + id + '.svg'"));
  assert.ok(src.includes("origin + '/og/j/' + id + '.svg'"));
  // modal co Luu + Chia se + Xem bai goc + Yeu cau
  assert.ok(src.includes("favBtn('product', x.id, x.is_favorite, true)"));
  assert.ok(src.includes("favBtn('live_job', x.id, x.is_favorite, true)"));
  assert.ok(src.includes('Xem bài gốc để liên hệ'));
  assert.ok(src.includes("icon('clipboard-list') + ' Yêu cầu</b>"));
  // header/menu/tab duoi/CSKH trong page dung chung
  assert.ok(pageHtml.includes('class="site-header"'));
  assert.ok(pageHtml.includes('id="bottom-nav"'));
  assert.ok(pageHtml.includes('supportWidgetHtml()'));
});

test('muc 2: gon chi tiet, Dang ngay dd/mm, koc_needed null khi khong neu', () => {
  assert.ok(src.includes('function cleanDesc(desc)'));
  assert.ok(src.includes('function postedDate(x)'));
  assert.ok(src.includes("'Đăng ngày ' + m[3] + '/' + m[2]"));
  assert.ok(!src.includes('Nhà bán hàng: <b>${esc(x.brand_name'));
  assert.ok(src.includes("x.koc_needed ? 'Số KOC cần: <b>' + fmt(x.koc_needed) + '</b>' : ''"));
  assert.ok(!src.includes('clamp(body.koc_needed,1,1000) || 1'));
  assert.ok(src.includes("(+body.koc_needed > 0 ? clamp(body.koc_needed,1,1000) : null)"));
  assert.ok(src.includes('Số KOC cần (để trống nếu chưa rõ)'));
  const mig = fs.readFileSync(new URL('../migration-2026-12-22-koc-needed.sql', import.meta.url), 'utf8');
  assert.ok(mig.includes('SET koc_needed=NULL'));
  const schema = fs.readFileSync(new URL('../schema.sql', import.meta.url), 'utf8');
  assert.ok(!schema.includes('koc_needed INTEGER DEFAULT 1'));
});

test('muc 3: header icon Tin nhan/Thong bao + badge, chi khi dang nhap', () => {
  assert.ok(!pageHtml.includes('data-tab="messages" onclick="setTab(\'messages\')">${lucide(\'message-circle\')} Tin nhắn'));
  assert.ok(src.includes('head-ico'));
  assert.ok(src.includes('ico-badge'));
  assert.ok(src.includes('unreadCounts.messages'));
  assert.ok(src.includes('unreadCounts.notifications'));
  assert.ok(src.includes("aria-label=\"Tin nhắn"));
  assert.ok(src.includes("aria-label=\"Thông báo"));
  // /api/me tra so chua doc
  assert.ok(src.includes("FROM messages WHERE to_user=? AND read_at IS NULL"));
  assert.ok(src.includes("FROM notifications WHERE user_id=? AND read_at IS NULL"));
});

test('muc 4: khoi KOC live o chu cai cho ho so chua dang ky, xuong duoi san pham', () => {
  assert.ok(src.includes("avatarHtml(u.source_label ? '' : u.avatar_url, u.name, u.niche, 64)"));
  assert.ok(src.includes('el.innerHTML = secProducts + secJobs;')); assert.ok(src.includes('id="home-kocs"'));
  assert.ok(src.includes('Hồ sơ tham khảo — chưa đăng ký trên BookAff'));
});

test('muc 5: footer/CSKH Messenger icon message-circle', () => {
  assert.ok(!src.includes("lucide('book-open')} Chat Facebook"));
  assert.ok(!src.includes("icon('book-open')} Chat Facebook"));
  assert.ok(src.includes("${lucide('message-circle')} Chat Facebook / Messenger"));
});
