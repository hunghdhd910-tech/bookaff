#!/usr/bin/env python3
"""Deploy worker.js via D1 chunks (worker grew past single-argv limit).

Chunks of gzip+base64 go into a temp D1 table, then one execute assembles,
decompresses and uploads the Worker, then drops the temp table.
"""
import base64
import gzip
import json
import pathlib
import subprocess
import sys

HERE = pathlib.Path(__file__).resolve().parent
ACCOUNT_ID = "46c5c6b671fa3aefb2ab0018a0c7711a"
DB_ID = "467383a8-f929-4594-bdda-976f342bea6e"
CHUNK = 60000


def cf_execute(code: str):
    args = json.dumps({"code": code, "account_id": ACCOUNT_ID})
    r = subprocess.run(["/opt/hatch/bin/cloudflare", "execute", "--arguments-json", args],
                       capture_output=True, text=True)
    print(r.stdout[-4000:])
    if r.stderr:
        print(r.stderr[-2000:], file=sys.stderr)
    if r.returncode != 0 or "approval_expired" in (r.stdout + r.stderr) or '"isError":true' in r.stdout:
        raise SystemExit("Cloudflare execute failed / approval needed.")
    return r.stdout


def d1(code_body: str) -> str:
    return f"""
async () => {{
  const db = '{DB_ID}';
  const q = async (sql, params) => {{
    const r = await cloudflare.request({{method:'POST', path:`/accounts/${{accountId}}/d1/database/${{db}}/query`, body:{{sql, params}}}});
    return r.result[0].results;
  }};
  {code_body}
}}
"""


def main():
    b64 = base64.b64encode(gzip.compress((HERE / "worker.js").read_bytes(), 9)).decode()
    chunks = [b64[i:i + CHUNK] for i in range(0, len(b64), CHUNK)]
    print(f"worker gzip b64 {len(b64)} chars, {len(chunks)} chunks")
    cf_execute(d1("""
      await q("DROP TABLE IF EXISTS deploy_chunks");
      await q("CREATE TABLE deploy_chunks (idx INTEGER PRIMARY KEY, data TEXT)");
      await q("DELETE FROM deploy_chunks");
      return 'table ready';
    """))
    for i, chunk in enumerate(chunks):
        cf_execute(d1(f"await q('INSERT OR REPLACE INTO deploy_chunks (idx,data) VALUES (?,?)', [{i}, {json.dumps(chunk)}]); return 'chunk {i} ok';"))
    cf_execute(d1("""
      const rows = await q("SELECT data FROM deploy_chunks ORDER BY idx");
      const b64 = rows.map(r => r.data).join('');
      const bin = atob(b64); const gz = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) gz[i] = bin.charCodeAt(i);
      const bytes = new Uint8Array(await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
      const metadata = {
        main_module: 'worker.js',
        compatibility_date: '2025-06-01',
        bindings: [
          { type: 'd1', name: 'DB', id: '467383a8-f929-4594-bdda-976f342bea6e' },
          { type: 'r2_bucket', name: 'IMAGES', bucket_name: 'bookaff-images' },
        ],
        keep_bindings: ['secret_text', 'plain_text'],
      };
      const form = new FormData();
      form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
      form.append('worker.js', new Blob([bytes], { type: 'application/javascript+module' }), 'worker.js');
      const up = await cloudflare.request({ method: 'PUT', path: `/accounts/${accountId}/workers/scripts/bookaff`, body: form });
      const sub = await cloudflare.request({ method: 'POST', path: `/accounts/${accountId}/workers/scripts/bookaff/subdomain`, body: { enabled: true } });
      let cron = null;
      try { cron = await cloudflare.request({ method: 'PUT', path: `/accounts/${accountId}/workers/scripts/bookaff/schedules`, body: [{ cron: '0 * * * *' }] }); }
      catch (e) { cron = { error: String(e && e.message || e) }; }
      await q("DROP TABLE IF EXISTS deploy_chunks");
      return { upload_success: up.success, subdomain_success: sub.success, cron, bytes: bytes.length };
    """))


if __name__ == "__main__":
    main()
