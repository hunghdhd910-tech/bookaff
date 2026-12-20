#!/usr/bin/env python3
"""Upload avatar KOC len R2 bookaff-images + gan avatar_key D1. Chunk 15 anh/lan."""
import base64, json, pathlib, subprocess, sys
ACCOUNT_ID="46c5c6b671fa3aefb2ab0018a0c7711a"; DB_ID="467383a8-f929-4594-bdda-976f342bea6e"
res=json.load(open('/tmp/avatar_results.json'))
items=[(int(uid),v['handle']) for uid,v in res.items() if v['ok']]
start=int(sys.argv[1]) if len(sys.argv)>1 else 0
chunk=items[start:start+8]
payload=[]
for uid,h in chunk:
    data=pathlib.Path(f'/tmp/avatars/{uid}.jpg').read_bytes()
    payload.append({'id':uid,'key':f'avatars/community/{uid}.jpg','b64':base64.b64encode(data).decode()})
code=f"""
async () => {{
  const items={json.dumps(payload)};
  let put=0;
  for (const it of items) {{
    const bin=atob(it.b64); const bytes=new Uint8Array(bin.length);
    for(let i=0;i<bin.length;i++) bytes[i]=bin.charCodeAt(i);
    const r=await cloudflare.request({{method:'PUT',path:`/accounts/${{accountId}}/r2/buckets/bookaff-images/objects/${{it.key}}`,body:new Blob([bytes],{{type:'image/jpeg'}})}});
    if(r.success===false) return {{error:'R2 put failed',key:it.key,r}};
    put++;
  }}
  const q=async(sql,params=[])=>{{const r=await cloudflare.request({{method:'POST',path:`/accounts/${{accountId}}/d1/database/${{ '{DB_ID}' }}/query`,body:{{sql,params}}}});return r.result[0].results;}};
  for(const it of items) await q('UPDATE users SET avatar_key=? WHERE id=?',[it.key,it.id]);
  const c=await q("SELECT COUNT(*) n FROM users WHERE role='koc' AND avatar_key IS NOT NULL AND avatar_key<>''");
  return {{put,total_with_avatar:c[0].n}};
}}
"""
args=json.dumps({"code":code,"account_id":ACCOUNT_ID})
r=subprocess.run(["/opt/hatch/bin/cloudflare","execute","--arguments-json",args],capture_output=True,text=True)
print(r.stdout[-4000:]); print(r.stderr[-2000:],file=sys.stderr)
sys.exit(r.returncode)
