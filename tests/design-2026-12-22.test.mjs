// Design system dot 1/2/5 (2026-12-22): tokens, Be Vietnam Pro, Lucide, product card.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
const pageHtml = src.split('function page(opts')[1];

test('design tokens + typography + radius/shadow', () => {
  for (const t of ['--brand:#FE2C55', '--brand-2:#25F4EE', '--ink:#111318', '--muted:#6B7280',
    '--line:#ECEDF0', '--bg:#F7F7F9', '--card:#FFFFFF', '--success:#16A34A', '--warn:#F59E0B'])
    assert.ok(pageHtml.includes(t), t);
  assert.match(pageHtml, /body\{font-size:15px/);
  assert.match(pageHtml, /main h2\{font-size:22px;font-weight:700\}/);
  assert.match(pageHtml, /\.hero h2\{font-size:32px;font-weight:700\}/);
  assert.match(pageHtml, /\.hero h2\{font-size:26px\}/);
  assert.match(pageHtml, /\.card h3,\.card h4,\.mini-card b\{font-size:16px;font-weight:600/);
  assert.match(pageHtml, /--shadow-card:0 1px 2px rgba\(0,0,0,\.04\),0 4px 16px rgba\(0,0,0,\.04\)/);
  assert.match(pageHtml, /\.card:hover,\.mini-card:hover\{transform:translateY\(-2px\)/);
  assert.match(pageHtml, /button\{[^}]*border-radius:12px/);
  assert.match(pageHtml, /\.badge\{border-radius:999px/);
});

test('dark mode tokens', () => {
  assert.match(pageHtml, /html\[data-theme="dark"\]\{--bg:#0F1115;--card:#171A21/);
});

test('Be Vietnam Pro loaded with swap, CSP allows only Google Fonts hosts', () => {
  assert.ok(src.includes('family=Be+Vietnam+Pro:wght@400;500;600;700&display=swap'));
  assert.ok((src.match(/Be\+Vietnam\+Pro/g) || []).length >= 3, 'main + share + auth pages');
  assert.ok(src.includes("style-src 'self' 'unsafe-inline' https://fonts.googleapis.com"));
  assert.ok(src.includes("font-src 'self' data: https://fonts.gstatic.com"));
  assert.ok(!src.includes("font-src 'self' data:;"), 'old font-src replaced');
});

test('Lucide icons inline 18px stroke 2, no system emoji left in code', () => {
  assert.ok(src.includes('const LUCIDE_PATHS'));
  assert.ok(src.includes('const ICON_PATHS'));
  assert.match(src, /stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"/);
  assert.match(pageHtml, /\.ico\{width:18px;height:18px/);
  for (const name of ['shopping-bag', 'users', 'radio', 'wallet', 'user', 'message-circle',
    'bell', 'percent', 'gift', 'share-2', 'headset', 'shield', 'circle-help', 'sliders-horizontal',
    'calendar', 'map-pin', 'badge-check', 'triangle-alert', 'sun', 'moon', 'search', 'bookmark'])
    assert.ok(src.includes("'" + name + "':"), name);
  const emoji = src.match(/[\u{1F000}-\u{1FAFF}\u2600-\u27BF\u2B00-\u2BFF]/gu) || [];
  assert.equal(emoji.length, 0, 'emoji con lai: ' + emoji.slice(0, 10).join(' '));
});

test('nav + bottom nav use mapped Lucide icons', () => {
  assert.ok(src.includes("${lucide('shopping-bag')} Sản phẩm"));
  assert.ok(src.includes("${lucide('users')} KOC"));
  assert.ok(src.includes("${lucide('radio')} Job Live"));
  assert.ok(src.includes("${icon('wallet')} Ví & Nạp tiền")); // muc 3: Vi nam trong menu avatar/... khi da dang nhap
  assert.ok(src.includes("${icon('message-circle')} Tin nhắn")); // header icon + menu ...
  assert.ok(src.includes("${icon('bell')} Thông báo"));
  assert.ok(src.includes("<span>${lucide('users')}</span>KOC"));
  assert.ok(src.includes("${lucide('headset')} CSKH") || src.includes("lucide('headset')"));
});

test('product card layout: 1:1 thumb, brand, 2-line title, badge hierarchy, footer actions', () => {
  const card = src.split('function productCard(p)')[1].split('function liveJobCard')[0];
  assert.ok(card.includes('class="card p-card"'));
  assert.ok(card.includes('brandThumb(p, brand)'));
  assert.ok(card.includes('class="p-brand"'));
  assert.ok(card.includes('class="p-title"'));
  assert.ok(card.includes('badge badge-comm'));
  assert.ok(card.includes('badge badge-free'));
  assert.ok(card.includes('badge badge-gray'));
  assert.ok(card.includes('badge badge-tet'));
  assert.ok(card.includes('≥${fmt(p.min_followers)} follower'));
  assert.ok(card.includes('class="p-unverified"'));
  assert.ok(card.includes('favIconBtn('));
  assert.ok(card.includes('shareIconBtn('));
  assert.ok(card.includes('class="p-detail"'));
  assert.ok(!card.includes('Xem bài gốc'));
  assert.ok(!card.includes('Chưa rõ'));
  // thumb: anh that hoac chu cai dau nen mau theo nganh
  assert.ok(src.includes('p-thumb-letter'));
  assert.ok(src.includes('CAT_COLORS'));
  assert.match(pageHtml, /\.p-thumb\{width:96px;height:96px;aspect-ratio:1\/1/);
  assert.match(pageHtml, /\.p-title\{[^}]*-webkit-line-clamp:2/);
  assert.match(pageHtml, /\.badge-comm\{background:var\(--brand\);color:#fff/);
  assert.match(pageHtml, /\.icon-btn\{width:44px;height:44px;min-height:44px/);
  assert.match(pageHtml, /\.p-detail\{min-height:48px/);
});

test('product grid 1/2/3 cols + skeleton matches card', () => {
  assert.match(pageHtml, /\.grid-products\{grid-template-columns:1fr\}/);
  assert.match(pageHtml, /@media \(min-width:641px\)\{\.grid-products\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)\}\}/);
  assert.match(pageHtml, /@media \(min-width:1025px\)\{\.grid-products\{grid-template-columns:repeat\(3,minmax\(0,1fr\)\)\}\}/);
  assert.ok(src.includes("skeletonHtml(6, tab)"));
  assert.ok(src.includes('grid grid-products" id="list-grid"'));
  const sk = src.split('function skeletonHtml')[1].split('function loadMoreHtml')[0];
  assert.ok(sk.includes('p-card skeleton-card') && sk.includes('p-thumb'));
});

test('home curated products reuse productCard; detail keeps source link + apply', () => {
  const home = src.split('async function loadHomeCurated()')[1].split('function relDate')[0];
  assert.ok(home.includes('productCard(p)'));
  assert.ok(home.includes("icon('percent') + ' Sản phẩm hoa hồng cao'"));
  const qv = src.split('window.quickView')[1].split('if (!window.__bookaffChrome)')[0];
  assert.ok(qv.includes('Xem bài gốc để liên hệ'));
  assert.ok(qv.includes('Đăng ký review sản phẩm này'));
});
