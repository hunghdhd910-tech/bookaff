-- So KOC can: bai goc khong neu so thi de NULL (an tren giao dien), khong mac dinh 1.
-- Co hoi cong dong truoc day bi gan koc_needed=1 mac dinh khi import.
UPDATE products SET koc_needed=NULL WHERE COALESCE(source_label,'')<>'' AND koc_needed=1;
-- Cac bai ma tieu de neu ro so luong tuyen (kiem chung tu du lieu cong khai 22/12/2026):
UPDATE products SET koc_needed=100 WHERE id=63 AND name LIKE '%100 KOC%';
UPDATE products SET koc_needed=20 WHERE id=57 AND name LIKE '%20 KOC%';
UPDATE products SET koc_needed=10 WHERE id=51 AND name LIKE '%10 KOL/KOC%';
UPDATE products SET koc_needed=100 WHERE id=50 AND name LIKE '%100 KOC%';
UPDATE products SET koc_needed=4 WHERE id=46 AND name LIKE '%4 KOL/KOC%';
UPDATE products SET koc_needed=100 WHERE id=43 AND name LIKE '%100 KOC%';
-- Bai neu khoang so (100-200, 200-300) giu NULL de khong ghi sai so don le; tieu de van hien khoang.
