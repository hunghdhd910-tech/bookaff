#!/usr/bin/env python3
"""Seed dữ liệu mẫu minh họa (demo) cho BookAff qua API public.
Mọi hồ sơ đều ghi rõ [Demo], email @bookaff.demo, mật khẩu sinh ngẫu nhiên và không in ra.
Chạy lại sẽ bỏ qua nếu đã có sản phẩm demo."""
import io, json, secrets, urllib.request
from PIL import Image, ImageDraw, ImageFont

BASE = "https://bookaff.bookaff.workers.dev"

def req(method, path, body=None, cookie=None, raw=None, ctype="application/json"):
    import subprocess
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    cmd = ["curl", "-sS", "-i", "-X", method, "-H", f"content-type: {ctype}"]
    if cookie:
        cmd += ["-H", f"cookie: {cookie}"]
    if data is not None:
        cmd += ["--data-binary", "@-"]
    cmd.append(BASE + path)
    out = subprocess.run(cmd, input=data, capture_output=True).stdout
    parts = out.replace(b"\r\n", b"\n").split(b"\n\n")
    payload = parts[-1]
    head = parts[-2] if len(parts) > 1 else b""
    status = int(head.split()[1])
    set_cookie = ""
    for line in head.decode(errors="ignore").splitlines():
        if line.lower().startswith("set-cookie:"):
            set_cookie = line.split(":", 1)[1].strip()
    return status, json.loads(payload or b"{}"), set_cookie

def image(title, sub, c1, c2):
    img = Image.new("RGB", (800, 800), c1)
    d = ImageDraw.Draw(img)
    for y in range(800):
        t = y / 800
        d.line([(0, y), (800, y)], fill=tuple(int(c1[i] + (c2[i] - c1[i]) * t) for i in range(3)))
    try:
        big = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 64)
        small = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 36)
    except Exception:
        big = small = ImageFont.load_default()
    d.rounded_rectangle([60, 250, 740, 560], radius=40, fill=(255, 255, 255))
    d.text((400, 370), title, font=big, fill=(20, 20, 30), anchor="mm", align="center")
    d.text((400, 480), sub, font=small, fill=(90, 90, 110), anchor="mm", align="center")
    d.text((400, 720), "BookAff • Ảnh mẫu demo", font=small, fill=(255, 255, 255), anchor="mm")
    buf = io.BytesIO(); img.save(buf, "PNG"); return buf.getvalue()

SELLERS = [
    ("[Demo] Thời Trang Mùa Đông", "Thời trang nam", "@demo.thoitrangdong", "Shop mẫu minh họa chuyên hoodie, áo phao mùa đông. Hồ sơ demo, không phải shop thật."),
    ("[Demo] Beauty Lab", "Mỹ phẩm & làm đẹp", "@demo.beautylab", "Shop mẫu minh họa ngành mỹ phẩm. Hồ sơ demo, không phải shop thật."),
    ("[Demo] Nhà Xinh Gia Dụng", "Gia dụng", "@demo.nhaxinh", "Shop mẫu minh họa đồ gia dụng tiện ích. Hồ sơ demo, không phải shop thật."),
    ("[Demo] Streetwear Hè", "Thời trang unisex", "@demo.streetwearhe", "Shop mẫu minh họa áo thun, đồ hè. Hồ sơ demo, không phải shop thật."),
]
KOCS = [
    ("[Demo] KOC Thời Trang Nam", "Thời trang nam", "@demo.koc.nam", 285000, 180000, 420000000),
    ("[Demo] KOC Review Mỹ Phẩm", "Mỹ phẩm & làm đẹp", "@demo.koc.beauty", 512000, 320000, 860000000),
    ("[Demo] KOC Gia Dụng Hay", "Gia dụng", "@demo.koc.giadung", 96000, 75000, 150000000),
    ("[Demo] KOC Outfit Hè", "Thời trang nữ", "@demo.koc.outfit", 174000, 120000, 260000000),
    ("[Demo] KOC Đồ Công Nghệ", "Công nghệ", "@demo.koc.tech", 64000, 48000, 90000000),
    ("[Demo] KOC Mẹ & Bé", "Mẹ và bé", "@demo.koc.meb e".replace(" ", ""), 231000, 140000, 310000000),
]
# seller index, name, season, category, price, commission, free_sample, spark, koc_needed, min_followers, sold, colors
PRODUCTS = [
    (0, "[Demo] Hoodie nỉ bông dày dặn", "winter", "Thời trang nam", 249000, 15, 1, 1, 20, 10000, 12500, ((30, 41, 82), (14, 165, 233))),
    (0, "[Demo] Áo phao chống lạnh", "winter", "Thời trang nam", 399000, 12, 1, 0, 15, 50000, 8200, ((15, 23, 42), (100, 116, 139))),
    (0, "[Demo] Khăn len quàng cổ", "winter", "Phụ kiện", 99000, 20, 1, 1, 30, 5000, 21000, ((127, 29, 29), (249, 115, 22))),
    (3, "[Demo] Áo thun cotton mát hè", "summer", "Thời trang unisex", 149000, 18, 1, 1, 25, 10000, 34000, ((4, 120, 87), (163, 230, 53))),
    (1, "[Demo] Kem chống nắng SPF50", "summer", "Mỹ phẩm & làm đẹp", 189000, 25, 1, 1, 40, 20000, 56000, ((217, 119, 6), (253, 224, 71))),
    (2, "[Demo] Quạt mini cầm tay", "summer", "Gia dụng", 129000, 15, 0, 1, 20, 10000, 18000, ((8, 145, 178), (103, 232, 249))),
    (2, "[Demo] Hộp đựng đồ đa năng", "all", "Gia dụng", 89000, 20, 1, 0, 30, 5000, 27000, ((109, 40, 217), (244, 114, 182))),
    (1, "[Demo] Son dưỡng ẩm môi", "all", "Mỹ phẩm & làm đẹp", 79000, 30, 1, 1, 50, 5000, 72000, ((190, 24, 93), (251, 113, 133))),
]

