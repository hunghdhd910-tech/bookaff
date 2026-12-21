// Sua tiep 22/12: header search icon, the san pham gon, CSKH tron 48, modal yeu cau + pushState, trang chu gon, icon job.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
const pageHtml = src.split('function page(opts')[1];

test('muc 1: header may tinh tim kiem thu thanh icon, bam mo rong, Esc/bam ngoai thu lai', () => {
  assert.ok(pageHtml.includes('id="header-search-btn"'));
  assert.ok(pageHtml.includes('onclick="toggleHeaderSearch(event)"'));
  assert.ok(pageHtml.includes('class="header-search-box"'));
  assert.match(pageHtml, /\.header-search-box\{display:none;position:absolute/);
  assert.match(pageHtml, /\.header-search\.open \.header-search-box\{display:block\}/);
  assert.ok(src.includes('window.toggleHeaderSearch'));
  assert.ok(src.includes('window.closeHeaderSearch'));
  assert.ok(src.includes("if (hs && !hs.contains(e.target)) closeHeaderSearch();"));
  assert.ok(src.includes("if (e.key === 'Escape') { closeHeaderSearch();"));
  // menu Job Live con nguyen, header 1 hang
  assert.ok(pageHtml.includes('data-tab="live"'));
  assert.match(pageHtml, /\.header-inner\{[^}]*display:flex/);
  // mobile: an nut icon, o tim kiem hien san
  assert.match(pageHtml, /#header-search-btn\{display:none\}/);
});

test('muc 2: the san pham nut Chi tiet nowrap, Chua xac thuc canh brand 1 lan', () => {
  assert.ok(src.includes('>Chi tiết</button>'));
  assert.ok(!src.includes('>Xem chi tiết</button>'));
  assert.match(pageHtml, /\.p-detail\{white-space:nowrap/);
  assert.ok(src.includes('class="p-brand-name"'));
  assert.ok((src.match(/p-unverified">Chưa xác thực/g) || []).length >= 1); // the + modal chi tiet
  assert.match(pageHtml, /\.p-brand\{display:flex;align-items:center;gap:8px\}/);
});

test('muc 3: CSKH tron 48px chi icon, cao hon tab duoi 16px mobile', () => {
  assert.match(src, /#cskh-btn\{position:fixed;right:18px;bottom:20px;z-index:72;width:48px;height:48px;min-height:48px;padding:0;border:0;border-radius:50%/);
  assert.match(src, /#cskh-btn\{right:12px;bottom:calc\(80px \+ env\(safe-area-inset-bottom\)\)\}/);
  assert.ok(src.includes('aria-label="Chăm sóc khách hàng">${lucide(\'headset\')}</button>'));
  assert.ok(!src.includes("${lucide('headset')} CSKH</button>"));
});

test('muc 4: modal Yeu cau, pushState /p /j, an uoc tinh khi khong gia, dau cach', () => {
  assert.ok(src.includes("icon('clipboard-list') + ' Yêu cầu</b>"));
  assert.ok(src.includes('Follower tối thiểu:'));
  assert.ok(src.includes('Số KOC cần:'));
  assert.ok(src.includes('Hạn đăng ký:'));
  assert.ok(src.includes('Quyền sử dụng nội dung:'));
  assert.ok(src.includes("history.pushState({ bookaffQv: type + ':' + id }, '', path)"));
  assert.ok(src.includes("window.addEventListener('popstate'"));
  assert.ok(src.includes('if (wasQv && qvPushed) { qvPushed = false; history.back(); }'));
  assert.match(src, /function calcHtml\(p, prefix\) \{\s*if \(!p\.price\) return '';/);
  assert.ok(!src.includes("'· Mẫu miễn phí'"));
  assert.ok(src.includes("badge-free")); // mau free hien dang badge rieng, khong con chuoi '· Mau mien phi'
});

test('muc 5: bo tim kiem hero + loi tat, the job live icon theo loai', () => {
  assert.ok(!pageHtml.includes('id="global-search"'));
  assert.ok(!pageHtml.includes('id="quick-actions"'));
  assert.ok(src.includes('function jobIconName(j)'));
  assert.ok(src.includes('function jobThumb(j, size)'));
  assert.ok(src.includes("return 'clapperboard'"));
  assert.ok(src.includes("return 'wifi'"));
  assert.ok(src.includes("return 'store'"));
  assert.ok(src.includes('jobThumb(j, 56)'));
  assert.ok(!src.includes("avatarHtml('', j.title, j.category, 56)"));
  for (const ico of ['wifi', 'shirt', 'dumbbell', 'baby', 'utensils', 'smartphone', 'heart-pulse', 'music', 'gem', 'user-round', 'clipboard-list'])
    assert.ok(src.includes(`'${ico}':`), 'thieu icon ' + ico);
});

test('xac nhan con ban 2 ngay: lifecycle, endpoint, banner, cron + lazy', () => {
  assert.ok(src.includes('async function runListingLifecycle(env, force)'));
  assert.ok(src.includes("datetime('now','-2 days')"));
  assert.ok(src.includes("delete_after_at=datetime('now','+24 hours')"));
  assert.ok(src.includes("COALESCE(source_label,'')=''"));
  assert.ok(src.includes('/confirm$/'));
  assert.ok(src.includes("body.action === 'stop'"));
  assert.ok(src.includes('confirm-banner'));
  assert.ok(src.includes('Còn bán / còn tuyển'));
  assert.ok(src.includes('Ngừng rồi'));
  assert.ok(src.includes('async scheduled(event, env, ctx)'));
  assert.ok(src.includes("'/api/dashboard'"));
  const mig = fs.readFileSync(new URL('../migration-2026-12-22-confirm.sql', import.meta.url), 'utf8');
  assert.ok(mig.includes('ALTER TABLE products ADD COLUMN last_confirmed_at'));
  assert.ok(mig.includes('ALTER TABLE live_jobs ADD COLUMN auto_hidden_at'));
  const wr = fs.readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  assert.ok(wr.includes('crons = ["0 * * * *"]'));
});
