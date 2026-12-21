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

## Đợt 6 — 2026-12-21 (KOC tự update profile + feedback nâng cấp)

- **Hồ sơ của tôi nhiều mục rõ ràng** (nút chính to theo hệ button): 1) Thông
  tin cơ bản — tên hiển thị, ngành chính/phụ, khu vực, giới thiệu; 2) Kênh
  TikTok (handle hoặc dán link kênh, tự chuẩn hóa) + follower/view/GMV **tự
  khai** (gắn nhãn "Số liệu tự khai" trên hồ sơ/landing), nhận live + lịch
  trống; 3) Liên hệ & hiển thị — Zalo với 3 mức: ẩn (chỉ hiện khi mở liên
  hệ/chốt hợp tác), hiện cho người đã mở liên hệ/đã hợp tác, công khai;
  4) Shop: % hoa hồng/% ads mặc định + chính sách hợp tác (form đăng sản phẩm
  tự điền mặc định); ảnh đại diện/logo + ảnh bìa upload (hiển thị cắt tròn/
  bìa), gói dịch vụ, thư viện video; **xem trước như người ngoài thấy**,
  thanh hoàn thiện hồ sơ, **lịch sử cập nhật** (mục nào đã sửa, khi nào).
  Hồ sơ cộng đồng claim được duyệt thì gộp cả avatar/bìa/khu vực và sửa được
  hồ sơ của mình.
- **Tài khoản**: đổi mật khẩu (đăng xuất các phiên cũ), cài đặt thông báo
  theo loại (tin nhắn, lời mời, feedback, cảnh báo, nhắc live, giới thiệu,
  mở liên hệ, hệ thống), xóa tài khoản (gõ XOA + mật khẩu, ẩn hồ sơ, đóng
  sản phẩm/job, feedback cũ giữ ẩn danh; admin không tự xóa).
- **Feedback nâng cấp**: lọc theo vai đánh giá/mức sao, sắp xếp mới nhất/
  hữu ích/sao cao-thấp, thống kê chi tiết theo từng tiêu chí + phân bổ sao,
  **phản hồi công khai** của người được đánh giá, nút **Hữu ích**, **sửa
  feedback kín trong 24 giờ trước khi phía kia gửi**, nhắc feedback qua
  thông báo khi hợp tác hoàn thành (tôn trọng cài đặt thông báo), admin
  ẩn/khôi phục feedback, nhãn "Đã hợp tác thật" — vẫn chỉ feedback được sau
  hợp tác thật và kín 2 chiều như cũ.
- **Bổ sung**: lưu tìm kiếm (tối đa 30, mở lại trong Khu vực của tôi), so
  sánh tối đa 3 KOC (bảng đối chiếu ngành/khu vực/follower/view/GMV/nhận
  live/đánh giá/gói), trang hồ sơ `/u/<id>` có **mã QR** + nút **In / lưu
  PDF**.
- Migration `migration-2026-12-21-features6.sql` chỉ thêm cột/bảng
  (`profile_history`, `feedback_helpful`, `saved_searches`, cột hồ sơ/feedback
  mới), không đụng dữ liệu thật. API mới: `GET /api/profile/preview`,
  `GET /api/profile/history`, `POST /api/account/password`,
  `POST /api/account/notification-prefs`, `POST /api/account/delete`,
  `GET|POST /api/saved-searches`, `POST /api/feedbacks/:id/reply|helpful|edit`,
  `POST /api/admin/feedbacks/:id/hide|restore`; `GET /api/feedbacks` thêm
  `from_role`, `stars`, `sort` và thống kê tiêu chí.

## Đợt 7 — 2026-12-21 (Đăng nhập Google/Facebook + nhà bán tự đăng sản phẩm)

### Đăng nhập bằng Google / Facebook

- Form đăng nhập/đăng ký có 2 nút to **Đăng nhập bằng Google** và
  **Đăng nhập bằng Facebook** cho cả KOC và nhà bán hàng.
- Người mới đăng nhập Google/Facebook lần đầu sẽ thấy màn hình chọn vai trò
  nút to: **Tôi là KOC** hoặc **Tôi là nhà bán hàng**. Nhà bán hàng được đưa
  thẳng tới form đăng sản phẩm. Avatar lấy từ Google/Facebook và lưu vào R2
  nếu tải được.
- Email đã có tài khoản BookAff thì tự liên kết vào đúng tài khoản đó,
  không tạo trùng. Đang đăng nhập vẫn liên kết thêm Google/Facebook được
  trong **Hồ sơ của tôi → Đăng nhập bằng Google / Facebook**.
- Callback kiểm tra `state` chống CSRF; Google kiểm tra token + email đã
  xác minh, Facebook kiểm tra token thuộc đúng app. Bảng `auth_identities`
  lưu provider/provider_id (một tài khoản liên kết được cả Google lẫn
  Facebook), cột `users.auth_provider/auth_provider_id` lưu nhà cung cấp
  gần nhất. Email người khác không hiển thị công khai.
- Chưa cấu hình credential thì nút vẫn hiện, bấm vào báo rõ
  "Đăng nhập Google/Facebook sắp mở, quản trị đang cấu hình" và hướng về
  đăng nhập email. Có cấu hình là chạy ngay, không cần sửa code.
  `GET /api/auth/status` cho biết Google/Facebook đã cấu hình chưa.

### Quang cần làm để bật đăng nhập thật (1 lần)

