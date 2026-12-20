#!/usr/bin/env python3
"""Import job live/KOC moi tu research/*-new.json vao D1, chong trung source_url/handle.

Chi du lieu cong khai tu group Facebook, gan nhan chua xac thuc, khong SDT/Zalo/email.
Chay: python3 import-facebook-new.py  (can duyet the Cloudflare)
"""
import hashlib
import json
import pathlib
import secrets
import subprocess
import sys

HERE = pathlib.Path(__file__).resolve().parent
ACCOUNT_ID = "46c5c6b671fa3aefb2ab0018a0c7711a"
DB_ID = "467383a8-f929-4594-bdda-976f342bea6e"
LABEL = "Từ group Facebook · Chưa xác thực"


def main():
    jobs = json.loads((HERE / "research/job-live-facebook-new.json").read_text())
    kocs = json.loads((HERE / "research/koc-facebook-new.json").read_text())
    job_rows = []
    for j in jobs:
        desc = " · ".join(x for x in [
            ("Thương hiệu: " + j["brand"]) if j.get("brand") else "",
            ("Lịch: " + j["schedule"]) if j.get("schedule") else "",
            ("Thu nhập/cát-xê: " + j["pay"]) if j.get("pay") else "",
            "Chưa xác thực, lấy từ bài đăng group Facebook. Liên hệ qua bài gốc.",
        ] if x)
        job_rows.append({
            "title": j["title"], "category": j.get("category") or "",
            "location": j.get("location") or "",
            "online": 1 if "online" in (j.get("location") or "").lower() or "toàn quốc" in (j.get("location") or "").lower() else 0,
            "requirements": j.get("requirements") or "", "description": desc,
            "source_url": j["source_url"],
        })
    koc_rows = []
    for k in kocs:
        handle = (k.get("tiktok_handle") or "").lstrip("@")
        bio = (k.get("summary") or "") + " Hồ sơ cộng đồng từ group Facebook, chưa xác thực và chưa đăng ký BookAff."
        if k.get("accepts_live") is None:
            bio += " Chưa rõ có nhận live không."
        koc_rows.append({
            "name": k["display_name"], "niche": k.get("category") or "",
            "tiktok": ("@" + handle) if handle else "",
            "followers": k.get("followers") or 0, "gmv": k.get("gmv") or 0,
            "accepts_live": 1 if k.get("accepts_live") else 0, "bio": bio,
            "source_url": k["source_url"],
            "email": "community.fb." + hashlib.sha256(k["source_url"].encode()).hexdigest()[:16] + "@bookaff.community",
            "pass_hash": secrets.token_hex(32), "salt": secrets.token_hex(16),
        })
    code = f"""
async () => {{
  const db = '{DB_ID}';
  const q = async (sql, params=[]) => {{ const r = await cloudflare.request({{method:'POST', path:`/accounts/${{accountId}}/d1/database/${{db}}/query`, body:{{sql, params}}}}); return r.result[0].results; }};
  const before = (await q("SELECT (SELECT COUNT(*) FROM users WHERE role='koc' AND COALESCE(hidden,0)=0) koc,(SELECT COUNT(*) FROM live_jobs) jobs"))[0];
  const seller = (await q("SELECT id FROM users WHERE role='seller' AND source_label<>'' ORDER BY id LIMIT 1"))[0];
  if (!seller) return {{error:'Khong tim thay tai khoan cong dong job live'}};
  let addedJobs = 0, addedKocs = 0;
  for (const j of {json.dumps(job_rows, ensure_ascii=False)}) {{
    const exists = await q("SELECT id FROM live_jobs WHERE source_url=?", [j.source_url]);
    if (exists.length) continue;
    await q(`INSERT INTO live_jobs (seller_id,title,category,product_name,live_at,duration_min,location,online,fee,commission,min_followers,requirements,description,source_url,source_label,status)
      VALUES (?,?,?,'','',60,?,?,0,0,0,?,?,?,'{LABEL}','open')`,
      [seller.id, j.title, j.category, j.location, j.online, j.requirements, j.description, j.source_url]);
    addedJobs++;
  }}
  for (const k of {json.dumps(koc_rows, ensure_ascii=False)}) {{
    const exists = await q("SELECT id FROM users WHERE source_url=? OR email=? OR (tiktok<>'' AND tiktok=?)", [k.source_url, k.email, k.tiktok]);
    if (exists.length) continue;
    await q(`INSERT INTO users (role,name,email,pass_hash,salt,niche,tiktok,followers,gmv,zalo,bio,credits,accepts_live,source_url,source_label)
      VALUES ('koc',?,?,?,?,?,?,?,?, '',?,0,?,?, '{LABEL}')`,
      [k.name, k.email, k.pass_hash, k.salt, k.niche, k.tiktok, k.followers, k.gmv, k.bio, k.accepts_live, k.source_url]);
    addedKocs++;
  }}
  const after = (await q("SELECT (SELECT COUNT(*) FROM users WHERE role='koc' AND COALESCE(hidden,0)=0) koc,(SELECT COUNT(*) FROM live_jobs) jobs"))[0];
  return {{before, after, addedJobs, addedKocs}};
}}
"""
    args = json.dumps({"code": code, "account_id": ACCOUNT_ID})
    r = subprocess.run(["/opt/hatch/bin/cloudflare", "execute", "--arguments-json", args],
                       capture_output=True, text=True)
    print(r.stdout[-8000:])
    if r.stderr:
        print(r.stderr[-3000:], file=sys.stderr)
    if "approval_expired" in (r.stdout + r.stderr) or r.returncode != 0:
        raise SystemExit("Cloudflare execute failed / approval needed.")


if __name__ == "__main__":
    main()
