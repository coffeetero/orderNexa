-- ============================================================
-- Recipes, ingredients and vendor packs use fnd_uom (owner decision 2026-11-30): their unit columns become links to the fixed
-- measuring units of migration/add_uom_weight_category.sql (run that first), so units and their sizes are defined only in fnd_uom.
--   inv_recipe_lines.unit                      -> uom_id          (WEIGHT)
--   inv_recipes.piece_unit / display_unit      -> piece_uom_id / display_uom_id (WEIGHT)
--   inv_ingredients.cost_unit                  -> cost_uom_id     (WEIGHT; the save function still asks for kg or lb)
--   po_vendor_items.pack_unit                  -> pack_uom_id     (WEIGHT, VOLUME or COUNT)
-- The website and the functions keep speaking the same codes (g, kg, oz, lb, ml, l, fl_oz, gal, ea): fnd_uom_key() turns a unit
-- into its code and fnd_uom_find() a code into the tenant's unit. inv_unit_grams reads fnd_uom.base_qty; po_unit_base is dropped
-- (vendor item costs use fnd_uom.base_qty directly).
-- Then load: database/functions/inv_unit_grams.sql, inv_recipe_flat.sql, inv_recipe_calc.sql,
--   inv_recipe_json.sql, inv_recipe_save.sql, inv_recipes_get.sql, inv_ingredients_get.sql, inv_ingredient_save.sql,
--   po_vendor_items_get.sql, po_vendor_item_save.sql
-- ============================================================
SET search_path = bps, public;

-- the code the website uses for a unit: lower case, space as underscore (FL OZ -> fl_oz)
CREATE OR REPLACE FUNCTION bps.fnd_uom_key(p_uom_id bigint)
RETURNS text
LANGUAGE sql
STABLE
SET search_path TO 'bps', 'public'
AS $function$ SELECT lower(replace(u.uom_code, ' ', '_')) FROM bps.fnd_uom u WHERE u.uom_id = p_uom_id $function$;

-- the tenant's measuring unit for a code, among the given categories; NULL when there is none
CREATE OR REPLACE FUNCTION bps.fnd_uom_find(p_tenant_id bigint, p_key text, p_categories text[])
RETURNS bigint
LANGUAGE sql
STABLE
SET search_path TO 'bps', 'public'
AS $function$
  SELECT u.uom_id FROM bps.fnd_uom u
   WHERE u.tenant_id = p_tenant_id AND u.uom_category = ANY (p_categories)
     AND lower(replace(u.uom_code, ' ', '_')) = lower(btrim(p_key))
$function$;
REVOKE EXECUTE ON FUNCTION bps.fnd_uom_key(bigint), bps.fnd_uom_find(bigint, text, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.fnd_uom_key(bigint), bps.fnd_uom_find(bigint, text, text[]) TO authenticated, service_role, bps_dev;

DO $$
DECLARE
  -- table, old column, new column, categories
  c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES ('inv_recipe_lines', 'unit', 'uom_id', ARRAY['WEIGHT']),
                                 ('inv_recipes', 'piece_unit', 'piece_uom_id', ARRAY['WEIGHT']),
                                 ('inv_recipes', 'display_unit', 'display_uom_id', ARRAY['WEIGHT']),
                                 ('inv_ingredients', 'cost_unit', 'cost_uom_id', ARRAY['WEIGHT']),
                                 ('po_vendor_items', 'pack_unit', 'pack_uom_id', ARRAY['WEIGHT', 'VOLUME', 'COUNT'])) v(tbl, old_col, new_col, cats)
  LOOP
    EXECUTE format('ALTER TABLE bps.%I ADD COLUMN IF NOT EXISTS %I bigint REFERENCES bps.fnd_uom(uom_id)', c.tbl, c.new_col);
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON bps.%I (%I)', 'idx_' || c.tbl || '_' || c.new_col, c.tbl, c.new_col);
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'bps' AND table_name = c.tbl AND column_name = c.old_col) THEN
      EXECUTE format('UPDATE bps.%I x SET %I = bps.fnd_uom_find(x.tenant_id, x.%I, %L) WHERE x.%I IS NULL', c.tbl, c.new_col, c.old_col, c.cats, c.new_col);
      EXECUTE format('ALTER TABLE bps.%I ALTER COLUMN %I SET NOT NULL', c.tbl, c.new_col);   -- fails if a code had no unit: nothing is lost
      EXECUTE format('ALTER TABLE bps.%I DROP COLUMN %I', c.tbl, c.old_col);
    END IF;
  END LOOP;
END $$;

COMMENT ON COLUMN bps.inv_recipe_lines.uom_id IS 'Unit of quantity: a WEIGHT unit in fnd_uom.';
COMMENT ON COLUMN bps.inv_recipes.piece_uom_id IS 'Unit of piece_weight: a WEIGHT unit in fnd_uom.';
COMMENT ON COLUMN bps.inv_recipes.display_uom_id IS 'Unit the recipe is shown in: a WEIGHT unit in fnd_uom.';
COMMENT ON COLUMN bps.inv_ingredients.cost_uom_id IS 'Unit of cost_amount (price per kg or per lb): a WEIGHT unit in fnd_uom.';
COMMENT ON COLUMN bps.po_vendor_items.pack_uom_id IS 'Unit of pack_qty: a WEIGHT, VOLUME or COUNT unit in fnd_uom.';

DROP FUNCTION IF EXISTS bps.po_unit_base(text);
