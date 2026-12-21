#!/usr/bin/env python3
"""Dung Excel chi tiet BookAff tu API public. O chua ro ghi 'Chua ro'."""
import json, pathlib, urllib.request, collections
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter
BASE='https://bookaff.bookaff.workers.dev'; CR='Chưa rõ'
def get(path):
    import subprocess
    for _ in range(5):
        r=subprocess.run(['curl','-s','-A','Mozilla/5.0',BASE+path],capture_output=True)
        try: return json.loads(r.stdout)
        except Exception: continue
    raise RuntimeError('fetch failed '+path)
def get_all(path,key):
    items=[]; offset=0
    while True:
        sep='&' if '?' in path else '?'
        d=get(f'{path}{sep}limit=100&offset={offset}')
        items+=d[key]
        if not d.get('has_more'): return items
        offset+=len(d[key])
koc=get_all('/api/users?role=koc','users'); sellers=get_all('/api/users?role=seller','users')
products=get_all('/api/products','products'); jobs=get_all('/api/live-jobs','jobs'); stats=get('/api/stats')['stats']
# SDT/Zalo tu ghi trong bai goc: file local, KHONG dua len GitHub/web cong khai.
contact_overrides={}
_cf=pathlib.Path(__file__).parent/'research/contact-overrides.local.json'
if _cf.exists():
    contact_overrides={k.lower().lstrip('@'):v for k,v in json.loads(_cf.read_text()).items()}
# nguon kiem chung cho batch moi
src={}
f=pathlib.Path(__file__).parent/'research/koc-tiktok-batch-2026-12-21.json'
if f.exists():
    for k in json.loads(f.read_text()): src[k['tiktok_handle'].lower().lstrip('@')]=k.get('source_url') or CR
wb=Workbook(); wb.remove(wb.active)
hdr=PatternFill('solid',fgColor='0F766E'); hf=Font(bold=True,color='FFFFFF',size=11)
sec=PatternFill('solid',fgColor='CCFBF1'); sf=Font(bold=True,color='134E4A',size=12)
link=Font(color='0563C1',underline='single'); thin=Border(bottom=Side(style='thin',color='E5E7EB'))
def sheet(name,headers,widths):
    ws=wb.create_sheet(name)
    for i,(h,w) in enumerate(zip(headers,widths),1):
        c=ws.cell(row=1,column=i,value=h); c.fill=hdr; c.font=hf
        c.alignment=Alignment(vertical='center',wrap_text=True,horizontal='center')
        ws.column_dimensions[get_column_letter(i)].width=w
    ws.freeze_panes='A2'; ws.auto_filter.ref=f"A1:{get_column_letter(len(headers))}1"; ws.row_dimensions[1].height=38
    ws.sheet_properties.pageSetUpPr.fitToPage=True; ws.page_setup.orientation='landscape'; ws.page_setup.fitToWidth=1
    return ws
def add(ws,row,section=False):
    row=[CR if v is None or v=='' else v for v in row]
    ws.append(row); r=ws.max_row
    for c in ws[r]:
        c.alignment=Alignment(vertical='top',wrap_text=True); c.border=thin
        if section: c.fill=sec; c.font=sf
        elif isinstance(c.value,str) and c.value.startswith('http'): c.hyperlink=c.value; c.font=link
    return r
def num(v): return v if v else CR
# Tong quan
ws=sheet('Tổng quan',['Mục','Số lượng','Chi tiết / Link'],[38,14,105])
add(ws,['BOOKAFF — TỔNG QUAN','',''],True)
for r in [['Web BookAff','',BASE],['GitHub code','','https://github.com/hunghdhd910-tech/bookaff'],
 ['Group Facebook Job Live','','https://www.facebook.com/groups/2930003470551216'],
 ['Group Facebook KOC','','https://www.facebook.com/groups/1250055999942287'],['Ngày cập nhật','','21/12/2026']]: add(ws,r)
