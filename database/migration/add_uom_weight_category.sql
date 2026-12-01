-- ============================================================
-- Measuring units in fnd_uom (owner decisions 2026-11-30): one units table with a category, not a second table.
--   fnd_uom.uom_category  SALE   units and packs an item is sold in (Pcs, Doz, 5 Lb, Tray…), set up by the tenant
--                         WEIGHT G Grams, KG Kilograms, OZ Ounces, LB Lb                 base GRAM       (grams per unit)
--                         VOLUME ML Millilitres, L Litres, FL OZ Fluid ounces, GAL Gallons (US)  base MILLILITER
--                         COUNT  EA Each                                                  base PIECE
--   Unit of Sale offers every active unit; Weight Unit only WEIGHT; recipes, ingredients and vendor packs use these rows too
--   (migration/add_uom_links.sql).
--   fnd_uom.base_qty      9 decimals (was 4); the conversion factors live only here.
--   Non-SALE rows are fixed (trigger trg_fnd_uom_weight_fixed): code, category, base, size, active can't change and they can't be
--   deleted; only the name and order can. Every tenant gets them (fnd_uom_weight_seed, also on new tenants).
--   fnd_items.weight_uom_id  the item's weight unit (a WEIGHT row), replacing the free-text fnd_items.weight_uom ('LB').
-- Then load: database/functions/fnd_items_profile_get.sql, fnd_items_profile_save.sql, fnd_item_spec_sheet_get.sql,
--   om_report_bakers_get.sql, inv_item_nutrition_get.sql, inv_item_setup.sql; migration/seed_fnd_items.sql (updated) is the one
--   to use for later legacy reloads. Safe to re-run.
-- ============================================================
SET search_path = bps, public;

ALTER TABLE bps.fnd_uom ADD COLUMN IF NOT EXISTS uom_category text NOT NULL DEFAULT 'SALE';
ALTER TABLE bps.fnd_uom ALTER COLUMN base_qty TYPE numeric(18,9);
ALTER TABLE bps.fnd_uom DROP CONSTRAINT IF EXISTS chk_fnd_uom_category;
ALTER TABLE bps.fnd_uom DROP CONSTRAINT IF EXISTS chk_fnd_uom_weight_base;
ALTER TABLE bps.fnd_uom DROP CONSTRAINT IF EXISTS chk_fnd_uom_category_base;
ALTER TABLE bps.fnd_uom DROP CONSTRAINT IF EXISTS chk_fnd_uom_base;
ALTER TABLE bps.fnd_uom DROP CONSTRAINT IF EXISTS chk_fnd_uom_base_qty;
ALTER TABLE bps.fnd_uom ADD CONSTRAINT chk_fnd_uom_base CHECK (base_unit IN ('PIECE', 'POUND', 'GRAM', 'MILLILITER', 'NONE'));
ALTER TABLE bps.fnd_uom ADD CONSTRAINT chk_fnd_uom_base_qty CHECK ((base_unit IN ('PIECE', 'POUND', 'GRAM', 'MILLILITER')) = (base_qty IS NOT NULL));
ALTER TABLE bps.fnd_uom ADD CONSTRAINT chk_fnd_uom_category CHECK (uom_category IN ('SALE', 'WEIGHT', 'VOLUME', 'COUNT'));
COMMENT ON COLUMN bps.fnd_uom.uom_category IS 'SALE (set up by the tenant) or a fixed measuring unit: WEIGHT (base GRAM), VOLUME (base MILLILITER), COUNT (base PIECE).';
COMMENT ON COLUMN bps.fnd_uom.base_unit IS 'PIECE, POUND, GRAM, MILLILITER or NONE (not counted); NULL = not set yet.';
COMMENT ON COLUMN bps.fnd_uom.base_qty IS 'How many base units one unit holds (5 Doz = 60 pieces, 5 Lb = 5 pounds, 1 LB = 453.59237 grams). Required unless NONE.';

-- the fixed measuring units of a tenant (a G / KG / OZ / LB / … code it already had is taken over)
CREATE OR REPLACE FUNCTION bps.fnd_uom_weight_seed(p_tenant_id bigint)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'bps', 'public'
AS $function$
  INSERT INTO bps.fnd_uom AS u (tenant_id, uom_code, uom_name, sort_order, base_unit, base_qty, uom_category)
  SELECT p_tenant_id, w.code, w.name, w.ord, w.base, w.qty, w.cat
    FROM (VALUES ('G',     'Grams',          1000, 'GRAM',       1::numeric,    'WEIGHT'),
                 ('KG',    'Kilograms',      1010, 'GRAM',       1000,          'WEIGHT'),
                 ('OZ',    'Ounces',         1020, 'GRAM',       28.349523125,  'WEIGHT'),
                 ('LB',    'Lb',             1030, 'GRAM',       453.59237,     'WEIGHT'),
                 ('ML',    'Millilitres',    1100, 'MILLILITER', 1,             'VOLUME'),
                 ('L',     'Litres',         1110, 'MILLILITER', 1000,          'VOLUME'),
                 ('FL OZ', 'Fluid ounces',   1120, 'MILLILITER', 29.573529563,  'VOLUME'),
                 ('GAL',   'Gallons (US)',   1130, 'MILLILITER', 3785.411784,   'VOLUME'),
                 ('EA',    'Each',           1200, 'PIECE',      1,             'COUNT')) w(code, name, ord, base, qty, cat)
  ON CONFLICT (tenant_id, uom_code) DO UPDATE
     SET uom_category = EXCLUDED.uom_category, base_unit = EXCLUDED.base_unit, base_qty = EXCLUDED.base_qty, is_active = true
   WHERE (u.uom_category, u.base_unit, u.base_qty, u.is_active) IS DISTINCT FROM (EXCLUDED.uom_category, EXCLUDED.base_unit, EXCLUDED.base_qty, true);
