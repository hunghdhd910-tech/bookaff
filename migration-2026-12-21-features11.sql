-- Dot sua 2026-12-21: mua Tet cho san pham/co hoi ma ten hoac nganh goc noi ro ve Tet.
-- Chi gan khi co can cu trong ten/nganh, khong suy doan tu mo ta dai.
UPDATE products SET season='tet' WHERE season='all' AND (name LIKE '%Tết%' OR category LIKE '%Tết%');
