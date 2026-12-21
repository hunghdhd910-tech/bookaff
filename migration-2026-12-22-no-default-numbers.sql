-- Truong so khong neu thi NULL (an tren giao dien), khong dung gia tri mac dinh gay hieu sai.
-- Job cong dong: lich live that nam dang text trong description (vi du "Live 6 tieng/ngay"),
-- duration_min truoc day bi gan mac dinh 60 (4 job moi nhat) hoac 0 (26 job) khi import.
UPDATE live_jobs SET duration_min=NULL WHERE COALESCE(source_label,'')<>'';
UPDATE live_jobs SET duration_min=NULL WHERE duration_min=0;
UPDATE live_jobs SET fee=NULL WHERE fee=0;
UPDATE live_jobs SET commission=NULL WHERE commission=0;
UPDATE live_jobs SET min_followers=NULL WHERE min_followers=0;
-- San pham/co hoi: 0 nghia la bai goc/form khong neu.
UPDATE products SET price=NULL WHERE price=0;
UPDATE products SET commission=NULL WHERE commission=0;
UPDATE products SET ads_percent=NULL WHERE ads_percent=0;
UPDATE products SET min_followers=NULL WHERE min_followers=0;
UPDATE products SET sold=NULL WHERE sold=0;
