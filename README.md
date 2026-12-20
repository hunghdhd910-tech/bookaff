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

## Tính năng đợt 2026-12-21 (tham khảo BookMau, ACCESSTRADE, Ecomobi, Hiip, TikTok Shop Affiliate, Collabstr, Aspire, Upfluence, Insense — xem `research/competitor-features.md`)

- **Tìm kiếm/lọc/sắp xếp nâng cao**: sản phẩm (từ khóa, hoa hồng tối thiểu, mẫu miễn phí, sắp xếp hoa hồng/ads/đã bán/giá), KOC/nhà bán hàng (từ khóa, ngành, follower tối thiểu, nhận live, sắp xếp follower/GMV/view/đánh giá), job live (từ khóa, online/tại shop, sắp xếp sắp diễn ra/cát-xê/hoa hồng).
- **Gói dịch vụ KOC giá upfront** (`koc_packages`, học Collabstr/BookMau): KOC tự tạo tối đa 10 gói video/live/combo, hiện trên hồ sơ.
- **Brief chuẩn + ứng tuyển có cấu trúc** (học ACCESSTRADE/Aspire/Hiip): sản phẩm có thông điệp chính, lưu ý nên/không nên, quyền dùng nội dung; ứng tuyển kèm concept, báo giá, link video mẫu.
- **Mời KOC hợp tác** (học TikTok Targeted Plan): nhà bán hàng mời KOC đã đăng ký vào sản phẩm/job live, KOC chấp nhận là chốt hợp tác.
- **Nhắn tin nội bộ + thông báo trong web**: nhắn được sau khi mở liên hệ hoặc chốt hợp tác; thông báo ứng tuyển/duyệt/lời mời/tin nhắn/feedback.
- **Lưu yêu thích, thống kê dashboard, lịch live sắp tới, gợi ý KOC theo ngành sản phẩm / gợi ý sản phẩm-job cho KOC.**
- **Đóng/mở lại đăng ký** sản phẩm và job live (học BookMau xác nhận chốt/đóng yêu cầu).
- **Nhận hồ sơ cộng đồng (claim)**: chủ kênh gửi minh chứng, quản trị viên xét trước khi gộp — không tự động gộp để tránh mạo danh.
- **Yêu cầu hoàn credit kèm minh chứng** (học BookMau) khi liên hệ sai/không phản hồi; credit vẫn là credit test.
- **Báo cáo nội dung** (hồ sơ/sản phẩm/job live), **trang Hỏi đáp & điều khoản/bảo mật**.
- **Trang chia sẻ công khai có SEO/OG**: `/u/<id>` hồ sơ, `/p/<id>` sản phẩm, `/j/<id>` job live; nút Chia sẻ copy link trên thẻ.
- **Bảo mật**: API hồ sơ dùng whitelist (không lộ email/credit/Zalo người khác), chặn mở liên hệ hồ sơ cộng đồng, kiểm tra link http/https, chống trừ credit âm.
- Migration: `migration-2026-12-21-features.sql` (chạy từng câu, ALTER trùng cột thì bỏ qua). Bảng mới: favorites, koc_packages, invites, messages, notifications, claim_requests, refund_requests, content_reports; cột mới: users.area/verified, products.key_message/dos_donts/content_rights/status, applications/live_applications.quote_price/concept/sample_link.
