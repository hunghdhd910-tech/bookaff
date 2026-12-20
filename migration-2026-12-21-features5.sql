-- Dot 5: co hoi hop tac cong dong (brand/shop tuyen KOC tu group Facebook)
ALTER TABLE products ADD COLUMN brand_name TEXT DEFAULT '';
ALTER TABLE products ADD COLUMN source_url TEXT DEFAULT '';
ALTER TABLE products ADD COLUMN source_label TEXT DEFAULT '';
