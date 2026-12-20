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

## Tính năng đợt 2 — 2026-12-21 (admin, pipeline, hiệu quả, thư viện nội dung)

- **Trang quản trị** (tab "🛡️ Quản trị", chỉ hiện với admin): thống kê tổng; duyệt/từ chối
  claim hồ sơ cộng đồng (duyệt thì gộp hồ sơ cộng đồng vào tài khoản chủ kênh, ẩn hồ sơ
  cộng đồng trùng, cấp badge xác thực); duyệt hoàn credit (hoàn credit test + đóng quyền
  xem liên hệ); xử lý báo cáo nội dung (ẩn hồ sơ/đóng sản phẩm/job) và báo cáo feedback
  (ẩn feedback); cấp/gỡ badge xác thực, ẩn/hiện hồ sơ thủ công.
- **Cách kích hoạt admin (chủ BookAff)**: đăng ký/đăng nhập tài khoản của mình trên web →
  vào "Khu vực của tôi" → nhập **mã kích hoạt admin dùng 1 lần** (mã được gửi riêng cho chủ
  web, chỉ bản băm SHA-256 lưu trong D1 `app_settings`, không có trong code/GitHub).
  Kích hoạt xong mã hết hiệu lực, tab Quản trị mở. Ngoài ra có thể cấu hình biến môi trường
  `ADMIN_EMAILS` (danh sách email cách nhau dấu phẩy) cho Worker.
- **Pipeline hợp tác**: đã chốt → đã gửi mẫu (shop) → KOC nộp draft → shop góp ý/sửa →
  đã đăng (KOC) → hoàn thành; timeline + ghi chú + quyền dùng nội dung trong dashboard,
  đối tác nhận thông báo mỗi lần đổi trạng thái.
- **Báo cáo hiệu quả tự khai**: KOC nộp link video + views/đơn/GMV cho từng hợp tác;
  nhà bán hàng xác nhận thì số liệu mới hiện trên hồ sơ KOC (tổng video/đơn/GMV/views
  đã xác nhận) và dùng để xếp hạng KOC theo hiệu quả (`sort=performance`).
- **Thư viện nội dung KOC**: video hợp tác đã xác nhận tự vào thư viện kèm quyền sử dụng;
  KOC tự thêm tối đa 50 video TikTok vào hồ sơ.
- **Trang chủ**: thống kê thật + KOC nổi bật + job live mới nhất; trạng thái trống có
  hướng dẫn đăng ký; giao diện responsive mobile.
- Migration: `migration-2026-12-21-features2.sql` (chỉ thêm bảng/cột: `users.is_admin/hidden`,
  pipeline trên `collaborations`, `collaboration_events`, `performance_reports`,
  `koc_contents`, `app_settings`, trạng thái duyệt cho claim/refund/báo cáo).

## Tính năng đợt 3 — 2026-12-21 (landing hồ sơ, nhắc lịch live, xuất CSV, làm mới dữ liệu)

- **Trang hồ sơ dạng landing chia sẻ** `/u/<id>`: ảnh bìa (upload trong Hồ sơ của tôi,
  lưu R2 `covers/`), avatar, thống kê follower/view/GMV/rating/hiệu quả đã xác nhận,
  gói dịch vụ, thư viện video, feedback đã hợp tác thật; shop hiện sản phẩm + job live.
  OG/Twitter meta đầy đủ (og:image từ ảnh bìa/avatar/ảnh sản phẩm), JSON-LD,
  nút mời hợp tác/xem TikTok/xem nguồn. `/p/<id>`, `/j/<id>` cũng có OG image + CTA deep-link `/?tab=...`.
- **SEO**: `/sitemap.xml` (trang chủ + hồ sơ + sản phẩm/job đang mở), `/robots.txt`
  (chặn `/api/`, khai sitemap).
- **Nhắc lịch live + Lịch live của tôi**: hợp tác job live đã chốt/ứng tuyển đã duyệt/
  job shop đăng hiện trong Khu vực của tôi kèm đếm ngược; khi mở web, hệ thống kiểm tra
  và tạo thông báo nhắc trước 24 giờ và 2 giờ (chống trùng bằng `notifications.dedupe_key`,
  không cần cron). API: `GET /api/my-live-schedule`. Giờ live hiểu theo giờ Việt Nam.
- **Xuất CSV từ trang Quản trị**: KOC, nhà bán hàng, sản phẩm, job live, hợp tác
  (`/api/admin/export/<kind>.csv`, chỉ admin, BOM cho Excel tiếng Việt, chống CSV injection,
  **không xuất email/Zalo/mật khẩu**).
