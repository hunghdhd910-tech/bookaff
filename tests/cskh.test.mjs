// CSKH: nut noi Zalo/Facebook cua chu BookAff + QR tu tao (khong dich vu ngoai).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../worker.js', import.meta.url), 'utf8');

test('CSKH links: Zalo 0794348386 + Messenger cua Quang', () => {
  assert.ok(src.includes("const SUPPORT_ZALO_URL = 'https://zalo.me/0794348386'"));
  assert.ok(src.includes("const SUPPORT_FB_URL = 'https://m.me/61593267052822'"));
  assert.ok(src.includes('Chat Zalo · ${SUPPORT_ZALO_PHONE}'));
  assert.ok(src.includes('Chat Facebook / Messenger'));
  assert.ok(src.includes('Sao chép số Zalo'));
  assert.ok(src.includes('Nhắn tin, BookAff phản hồi sớm nhất có thể'));
});

test('QR Zalo la SVG tinh nhung trong trang, khong gui so ra dich vu QR ngoai', () => {
  assert.match(src, /const SUPPORT_QR_SVG = '<svg class="cskh-qr-svg" viewBox="-4 -4 33 33"/);
  const block = src.split('function supportWidgetHtml()')[1].split('function supportFooterHtml()')[0];
  assert.ok(!block.includes('qrserver') && !block.includes('api.qr'));
  assert.ok(block.includes('${SUPPORT_QR_SVG}'));
});

test('nut CSKH goc phai duoi, tren tab mobile 64px, tranh nut dang noi (has-fab)', () => {
  assert.match(src, /#cskh-btn\{position:fixed;right:18px;bottom:20px;z-index:72/);
  assert.match(src, /body\.has-fab #cskh-btn\{bottom:96px\}/);
  assert.match(src, /#cskh-btn\{right:12px;bottom:calc\(80px \+ env\(safe-area-inset-bottom\)\)\}/);
  assert.match(src, /body\.has-fab #cskh-btn\{bottom:calc\(156px \+ env\(safe-area-inset-bottom\)\)\}/);
  assert.ok(src.includes("document.body.classList.toggle('has-fab', !!(fab && fab.innerHTML))"));
  // panel khong tran ngang o 390px, dark mode co mau rieng
  assert.match(src, /width:min\(340px,calc\(100vw - 24px\)\)/);
  assert.match(src, /html\[data-theme="dark"\] #cskh-panel\{background:#1a1d24/);
});

test('CSKH co o trang chinh, trang chia se /u /p /j, footer va FAQ', () => {
  assert.equal((src.match(/\$\{supportWidgetHtml\(\)\}/g) || []).length, 2);
  assert.equal((src.match(/\$\{SUPPORT_CSS\}/g) || []).length, 2);
  assert.equal((src.match(/\$\{supportFooterHtml\(\)\}/g) || []).length, 3); // trang chinh + chia se + dieu khoan/bao mat
  assert.ok(src.includes('<h3>Liên hệ & CSKH</h3>'));
  assert.ok(src.includes('https://zalo.me/0794348386" target="_blank" rel="noopener"><button class="btn-block"'));
  assert.ok(src.includes('https://m.me/61593267052822" target="_blank" rel="noopener"><button class="btn-block"'));
});
