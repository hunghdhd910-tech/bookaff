#!/usr/bin/env python3
"""Import dot 5: co hoi hop tac brand/shop tu group Facebook + KOC TikTok moi vao D1.
Chong trung source_url/handle. Khong SDT/Zalo/email. Can duyet the Cloudflare.
Chay: python3 import-community.py
"""
import hashlib, json, pathlib, secrets, subprocess, sys

HERE = pathlib.Path(__file__).resolve().parent
ACCOUNT_ID = "46c5c6b671fa3aefb2ab0018a0c7711a"
DB_ID = "467383a8-f929-4594-bdda-976f342bea6e"
LABEL_FB = "Từ group Facebook · Chưa xác thực"
LABEL_TT = "Từ TikTok · Chưa xác thực"

def load(name):
    f = HERE / "research" / name
    return json.loads(f.read_text()) if f.exists() else []

def main():
    opps = load("brand-opportunities-facebook.json")
    kocs = load("koc-tiktok-new.json")
    opp_rows = []
    for o in opps:
        desc_bits = []
        if o.get("brand"): desc_bits.append("Thương hiệu/shop: " + o["brand"])
        if o.get("commission_percent") is None: desc_bits.append("Hoa hồng: bài đăng chưa nêu rõ")
        if o.get("ads_percent") is None: desc_bits.append("% ads: bài đăng chưa nêu rõ")
        if o.get("posted_at"): desc_bits.append("Ngày đăng bài gốc: " + str(o["posted_at"])[:10])
        desc_bits.append("Cơ hội hợp tác từ cộng đồng, chưa xác thực, lấy từ bài đăng group Facebook. Liên hệ qua bài gốc.")
        opp_rows.append({
            "name": o["title"], "category": o.get("category") or "",
            "commission": o.get("commission_percent") or 0,
            "ads_percent": o.get("ads_percent") or 0,
            "free_sample": 1 if o.get("free_sample") else 0,
            "min_followers": o.get("min_followers") or 0,
            "requirements": o.get("requirements") or "",
            "description": " · ".join(desc_bits),
            "brand_name": o.get("brand") or "",
            "source_url": o["source_url"],
        })
    koc_rows = []
    for k in kocs:
        handle = (k.get("tiktok_handle") or "").lstrip("@")
        bio = (k.get("note") or "") + " Hồ sơ cộng đồng từ TikTok, chưa xác thực và chưa đăng ký BookAff."
        if k.get("accepts_live") is None: bio += " Chưa rõ có nhận live không."
        koc_rows.append({
            "name": k["name"], "niche": k.get("niche") or "",
            "tiktok": ("@" + handle) if handle else "",
            "followers": k.get("followers") or 0,
            "accepts_live": 1 if k.get("accepts_live") else 0, "bio": bio,
            "source_url": k.get("profile_url") or k.get("source_url") or "",
            "email": "community.tt." + hashlib.sha256((handle or k["name"]).encode()).hexdigest()[:16] + "@bookaff.community",
            "pass_hash": secrets.token_hex(32), "salt": secrets.token_hex(16),
        })
    sys_seller = {
        "name": "[Cộng đồng] Cơ hội hợp tác Facebook",
        "email": "community.opportunities@bookaff.community",
        "pass_hash": secrets.token_hex(32), "salt": secrets.token_hex(16),
        "bio": "Tài khoản hệ thống tổng hợp cơ hội hợp tác brand/shop tuyển KOC từ group Facebook, chưa xác thực. Liên hệ qua bài gốc.",
    }
    code = f"""
async () => {{
  const db = '{DB_ID}';
  const q = async (sql, params=[]) => {{ const r = await cloudflare.request({{method:'POST', path:`/accounts/${{accountId}}/d1/database/${{db}}/query`, body:{{sql, params}}}}); return r.result[0].results; }};
  const count = async () => (await q("SELECT (SELECT COUNT(*) FROM users WHERE role='koc' AND COALESCE(hidden,0)=0) koc,(SELECT COUNT(*) FROM live_jobs WHERE status='open') jobs,(SELECT COUNT(*) FROM products WHERE status='open') products,(SELECT COUNT(*) FROM products WHERE COALESCE(source_label,'')<>'') community_products"))[0];
  const before = await count();
  let seller = (await q("SELECT id FROM users WHERE email=?", ['{sys_seller["email"]}']))[0];
  if (!seller) {{
    const r = await q(`INSERT INTO users (role,name,email,pass_hash,salt,niche,zalo,bio,credits,source_url,source_label)
      VALUES ('seller',?,?,?,?,?,'',?,0,'https://www.facebook.com/groups/1250055999942287','{LABEL_FB}')`,
      ['{sys_seller["name"]}', '{sys_seller["email"]}', '{sys_seller["pass_hash"]}', '{sys_seller["salt"]}', 'Cơ hội hợp tác cộng đồng', `{sys_seller["bio"]}`]);
    seller = (await q("SELECT id FROM users WHERE email=?", ['{sys_seller["email"]}']))[0];
  }}
  let addedOpps = 0, addedKocs = 0;
  for (const o of {json.dumps(opp_rows, ensure_ascii=False)}) {{
    const exists = await q("SELECT id FROM products WHERE source_url=?", [o.source_url]);
    if (exists.length) continue;
    await q(`INSERT INTO products (seller_id,name,season,category,price,commission,ads_percent,free_sample,spark,koc_needed,min_followers,sold,tiktok_link,deadline,requirements,description,brand_name,source_url,source_label,status)
      VALUES (?,?,'all',?,0,?,?,?,0,1,?,0,'','',?,?,?,?,'{LABEL_FB}','open')`,
      [seller.id, o.name, o.category, o.commission, o.ads_percent, o.free_sample, o.min_followers, o.requirements, o.description, o.brand_name, o.source_url]);
    addedOpps++;
  }}
  for (const k of {json.dumps(koc_rows, ensure_ascii=False)}) {{
    const exists = await q("SELECT id FROM users WHERE source_url=? OR email=? OR (tiktok<>'' AND tiktok=?)", [k.source_url, k.email, k.tiktok]);
    if (exists.length) continue;
    await q(`INSERT INTO users (role,name,email,pass_hash,salt,niche,tiktok,followers,zalo,bio,credits,accepts_live,source_url,source_label)
      VALUES ('koc',?,?,?,?,?,?,?,'',?,0,?,?,'{LABEL_TT}')`,
      [k.name, k.email, k.pass_hash, k.salt, k.niche, k.tiktok, k.followers, k.bio, k.accepts_live, k.source_url]);
    addedKocs++;
  }}
  const after = await count();
  return {{before, after, addedOpps, addedKocs, seller_id: seller.id}};
}}
"""
    args = json.dumps({"code": code, "account_id": ACCOUNT_ID})
    r = subprocess.run(["/opt/hatch/bin/cloudflare", "execute", "--arguments-json", args], capture_output=True, text=True)
    print(r.stdout[-8000:])
    if r.stderr: print(r.stderr[-3000:], file=sys.stderr)
    if "approval_expired" in (r.stdout + r.stderr) or r.returncode != 0:
        raise SystemExit("Cloudflare execute failed / approval needed.")

if __name__ == "__main__":
    main()