- **Làm mới dữ liệu thật**: đọc lại 2 group Facebook, thêm job/KOC mới chống trùng
  `source_url`/handle (`import-facebook-new.py`, dữ liệu ở `research/*-new.json`),
  gắn nhãn chưa xác thực, không SĐT/Zalo/email.
- **Hiệu năng/mobile**: bỏ truy vấn yêu thích lặp trong vòng lặp sản phẩm/job live,
  index mới, ảnh lazy-load, input 16px chống iOS zoom, nút chạm ≥40px, cache ngắn cho
  trang chia sẻ/sitemap, header bảo mật cơ bản, validate giờ live + clamp số khi đăng job.
- Migration: `migration-2026-12-21-features3.sql` (`users.cover_key`,
  `notifications.dedupe_key` + unique index, các index hiệu năng). Deploy bằng
  `deploy-features.py` (đã trỏ sang migration đợt 3).

## Tính năng đợt 4 — 2026-12-21 (cảnh báo phù hợp, giới thiệu, onboarding, lịch trống, PWA, chống spam)

- **Cảnh báo việc/KOC phù hợp** (`match_alerts`, tối đa 10/người, bật/tắt/xóa trong
  Khu vực của tôi): KOC lưu ngành + hoa hồng tối thiểu + yêu cầu follower tối đa +
  có nhận job live hay không → có sản phẩm/job live mới khớp thì nhận thông báo
  trong web (job live chỉ báo cho KOC đã chọn nhận live và hồ sơ bật Nhận live).
  Nhà bán hàng lưu ngành + follower tối thiểu + KOC phải nhận live hay không →
  có KOC mới đăng ký/cập nhật hồ sơ khớp thì nhận thông báo. Chống báo trùng
  bằng `notifications.dedupe_key`.
- **Giới thiệu bạn bè** (`referrals`, `users.referral_code/referred_by`): mỗi tài
  khoản có mã + link riêng `/?ref=BAxxxxxx` trong Khu vực của tôi kèm thống kê
  lượt giới thiệu/credit đã nhận. Bạn bè đăng ký qua link (form đăng ký tự điền
  mã) thì **cả hai nhận 5 credit test** (ghi rõ credit test, không phải tiền mặt);
  mã sai/hồ sơ cộng đồng/tự giới thiệu không được thưởng, mỗi người chỉ được
  giới thiệu 1 lần.
- **Onboarding hoàn thiện hồ sơ**: checklist + thanh tiến độ % + gợi ý bước tiếp
  theo trong Khu vực của tôi. KOC: avatar, ảnh bìa, ngành, khu vực, TikTok, giới
  thiệu, Zalo ẩn, gói dịch vụ đầu tiên, video thư viện, lịch trống, cảnh báo.
  Shop: avatar, ảnh bìa, ngành, khu vực, TikTok, giới thiệu, Zalo ẩn, sản phẩm
  đầu tiên, job live đầu tiên, cảnh báo KOC.
- **Lịch trống KOC** (`availability_slots`): KOC đánh dấu ngày + khung giờ
  (sáng/chiều/tối/đêm) trong 30 ngày tới, tự bật Nhận live; lịch hiện trên thẻ
  KOC và trang hồ sơ chia sẻ `/u/<id>`; mục KOC lọc được theo "Trống lịch ngày"
  (`GET /api/users?role=koc&available_date=YYYY-MM-DD`).
- **Chia sẻ nhanh + PWA**: nút Chia sẻ (Web Share API) / Facebook / Zalo / Copy
  link kèm nội dung mẫu cho hồ sơ, sản phẩm, job live và link giới thiệu (chỉ mở
  trang chia sẻ khi người dùng bấm, không tự gửi tin ra ngoài). PWA:
  `/manifest.webmanifest`, `/icon-192.png`, `/icon-512.png`, service worker
  `/sw.js` (cache vỏ app, không cache API) — cài được lên màn hình chính.
- **Chống spam/bảo mật** (`rate_limits`): giới hạn tần suất theo tài khoản + IP
  (IP chỉ lưu bản băm SHA-256): đăng ký 10/giờ/IP, đăng nhập 30/15 phút/IP,
  đăng sản phẩm/job 20/ngày/tài khoản, nhắn tin 60/giờ/tài khoản, ứng tuyển/mời
  30/ngày/tài khoản; vượt giới hạn bị tạm khóa (HTTP 429) 15–60 phút. Kiểm tra
  lại: API danh sách/hồ sơ không lộ email, Zalo, credit của người khác; hồ sơ
  cộng đồng không mở liên hệ được.
- Migration: `migration-2026-12-21-features4.sql` (chỉ thêm bảng/cột:
  `match_alerts`, `referrals`, `availability_slots`, `rate_limits`,
  `users.referral_code/referred_by` + index). Deploy bằng `deploy-features.py`
  (migration → upload Worker giữ bindings DB+IMAGES → smoke test).