add(ws,['SỐ LƯỢNG DỮ LIỆU THẬT','',''],True)
for r in [['Tổng KOC',len(koc),'Sheet KOC - Tất cả'],['KOC có ảnh kênh thật',sum(bool(u['avatar_url']) for u in koc),'Ảnh lưu R2, cột Link ảnh kênh'],
 ['KOC avatar chữ cái',sum(not u['avatar_url'] for u in koc),'Chưa lấy được ảnh thật, web hiện chữ cái đầu màu theo ngành'],
 ['KOC nhận live (nguồn nêu rõ)',sum(bool(u['accepts_live']) for u in koc),'Còn lại ghi Chưa rõ'],
 ['Job Live thật',len(jobs),'Sheet Job Live'],['Cơ hội hợp tác/Sản phẩm cộng đồng',len(products),'Sheet Cơ hội hợp tác'],
 ['Nhà bán hàng đăng ký thật',stats['sellers'],'Chưa có shop thật đăng ký' if not stats['sellers'] else ''],
 ['Hợp tác',stats['collaborations'],'']]: add(ws,r)
add(ws,['KOC THEO NGÀNH','',''],True)
for cat,n in collections.Counter(u['niche'] or CR for u in koc).most_common(): add(ws,[cat,n,''])
add(ws,['LƯU Ý','','Ô chưa có thông tin kiểm chứng ghi "Chưa rõ", không bịa số. Hồ sơ cộng đồng chưa xác thực/chưa đăng ký BookAff, liên hệ qua link gốc. SĐT/Zalo chỉ có ở hồ sơ tự ghi trong bài gốc (cột riêng, nhà bán đăng nhập mới thấy trên web); không có email cá nhân.'],True)
KH=['STT','Tên hiển thị','TikTok handle','Link TikTok (đầy đủ)','Link ảnh kênh','Ngành hàng','Khu vực','Follower','View TB','GMV','Nhận live','SĐT/Zalo (tự ghi trong bài gốc)','Nguồn','Link nguồn (đầy đủ)','Link hồ sơ BookAff','Mô tả','Trạng thái']
KW=[6,32,22,42,46,28,18,15,15,15,15,24,20,50,40,62,30]
def krow(i,u):
    h=(u['tiktok'] or '').lstrip('@')
    return [i,u['name'],u['tiktok'] or CR,f'https://www.tiktok.com/@{h}' if h else CR,
      BASE+u['avatar_url'] if u['avatar_url'] else CR,u['niche'] or CR,u['area'] or CR,num(u['followers']),num(u['avg_views']),num(u['gmv']),
      'Có nhận live' if u['accepts_live'] else CR,contact_overrides.get(h.lower(),CR),u['source_label'] or 'Đã đăng ký BookAff',
      src.get(h.lower(),u['source_url'] or CR),f"{BASE}/u/{u['id']}",u['bio'] or CR,
      'Chưa xác thực, chưa đăng ký BookAff' if u['source_label'] else 'Đã đăng ký BookAff']
def ksheet(name,items):
    ws=sheet(name,KH,KW)
    for i,u in enumerate(items,1):
        r=add(ws,krow(i,u))
        for col in (8,9,10): ws.cell(row=r,column=col).number_format='#,##0'
    return ws
ksheet('KOC - Tất cả',koc)
ksheet('KOC - Facebook',[u for u in koc if 'Facebook' in (u['source_label'] or '')])
ksheet('KOC - TikTok',[u for u in koc if 'TikTok' in (u['source_label'] or '')])
ksheet('KOC nhận live',[u for u in koc if u['accepts_live']])
ws=sheet('KOC theo ngành',KH,KW); cats={}
for u in koc: cats.setdefault(u['niche'] or CR,[]).append(u)
for cat in sorted(cats,key=lambda c:-len(cats[c])):
    add(ws,[f'NGÀNH: {cat} ({len(cats[cat])} KOC)']+['']*(len(KH)-1),True)
    for i,u in enumerate(cats[cat],1): add(ws,krow(i,u))
