-- ============================================================
-- Units of sale: put pack units back (owner decision 2026-11-29). The item conversion had folded them into plain units
-- (old 5Doz -> DOZ), so 116-68 Brio Hotdog 3" Pullapart read "2 Doz" where the old system said "2 5Doz" (two 60-roll packs).
-- Prices and weights were always per unit of sale, so only the unit changes.
--   1. Unit of Sale codes (ITEMUNIT): one code per real unit, named '5 Doz', 'Doz', '5 Lb'…, with pieces per unit in the
--      code's extra data ({"pieces": 60}) for counted units (Pcs, Doz and their packs). Leftover duplicate spellings that no
--      item uses (5DZ, 5LBS, '1 LB'…) are removed.
--   2. Items converted from the old system get their unit from the old item again (fnd_unit_from_legacy).
-- The conversion (seed_fnd_items.sql) uses the same rule from now on. Load database/functions/fnd_unit_from_legacy.sql first.
-- Alpine Bakery only (the old item table is Alpine's). Safe to re-run.
-- ============================================================
SET search_path = bps, public;

DO $$
DECLARE v_tenant bigint; v_set bigint; v_items int; v_removed int;
BEGIN
  SELECT tenant_id INTO v_tenant FROM fnd_tenants WHERE tenant_name = 'Alpine Bakery';
  IF v_tenant IS NULL THEN RAISE EXCEPTION 'Tenant "Alpine Bakery" not found'; END IF;
  SELECT valueset_id INTO v_set FROM fnd_valuesets WHERE tenant_id = v_tenant AND valueset_code = 'ITEMUNIT';
  IF v_set IS NULL THEN RAISE EXCEPTION 'Lookup code list ITEMUNIT not found'; END IF;

  -- 2. items: unit from the old item (only when the old item table is there)
  IF to_regclass('bps.item') IS NOT NULL THEN
    EXECUTE $q$
      UPDATE bps.fnd_items i SET unit_of_sale = bps.fnd_unit_from_legacy(l.item_unit)
        FROM bps.item l
       WHERE i.tenant_id = $1 AND l.item_id = i.legacy_id AND i.unit_of_sale IS DISTINCT FROM bps.fnd_unit_from_legacy(l.item_unit)$q$
      USING v_tenant;
    GET DIAGNOSTICS v_items = ROW_COUNT;
  END IF;

  -- 1. codes: every unit an item uses, named and with pieces; order: Pcs, Doz and packs, weights, trays, the rest
  CREATE TEMP TABLE tmp_units ON COMMIT DROP AS
  SELECT DISTINCT upper(i.unit_of_sale) AS code FROM fnd_items i WHERE i.tenant_id = v_tenant AND i.unit_of_sale IS NOT NULL;
  INSERT INTO fnd_valueset_values (tenant_id, valueset_id, value, label, display_order, is_default, is_disabled)
  SELECT v_tenant, v_set, u.code, bps.fnd_unit_label(u.code), 0, false, false
    FROM tmp_units u WHERE NOT EXISTS (SELECT 1 FROM fnd_valueset_values v WHERE v.valueset_id = v_set AND upper(v.value) = u.code);

  UPDATE fnd_valueset_values v SET
         label = bps.fnd_unit_label(v.value),
         metadata = CASE WHEN bps.fnd_unit_pieces(v.value) IS NULL THEN COALESCE(v.metadata, '{}'::jsonb) - 'pieces'
                         ELSE COALESCE(v.metadata, '{}'::jsonb) || jsonb_build_object('pieces', bps.fnd_unit_pieces(v.value)) END,
         display_order = o.rn * 10
    FROM (SELECT v2.valueset_value_id,
                 ROW_NUMBER() OVER (ORDER BY
                   CASE regexp_replace(upper(v2.value), '^[0-9/]+', '') WHEN 'PCS' THEN 1 WHEN 'DOZ' THEN 2 WHEN 'LB' THEN 3 WHEN 'TRAY' THEN 4 ELSE 5 END,
                   bps.fnd_unit_amount(v2.value), v2.value) AS rn
            FROM fnd_valueset_values v2 WHERE v2.valueset_id = v_set) o
   WHERE v.valueset_value_id = o.valueset_value_id;

  -- leftover spellings no item uses
  DELETE FROM fnd_valueset_values v
   WHERE v.valueset_id = v_set
     AND NOT EXISTS (SELECT 1 FROM fnd_items i WHERE i.tenant_id = v_tenant AND upper(i.unit_of_sale) = upper(v.value));
  GET DIAGNOSTICS v_removed = ROW_COUNT;

  RAISE NOTICE 'Units: % items corrected, % unused unit codes removed', COALESCE(v_items, 0), v_removed;
END $$;
