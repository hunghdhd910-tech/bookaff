// Regression tests for Quang's 2026-12-22 fix list (curated grid, reference labels,
// hide unknown fields, delayed role picker, wallet hidden for guests, OG, 30-day hide).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
const pageHtml = src.split('function page()')[1];

test('batch8 CSS lives in main page: curated grid 3 cols desktop, 2 cols <=900px, normal see-all button', () => {
  assert.match(pageHtml, /\.mini-row\{display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(pageHtml, /@media \(max-width:900px\)\{\.mini-row\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)\}\}/);
  assert.match(pageHtml, /\.mini-card\{display:flex;flex-direction:column/);
  assert.match(pageHtml, /a\.mini-card\{text-decoration:none\}/);
  assert.match(pageHtml, /\.curated-head \.btn-xl\{min-height:48px/);
  assert.ok(!pageHtml.includes('.curated-head .btn-xl{width:100%}'));
  // wallet/dark/toast/search CSS also on main page now
  assert.match(pageHtml, /\.wallet-balance\{display:flex/);
  assert.match(pageHtml, /#toast-root\{position:fixed/);
  assert.match(pageHtml, /#gs-results\{position:absolute/);
});

test('community KOCs labeled reference-only, neutral live wording', () => {
  assert.ok(src.includes('Hồ sơ tham khảo — chưa đăng ký trên BookAff'));
  assert.ok(src.includes('Có hoạt động live (theo kênh)'));
  const home = src.split('async function loadHomeCurated()')[1].split('function relDate')[0];
  assert.ok(home.includes('Hồ sơ tham khảo — chưa đăng ký trên BookAff'));
  assert.ok(!home.includes("' · Nhận live'"), 'home KOC cards must not claim Nhận live for community profiles');
  const card = src.split('function userCard(u)')[1].split('function productCard')[0];
  assert.ok(card.includes('Có hoạt động live (theo kênh)'));
  assert.ok(!card.includes('Chưa rõ nhận live'));
});

test('no Chua ro / Chua neu on home curated, search, product/job/KOC cards', () => {
  const home = src.split('async function loadHomeCurated()')[1].split('function relDate')[0];
  assert.ok(!home.includes('Chưa rõ') && !home.includes('Chưa nêu'));
  const job = src.split('function liveJobCard(j)')[1].split('window.showApplyForm')[0];
  assert.ok(!job.includes('Chưa rõ'), 'job card hides unknown fields');
  const prod = src.split('function productCard(p)')[1].split('function liveJobCard')[0];
  assert.ok(!prod.includes('Chưa rõ'));
  const user = src.split('function userCard(u)')[1].split('function productCard')[0];
  assert.ok(!user.includes('Chưa rõ'), 'KOC card hides unknown fields');
});

test('role picker delayed until scroll >600px or 10s, once, no modal overlap', () => {
  assert.ok(!src.includes('if (!me && !rolePref) showRolePicker();'));
  assert.match(src, /window\.scrollY > 600/);
  assert.match(src, /setTimeout\(maybeRole, 10000\)/);
  assert.match(src, /root\.innerHTML\.trim\(\)\) return;/);
});

test('wallet nav hidden for guests in UI, API still 401', () => {
  assert.match(src, /<button class="more-item" data-tab="wallet" id="wallet-nav" onclick="menuGo\('wallet'\)">/); // muc 3: Vi chi render trong menu khi da dang nhap (nhanh me), khach khong co
  assert.match(src, /id="wallet-bottom" style="display:none"/);
  assert.match(src, /w\.style\.display = me \? '' : 'none'/);
  assert.match(src, /path === '\/api\/wallet' && method === 'GET'\) \{\s*\n\s*if \(!me\) return err\('Chưa đăng nhập', 401\);/);
});

test('save opportunity button for guests and logged-in, saved list in dashboard', () => {
  assert.ok(src.includes("icon('heart') + ' Lưu cơ hội'") || src.includes('Lưu cơ hội'));
  assert.ok(src.includes('Đã lưu cơ hội'));
  assert.ok(src.includes('saveOppGuest'));
  assert.ok(src.includes('Cơ hội đã lưu'));
});

test('relative date + 30-day hide from public lists, detail keeps old label', () => {
  assert.ok(src.includes('function relDate(v)'));
  assert.ok(src.includes('Bài đã quá 30 ngày'));
  assert.ok((src.match(/created_at >= datetime\('now','-30 days'\)/g) || []).length >= 6);
  assert.ok(src.includes('isOldPost(pr.created_at)'));
  assert.ok(src.includes('isOldPost(j.created_at)'));
});

test('OG image per /p /j /u with fallback SVG route', () => {
  assert.ok(src.includes("origin + '/og/p/' + id + '.svg'"));
  assert.ok(src.includes("origin + '/og/j/' + id + '.svg'"));
  assert.ok(src.includes("origin + '/og/u/' + id + '.svg'"));
  assert.match(src, /og:image:width/);
  assert.ok(!src.split('async function ogRoute')[1].split('async function shareRoute')[0].includes('zalo'));
});
