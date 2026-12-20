#!/usr/bin/env python3
"""Thêm 20 nhà bán hàng demo, 20 KOC demo, 20 sản phẩm demo vào BookAff."""
import secrets
from concurrent.futures import ThreadPoolExecutor
from seed_demo import req, image

SHOP_TYPES = [
    ("Thời Trang Nữ", "Thời trang nữ"), ("Giày Dép Xinh", "Giày dép"), ("Túi Xách Đẹp", "Phụ kiện"),
    ("Skincare Hàn", "Mỹ phẩm & làm đẹp"), ("Nước Hoa Thơm", "Mỹ phẩm & làm đẹp"),
    ("Đồ Bếp Tiện Ích", "Gia dụng"), ("Trang Trí Nhà", "Gia dụng"), ("Mẹ Bé Yêu", "Mẹ và bé"),
    ("Đồ Chơi Trẻ Em", "Mẹ và bé"), ("Thể Thao Năng Động", "Thể thao"), ("Yoga & Fitness", "Thể thao"),
    ("Phụ Kiện Điện Thoại", "Công nghệ"), ("Tai Nghe Hay", "Công nghệ"), ("Đồ Ăn Vặt Ngon", "Thực phẩm"),
    ("Trà & Cà Phê", "Thực phẩm"), ("Chăm Sóc Tóc", "Mỹ phẩm & làm đẹp"), ("Đồng Hồ Thời Trang", "Phụ kiện"),
    ("Kính Mắt Trẻ", "Phụ kiện"), ("Đồ Lót Thoải Mái", "Thời trang nữ"), ("Áo Khoác Unisex", "Thời trang unisex"),
]
KOC_TYPES = [
    ("Review Đồ Nữ", "Thời trang nữ", 320000), ("Phối Đồ Đi Học", "Thời trang nữ", 145000),
    ("Sneaker & Giày", "Giày dép", 210000), ("Skincare Mỗi Ngày", "Mỹ phẩm & làm đẹp", 480000),
    ("Makeup Xinh", "Mỹ phẩm & làm đẹp", 390000), ("Bếp Nhỏ Xinh", "Gia dụng", 88000),
    ("Dọn Nhà Gọn Gàng", "Gia dụng", 132000), ("Nuôi Con Nhàn", "Mẹ và bé", 260000),
    ("Ăn Dặm Cho Bé", "Mẹ và bé", 175000), ("Tập Gym Tại Nhà", "Thể thao", 540000),
    ("Chạy Bộ Vui", "Thể thao", 97000), ("Review Điện Thoại", "Công nghệ", 610000),
    ("Đồ Chơi Công Nghệ", "Công nghệ", 158000), ("Ăn Vặt Sài Gòn", "Thực phẩm", 720000),
    ("Nấu Ăn Dễ", "Thực phẩm", 305000), ("Tóc Đẹp Mỗi Ngày", "Mỹ phẩm & làm đẹp", 224000),
    ("Phụ Kiện Nam", "Phụ kiện", 76000), ("Outfit Công Sở", "Thời trang nữ", 119000),
    ("Đồ Nam Giá Tốt", "Thời trang nam", 198000), ("Sống Xanh", "Gia dụng", 143000),
]
# name, season, category, price, commission, colors
PRODUCTS = [
    ("Váy hoa nhí mùa hè", "summer", "Thời trang nữ", 199000, 18, ((190, 24, 93), (251, 207, 232))),
    ("Giày sneaker trắng", "all", "Giày dép", 349000, 12, ((30, 41, 59), (148, 163, 184))),
    ("Túi đeo chéo mini", "all", "Phụ kiện", 179000, 20, ((120, 53, 15), (251, 191, 36))),
    ("Serum vitamin C", "all", "Mỹ phẩm & làm đẹp", 229000, 28, ((217, 119, 6), (254, 240, 138))),
    ("Nước hoa mini 10ml", "all", "Mỹ phẩm & làm đẹp", 159000, 25, ((109, 40, 217), (221, 214, 254))),
    ("Nồi chiên không dầu 5L", "all", "Gia dụng", 899000, 10, ((15, 23, 42), (56, 189, 248))),
    ("Đèn ngủ cảm ứng", "winter", "Gia dụng", 139000, 18, ((30, 27, 75), (129, 140, 248))),
    ("Bình sữa chống sặc", "all", "Mẹ và bé", 169000, 15, ((8, 145, 178), (165, 243, 252))),
    ("Đồ chơi xếp hình gỗ", "all", "Mẹ và bé", 119000, 20, ((22, 163, 74), (187, 247, 208))),
    ("Thảm yoga chống trượt", "all", "Thể thao", 189000, 15, ((13, 148, 136), (153, 246, 228))),
    ("Dây kháng lực tập gym", "all", "Thể thao", 99000, 22, ((220, 38, 38), (254, 202, 202))),
    ("Ốp lưng chống sốc", "all", "Công nghệ", 79000, 25, ((37, 99, 235), (191, 219, 254))),
    ("Tai nghe bluetooth", "all", "Công nghệ", 299000, 15, ((17, 24, 39), (107, 114, 128))),
    ("Khô gà lá chanh 500g", "all", "Thực phẩm", 129000, 18, ((180, 83, 9), (253, 230, 138))),
    ("Cà phê rang xay 500g", "winter", "Thực phẩm", 149000, 15, ((69, 26, 3), (180, 83, 9))),
    ("Dầu gội thảo dược", "all", "Mỹ phẩm & làm đẹp", 139000, 25, ((21, 128, 61), (134, 239, 172))),
    ("Đồng hồ dây da", "all", "Phụ kiện", 499000, 12, ((28, 25, 23), (214, 211, 209))),
    ("Kính râm chống UV", "summer", "Phụ kiện", 149000, 20, ((12, 74, 110), (125, 211, 252))),
    ("Set đồ bộ mặc nhà", "summer", "Thời trang nữ", 169000, 18, ((219, 39, 119), (251, 207, 232))),
    ("Áo khoác gió unisex", "autumn", "Thời trang unisex", 279000, 15, ((51, 65, 85), (45, 212, 191))),
]