1. **Google**: vào https://console.cloud.google.com/apis/credentials
   (tạo project nếu chưa có) → **Create Credentials → OAuth client ID** →
   Application type **Web application** → Authorized redirect URIs điền đúng:
   `https://bookaff.bookaff.workers.dev/auth/google/callback`
   (nếu cần cấu hình OAuth consent screen: chọn External, điền tên app
   BookAff + email hỗ trợ, scope mặc định email/profile là đủ).
   Lấy **Client ID** và **Client Secret**.
2. **Facebook**: vào https://developers.facebook.com/apps → **Create App**
   (loại Consumer) → thêm sản phẩm **Facebook Login** → Settings của
   Facebook Login điền Valid OAuth Redirect URIs đúng:
   `https://bookaff.bookaff.workers.dev/auth/facebook/callback`
   Lấy **App ID** và **App Secret** trong App settings → Basic.
   Khi app còn ở chế độ Development, chỉ tài khoản có vai trò trong app
   đăng nhập được; muốn mọi người dùng thì chuyển app sang **Live**
   (Facebook có thể yêu cầu xét duyệt quyền email/public_profile).
3. **Đưa credential cho Muse qua kênh bảo mật** (không gửi secret vào
   chat thường): dùng trang nhập credential bảo mật của Muse, hoặc tự đặt
   biến môi trường/secret cho Worker `bookaff` trong Cloudflare Dashboard
   (Workers & Pages → bookaff → Settings → Variables and Secrets) với đúng
   4 tên: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `FACEBOOK_APP_ID`,
   `FACEBOOK_APP_SECRET` (2 secret nên đặt dạng Secret). Script deploy giữ
   nguyên secret/plain_text bindings đã đặt (`keep_bindings`), deploy lại
   không làm mất cấu hình.

### Nhà bán hàng tự đăng sản phẩm (không chờ admin duyệt)

- Đăng ký nhà bán hàng xong (email hoặc Google/Facebook) là vào thẳng form
  đăng sản phẩm. Nút **➕ Đăng sản phẩm** to nổi bật ở header, hero trang
  chủ, thẻ tác vụ nhanh, nút nổi "Đăng tin nhanh", đầu mục Sản phẩm và
  Khu vực của tôi.
- Form ngắn gọn: phần chính chỉ tên sản phẩm, ảnh, ngành, giá, % hoa hồng,
  % ads (tự điền mặc định của shop) + **xem trước thẻ sản phẩm** trực tiếp;
  phần nâng cao mở rộng gồm mùa bán, mẫu miễn phí, Spark Ads, số KOC cần,
  follower tối thiểu, lượt đã bán, link TikTok Shop, hạn đăng ký, yêu cầu,
  thông điệp chính, lưu ý nội dung, quyền dùng nội dung, mô tả.
- Đăng xong sản phẩm **hiện ngay ở mục Sản phẩm, không chờ admin duyệt**.
  Trong Khu vực của tôi, nhà bán tự **sửa** (`PUT /api/products/:id`),
  **nhân bản** (`POST /api/products/:id/duplicate`), **đóng/mở lại** đăng
  ký; ảnh sản phẩm upload R2 như cũ. Cơ hội cộng đồng không sửa/nhân bản
  được, shop khác không sửa được sản phẩm không phải của mình.
- Migration `migration-2026-12-21-features7.sql` chỉ thêm cột/bảng
  (`auth_identities`, `oauth_pending`, cột auth trên users), không đụng
  dữ liệu thật. Đợt deploy này gồm luôn đợt 6 (tự sửa profile + feedback).

### Tối ưu điện thoại (mobile)

- **Thanh điều hướng dưới cùng** trên điện thoại (≤640px): 5 mục Sản phẩm /
  KOC / Job Live / Tin nhắn / Của tôi, biểu tượng + chữ, vùng chạm 56px,
  trạng thái active rõ, chừa `safe-area-inset-bottom` cho máy tai thỏ.
  Menu ngang trên cùng ẩn trên mobile, header dính gọn.
- **Nút chính to full-width**: đăng ký/đăng nhập Google/Facebook (62px),
  đăng sản phẩm, ứng tuyển, gửi form; thẻ KOC/sản phẩm/job xếp **1 cột**
  thoáng, nút hành động trong thẻ chia lưới dễ chạm, khổ ≤380px xếp 1 cột.
- **Form nhập liệu dễ**: input chữ 16px chống iOS tự zoom, cao 52px, bàn
  phím đúng loại (số nguyên/thập phân cho giá/%/follower, email, điện
  thoại cho Zalo, URL cho link TikTok, search cho ô tìm kiếm), autocomplete
  email/tên/mật khẩu.
- **Ảnh tải nhanh**: avatar/ảnh sản phẩm `loading=lazy` + `decoding=async`,
  kích thước cố định/tỉ lệ 16:10 chống nhảy layout; ảnh lưu R2 cache dài.
- **Không tràn ngang, không che nội dung**: `overflow-x:hidden`, lưới
  `minmax(0,1fr)`, chip lọc cuộn ngang, nút nổi Đăng tin nhanh và nút lên
  đầu trang nằm trên thanh điều hướng dưới, body chừa khoảng đệm đủ.
- **Tốc độ mạng di động**: API danh sách sản phẩm/job live gộp truy vấn
  bulk (hết N+1), trang chủ cache stale-while-revalidate, PWA manifest +
  service worker `bookaff-v6-mobile` cài màn hình chính vẫn hoạt động,
  không cache API/ảnh động.

### Tốc độ tải (đo thật 21/12/2026)

- Trước tối ưu: trang chủ 0,46s, `/api/stats` 0,45s, `/api/users?role=koc`
  2,13s (188KB), `/api/products` 19,09s, `/api/live-jobs` 12,41s — nguyên
  nhân chính là truy vấn N+1 theo từng sản phẩm/job qua D1.
