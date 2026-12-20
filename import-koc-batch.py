#!/usr/bin/env python3
"""Import KOC TikTok batch 2026-12-21 vao D1 (bulk, idempotent)."""
import hashlib, json, pathlib, secrets, subprocess, sys
HERE = pathlib.Path(__file__).resolve().parent
ACCOUNT_ID = "46c5c6b671fa3aefb2ab0018a0c7711a"
DB_ID = "467383a8-f929-4594-bdda-976f342bea6e"
LABEL = "Từ TikTok · Chưa xác thực"
kocs = json.loads((HERE / "research" / "koc-tiktok-batch-2026-12-21.json").read_text())
rows = []
for k in kocs:
    handle = (k.get("tiktok_handle") or "").lstrip("@")
    bio = (k.get("note") or "").strip()
    bio += " Hồ sơ cộng đồng từ TikTok, chưa xác thực và chưa đăng ký BookAff. Follower tham khảo kiểm tra 21/12/2026."
    if k.get("accepts_live") is None:
        bio += " Chưa rõ có nhận live không."
    rows.append({
        "name": k["name"], "niche": k.get("niche") or "", "tiktok": "@" + handle,
        "followers": k.get("followers") or 0,
        "accepts_live": 1 if k.get("accepts_live") else 0, "bio": bio,
        "source_url": k.get("profile_url") or f"https://www.tiktok.com/@{handle}",
        "email": "community.tt." + hashlib.sha256(handle.lower().encode()).hexdigest()[:16] + "@bookaff.community",
        "pass_hash": secrets.token_hex(32), "salt": secrets.token_hex(16),
    })
code = f"""
async () => {{
  const db = '{DB_ID}';
  const q = async (sql, params=[]) => {{ const r = await cloudflare.request({{method:'POST', path:`/accounts/${{accountId}}/d1/database/${{db}}/query`, body:{{sql, params}}}}); return r.result[0].results; }};
  const count = async () => (await q("SELECT (SELECT COUNT(*) FROM users WHERE role='koc' AND COALESCE(hidden,0)=0) koc,(SELECT COUNT(*) FROM live_jobs WHERE status='open') jobs,(SELECT COUNT(*) FROM products WHERE status='open') products"))[0];
  const before = await count();
  const existing = new Set((await q("SELECT lower(tiktok) t FROM users WHERE tiktok<>''")).map(r => r.t));
  const todo = {json.dumps(rows, ensure_ascii=False)}.filter(k => !existing.has(k.tiktok.toLowerCase()));
  let added = 0;
  for (let i = 0; i < todo.length; i += 9) {{
    const chunk = todo.slice(i, i + 9);
    const ph = chunk.map(() => "('koc',?,?,?,?,?,?,?,'',?,0,?,?,'{LABEL}')").join(',');
    const params = [];
    for (const k of chunk) params.push(k.name, k.email, k.pass_hash, k.salt, k.niche, k.tiktok, k.followers, k.bio, k.accepts_live, k.source_url);
    await q(`INSERT INTO users (role,name,email,pass_hash,salt,niche,tiktok,followers,zalo,bio,credits,accepts_live,source_url,source_label) VALUES ${{ph}}`, params);
    added += chunk.length;
  }}
  return {{before, after: await count(), added, skipped: {len(rows)} - todo.length}};
}}
"""
args = json.dumps({"code": code, "account_id": ACCOUNT_ID})
r = subprocess.run(["/opt/hatch/bin/cloudflare", "execute", "--arguments-json", args], capture_output=True, text=True)
print(r.stdout[-8000:])
if r.stderr: print(r.stderr[-3000:], file=sys.stderr)
if r.returncode != 0 or "approval_expired" in (r.stdout + r.stderr):
    raise SystemExit("Cloudflare execute failed / approval needed.")