$function$;
REVOKE EXECUTE ON FUNCTION bps.fnd_uom_weight_seed(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION bps.fnd_uom_weight_seed(bigint) TO service_role, bps_dev;

-- measuring units are fixed: only the name and order may change (the seed above runs with this trigger off)
CREATE OR REPLACE FUNCTION bps.fn_fnd_uom_weight_fixed()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'bps', 'public'
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.uom_category <> 'SALE' THEN RAISE EXCEPTION 'Unit % can''t be deleted', OLD.uom_code; END IF;
    RETURN OLD;
  END IF;
  IF OLD.uom_category <> 'SALE'
     AND (NEW.uom_code, NEW.uom_category, NEW.base_unit, NEW.base_qty, NEW.is_active, NEW.tenant_id)
         IS DISTINCT FROM (OLD.uom_code, OLD.uom_category, OLD.base_unit, OLD.base_qty, OLD.is_active, OLD.tenant_id) THEN
    RAISE EXCEPTION 'Unit % is fixed: only its name and order can change', OLD.uom_code;
  END IF;
  IF OLD.uom_category = 'SALE' AND NEW.uom_category <> 'SALE' THEN
    RAISE EXCEPTION 'Measuring units are set by the system';
  END IF;
  RETURN NEW;
END
$function$;
DROP TRIGGER IF EXISTS trg_fnd_uom_weight_fixed ON bps.fnd_uom;
DO $$ DECLARE t record; BEGIN
  FOR t IN SELECT tenant_id FROM bps.fnd_tenants LOOP PERFORM bps.fnd_uom_weight_seed(t.tenant_id); END LOOP;
END $$;
ALTER TABLE bps.fnd_uom ADD CONSTRAINT chk_fnd_uom_category_base CHECK (
  (uom_category = 'SALE') OR (uom_category = 'WEIGHT' AND base_unit = 'GRAM') OR (uom_category = 'VOLUME' AND base_unit = 'MILLILITER')
  OR (uom_category = 'COUNT' AND base_unit = 'PIECE'));
CREATE TRIGGER trg_fnd_uom_weight_fixed BEFORE UPDATE OR DELETE ON bps.fnd_uom FOR EACH ROW EXECUTE FUNCTION bps.fn_fnd_uom_weight_fixed();

-- new tenants get them too
CREATE OR REPLACE FUNCTION bps.fn_fnd_tenants_weight_units()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'bps', 'public'
AS $function$
BEGIN
  PERFORM bps.fnd_uom_weight_seed(NEW.tenant_id);
  RETURN NEW;
END
$function$;
DROP TRIGGER IF EXISTS trg_fnd_tenants_weight_units ON bps.fnd_tenants;
CREATE TRIGGER trg_fnd_tenants_weight_units AFTER INSERT ON bps.fnd_tenants FOR EACH ROW EXECUTE FUNCTION bps.fn_fnd_tenants_weight_units();

-- items: weight unit becomes a reference to a WEIGHT unit
ALTER TABLE bps.fnd_items ADD COLUMN IF NOT EXISTS weight_uom_id bigint REFERENCES bps.fnd_uom(uom_id);
CREATE INDEX IF NOT EXISTS idx_fnd_items_weight_uom ON bps.fnd_items (weight_uom_id);
COMMENT ON COLUMN bps.fnd_items.weight_uom_id IS 'The unit of item_weight: a WEIGHT unit in fnd_uom (G, KG, OZ, LB).';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'bps' AND table_name = 'fnd_items' AND column_name = 'weight_uom') THEN
    EXECUTE $q$
      UPDATE bps.fnd_items i SET weight_uom_id = u.uom_id
        FROM bps.fnd_uom u
       WHERE u.tenant_id = i.tenant_id AND u.uom_category = 'WEIGHT' AND i.weight_uom_id IS NULL
         AND u.uom_code = CASE upper(COALESCE(NULLIF(btrim(i.weight_uom), ''), 'LB'))
                            WHEN 'LBS' THEN 'LB' WHEN 'GR' THEN 'G' WHEN 'GRAMS' THEN 'G' ELSE upper(COALESCE(NULLIF(btrim(i.weight_uom), ''), 'LB')) END$q$;
    -- anything unrecognised falls back to LB, which is what every report assumed
    UPDATE bps.fnd_items i SET weight_uom_id = u.uom_id
      FROM bps.fnd_uom u WHERE u.tenant_id = i.tenant_id AND u.uom_code = 'LB' AND i.weight_uom_id IS NULL;
  END IF;
END $$;
ALTER TABLE bps.fnd_items DROP COLUMN IF EXISTS weight_uom;