- Đã gộp truy vấn bulk JOIN/GROUP BY cho products/live-jobs/users, thêm
  index (`migration-2026-12-21-features8.sql`), **phân trang mặc định
  24 mục/trang + nút Xem thêm** (lọc/tìm kiếm giữ nguyên, API nhận
  `limit`/`offset`, trả `total`/`has_more`), rút gọn payload danh sách
  (mô tả/bio cắt ngắn, chi tiết xem ở trang hồ sơ/sản phẩm).
- **Cache danh sách công khai cho khách chưa đăng nhập**:
  `Cache-Control: public, max-age=20, stale-while-revalidate=120` + ETag
  (304 khi không đổi). Người đã đăng nhập luôn nhận dữ liệu tươi
  (`no-store`) nên sản phẩm mới đăng hiện ngay với nhà bán; khách thấy
  chậm nhất khoảng 20 giây. Trang chủ cache stale-while-revalidate,
  khung chờ skeleton khi tải danh sách, ảnh lazy-load.

## Bảo mật (rà soát theo giáo trình Cloudflare/BookMau, 21/12/2026)

- Backend không tin client: user/role lấy từ phiên cookie HttpOnly+Secure+SameSite=Lax; mọi API riêng tư kiểm tra đăng nhập + role + ownership theo id (chống IDOR); đăng ký/sửa hồ sơ dùng whitelist trường, không nhận `is_admin`/`credits`/`role` từ client; giá mở liên hệ cố định phía server, trừ credit bằng UPDATE có điều kiện `credits>=giá`, UNIQUE(user_id,target_id) + hoàn credit nếu gọi song song trùng (chỉ trừ 1 lần).
- JSON công khai dùng whitelist: không lộ email/Zalo/hash/token/credit người khác; Zalo chỉ hiện khi đã mở liên hệ/hợp tác hoặc chủ hồ sơ bật công khai.
- SQL tham số hóa toàn bộ, sort/filter whitelist, phân trang tối đa 100, body JSON tối đa 256KB (413), validation/clamp số liệu.
- XSS: thoát nội dung người dùng khi render, `safeUrl` chỉ nhận http/https (chặn `javascript:`); header bảo mật mọi response: HSTS, CSP (frame-ancestors none, object-src none; còn unsafe-inline cho script/style nội tuyến của Worker), nosniff, Referrer-Policy, Permissions-Policy, X-Frame-Options DENY.
- CSRF: POST/PUT/DELETE khác Origin bị chặn 403 + SameSite=Lax; không bật CORS (chỉ cùng miền).
- Upload ảnh: kiểm tra magic bytes thật (chặn file giả/SVG), tối đa 5MB, tên R2 ngẫu nhiên, xóa EXIF/XMP khỏi JPEG và chunk text/EXIF khỏi PNG, rate limit 40 ảnh/ngày/tài khoản.
- Rate limit backend theo IP+tài khoản: đăng ký, đăng nhập, đăng tin, nhắn tin, ứng tuyển, mời, mở liên hệ, upload. Audit log `audit_logs` cho mở liên hệ/hoàn credit trùng, nạp credit test, kích hoạt admin, thao tác admin. Lỗi 500 trả thông báo chung, không lộ SQL/stack.
- OAuth Google/Facebook: state chống CSRF, kiểm tra token với provider, Google bắt buộc email đã xác minh, không tự nâng admin theo email.
- Còn thiếu/chưa làm: Argon2/bcrypt (Workers không có sẵn, đang PBKDF2-SHA256 100k vòng + salt), nén/resize ảnh phía server và xóa EXIF WebP/GIF, Turnstile khi bị bot, backup D1 định kỳ + restore thử, staging riêng, CSP bỏ unsafe-inline (cần tách JS/CSS thành file riêng), 2FA cho admin.

## Đợt 8 (21/12/2026 tối): khám phá + giao diện + Ví & thanh toán

### Khám phá & giao diện
- **Tìm kiếm toàn cục** trong hero: gõ là gợi ý trực tiếp theo nhóm KOC / sản
  phẩm / job live (`/api/search`), phím ↑↓ + Enter, Esc để đóng, Ctrl+K hoặc
  `/` để nhảy tới ô tìm. Chỉ trả trường công khai, không lộ liên hệ.