def main():
    _, existing, _ = req("GET", "/api/products")
    if any("[Demo]" in p["name"] for p in existing.get("products", [])):
        print("Đã có dữ liệu demo, bỏ qua."); return
    sellers = []
    for i, (name, niche, tiktok, bio) in enumerate(SELLERS):
        st, r, cookie = req("POST", "/api/register", {
            "role": "seller", "name": name, "email": f"demo.seller{i+1}@bookaff.demo",
            "password": secrets.token_urlsafe(18), "niche": niche, "tiktok": tiktok,
            "zalo": "0900000000", "bio": bio})
        assert st == 200, (st, r)
        sellers.append((r["user"]["id"], cookie.split(";")[0]))
        req("POST", "/api/upload?kind=avatar", cookie=sellers[-1][1], raw=image("SHOP", "Demo", (37, 99, 235), (14, 165, 233)), ctype="image/png")
    kocs = []
    for i, (name, niche, tiktok, followers, views, gmv) in enumerate(KOCS):
        st, r, cookie = req("POST", "/api/register", {
            "role": "koc", "name": name, "email": f"demo.koc{i+1}@bookaff.demo",
            "password": secrets.token_urlsafe(18), "niche": niche, "tiktok": tiktok,
            "followers": followers, "avg_views": views, "gmv": gmv, "zalo": "0900000000",
            "bio": "Hồ sơ KOC mẫu minh họa trên BookAff, không phải người thật."})
        assert st == 200, (st, r)
        kocs.append((r["user"]["id"], cookie.split(";")[0]))
        req("POST", "/api/upload?kind=avatar", cookie=kocs[-1][1], raw=image("KOC", "Demo", (190, 24, 93), (249, 115, 22)), ctype="image/png")
    product_ids = []
    for (si, name, season, cat, price, comm, free, spark, need, minf, sold, colors) in PRODUCTS:
        cookie = sellers[si][1]
        st, r, _ = req("POST", "/api/products", {
            "name": name, "season": season, "category": cat, "price": price, "commission": comm,
            "free_sample": bool(free), "spark": bool(spark), "koc_needed": need, "min_followers": minf,
            "sold": sold, "tiktok_link": "", "deadline": "2026-12-31",
            "requirements": "Quay video review 30-60 giây, gắn giỏ hàng, đăng đúng hẹn. (Yêu cầu mẫu demo)",
            "description": "Sản phẩm mẫu minh họa để xem giao diện BookAff, không phải sản phẩm bán thật."}, cookie=cookie)
        assert st == 200, (st, r)
        pid = r["id"]; product_ids.append(pid)
        title = name.replace("[Demo] ", "")
        words = title.split(); half = (len(words) + 1) // 2
        img = image(" ".join(words[:half]), " ".join(words[half:]), *colors)
        st, r, _ = req("POST", f"/api/upload?kind=product&product_id={pid}", cookie=cookie, raw=img, ctype="image/png")
        assert st == 200, (st, r)
    # Vài lượt đăng ký review + 2 hợp tác hoàn thành kèm feedback 2 chiều mẫu
    pairs = [(0, 0), (4, 1)]  # product index, koc index -> hoàn thành + feedback
    for pi, ki in [(0, 0), (3, 3), (4, 1), (5, 2), (1, 0)]:
        req("POST", f"/api/products/{product_ids[pi]}/apply",
            {"message": "Em muốn đăng ký review sản phẩm này ạ. (Đăng ký mẫu demo)"}, cookie=kocs[ki][1])
    for pi, ki in pairs:
        si = PRODUCTS[pi][0]
        _, dash, _ = req("GET", "/api/dashboard", cookie=sellers[si][1])
        app_id = None
        for p in dash["my_products"]:
            if p["id"] == product_ids[pi]:
                for a in p["applications"]:
                    if a["koc_id"] == kocs[ki][0]:
                        app_id = a["id"]
        assert app_id, "không tìm thấy application"
        req("POST", f"/api/applications/{app_id}/approve", {}, cookie=sellers[si][1])
        _, dash, _ = req("GET", "/api/dashboard", cookie=sellers[si][1])
        collab = [c for c in dash["collaborations"] if c["product_id"] == product_ids[pi]][0]
        req("POST", f"/api/collaborations/{collab['id']}/complete", {}, cookie=sellers[si][1])
        req("POST", f"/api/collaborations/{collab['id']}/complete", {}, cookie=kocs[ki][1])
        req("POST", f"/api/collaborations/{collab['id']}/feedback",
            {"ratings": {"dung_hen": 5, "chat_luong": 5, "ra_don": 4, "giao_tiep": 5},
             "comment": "KOC đăng video đúng hẹn, nội dung rõ ràng. (Feedback mẫu demo)", "want_again": True},
            cookie=sellers[si][1])
        req("POST", f"/api/collaborations/{collab['id']}/feedback",
            {"ratings": {"gui_mau": 5, "dung_mo_ta": 5, "hoa_hong": 5, "ho_tro": 4},
             "comment": "Shop gửi mẫu nhanh, hoa hồng đúng cam kết. (Feedback mẫu demo)", "want_again": True},
            cookie=kocs[ki][1])
    print(f"Seed xong: {len(sellers)} nhà bán hàng demo, {len(kocs)} KOC demo, {len(product_ids)} sản phẩm demo.")

if __name__ == "__main__":
    main()