PH=['STT','Tiêu đề cơ hội','Thương hiệu/Shop','Ngành','Mùa','Giá','% hoa hồng','% ads','Mẫu miễn phí','Spark Ads','Follower tối thiểu','Yêu cầu','Mô tả','Link bài gốc (đầy đủ)','Link trên BookAff','Trạng thái']
PW=[6,54,26,26,14,14,13,13,15,15,17,44,58,52,38,30]
def prow(i,p):
    return [i,p['name'],p['brand_name'] or CR,p['category'] or CR,p['season_label'] or CR,num(p['price']),
      p['commission'] if p['commission'] else CR,p['ads_percent'] if p['ads_percent'] else CR,
      'Có' if p['free_sample'] else CR,'Có' if p['spark'] else CR,num(p['min_followers']),
      p['requirements'] or CR,p['description'] or CR,p['source_url'] or CR,f"{BASE}/p/{p['id']}",
      'Chưa xác thực, liên hệ qua bài gốc' if p['source_label'] else 'Đã đăng ký BookAff']
for name in ['Cơ hội hợp tác','Sản phẩm']:
    ws=sheet(name,PH,PW)
    for i,p in enumerate(products,1): add(ws,prow(i,p))
ws=sheet('Nhà bán hàng',['STT','Thương hiệu/Shop','Ngành','Cơ hội đang tuyển','% hoa hồng','% ads','Mẫu miễn phí','Follower tối thiểu','Yêu cầu','Link bài gốc (đầy đủ)','Trạng thái'],[6,30,26,54,13,13,15,17,44,52,32])
for i,p in enumerate(products,1):
    add(ws,[i,p['brand_name'] or CR,p['category'] or CR,p['name'],p['commission'] or CR,p['ads_percent'] or CR,
      'Có' if p['free_sample'] else CR,num(p['min_followers']),p['requirements'] or CR,p['source_url'] or CR,'Chưa đăng ký BookAff, lấy từ bài tuyển'])
JH=['STT','Tiêu đề job','Ngành','Sản phẩm live','Giờ live','Thời lượng (phút)','Địa điểm','Online/Tại shop','Cát-xê (đ)','% hoa hồng live','Follower tối thiểu','Yêu cầu','Mô tả','Link bài gốc (đầy đủ)','Link trên BookAff','Trạng thái']
JW=[6,54,24,26,20,16,26,16,16,16,17,44,58,52,38,30]
def jrow(i,j):
    return [i,j['title'],j['category'] or CR,j['product_name'] or CR,j['live_at'] or CR,num(j['duration_min']),
      j['location'] or CR,'Online' if j['online'] else ('Tại shop' if j['location'] else CR),num(j['fee']),
      j['commission'] if j['commission'] else CR,num(j['min_followers']),j['requirements'] or CR,
      j['description'] or CR,j['source_url'] or CR,f"{BASE}/j/{j['id']}",'Chưa xác thực, liên hệ qua bài gốc' if j['source_label'] else 'Đã đăng ký BookAff']
ws=sheet('Job Live',JH,JW)
for i,j in enumerate(jobs,1): add(ws,jrow(i,j))
ws=sheet('Job Live theo ngành',JH,JW); jc={}
for j in jobs: jc.setdefault(j['category'] or CR,[]).append(j)
for cat in sorted(jc,key=lambda c:-len(jc[c])):
    add(ws,[f'NGÀNH: {cat} ({len(jc[cat])} job)']+['']*(len(JH)-1),True)
    for i,j in enumerate(jc[cat],1): add(ws,jrow(i,j))
ws=sheet('Link quan trọng',['Tên','Link đầy đủ','Mô tả'],[40,80,70])
for r in [['Web BookAff',BASE,'KOC, Nhà bán hàng, Sản phẩm, Job Live'],['GitHub','https://github.com/hunghdhd910-tech/bookaff','Code nguồn'],
 ['Group Job Live','https://www.facebook.com/groups/2930003470551216','Tuyển mẫu live stream Tại Hà Nội'],
 ['Group KOC','https://www.facebook.com/groups/1250055999942287','Booking KOC/KOL Review TikTokshop']]: add(ws,r)
out=pathlib.Path.home()/'workspace/your_files/bookaff-koc-nha-ban-hang-chi-tiet.xlsx'
wb.save(out); print(out,wb.sheetnames,'koc',len(koc),'avatar',sum(bool(u['avatar_url']) for u in koc))