- **Trang chủ chọn lọc** (`/api/home`, dữ liệu thật): Sản phẩm hoa hồng cao,
  Job live sắp diễn ra (chưa có giờ live thì hiện job mới nhất + ghi "Giờ
  live: Chưa rõ", không bịa giờ), KOC nhận live — nút "Xem tất cả" to, mở
  đúng danh sách đã lọc sẵn.
- **Máy tính hoa hồng** trên thẻ/xem nhanh sản phẩm: nhập giá bán + số đơn
  dự kiến → ước tính hoa hồng/đơn và tổng (ghi rõ là ước tính; giá hoặc %
  hoa hồng Chưa rõ thì báo chưa ước tính được).
- **Thêm vào lịch (.ics)** cho job live có giờ cụ thể; **KOC phù hợp** trên
  từng sản phẩm (gợi ý theo ngành/nhận live/follower đã biết, Chưa rõ tính
  trung lập, ghi rõ lý do, không trình bày điểm số như cam kết).
- **Dark mode** nút Sáng/Tối ở header, nhớ lựa chọn, lần đầu theo hệ điều
  hành; **toast** thay alert; thanh lọc dính khi cuộn; tôn trọng
  `prefers-reduced-motion`; skeleton + empty state giữ nguyên/nâng cấp.

### Ví & Nạp tiền — 4 phương thức (VietQR ưu tiên)
- Thứ tự hiển thị: **VietQR (mặc định, nổi bật nhất) → MoMo → VNPay →
  ZaloPay**. Chọn gói → chọn phương thức → tạo đơn có mã riêng, hết hạn
  (VietQR 24h, cổng tự động 30 phút), đếm ngược trên đơn VietQR.
- **Gói nạp mặc định** (admin sửa được trong Quản trị → Cấu hình thanh toán):
  50k=50 credit, 100k=105 (+5), 200k=220 (+10), 500k=575 (+15),
  1.000k=1.200 (+20). Dịch vụ trả credit: mở liên hệ 2 credit/lượt (giá
  phía server). Đăng ký tặng 10, giới thiệu +5 mỗi bên. Nạp test miễn phí
  đã đóng (endpoint cũ trả 410).
- **VietQR**: QR chuẩn VietQR/Napas (img.vietqr.io) điền sẵn số tiền + nội
  dung `BOOKAFF <mã đơn>`, nút sao chép số tài khoản/số tiền/nội dung.
  Tài khoản nhận cấu hình trong Quản trị (BIN + số TK + chủ TK) hoặc biến
  môi trường `VIETQR_BANK_BIN/VIETQR_ACCOUNT_NUMBER/VIETQR_ACCOUNT_NAME/
  VIETQR_BANK_NAME`. Chưa cấu hình: hiện "Đang chờ cấu hình tài khoản nhận",
  không hiện thông tin bịa. User bấm "Tôi đã chuyển khoản" → admin duyệt
  trong Quản trị → cộng credit đúng 1 lần + thông báo.
- **MoMo** (captureWallet, HMAC-SHA256), **VNPay** (redirect + IPN,
  HMAC-SHA512, amount×100), **ZaloPay** (create order + callback, Key1 ký
  request/Key2 verify callback, HMAC-SHA256): tích hợp thật theo docs từng
  cổng, bật độc lập bằng biến môi trường Cloudflare; chưa có credentials thì
  nút hiện "Sắp mở" disabled, không giả lập thành công, secret không ra
  frontend/log. Callback/IPN/return kiểm tra chữ ký + đối chiếu số tiền với
  đơn phía server; sai chữ ký/sai tiền bị từ chối + audit log. Truy vấn
  trạng thái: MoMo/ZaloPay có nút "Kiểm tra trạng thái" (query API).
- **Sổ giao dịch (ledger)** `credit_ledger`: mọi cộng/trừ (nạp, mở liên hệ,
  hoàn, tặng, giới thiệu, số dư đầu kỳ) đều ghi sổ, UNIQUE(kind,ref) +
  batch nguyên tử nên callback gọi lặp/duyệt 2 lần chỉ cộng 1 lần. Lịch sử
  giao dịch + đơn nạp hiện trong Ví. Rate limit tạo đơn 10/giờ/tài khoản.
- Hoàn credit vào ví khi dịch vụ lỗi/liên hệ sai (xét kèm minh chứng);
  credit không quy đổi tiền mặt, chính sách hoàn tiền mặt chờ chủ BookAff
  chốt và công bố riêng.

### Quang cần chuẩn bị để nhận tiền thật
1. **VietQR (dùng được ngay sau khi cấu hình)**: tài khoản ngân hàng nhận
   tiền → vào Quản trị → Cấu hình thanh toán, nhập BIN + số TK + chủ TK.
   (Cần kích hoạt admin trước nếu chưa.)
2. **MoMo**: đăng ký MoMo Business/Merchant (business.momo.vn) lấy
   Partner Code + Access Key + Secret Key → đặt biến môi trường Cloudflare
   `MOMO_PARTNER_CODE`, `MOMO_ACCESS_KEY`, `MOMO_SECRET_KEY`
   (`MOMO_ENV=sandbox` khi test).
3. **VNPay**: đăng ký merchant VNPay lấy TmnCode + HashSecret →
   `VNPAY_TMN_CODE`, `VNPAY_HASH_SECRET` (`VNPAY_ENV=sandbox` khi test).
   IPN URL khai với VNPay: `https://bookaff.bookaff.workers.dev/pay/ipn/vnpay`.
4. **ZaloPay**: đăng ký merchant ZaloPay lấy App ID + Key1 + Key2 →
   `ZALOPAY_APP_ID`, `ZALOPAY_KEY1`, `ZALOPAY_KEY2`
   (`ZALOPAY_ENV=sandbox` khi test). Callback URL:
   `https://bookaff.bookaff.workers.dev/pay/ipn/zalopay`.
   MoMo IPN tự gửi kèm khi tạo giao dịch (`/pay/ipn/momo`).
   Đăng ký merchant thường cần giấy phép kinh doanh/hộ kinh doanh + CCCD
   người đại diện + tài khoản ngân hàng. Credentials chỉ nhập qua biến môi
   trường/kênh bảo mật, không gửi trong chat.

### Test đợt 8
- `node --test tests/batch8.test.mjs` (11 test): máy tính hoa hồng, .ics,
  nhóm kết quả tìm kiếm, điểm gợi ý KOC, vector ký VNPay/MoMo/ZaloPay theo
  docs, cộng credit đúng 1 lần + từ chối không cộng (SQLite mock D1),
  dark mode/ví/VietQR có mặt, không còn `alert()`.
- Chưa test được giao dịch tiền thật qua MoMo/VNPay/ZaloPay vì chưa có
  merchant credentials; VietQR cần tài khoản nhận thật để quét thử.

- **SĐT/Zalo của hồ sơ cộng đồng**: nếu KOC tự ghi SĐT/Zalo trong bài gốc,
  số được lưu nội bộ với `contact_visibility='seller'`: khách chưa đăng
  nhập và tài khoản KOC chỉ thấy "Có SĐT/Zalo — đăng nhập nhà bán hàng để
  xem" (số không nằm trong HTML/API công khai), nhà bán hàng đã đăng nhập
  và admin thấy số đầy đủ + nút gọi/sao chép/Zalo, không trừ credit. File
  Excel chi tiết gửi chủ BookAff có cột SĐT/Zalo riêng (lấy từ
  `research/contact-overrides.local.json`, file này không đưa lên GitHub).

### Đợt sửa 2026-12-22 (bố cục trang chủ + nhãn tham khảo + ẩn trường trống)
- Nguyên nhân vỡ bố cục 3 khối nổi bật: CSS đợt 8 (`.mini-card`, `.curated-*`,
  tìm kiếm, toast, dark mode, ví) bị đặt nhầm vào template trang chia sẻ
  `/u /p /j`, trang chính không có nên thẻ hiện dạng link inline đỏ gạch chân.
  Đã đưa CSS vào trang chính; lưới thẻ 3 cột máy tính, 2 cột ≤900px (gồm
  390px), nút "Xem tất cả" kích thước thường.
- Hồ sơ cộng đồng chưa đăng ký ghi rõ "Hồ sơ tham khảo — chưa đăng ký trên
  BookAff"; nhãn live trung tính "Có hoạt động live (theo kênh)", chỉ KOC tự
  đăng ký/claim và tự bật mới hiện "🔴 Nhận live".
- Ẩn mọi trường "Chưa rõ/Chưa nêu" trên thẻ/danh sách/khối nổi bật/tìm kiếm
  (dữ liệu gốc và Excel giữ nguyên).
- Hộp chọn vai trò chỉ hiện khi cuộn >600px hoặc sau 10 giây, 1 lần, không
  chồng modal; mục Ví & Nạp tiền ẩn khi chưa đăng nhập (API vẫn 401).
- Thẻ sản phẩm có ảnh thật hoặc avatar chữ cái brand; ngày đăng tương đối;
  bài quá 30 ngày tự ẩn khỏi danh sách công khai/tìm kiếm/sitemap/trang chủ
  (admin và chủ bài vẫn thấy; trang chi tiết vẫn mở kèm nhãn "Bài đã quá
  30 ngày"). Dữ liệu cộng đồng hiện tại đăng 20–21/12/2026 nên chưa bài nào bị ẩn.
- Nút "Lưu cơ hội" trên thẻ sản phẩm/job live + khối trang chủ (khách bấm
  được mời đăng ký KOC), xem lại ở "❤️ Cơ hội đã lưu" trong Khu vực của tôi.
- OG image động `/og/p/<id>.svg`, `/og/j/<id>.svg`, `/og/u/<id>.svg`
  (1200×630, không chứa SĐT/email) khi không có ảnh thật/avatar.
- Test: `node --test tests/batch8.test.mjs tests/fixes-2026-12-21.test.mjs
  tests/fixes-2026-12-22.test.mjs` — 27/27.

### CSKH Zalo/Facebook (2026-12-22)
- Nút nổi "💬 CSKH" góc phải dưới mọi trang chính + trang chia sẻ `/u /p /j`
  (trên thanh tab mobile 64px, tự né nút đăng tin nhanh khi đã đăng nhập),
  bấm mở panel "Hỗ trợ BookAff": Chat Zalo `0794348386`
  (https://zalo.me/0794348386, có nút sao chép số + QR quét bằng điện
  thoại), Chat Facebook/Messenger https://m.me/61593267052822 (tài khoản
  Nguyễn Quang Hưng). Footer và mục Hỏi đáp cũng có 2 link này.
- QR Zalo là SVG tĩnh tự tạo local nhúng trong Worker (đã giải mã kiểm
  chứng đúng link), không dùng dịch vụ QR bên ngoài. Số Zalo do chủ BookAff
  chủ động công khai cho CSKH.
- Test: `node --test tests/cskh.test.mjs`.

### Hệ thống thiết kế đợt 1/2/5 (2026-12-22)
- Mục 1: CSS variables toàn site (`--brand:#FE2C55`, `--brand-2:#25F4EE` điểm
  nhấn nhỏ, `--ink/--muted/--line/--bg/--card/--success/--warn`), font
  "Be Vietnam Pro" 400/500/600/700 (`display=swap`, fallback hệ thống; CSP chỉ
  mở thêm `fonts.googleapis.com` cho style và `fonts.gstatic.com` cho font),
  body 15px, tiêu đề thẻ 16px/600, H2 22px/700, hero 32px/700 (mobile 26px),
  bo góc thẻ 16px/nút 12px/badge 999px, bóng thẻ chuẩn + hover nhấc 2px
  (tôn trọng `prefers-reduced-motion`), khoảng cách bội số 4px. Dark mode cùng
  biến: nền `#0F1115`, thẻ `#171A21`.
- Mục 2: thay toàn bộ emoji hệ thống trong nút/menu/tiêu đề/badge/toast bằng
  icon Lucide (lucide.dev, giấy phép ISC) nhúng SVG inline 18px stroke 2,
  không hotlink CDN. Ánh xạ chính: Sản phẩm=shopping-bag, KOC=users,
  Job Live=radio, Ví=wallet, Của tôi=user, Tin nhắn=message-circle,
  Thông báo=bell, Hoa hồng=percent, Mẫu free=gift, CSKH=headset,
  Chia sẻ=share-2, Lưu=heart, Quản trị=shield, Hỏi đáp=circle-help.
  Icon trang trí `aria-hidden`, nút chỉ-icon có `aria-label`. Emoji trong nội
  dung người dùng/bài gốc giữ nguyên.
- Mục 5: thẻ sản phẩm mới — ảnh/logo brand 1:1 bên trái (chưa có ảnh thì khung
  chữ cái đầu tên brand, nền màu theo ngành), brand nhỏ màu muted, tiêu đề tối
  đa 2 dòng, badge [Hoa hồng x%] nền brand nổi bật nhất, [Mẫu free] xanh nhạt,
  [≥x follower] xám, [Tết] vàng nhạt, mùa khác badge trung tính nhỏ, không hiện
  trường trống; chân thẻ "Chưa xác thực" (chỉ cơ hội cộng đồng) + icon lưu +
  icon chia sẻ + nút chính "Xem chi tiết". Bỏ "Xem bài gốc" khỏi thẻ (nằm trong
  chi tiết, kèm nút Đăng ký review cho KOC đủ điều kiện). Lưới 1 cột mobile /
  2 cột tablet / 3 cột máy tính, gap 16px; skeleton cùng bố cục thẻ. Áp dụng
  cho mục Sản phẩm, khối "Sản phẩm hoa hồng cao" trang chủ (dùng chung
  `productCard`) và hồ sơ shop.
- Chưa làm (để lượt sau theo chốt của Quang): mục 3 header/menu 1 hàng, mục 4
  hero mobile gọn, mục 6 khối nổi bật cuộn ngang, mục 7 bộ lọc chip/bottom
  sheet, mục 8 chi tiết nhỏ còn lại.
- Test: `node --test tests/*.test.mjs` gồm `tests/design-2026-12-22.test.mjs`.

### Hệ thống thiết kế đợt 3/4/6/7/8 (2026-12-22)
- Mục 3: header 1 hàng duy nhất (logo | menu dạng chữ, mục đang chọn gạch
  dưới màu brand | ô tìm kiếm nhỏ có gợi ý | Đăng nhập nút viền | Đăng ký nút
  brand), sticky nền trắng blur khi cuộn (dark mode nền tối blur). Đã đăng
  nhập: avatar/menu tài khoản + credit (+ nút Đăng sản phẩm cho nhà bán trên
  khổ rộng). Menu dấu ba chấm (icon Lucide ellipsis, khách mở được) gom Hỏi
  đáp, Đổi vai trò, Đổi giao diện, Nhà bán hàng, Tin nhắn, Thông báo; Ví &
  Nạp tiền chỉ render khi đã đăng nhập, Quản trị chỉ khi admin. Mobile:
  header gọn logo + tìm kiếm + menu ba chấm (Đăng nhập/Đăng ký nằm trong
  menu), thanh tab dưới 64px + safe-area, icon Lucide, mục đang chọn màu brand.
- Mục 4: hero gradient `#111318` → `#3A0B1A` + vệt sáng mờ `--brand-2` ở góc
  (radial-gradient). Mobile: tiêu đề + 1 dòng mô tả ngắn + 2 nút, giấu mô tả
  dài, 4 ô số liệu thành 1 hàng cuộn ngang, khối nổi bật đầu tiên ngay sau
  hero (trước quick actions) để sản phẩm đầu tiên lộ sớm.
- Mục 6: khối nổi bật (Hoa hồng cao / Job live mới / KOC có hoạt động live)
  cuộn ngang scroll-snap trên mobile (thẻ 82% bề ngang), lưới 2 cột tablet /
  3 cột máy tính; tiêu đề trái, "Xem tất cả" dạng chữ nhỏ bên phải kèm icon
  arrow-right, không còn nút to.
- Mục 7: bộ lọc Sản phẩm/Job Live/KOC-Nhà bán: ô tìm kiếm to ở trên, hàng
  chip cuộn ngang sticky dính dưới header (mùa, ngành, sắp xếp, mẫu free,
  hoa hồng từ 10%, online/tại shop, nhận live, follower...) bấm lọc ngay,
  chip đang chọn tô brand, đếm kết quả; nút "Bộ lọc" (sliders-horizontal) mở
  bottom sheet đầy đủ bộ lọc + Áp dụng/Xóa lọc.
- Mục 8: hover/active/focus-visible rõ ràng cho mọi nút, vùng bấm tối thiểu
  44px trên mobile; hộp chọn vai trò giữ quy tắc cuộn >600px hoặc 10 giây /
  bấm Đăng ký, 1 lần, không chồng modal.
- Test: `node --test tests/*.test.mjs` gồm
  `tests/design2-2026-12-22.test.mjs` (45/45). Kiểm tra 390/768/1280px +
  dark mode bằng CSS/media query tĩnh (VM không có headless browser).

### Sửa tiếp 22/12 + xác nhận còn bán mỗi 2 ngày
- Header máy tính: tìm kiếm thu thành icon tròn, bấm mới mở rộng ô nhập có
  gợi ý trực tiếp (Esc/bấm ra ngoài thu lại), menu "Job Live" không bị cắt ở
  1280px; mobile giữ ô tìm kiếm hiện sẵn. Thẻ sản phẩm: nút "Chi tiết"
  nowrap, nhãn "Chưa xác thực" cạnh tên brand. Nút CSKH tròn 48px chỉ icon
  headset, mobile cao hơn thanh tab dưới 16px (+safe-area), xếp trên nút đăng
  nổi khi có. Bỏ ô tìm kiếm trong hero và hàng 4 ô lối tắt trang chủ (lối tắt
  trong Khu vực của tôi vẫn giữ). Thẻ job live dùng icon Lucide theo loại
  job/ngành (review=clapperboard, mẫu live=user-round, online=wifi, tại
  shop=store, ngành tương ứng) nền màu theo ngành thay khung chữ cái.
- Hộp chi tiết sản phẩm/job: mục "Yêu cầu" (follower tối thiểu, GMV nếu bài
  gốc có nêu, số KOC cần, hạn đăng ký, điều kiện quay/nội dung, key message,
  dos/don'ts, quyền sử dụng nội dung — chỉ hiện trường có dữ liệu thật); mở
  hộp đổi URL sang /p/{id} hoặc /j/{id} bằng history.pushState, đóng/Back quay
  lại danh sách, mở thẳng link vẫn là trang chi tiết; ẩn "Ước tính hoa hồng"
  khi không có giá; sửa dấu cách quanh dấu ·.
- Xác nhận còn bán mỗi 2 ngày (sản phẩm + job live của nhà bán đã đăng ký;
  cơ hội cộng đồng giữ quy tắc ẩn sau 30 ngày): mốc `last_confirmed_at` lúc
  đăng/sửa/xác nhận. Sau 2 ngày hệ thống hỏi trong web (thông báo + banner
  Khu vực của tôi, 2 nút to "Còn bán / còn tuyển" và "Ngừng rồi"). Xác nhận
  còn bán thì gia hạn 2 ngày. Bấm Ngừng hoặc không trả lời trong 24 giờ kể từ
  lúc hỏi thì mục bị ẩn khỏi danh sách công khai (soft-delete: ẩn + đóng ứng
  tuyển, giữ hợp tác/feedback cũ), nhà bán khôi phục 1 chạm bằng nút Còn bán
  / còn tuyển. Chạy bằng Cloudflare Cron Trigger mỗi giờ (`0 * * * *`, đặt
  qua API khi deploy bằng deploy-chunked.py, khai trong wrangler.toml) cộng
  kiểm tra lười khi tải API danh sách/dashboard/home/search/stats/thông báo
  (giới hạn 5 phút/lần mỗi isolate). Chỉ thông báo trong web, không email/Zalo.
  Migration: `migration-2026-12-22-confirm.sql`.
- Test: `node --test tests/*.test.mjs` 51/51 gồm
  `tests/fixes2-2026-12-22.test.mjs`; kiểm chứng thật trên public bằng tài
  khoản nhà bán test + mốc thời gian giả lập (hỏi, gia hạn, ngừng chờ 24h,
  không trả lời ẩn, khôi phục) rồi xóa sạch dữ liệu test.

## Sửa tiếp 22/12/2026 (đợt 3)

- Trang /p/{id} và /j/{id} mở trực tiếp dùng chung header/menu/tab dưới/CSKH
  của trang chính và mở hộp chi tiết như trong danh sách (badge hoa hồng/mẫu
  free/follower/Tết, mục Yêu cầu, ước tính hoa hồng chỉ khi có giá, nút Lưu
  cơ hội, Chia sẻ, Xem bài gốc, Đăng ký review/Ứng tuyển theo vai trò). Thẻ
  OG riêng từng trang (og:title/description/image, twitter card, canonical);
  ảnh thật nếu có, không thì /og/p/{id}.svg hoặc /og/j/{id}.svg.
- Chi tiết gọn: bỏ đoạn "Thương hiệu/shop: ... Liên hệ qua bài gốc" và các
  đoạn "chưa nêu rõ" trong mô tả, chỉ giữ "Đăng ngày dd/mm" chữ nhỏ.
  "Số KOC cần" chỉ hiện khi bài gốc/nhà bán nêu số thật: dữ liệu cộng đồng
  cũ bị mặc định 1 đã chuyển NULL (migration-2026-12-22-koc-needed.sql; 6 bài
  nêu rõ số trong tiêu đề được ghi đúng số, bài nêu khoảng 100-200/200-300
  giữ NULL), form nhà bán để trống được, API ghi NULL thay vì mặc định 1.
- Header máy tính: Tin nhắn/Thông báo thành icon message-circle/bell có badge
  số chưa đọc cạnh avatar, chỉ hiện khi đã đăng nhập (/api/me trả unread);
  menu chữ không còn bị cắt ở 1280px.
- Khối "KOC có hoạt động live" trang chủ: hồ sơ chưa đăng ký dùng ô chữ cái
  thay ảnh đại diện thật (chỉ áp dụng khối này), khối chuyển xuống dưới danh
  sách sản phẩm (thứ tự: sản phẩm hoa hồng cao → job live → KOC live).
- Footer/CSKH: link Messenger dùng icon Lucide message-circle.
- Test: `node --test tests/*.test.mjs` 56/56 gồm
  `tests/fixes3-2026-12-22.test.mjs`.

## Sửa tiếp 22/12/2026 (đợt 4)

- Không dùng giá trị mặc định cho trường số: thời lượng job live, cát-xê,
  hoa hồng, follower tối thiểu, giá, % ads, đã bán... bài gốc/form không nêu
  thì NULL và ẩn trên giao diện (migration
  `migration-2026-12-22-no-default-numbers.sql`; 30 job cộng đồng bỏ
  duration_min mặc định 60/0, lịch thật dạng text như "Live 6 tiếng/ngày"
  trích từ mô tả gốc thành schedule_text). Form đăng sản phẩm/job để trống
  được các trường số, API ghi NULL, schema bỏ DEFAULT gây hiểu sai.
- Thu nhập/cát-xê job hiện thành badge nổi bật nền brand (icon banknote)
  trong chi tiết, thẻ Job Live và thẻ job trang chủ, giữ nguyên văn mức bài
  gốc nêu (pay_text trích từ mô tả); không nêu thì ẩn badge.
- Chi tiết sản phẩm ẩn dòng/badge "% ads" khi chưa nêu rõ (chỉ 4/30 cơ hội
  có % ads thật). Mục Yêu cầu nhãn và giá trị cùng một dòng.
- Nút hộp chi tiết: nút chính full-width ("Xem bài gốc để liên hệ" với bài
  cộng đồng, Đăng ký review/Ứng tuyển với bài nhà bán đăng ký), bên dưới
  hàng Lưu + Chia sẻ chia đôi 50/50, bỏ nút "Quay lại danh sách".
- Khối "KOC có hoạt động live" chuyển xuống cuối trang chủ, sau danh sách
  sản phẩm và mọi khối khác, ngay trước footer.
- OG /p/{id} và /j/{id} render phía server trong HTML thô (og:title,
  og:description kèm thu nhập/lịch thật của job, og:image, og:url, canonical,
  twitter card), kiểm chứng bằng curl không chạy JS.
- Test: `node --test tests/*.test.mjs` 63/63 gồm
  `tests/fixes4-2026-12-22.test.mjs`.

## Đăng ký/Đăng nhập modal + Quên mật khẩu + Điều khoản/Bảo mật (22/12/2026)

- Nút Đăng ký/Đăng nhập (header, menu mobile) và 2 nút hero mở form modal giữa
  màn hình (mobile full màn hình), không còn form ở dưới trang. Đăng ký bước 1
  chỉ gồm: 2 thẻ chọn vai trò KOC/Nhà bán hàng (nút hero chọn sẵn, nút header
  bắt chọn), tên, email, mật khẩu ≥8 ký tự có nút hiện/ẩn (Lucide eye/eye-off),
  mã giới thiệu thu gọn ("Có mã giới thiệu?", link `?ref=` tự mở + điền sẵn),
  dòng đồng ý Điều khoản/Bảo mật. Chống bấm đúp khi đang gửi.
- Sau đăng ký: bước "Hoàn thiện hồ sơ" theo vai trò lưu vào profile thật
  (KOC: TikTok @kênh, follower/view/GMV tự khai, ngành, khu vực, Zalo, nhận
  live; Nhà bán: tên shop, link shop TikTok/Shopee `shop_url`, ngành, khu vực
  kho, Zalo, giới thiệu), thanh % hoàn thiện cập nhật theo ô đã điền, nút
  "Để sau" vào thẳng giao diện theo vai trò. Zalo mặc định ẩn
  (`contact_visibility=hidden`).
- Ô số để trống placeholder thay vì 0; GMV tự format dấu chấm hàng nghìn khi
  nhập (72.000.000), gửi API số nguyên.
- Lỗi tiếng Việt ngay dưới từng ô (vai trò/tên/email/mật khẩu/email đã tồn
  tại/mã giới thiệu sai); server trả `{error, field}` để map đúng ô.
- Google/Facebook chưa cấu hình OAuth (`google_configured:false`,
  `facebook_configured:false`): nút làm mờ + nhãn "Sắp có", không bấm được.
  Cấu hình xong (GOOGLE_CLIENT_ID/SECRET, FACEBOOK_APP_ID/SECRET) nút tự
  hoạt động như luồng OAuth sẵn có.
- Quên mật khẩu: form đăng nhập có "Quên mật khẩu?" + "Chưa có tài khoản?
  Đăng ký". `POST /api/forgot-password` tạo token một lần, hết hạn 45 phút,
  chỉ lưu hash SHA-256 trong bảng `password_resets`, thông báo trung tính
  chống dò email, rate limit 5/giờ/IP + tối đa 3 link/giờ/tài khoản.
  `/dat-lai-mat-khau?token=...` đặt mật khẩu mới ≥8, dùng xong token vô hiệu,
  thu hồi mọi phiên cũ.
  - **CHƯA gửi được email thật**: chưa có dịch vụ email nào được cấu hình.
    Code đã sẵn sàng gửi qua Resend khi đặt 2 biến Worker:
    `RESEND_API_KEY` (API key Resend) và `EMAIL_FROM`
    (ví dụ `BookAff <no-reply@ten-mien-cua-ban>`; tên miền gửi cần xác thực
    SPF/DKIM trong Resend). Đặt biến xong là email chạy, không sửa code.
    Trước lúc đó, người dùng quên mật khẩu cần liên hệ CSKH Zalo/Facebook.
    Kiểm tra trạng thái: `GET /api/auth/status` trả
    `password_reset_email_configured`.
- Trang `/dieu-khoan` và `/bao-mat` nội dung tiếng Việt đúng thực tế BookAff
  (hồ sơ cộng đồng chưa xác thực, credit/thanh toán, xác nhận còn bán 2 ngày,
  feedback 2 chiều, SĐT/Zalo hiển thị theo quyền, quyền xóa tài khoản), chung
  header/footer/thiết kế, link ở footer + form đăng ký + sitemap. Không ghi
  pháp nhân/giấy phép/địa chỉ công ty (chưa được cung cấp).
- Migration: `migration-2026-12-22-auth.sql` (cột `users.shop_url`, bảng
  `password_resets`).
- Test: `node --test tests/*.test.mjs` gồm `tests/auth-2026-12-22.test.mjs`.
