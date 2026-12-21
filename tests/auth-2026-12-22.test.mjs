// Luong dang ky/dang nhap modal + quen mat khau + dieu khoan/bao mat (22/12/2026)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
const schema = fs.readFileSync(new URL('../schema.sql', import.meta.url), 'utf8');
const mig = fs.readFileSync(new URL('../migration-2026-12-22-auth.sql', import.meta.url), 'utf8');

test('muc 1: dang ky/dang nhap modal giua man hinh, mobile full man hinh', () => {
  assert.ok(src.includes('auth-modal'));
  assert.ok(src.includes('window.showAuth'));
  assert.ok(src.includes("document.getElementById('modal-root')"));
  // khong con render form auth o duoi trang (#main)
  assert.ok(!src.includes("$('#main').innerHTML = mode === 'login'"));
  assert.ok(src.includes('.auth-back{align-items:center'));
  assert.ok(src.includes('height:100dvh'));
  assert.ok(src.includes('closeAuth()'));
  assert.ok(src.includes("e.key === 'Escape' && document.querySelector('.auth-modal')"));
  // hero chon san vai tro, header de trong bat chon
  assert.ok(src.includes("showAuth('register','koc')"));
  assert.ok(src.includes("showAuth('register','seller')"));
  assert.ok(src.includes("showAuth('register')"));
});

test('muc 2: dang ky buoc 1 gon, the vai tro, mat khau >=8 hien/an, ref thu gon, dieu khoan', () => {
  assert.ok(src.includes('role-card'));
  assert.ok(src.includes('selectAuthRole'));
  assert.ok(src.includes('Có mã giới thiệu?'));
  assert.ok(src.includes('toggleRefBox'));
  assert.ok(src.includes('href="/dieu-khoan" target="_blank"'));
  assert.ok(src.includes('href="/bao-mat" target="_blank"'));
  assert.ok(src.includes('togglePw'));
  assert.ok(src.includes("'eye-off'"));
  assert.ok(src.includes('Mật khẩu cần ít nhất 8 ký tự'));
  assert.ok(src.includes('authState.busy')); // chong bam dup
});

test('muc 3: buoc hoan thien ho so theo vai tro + thanh % + de sau', () => {
  assert.ok(src.includes('showProfileStep'));
  assert.ok(src.includes('Hoàn thiện hồ sơ'));
  assert.ok(src.includes('profile-progress-fill'));
  assert.ok(src.includes('updateProfileProgress'));
  assert.ok(src.includes('finishAuth(false)')); // De sau
  assert.ok(src.includes('name="shop_url"'));
  assert.ok(src.includes('Link shop TikTok / Shopee'));
  assert.ok(src.includes('Khu vực kho'));
  assert.ok(src.includes('Số liệu tự khai'));
  assert.ok(src.includes('Zalo mặc định ẩn'));
  assert.ok(mig.includes('ADD COLUMN shop_url'));
  assert.ok(schema.includes('shop_url'));
});

test('muc 4: o so placeholder thay 0, GMV format dau cham', () => {
  assert.ok(!src.includes('<label>Follower <input name="followers" type="number" value="0">'));
  assert.ok(src.includes('formatThousands'));
  assert.ok(src.includes('72.000.000'));
  assert.ok(src.includes('parseNumInput'));
  assert.ok(!src.includes('name="quote_price" type="number" value="0"'));
});

test('muc 5: loi tieng Viet duoi tung o, server tra field', () => {
  assert.ok(src.includes('function errField'));
  assert.ok(src.includes("errField('role'"));
  assert.ok(src.includes("errField('email', 'Email này đã có tài khoản"));
  assert.ok(src.includes("errField('password', 'Mật khẩu cần ít nhất 8 ký tự.')"));
  assert.ok(src.includes("errField('ref', 'Mã giới thiệu không đúng"));
  assert.ok(src.includes('data-err='));
  assert.ok(src.includes('e.field = data.field'));
});

test('muc 6: Google/Facebook chua cau hinh thi lam mo + Sap co, khong bam duoc', () => {
  assert.ok(src.includes('btn-social-disabled'));
  assert.ok(src.includes('Sắp có'));
  assert.ok(src.includes('disabled aria-disabled="true"'));
  assert.ok(src.includes('authStatus.google_configured'));
  assert.ok(src.includes('authStatus.facebook_configured'));
});

test('muc 7: quen mat khau token mot lan, hash, het han 45 phut, trung tinh', () => {
  assert.ok(src.includes("path === '/api/forgot-password'"));
  assert.ok(src.includes("path === '/api/reset-password'"));
  assert.ok(src.includes('Nếu email tồn tại, link đặt lại đã được gửi'));
  assert.ok(src.includes('sha256Hex(token)'));
  assert.ok(src.includes('now + 45 * 60'));
  assert.ok(src.includes("DELETE FROM sessions WHERE user_id=?"));
  assert.ok(src.includes('password_reset: { ip: [5, 3600, 1800] }'));
  assert.ok(src.includes("url.pathname === '/dat-lai-mat-khau'"));
  assert.ok(src.includes('Quên mật khẩu?'));
  assert.ok(src.includes('Chưa có tài khoản?'));
  assert.ok(mig.includes('CREATE TABLE IF NOT EXISTS password_resets'));
  assert.ok(schema.includes('password_resets'));
  // email chi gui khi cau hinh that
  assert.ok(src.includes('RESEND_API_KEY'));
  assert.ok(src.includes('resetEmailConfigured'));
});

test('muc 8: trang dieu khoan + bao mat dung thuc te, link footer', () => {
  assert.ok(src.includes("url.pathname === '/dieu-khoan'"));
  assert.ok(src.includes("url.pathname === '/bao-mat'"));
  assert.ok(src.includes('Hồ sơ cộng đồng chưa xác thực'));
  assert.ok(src.includes('Cứ 2 ngày, BookAff hỏi nhà bán'));
  assert.ok(src.includes('feedback'));
  assert.ok(src.includes('Xóa tài khoản'));
  assert.ok(src.includes('<a href="/dieu-khoan">Điều khoản sử dụng</a>'));
  assert.ok(src.includes('<a href="/bao-mat">Chính sách bảo mật</a>'));
});