def register_seller(i):
    name, niche = SHOP_TYPES[i]
    st, r, cookie = req("POST", "/api/register", {
        "role": "seller", "name": f"[Demo] {name}", "email": f"demo.more.seller{i+1}@bookaff.demo",
        "password": secrets.token_urlsafe(18), "niche": niche, "tiktok": f"@demo.shop{i+5}",
        "zalo": "0900000000", "bio": f"Shop mẫu minh họa ngành {niche}. Hồ sơ demo, không phải shop thật."})
    assert st == 200, (st, r)
    cookie = cookie.split(";")[0]
    req("POST", "/api/upload?kind=avatar", cookie=cookie,
        raw=image("SHOP", "Demo", (37, 99, 235), (14, 165, 233)), ctype="image/png")
    return cookie

def register_koc(i):
    name, niche, followers = KOC_TYPES[i]
    st, r, cookie = req("POST", "/api/register", {
        "role": "koc", "name": f"[Demo] KOC {name}", "email": f"demo.more.koc{i+1}@bookaff.demo",
        "password": secrets.token_urlsafe(18), "niche": niche, "tiktok": f"@demo.koc.more{i+1}",
        "followers": followers, "avg_views": int(followers * 0.55), "gmv": followers * 1400,
        "zalo": "0900000000", "bio": "Hồ sơ KOC mẫu minh họa trên BookAff, không phải người thật."})
    assert st == 200, (st, r)
    cookie = cookie.split(";")[0]
    req("POST", "/api/upload?kind=avatar", cookie=cookie,
        raw=image("KOC", "Demo", (190, 24, 93), (249, 115, 22)), ctype="image/png")
    return cookie

def add_product(args):
    i, cookie = args
    name, season, cat, price, comm, colors = PRODUCTS[i]
    st, r, _ = req("POST", "/api/products", {
        "name": f"[Demo] {name}", "season": season, "category": cat, "price": price,
        "commission": comm, "free_sample": i % 3 != 2, "spark": i % 2 == 0,
        "koc_needed": 10 + i, "min_followers": 5000 * (1 + i % 4), "sold": 3000 + i * 1700,
        "tiktok_link": "", "deadline": "2026-12-31",
        "requirements": "Quay video review 30-60 giây, gắn giỏ hàng, đăng đúng hẹn. (Yêu cầu mẫu demo)",
        "description": "Sản phẩm mẫu minh họa để xem giao diện BookAff, không phải sản phẩm bán thật."}, cookie=cookie)
    assert st == 200, (st, r)
    words = name.split(); half = (len(words) + 1) // 2
    img = image(" ".join(words[:half]), " ".join(words[half:]), *colors)
    st, r, _ = req("POST", f"/api/upload?kind=product&product_id={r['id']}", cookie=cookie, raw=img, ctype="image/png")
    assert st == 200, (st, r)
    return r

def main():
    _, existing, _ = req("GET", "/api/products")
    if any("Váy hoa nhí" in p["name"] for p in existing.get("products", [])):
        print("Đã thêm dữ liệu demo đợt 2 rồi, bỏ qua."); return
    with ThreadPoolExecutor(max_workers=8) as ex:
        seller_cookies = list(ex.map(register_seller, range(20)))
        list(ex.map(register_koc, range(20)))
        list(ex.map(add_product, list(enumerate(seller_cookies))))
    print("Đã thêm 20 nhà bán hàng demo, 20 KOC demo, 20 sản phẩm demo.")

if __name__ == "__main__":
    main()
