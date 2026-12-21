#!/usr/bin/env python3
"""Deploy BookAff feature batch: D1 migration -> Worker upload (DB+IMAGES) -> smoke test.

Run only after Cloudflare connector approval is available:
    python3 deploy-features.py
Uses /opt/hatch/bin/cloudflare execute (no secrets in this file).
"""
import base64
import gzip
import json
import pathlib
import subprocess
import sys
import urllib.request

HERE = pathlib.Path(__file__).resolve().parent
ACCOUNT_ID = "46c5c6b671fa3aefb2ab0018a0c7711a"
DB_ID = "467383a8-f929-4594-bdda-976f342bea6e"
BASE = "https://bookaff.bookaff.workers.dev"


def cf_execute(code: str):
    args = json.dumps({"code": code, "account_id": ACCOUNT_ID})
    r = subprocess.run(
        ["/opt/hatch/bin/cloudflare", "execute", "--arguments-json", args],
        capture_output=True, text=True,
    )
    print(r.stdout[-8000:])
    if r.stderr:
        print(r.stderr[-3000:], file=sys.stderr)
    if "approval_expired" in (r.stdout + r.stderr) or r.returncode != 0:
        raise SystemExit("Cloudflare execute failed / approval needed. Nothing after this step ran.")
    return r.stdout


def migrate():
    mig = (HERE / "migration-2026-12-21-features6.sql").read_text() + "\n" + (HERE / "migration-2026-12-21-features7.sql").read_text() + "\n" + (HERE / "migration-2026-12-21-features8.sql").read_text() + "\n" + (HERE / "migration-2026-12-21-features9.sql").read_text() + "\n" + (HERE / "migration-2026-12-21-features10.sql").read_text() + "\n" + (HERE / "migration-2026-12-21-features11.sql").read_text()
    lines = [l for l in mig.splitlines() if not l.strip().startswith("--")]
    stmts = [s.strip() for s in "\n".join(lines).split(";\n") if s.strip()]
    code = f"""
async () => {{
  const db = '{DB_ID}';
  const q = async (sql) => {{ const r = await cloudflare.request({{method:'POST', path:`/accounts/${{accountId}}/d1/database/${{db}}/query`, body:{{sql}}}}); return r.result[0].results; }};
  const before = await q("SELECT (SELECT COUNT(*) FROM users WHERE role='koc') koc,(SELECT COUNT(*) FROM live_jobs) jobs,(SELECT COUNT(*) FROM products) products");
  const results = [];
  for (const sql of {json.dumps(stmts)}) {{
    try {{ await q(sql); results.push('OK ' + sql.slice(0, 60)); }}
    catch (e) {{ results.push('SKIP/ERR ' + sql.slice(0, 60) + ' :: ' + String(e.message || e).slice(0, 160)); }}
  }}
  const after = await q("SELECT (SELECT COUNT(*) FROM users WHERE role='koc') koc,(SELECT COUNT(*) FROM live_jobs) jobs,(SELECT COUNT(*) FROM products) products");
  const tables = (await q("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")).map(r => r.name);
  return {{before, after, tables, results}};
}}
"""
    cf_execute(code)


def deploy():
    worker_b64 = base64.b64encode(gzip.compress((HERE / "worker.js").read_bytes(), 9)).decode()
    code = f"""
async () => {{
  const b64 = '{worker_b64}';
  const bin = atob(b64); const gz = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) gz[i] = bin.charCodeAt(i);
  const bytes = new Uint8Array(await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  const metadata = {{
    main_module: 'worker.js',
    compatibility_date: '2025-06-01',
    bindings: [
      {{ type: 'd1', name: 'DB', id: '{DB_ID}' }},
      {{ type: 'r2_bucket', name: 'IMAGES', bucket_name: 'bookaff-images' }},
    ],
    keep_bindings: ['secret_text', 'plain_text'],
  }};
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], {{ type: 'application/json' }}));
  form.append('worker.js', new Blob([bytes], {{ type: 'application/javascript+module' }}), 'worker.js');
  const up = await cloudflare.request({{ method: 'PUT', path: `/accounts/${{accountId}}/workers/scripts/bookaff`, body: form }});
  const sub = await cloudflare.request({{ method: 'POST', path: `/accounts/${{accountId}}/workers/scripts/bookaff/subdomain`, body: {{ enabled: true }} }});
  return {{ upload_success: up.success, subdomain_success: sub.success }};
}}
"""
    cf_execute(code)


def smoke():
    def get(path):
        req = urllib.request.Request(BASE + path, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status, r.read().decode("utf-8", "replace")

    for path, needle in [
        ("/", "Cơ hội hợp tác từ cộng đồng"),
        ("/", "Cảnh báo"),
        ("/", "Giới thiệu bạn bè"),
        ("/", "Lịch trống nhận live"),
        ("/", "shareFb"),
        ("/", "btn-xl"),
        ("/", "quickView"),
        ("/", "Tôi là KOC"),
        ("/", "Đăng tin nhanh"),
        ("/", "Xem trước như người ngoài"),
        ("/", "Lịch sử cập nhật hồ sơ"),
        ("/", "So sánh KOC"),
        ("/", "Lưu tìm kiếm"),
        ("/", "Phản hồi công khai"),
        ("/", "Số liệu tự khai"),
        ("/", "Đăng nhập bằng Google"),
        ("/", "Đăng nhập bằng Facebook"),
        ("/", "không chờ admin duyệt"),
        ("/", "Xem trước thẻ sản phẩm"),
        ("/", "Nhân bản"),
        ("/api/auth/status", "google_configured"),
        ("/", "bottom-nav"),
        ("/", "top:auto;height:64px"),
        ("/api/me", "Tết"),
        ("/api/products?category=Th%E1%BB%9Di%20trang", "Thời trang"),
        ("/", "Xem thêm"),
        ("/", "skeleton"),
        ("/", "viewport-fit=cover"),
        ("/manifest.webmanifest", "BookAff"),
        ("/sw.js", "bookaff-v7-batch8"),
        ("/robots.txt", "Sitemap:"),
        ("/sitemap.xml", "/u/"),
        ("/api/users?role=koc&sort=performance", '"users"'),
        ("/api/live-jobs?sort=upcoming", '"jobs"'),
        ("/api/products?sort=commission", '"products"'),
        ("/", "Ví & Nạp tiền"),
        ("/", "VietQR"),
        ("/", "global-search"),
        ("/", "home-curated"),
        ("/", "data-theme"),
        ("/api/home", "top_products"),
        ("/api/search?q=my", '"kocs"'),
    ]:
        status, text = get(path)
        print(path, status, "OK" if needle in text else f"MISSING {needle!r}")
        assert status == 200 and needle in text, path
    status, text = get("/api/stats")
    stats = json.loads(text)["stats"]
    print("stats", stats)
    assert stats["koc"] >= 162 and stats["live_jobs"] >= 30 and stats["products"] >= 30, stats
    print("Smoke test passed. Du lieu that con nguyen (KOC>=162, job live>=30, san pham/co hoi>=30).")


if __name__ == "__main__":
    if "--skip-migrate" not in sys.argv:
        migrate()
    if "--migrate-only" in sys.argv:
        raise SystemExit(0)
    deploy()
    smoke()