## Dữ liệu đợt 5 — 2026-12-21 (cơ hội hợp tác cộng đồng + thêm KOC TikTok)

- **Cơ hội hợp tác từ cộng đồng**: bài brand/shop đăng tuyển KOC review/affiliate
  trong group Facebook Booking KOC/KOL Review TikTokshop được tổng hợp thành
  mục sản phẩm gắn tài khoản hệ thống `[Cộng đồng] Cơ hội hợp tác Facebook`,
  nhãn "Từ group Facebook · Chưa xác thực" + link bài gốc, liên hệ qua bài gốc
  (không ứng tuyển nội bộ, API chặn ứng tuyển). `products` thêm cột
  `brand_name`, `source_url`, `source_label`
  (`migration-2026-12-21-features5.sql`). % hoa hồng/% ads/giá/follower chỉ
  điền khi bài nêu rõ, còn lại hiển thị "chưa nêu". Đợt này thêm 30 cơ hội
  (22 bài nêu tên thương hiệu/shop, 10 bài nêu % hoa hồng, 4 bài nêu % ads,
  20 bài có mẫu miễn phí).
- **KOC TikTok bổ sung** 15 hồ sơ ngành thời trang nam/nữ và thể thao/fitness,
  nhãn "Từ TikTok · Chưa xác thực", chống trùng handle. Tổng dữ liệu thật:
  62 KOC, 30 cơ hội hợp tác cộng đồng, 30 job live, 0 shop đăng ký.
- Import bằng `import-community.py` (chống trùng source_url/handle, không
  SĐT/Zalo/email). File Excel chi tiết cập nhật theo dữ liệu trên web.

## Nâng cấp giao diện — 2026-12-21 (button theo cấp độ + tác vụ nhanh)

- **Hệ thống button 3 cấp, càng quan trọng càng to**: nút chính (Đăng ký, Đăng
  sản phẩm/job live, Ứng tuyển, Mời hợp tác, Mở liên hệ, Gửi tin nhắn, Duyệt)
  cao 52–60px, chữ 16–18px đậm, màu gradient hồng, bo góc 14–16px, bóng nhẹ,
  full-width trong thẻ/form và trên mobile; nút phụ (Xem hồ sơ, Xem nhanh, Lọc,
  Chia sẻ, Yêu thích) cao 44px viền nhạt; nút nhỏ ít quan trọng (Báo cáo, Xóa,
  Đóng đăng ký, Bỏ lưu, Đăng xuất) cao 36px, chữ 13px, màu nhạt. Menu chính
  dạng pill 48–50px, chip lọc nhanh 44px, vùng chạm tối thiểu 44px cho nút
  chính/phụ, focus ring rõ cho bàn phím.
- **Hero trang chủ** gradient tối với thống kê thật dạng thẻ số (KOC, KOC nhận
  live, job live, cơ hội/sản phẩm, hợp tác) và 2 nút chính lớn theo vai trò:
  khách thấy "Tôi là KOC" / "Tôi là nhà bán hàng" (mở form đăng ký chọn sẵn
  vai), shop thấy Đăng sản phẩm / Đăng job live, KOC thấy Tìm sản phẩm /
  Ứng tuyển job live.
- **Tác vụ nhanh (quick actions)** thẻ lớn theo vai trò ở trang chủ và đầu
  Khu vực của tôi; **nút nổi "Đăng tin nhanh"** cho nhà bán hàng (mở menu
  Đăng sản phẩm / Đăng job live), KOC có nút nổi Tìm job live; nút cuộn lên
  đầu trang; phím tắt `/` hoặc `Ctrl+K` nhảy tới ô tìm kiếm, `Esc` đóng hộp
  thoại.
- **Chip lọc nhanh**: sản phẩm (hoa hồng từ 10%, mẫu miễn phí, mùa đông/hè),
  KOC (nhận live, follower 100K/1 triệu, hiệu quả đã xác nhận), job live
  (online, tại shop, cát-xê cao) + bỏ lọc nhanh.
- **Xem nhanh (quick view)**: nút 👁️ trên thẻ KOC/sản phẩm/job live mở hộp
  thoại tóm tắt kèm nút chính lớn mở trang đầy đủ/bài gốc, đóng bằng ✕, bấm
  nền hoặc Esc; trên mobile hộp thoại trượt từ dưới.
- Thẻ nội dung bo góc 18px, bóng + hover nhấc nhẹ, trạng thái trống có biểu
  tượng và nút hành động lớn, form input cao 48px chữ 16px, trang chia sẻ
  `/u /p /j` nút CTA chính cao 58px. Service worker cache `bookaff-v5-ui`.
