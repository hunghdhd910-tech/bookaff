// Regression tests for Quang's 2026-12-21 fix list (mobile nav, product card, admin, categories, Tet).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
const { __test } = await import('../worker.js');

test('mobile bottom nav cannot stretch full screen (top:auto + fixed height, solid bg)', () => {
  assert.match(src, /#bottom-nav\{display:grid;[^}]*position:fixed;left:0;right:0;bottom:0;top:auto;height:64px;/);
  assert.match(src, /#bottom-nav\{display:grid;[^}]*background:#fff;/);
  assert.match(src, /main\{padding:14px 12px calc\(84px \+ env\(safe-area-inset-bottom\)\)\}/);
  assert.match(src, /html\[data-theme="dark"\] #bottom-nav\{background:#16181d;/);
});

test('product card compact: brand/commission/free sample/min followers, no Chua ro, one share button', () => {
  const card = src.split('function productCard(p)')[1].split('function liveJobCard')[0];
  assert.ok(!card.includes('Chưa rõ'), 'card must hide unknown fields');
  assert.ok(!card.includes('[Cộng đồng]') || card.includes("replace(/^\\[Cộng đồng\\]"), 'no stray [ before seller');
  assert.equal((card.match(/Chưa xác thực/g) || []).length, 1);
  assert.ok(card.includes('shareIconBtn('));
  assert.ok(!card.includes('Xem bài gốc'), 'source link only in detail');
  const share = src.split('function shareBtn(path, title)')[1].split('window.shareMenu')[0];
  assert.equal((share.match(/<button/g) || []).length, 2); // shareBtn + shareIconBtn, menu dung chung shareMenu
  assert.match(share, /shareMenu/);
});

test('admin hidden in UI and guarded server-side 401/403', () => {
  assert.match(src, /me\.is_admin \? `<button class="more-item" data-tab="admin" id="admin-nav"/); // muc 3: Quan tri chi render trong menu khi admin
  assert.match(src, /adminNav\.style\.display = me && me\.is_admin \? '' : 'none'/);
  assert.match(src, /if \(!me\) return err\('Hãy đăng nhập trước', 401\);\s*\n\s*if \(!isAdminUser\(env, me\)\) return err\('Chỉ quản trị viên BookAff', 403\);/);
});

test('collaborations stat hidden when zero', () => {
  assert.match(src, /filter\(\(\[k, v\]\) => k !== 'Hợp tác đã chốt' \|\| v > 0\)/);
});

test('categories canonicalize to ~10 standard industries', () => {
  const c = __test.canonCategory;
  assert.equal(c('Thời trang nữ'), 'Thời trang');
  assert.equal(c('Thời trang nam'), 'Thời trang');
  assert.equal(c('Chưa nêu'), 'Khác');
  assert.equal(c('Mỹ phẩm / skincare'), 'Mỹ phẩm & Làm đẹp');
  assert.equal(c('Làm đẹp'), 'Mỹ phẩm & Làm đẹp');
  assert.equal(c('Mẹ & bé / dinh dưỡng'), 'Mẹ và bé');
  assert.equal(c('Thực phẩm / quà Tết'), 'Thực phẩm');
  assert.equal(c('Idol livestream nhảy'), 'Giải trí & Idol live');
  assert.equal(c('Thể thao & Fitness'), 'Thể thao');
  assert.ok(__test.CATEGORIES.length <= 11);
});

test('Tet season exists', () => {
  assert.equal(__test.SEASONS.tet, 'Tết');
});

test('first-visit role picker with skip, persisted, change-role button', () => {
  assert.match(src, /showRolePicker/);
  assert.match(src, /Tôi là Nhà bán hàng/);
  assert.match(src, /Tôi là KOC/);
  assert.match(src, /Xem trước đã/);
  assert.match(src, /bookaff_role_pref/);
  assert.match(src, /Đổi vai trò/);
  // 2026-12-22: picker delayed until scroll >600px or 10s (see fixes-2026-12-22)
  assert.match(src, /setTimeout\(maybeRole, 10000\)/);
});
