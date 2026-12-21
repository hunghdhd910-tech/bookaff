// Design system dot 3/4/6/7/8 (2026-12-22): header 1 hang, hero mobile, khoi noi bat, bo loc chip + bottom sheet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
const pageHtml = src.split('function page()')[1];

test('muc 3: header 1 hang logo | menu chu | tim kiem nho | dang nhap vien | dang ky brand', () => {
  assert.ok(pageHtml.includes('<header class="site-header"><div class="header-inner">'));
  assert.ok(pageHtml.includes('<nav class="main-nav"'));
  assert.ok(pageHtml.includes('id="header-search"'));
  assert.ok(src.includes('class="ghost btn-login-head" onclick="showAuth(\'login\')">Đăng nhập</button>'));
  assert.ok(src.includes('class="btn-register-head" onclick="showAuth(\'register\')">Đăng ký</button>'));
  // menu chu khong vien thuoc, muc dang chon gach duoi brand
  assert.match(pageHtml, /\.main-nav button\{[^}]*border-radius:0/);
  assert.match(pageHtml, /\.main-nav button\.active::after\{[^}]*background:var\(--brand\)/);
  // header sticky blur, dark mode tuong ung
  assert.match(pageHtml, /\.site-header\{position:sticky;top:0;z-index:50/);
  assert.match(pageHtml, /backdrop-filter:blur\(14px\)/);
  assert.match(pageHtml, /html\[data-theme="dark"\] \.site-header\{background:rgba\(15,17,21,\.88\)\}/);
  // khong con nav hang rieng duoi header
  assert.ok(!pageHtml.includes('<button data-tab="faq"'));
});

test('muc 3: menu ... gom Hoi dap/Doi vai tro/Doi giao dien, Vi khi dang nhap, Quan tri khi admin', () => {
  assert.ok(pageHtml.includes("lucide('ellipsis')"));
  assert.ok(src.includes("'ellipsis':"));
  assert.ok(src.includes('id="more-menu"'));
  assert.ok(src.includes("menuGo('faq')"));
  assert.ok(src.includes('showRolePicker()'));
  assert.ok(src.includes('id="theme-toggle" onclick="toggleTheme()"'));
  assert.match(src, /me\.is_admin \? `<button class="more-item" data-tab="admin" id="admin-nav"/);
  // avatar/menu tai khoan khi da dang nhap
  assert.ok(src.includes('class="account-chip" onclick="toggleMoreMenu(event)"'));
  // mobile: tab duoi 64px + safe-area, active brand, header gon (an menu chu + nut khach)
  assert.match(pageHtml, /#bottom-nav\{display:grid;[^}]*height:64px/);
  assert.match(pageHtml, /env\(safe-area-inset-bottom\)/);
  assert.match(pageHtml, /@media \(max-width:640px\)\{[\s\S]*?\.main-nav\{display:none\}/);
  assert.match(pageHtml, /\.guest-actions\{display:none\}/);
  assert.match(pageHtml, /\.more-guest-auth\{display:flex\}/);
});

test('muc 4: hero mobile gon + gradient brand-2, khoi noi bat ngay sau hero', () => {
  assert.match(pageHtml, /linear-gradient\(125deg,#111318 0%,#3A0B1A 100%\)/);
  assert.match(pageHtml, /radial-gradient\(560px 300px at 108% -12%,rgba\(37,244,238,\.30\)/);
  assert.ok(pageHtml.includes('class="hero-desc-long"'));
  assert.ok(pageHtml.includes('class="hero-desc-short"'));
  assert.match(pageHtml, /\.hero-desc-long\{display:none\}/);
  assert.match(pageHtml, /\.hero-desc-short\{display:block/);
  assert.match(pageHtml, /#site-stats\{flex-wrap:nowrap;overflow-x:auto/);
  assert.ok(pageHtml.indexOf('id="home-curated"') < pageHtml.indexOf('id="quick-actions"'),
    'curated ngay sau hero de san pham dau tien lo ra som');
});

test('muc 6: khoi noi bat cuon ngang scroll-snap mobile, luoi may tinh, Xem tat ca dang chu nho', () => {
  assert.ok(src.includes('class="see-all" onclick="seeAllCurated('));
  assert.ok(!src.includes('class="btn-xl" onclick="seeAllCurated('));
  assert.match(pageHtml, /\.see-all\{background:transparent/);
  assert.match(pageHtml, /\.mini-row\{display:flex;overflow-x:auto;scroll-snap-type:x mandatory/);
  assert.match(pageHtml, /\.mini-row>\*\{flex:0 0 82%;scroll-snap-align:start\}/);
  assert.match(pageHtml, /\.mini-row\{grid-template-columns:repeat\(3,minmax\(0,1fr\)\)\}/);
  assert.match(pageHtml, /@media \(max-width:1024px\)\{\.mini-row\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)\}\}/);
});

test('muc 7: bo loc chip sticky duoi header + tim kiem to + bottom sheet', () => {
  assert.ok(src.includes('class="filter-bar" role="group" aria-label="Bộ lọc sản phẩm"'));
  assert.ok(src.includes('class="filter-bar" role="group" aria-label="Bộ lọc job live"'));
  assert.ok(src.includes('class="filter-bar" role="group" aria-label="Bộ lọc hồ sơ"'));
  assert.match(pageHtml, /\.filter-bar\{position:sticky;top:var\(--header-h\)/);
  assert.match(pageHtml, /\.filter-search input\[type=search\]\{[^}]*min-height:56px/);
  assert.ok(src.includes("openFilterSheet('products')"));
  assert.ok(src.includes("openFilterSheet('live')"));
  assert.ok(src.includes("openFilterSheet('users')"));
  assert.ok(src.includes('Áp dụng bộ lọc'));
  assert.ok(src.includes('Xóa lọc'));
  assert.ok(src.includes('filter-count'));
  // chip loc ngay: mua/nganh/sap xep/mau free
  for (const fn of ['setSeason(', 'setCategory(', 'setProductSort(', 'toggleFreeSample()',
    'setLiveOnline(', 'setLiveSort(', 'setUserNiche(', 'setUserSort('])
    assert.ok(src.includes(fn), fn);
  assert.match(pageHtml, /\.filter-bar \.chip\.active\{background:var\(--brand\)/);
});

test('muc 8: hover/active/focus-visible, vung bam >=44px mobile, role picker giu quy tac', () => {
  assert.match(pageHtml, /button:active[^{]*\{transform:scale\(\.985\)\}/);
  assert.match(pageHtml, /button:focus-visible,a:focus-visible/);
  assert.match(pageHtml, /@media \(max-width:640px\)\{[\s\S]*?button\{min-height:44px\}/);
  assert.match(src, /window\.scrollY > 600/);
  assert.match(src, /setTimeout\(maybeRole, 10000\)/);
});
