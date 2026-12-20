# BookAff

Sàn kết nối **Nhà bán hàng ↔ KOC** làm affiliate TikTok: nhà bán hàng đăng sản phẩm
theo mùa (đông/hè/xuân/thu/quanh năm) với % hoa hồng, % ads, mẫu miễn phí, Spark Ads;
Thẻ sản phẩm hiển thị rõ nhà bán hàng (tên shop, rating, số sản phẩm, bấm xem hồ sơ shop).
KOC đăng ký review; hai bên hợp tác trực tiếp và **feedback kín 2 chiều**
(đủ hai bên mới hiện công khai, kèm sao trung bình, % muốn hợp tác lại,
nhãn "Đã hợp tác thật"). Mở liên hệ Zalo bằng credit.

## Kiến trúc

- `worker.js` — 1 Cloudflare Worker duy nhất: phục vụ giao diện tiếng Việt + API JSON.
  Mật khẩu hash bằng WebCrypto PBKDF2 + salt, session cookie HttpOnly.
- `schema.sql` — schema D1 (users, sessions, products, applications,
  live_jobs, live_applications, collaborations, feedbacks, contact_unlocks, reports).
- KOC khai báo có nhận livestream hay không (`users.accepts_live`), badge "Nhận live"
  trên hồ sơ và lọc KOC theo nhận live. Mục **Job Live**: nhà bán hàng đăng job
  livestream (giờ live, thời lượng, online/tại shop, cát-xê, % hoa hồng live),
  KOC nhận live ứng tuyển, duyệt xong tạo hợp tác + feedback 2 chiều như sản phẩm.
- D1 database: `bookaff-db` (binding `DB`, xem `wrangler.toml`).
- Ảnh sản phẩm/avatar: R2 bucket `bookaff-images` (binding `IMAGES`),
  upload qua `POST /api/upload?kind=product&product_id=...` hoặc `?kind=avatar`
  (đăng nhập, JPG/PNG/WebP/GIF, tối đa 5MB), phục vụ qua route `/img/<key>`.
  Key ảnh lưu trong D1 (`products.image_key`, `users.avatar_key`).
- URL hiện tại: https://bookaff.bookaff.workers.dev

> **Trạng thái R2:** đã bật R2, bucket `bookaff-images` đã tạo và Worker
> đã deploy kèm binding `IMAGES` (2026-12-21). Upload ảnh sản phẩm đã
> test thật trên URL public: upload PNG, tải lại qua `/img/<key>` đúng
> content-type, sản phẩm hiển thị `image_url`; dữ liệu/ảnh test đã xóa sạch.

## Chạy local

```bash
npm i -g wrangler   # hoặc dùng npx wrangler
wrangler d1 execute bookaff-db --local --file=schema.sql
wrangler dev
```

## Deploy

```bash
wrangler login
wrangler d1 execute bookaff-db --remote --file=schema.sql   # chỉ lần đầu / khi đổi schema
wrangler r2 bucket create bookaff-images                    # sau khi đã bật R2 trong Dashboard
wrangler deploy
```

Không commit secret/token: `.dev.vars`, `.wrangler/` đã nằm trong `.gitignore`.
Credit hiện là credit test (tặng 10 khi đăng ký, nạp test trong app),
chưa nối cổng thanh toán thật.

## Dữ liệu cộng đồng (chưa xác thực)

Ngoài tài khoản đăng ký thật và dữ liệu demo, BookAff hiển thị hồ sơ/job lấy từ
nguồn cộng đồng công khai (group Facebook, TikTok) với cột `source_url`/`source_label`
trên `users` và `live_jobs`, badge "Từ group Facebook · Chưa xác thực" hoặc
"Từ TikTok · Chưa xác thực" kèm link bài gốc/profile. Hồ sơ cộng đồng chưa đăng ký
BookAff, không hiển thị liên hệ Zalo; job live cộng đồng liên hệ qua bài đăng gốc.

> **Dữ liệu demo đã gỡ (2026-12-21):** toàn bộ hồ sơ/sản phẩm/job live `[Demo]`
> và ảnh demo trên R2 đã bị xóa khỏi D1/R2. Web chỉ còn dữ liệu cộng đồng thật
> có nguồn (job live từ group Facebook, KOC từ group Facebook/TikTok, đều ghi rõ
> chưa xác thực/chưa đăng ký) và tài khoản đăng ký thật sau này. Sản phẩm và
> nhà bán hàng thật chưa có thì để trống.
