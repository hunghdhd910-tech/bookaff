// Sua tiep 22/12 dot 4: khong mac dinh truong so, badge thu nhap job, an % ads,
// Yeu cau mot dong, nut chi tiet, KOC live cuoi trang chu, OG server-render.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
const schema = fs.readFileSync(new URL('../schema.sql', import.meta.url), 'utf8');
const mig = fs.readFileSync(new URL('../migration-2026-12-22-no-default-numbers.sql', import.meta.url), 'utf8');

test('muc 1: khong mac dinh thoi luong/truong so, an khi khong neu', () => {
  assert.ok(!src.includes('clamp(body.duration_min, 15, 1440) || 60'));
  assert.ok(src.includes('numOrNull(body.duration_min, 15, 1440)'));
  assert.ok(src.includes('function numOrNull'));
  assert.ok(src.includes('function decorateJob'));
  assert.ok(src.includes('function decorateProduct'));
  assert.ok(!schema.includes('duration_min INTEGER DEFAULT 60'));
  assert.ok(!schema.includes('ads_percent REAL DEFAULT 0'));
  assert.ok(!schema.includes('fee INTEGER DEFAULT 0'));
  assert.ok(mig.includes("UPDATE live_jobs SET duration_min=NULL WHERE COALESCE(source_label,'')<>''"));
  assert.ok(mig.includes('UPDATE products SET ads_percent=NULL WHERE ads_percent=0'));
  // form de trong duoc, khong gia tri mac dinh
  assert.ok(!src.includes('name="duration_min" type="number" value="120"'));
  assert.ok(src.includes('Thời lượng (phút, để trống nếu chưa rõ)'));
  assert.ok(!src.includes("me.default_ads || 5"));
  // lich that dang text tu bai goc
  assert.ok(src.includes('function parseJobMeta'));
  assert.ok(src.includes('schedule_text'));
});

test('muc 2: badge thu nhap/cat-xe noi bat chi tiet + the job', () => {
  assert.ok(src.includes('function jobPayBadge'));
  assert.ok(src.includes("icon('banknote')"));
  assert.ok(src.includes('badge badge-pay'));
  assert.ok(src.includes('.badge-pay{background:var(--brand);color:#fff'));
  assert.ok(src.includes('jobPayBadge(x)')); // chi tiet
  assert.ok(src.includes('jobPayBadge(j)')); // the Job Live
  assert.ok(src.includes("'badge-pay'")); // the trang chu
});

test('muc 3: an % ads khi chua neu ro', () => {
  assert.ok(src.includes("if (x.ads_percent) dBadges.push"));
  assert.ok(!src.includes('ads_percent || 0'));
  assert.ok(src.includes('ads_percent: numOrNull(p.ads_percent'));
});

test('muc 4: Yeu cau nhan va gia tri cung mot dong', () => {
  assert.ok(src.includes("'Follower tối thiểu: <b>'"));
  assert.ok(src.includes("'Lịch live: <b>'"));
  assert.ok(src.includes('.req-box li b{display:inline}'));
});

test('muc 5: nut chi tiet chinh full-width, Luu/Chia se chia doi, bo Quay lai', () => {
  assert.ok(src.includes('Xem bài gốc để liên hệ'));
  assert.ok(src.includes('detail-cta-row'));
  assert.ok(src.includes('grid-template-columns:1fr 1fr'));
  assert.ok(src.includes("favBtn('product', x.id, x.is_favorite, true)"));
  assert.ok(src.includes("favBtn('live_job', x.id, x.is_favorite, true)"));
  assert.ok(!src.includes('Quay lại danh sách'));
});

test('muc 6: khoi KOC co hoat dong live cuoi trang chu', () => {
  assert.ok(src.includes('id="home-kocs"'));
  const mainIdx = src.indexOf('<div id="main">');
  const kocIdx = src.indexOf('<div id="home-kocs">');
  const footerIdx = src.indexOf('<footer>', kocIdx); // footer trang chinh sau khoi KOC (trang phap ly co footer rieng o truoc trong file)
  assert.ok(mainIdx > 0 && kocIdx > mainIdx && footerIdx > kocIdx);
  assert.ok(src.includes('el.innerHTML = secProducts + secJobs;'));
});

test('muc 7: OG /p /j render phia server trong page()', () => {
  const pageFn = src.split('function page(opts')[1].split('function clientApp')[0] || '';
  assert.ok(src.includes('property="og:title"'));
  assert.ok(src.includes('property="og:description"'));
  assert.ok(src.includes('property="og:image"'));
  assert.ok(src.includes("image: image_key ? origin + '/img/' + image_key : origin + '/og/p/' + id + '.svg'"));
  assert.ok(src.includes("image: origin + '/og/j/' + id + '.svg'"));
  assert.ok(src.includes("'Thu nhập: ' + jMeta.pay_text")); // og:description job kem thu nhap that
});
