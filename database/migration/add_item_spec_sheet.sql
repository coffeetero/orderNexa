-- ============================================================
-- Inventory › Item Management › Details › Specification Sheet (owner approved 2026-11-30, docs/design/mockups/item-spec-sheet.html).
-- The Product Specification Sheet a bakery sends customers who ask about volume shipping: item image, product and case
-- dimensions, case weights, shelf life, plus Unit Weight (item_weight), Case Pack (box_qty_per_box) and the approved
-- Nutrition Label (inv_item_nutrition), which already exist.
--   fnd_items.spec_*            the typed figures: inches and pounds; the sheet's own Unit Weight (with its weight unit) and Case
--                               Pack (pieces in the bulk shipping case), which can't be taken from Weight or Qty / Box (owner, 2026-11-30)
--   fnd_items.shelf_life_*      days and how the item is kept (FROZEN / REFRIGERATED / ROOM_TEMP)
--   fnd_items.image_path        the item's picture in the private Storage bucket item-images, "<tenant_id>/<item_id>-<n>.<ext>"
--   fnd_items.spec_show_in_portal   customers who can order the item may open its sheet in the portal
-- The bucket has no storage policies: only the website's server (service role) reads and writes it, after a database
-- function (fnd_item_image_set, fnd_item_spec_sheet_get) has checked the caller's access.
-- Then load: database/functions/fnd_items_profile_get.sql, fnd_items_profile_save.sql, fnd_item_image_set.sql,
--   fnd_item_spec_sheet_get.sql, fnd_item_spec_sheets_get.sql
-- ============================================================
SET search_path = bps, public;

ALTER TABLE bps.fnd_items
  ADD COLUMN IF NOT EXISTS spec_product_length    numeric(10,3),
  ADD COLUMN IF NOT EXISTS spec_product_width     numeric(10,3),
  ADD COLUMN IF NOT EXISTS spec_product_height    numeric(10,3),
  ADD COLUMN IF NOT EXISTS spec_case_length       numeric(10,3),
  ADD COLUMN IF NOT EXISTS spec_case_width        numeric(10,3),
  ADD COLUMN IF NOT EXISTS spec_case_height       numeric(10,3),
  ADD COLUMN IF NOT EXISTS spec_net_case_weight   numeric(10,3),
  ADD COLUMN IF NOT EXISTS spec_gross_case_weight numeric(10,3),
  ADD COLUMN IF NOT EXISTS shelf_life_days        integer,
  ADD COLUMN IF NOT EXISTS shelf_life_storage     text,
  ADD COLUMN IF NOT EXISTS image_path             text,
  ADD COLUMN IF NOT EXISTS image_updated_at       timestamptz,
  ADD COLUMN IF NOT EXISTS spec_show_in_portal    boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS spec_unit_weight       numeric(10,3),
  ADD COLUMN IF NOT EXISTS spec_unit_weight_uom_id bigint REFERENCES bps.fnd_uom(uom_id),
  ADD COLUMN IF NOT EXISTS spec_case_pack         integer;

ALTER TABLE bps.fnd_items DROP CONSTRAINT IF EXISTS chk_fnd_items_spec_positive;
DO $$ BEGIN
  ALTER TABLE bps.fnd_items ADD CONSTRAINT chk_fnd_items_spec_positive CHECK (
    COALESCE(spec_product_length, 0) >= 0 AND COALESCE(spec_product_width, 0) >= 0 AND COALESCE(spec_product_height, 0) >= 0 AND
    COALESCE(spec_case_length, 0) >= 0 AND COALESCE(spec_case_width, 0) >= 0 AND COALESCE(spec_case_height, 0) >= 0 AND
    COALESCE(spec_net_case_weight, 0) >= 0 AND COALESCE(spec_gross_case_weight, 0) >= 0 AND COALESCE(shelf_life_days, 0) >= 0 AND
    COALESCE(spec_unit_weight, 0) >= 0 AND COALESCE(spec_case_pack, 0) >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE bps.fnd_items ADD CONSTRAINT chk_fnd_items_shelf_life_storage
    CHECK (shelf_life_storage IS NULL OR shelf_life_storage IN ('FROZEN', 'REFRIGERATED', 'ROOM_TEMP'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE bps.fnd_items ADD CONSTRAINT chk_fnd_items_image_path
    CHECK (image_path IS NULL OR image_path LIKE tenant_id::text || '/%');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

COMMENT ON COLUMN bps.fnd_items.spec_product_length IS 'Spec sheet: product length in inches (with _width and _height).';
COMMENT ON COLUMN bps.fnd_items.spec_case_length IS 'Spec sheet: case length in inches (with _width and _height).';
COMMENT ON COLUMN bps.fnd_items.spec_net_case_weight IS 'Spec sheet: net case weight in pounds, as typed (not computed).';
COMMENT ON COLUMN bps.fnd_items.spec_gross_case_weight IS 'Spec sheet: gross case weight in pounds, as typed (not computed).';
COMMENT ON COLUMN bps.fnd_items.spec_unit_weight IS 'Spec sheet: weight of one piece, in spec_unit_weight_uom_id (a WEIGHT unit), as typed.';
COMMENT ON COLUMN bps.fnd_items.spec_case_pack IS 'Spec sheet: pieces in the bulk shipping case, as typed (not Qty / Box, which is for the packing box).';
COMMENT ON COLUMN bps.fnd_items.shelf_life_days IS 'Spec sheet: shelf life in days, kept as shelf_life_storage.';
COMMENT ON COLUMN bps.fnd_items.shelf_life_storage IS 'FROZEN, REFRIGERATED or ROOM_TEMP.';
COMMENT ON COLUMN bps.fnd_items.image_path IS 'The item picture in Storage bucket item-images ("<tenant_id>/..."); set only by fnd_item_image_set.';
COMMENT ON COLUMN bps.fnd_items.spec_show_in_portal IS 'Customers who can order the item may open its spec sheet in the portal.';

-- private bucket: JPG or PNG up to 5 MB (the formats pdf-lib can put on the sheet)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('item-images', 'item-images', false, 5242880, ARRAY['image/jpeg', 'image/png'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;
