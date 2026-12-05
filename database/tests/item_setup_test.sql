-- ============================================================
-- SQL tests for Item Setup (owner decision 2026-11-29): item categories (inv_item_categories), units of measure (fnd_uom),
-- boxes (inv_boxes), required category and unit on items, and production code names in om_production_codes.
-- One transaction, ROLLED BACK; local DB only:
--   docker exec -i supabase_db_bps-local psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < database/tests/item_setup_test.sql
-- ============================================================
BEGIN;
SET search_path = bps, public;
CREATE TEMP TABLE _t (name text, ok boolean);
GRANT ALL ON _t TO PUBLIC;

-- schema rules (as the owner)
DO $$
DECLARE d boolean; cat bigint;
BEGIN
  INSERT INTO _t VALUES ('every item has a unit, and a category unless it is a prep option',
      NOT EXISTS (SELECT 1 FROM fnd_items WHERE (category_id IS NULL AND item_type <> 'PREP') OR uom_id IS NULL));
  INSERT INTO _t VALUES ('the old item columns and lookup lists are gone',
      NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'bps' AND table_name = 'fnd_items' AND column_name IN ('category', 'unit_of_sale'))
      AND NOT EXISTS (SELECT 1 FROM fnd_valuesets WHERE valueset_code IN ('ITEMCATEGORY', 'ITEMUNIT', 'PRODUCTIONCODE')));
  BEGIN INSERT INTO fnd_items (tenant_id, item_number, item_name, uom_id) VALUES (200000000002, 'zz-NOCAT', 'zz no category',
          (SELECT uom_id FROM fnd_uom WHERE tenant_id = 200000000002 AND uom_code = 'PCS')); d := false; EXCEPTION WHEN check_violation THEN d := true; END;
  INSERT INTO _t VALUES ('an item can''t be stored without a category (prep options may)', d);
  SELECT category_id INTO cat FROM fnd_items WHERE tenant_id = 200000000002 LIMIT 1;
  BEGIN DELETE FROM inv_item_categories WHERE category_id = cat; d := false; EXCEPTION WHEN foreign_key_violation THEN d := true; END;
  INSERT INTO _t VALUES ('a category in use can''t be deleted', d);
  BEGIN INSERT INTO fnd_uom (tenant_id, uom_code, uom_name, base_unit) VALUES (200000000002, 'ZZPK', 'zz pack', 'PIECE'); d := false; EXCEPTION WHEN check_violation THEN d := true; END;
  INSERT INTO _t VALUES ('a unit counted in pieces needs how many it holds', d);
  INSERT INTO _t VALUES ('Non Baked Goods packs but is not baked; Fees & Charges neither',
      EXISTS (SELECT 1 FROM inv_item_categories WHERE tenant_id = 200000000002 AND category_code = 'NONBAKED' AND NOT requires_baking AND requires_packing)
      AND EXISTS (SELECT 1 FROM inv_item_categories WHERE tenant_id = 200000000002 AND category_code = 'FEES' AND NOT requires_baking AND NOT requires_packing));
  INSERT INTO _t VALUES ('production codes carry their own names', (SELECT label FROM om_production_codes WHERE tenant_id = 200000000002 AND production_code = 'MORNING') = 'AM');
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('role','authenticated','app_metadata',
  json_build_object('tenant_id', 200000000002, 'allowed_tenant_ids', json_build_array(200000000002), 'app_user_id', 200000174045))::text, true);

DO $$
DECLARE r jsonb; cats jsonb; uoms jsonb; d boolean; msg text; new_id bigint; item bigint; unused bigint;
BEGIN
  r := inv_item_setup_get(200000000002);
  INSERT INTO _t VALUES ('setup lists categories, units and boxes with item counts',
      jsonb_array_length(r -> 'categories') > 0 AND jsonb_array_length(r -> 'uoms') > 0 AND jsonb_array_length(r -> 'boxes') > 0
      AND (SELECT (c ->> 'all_items')::int FROM jsonb_array_elements(r -> 'categories') c WHERE c ->> 'category_code' = 'BREADS') > 0
      AND (r ->> 'can_edit')::boolean);

  -- categories: rename + move first + new one
  cats := r -> 'categories';
  cats := jsonb_build_array((SELECT c FROM jsonb_array_elements(cats) c WHERE c ->> 'category_code' = 'ROLLS') || '{"category_name": "Rolls & Buns"}')
          || (SELECT jsonb_agg(c) FROM jsonb_array_elements(cats) c WHERE c ->> 'category_code' <> 'ROLLS')
          || jsonb_build_array(jsonb_build_object('category_code', 'zzgifts', 'category_name', 'zz Gifts', 'requires_baking', false, 'requires_packing', true, 'is_active', true));
  r := inv_item_setup_save(200000000002, jsonb_build_object('categories', cats));
  INSERT INTO _t VALUES ('a renamed category moved to the top is saved first',
      r -> 'categories' -> 0 ->> 'category_code' = 'ROLLS' AND r -> 'categories' -> 0 ->> 'category_name' = 'Rolls & Buns');
  SELECT (c ->> 'category_id')::bigint INTO new_id FROM jsonb_array_elements(r -> 'categories') c WHERE c ->> 'category_code' = 'ZZGIFTS';
  INSERT INTO _t VALUES ('a new category is added with its code upper-cased', new_id IS NOT NULL);

  BEGIN PERFORM inv_item_setup_save(200000000002, jsonb_build_object('categories', r -> 'categories' || jsonb_build_array(jsonb_build_object('category_code', 'BREADS', 'category_name', 'Dup'))));
    d := false; EXCEPTION WHEN OTHERS THEN d := SQLERRM LIKE '%already used%'; END;
  INSERT INTO _t VALUES ('a category code can''t be added twice', d);

  -- items: category required and checked
  BEGIN PERFORM fnd_items_profile_save(200000000002, NULL, 'zz-I1', 'zz item'); d := false; EXCEPTION WHEN OTHERS THEN d := SQLERRM LIKE '%needs a category%'; END;
  INSERT INTO _t VALUES ('Item Management refuses an item with no category', d);
  BEGIN PERFORM fnd_items_profile_save(200000000002, NULL, 'zz-I1', 'zz item', p_category => 'NOPE'); d := false; EXCEPTION WHEN OTHERS THEN d := SQLERRM LIKE '%not found%'; END;
  INSERT INTO _t VALUES ('Item Management refuses an unknown category', d);
  item := (fnd_items_profile_save(200000000002, NULL, 'zz-I1', 'zz item', p_category => 'zzgifts', p_unit_of_sale => '5doz') ->> 'item_id')::bigint;
  INSERT INTO _t VALUES ('an item saved by codes gets the category and unit ids',
      (SELECT c.category_code = 'ZZGIFTS' AND u.uom_code = '5DOZ' FROM fnd_items i JOIN inv_item_categories c USING (category_id) JOIN fnd_uom u USING (uom_id) WHERE i.item_id = item));

  -- in use: can't delete, can make inactive; an item keeps its inactive category, a new item can't take it
  BEGIN PERFORM inv_item_setup_save(200000000002, jsonb_build_object('deleted', jsonb_build_object('categories', jsonb_build_array(new_id))));
    d := false; EXCEPTION WHEN OTHERS THEN d := SQLERRM LIKE '%in use%'; END;
  INSERT INTO _t VALUES ('a category in use can''t be deleted from Item Setup', d);
  r := inv_item_setup_save(200000000002, jsonb_build_object('categories',
         (SELECT jsonb_agg(CASE WHEN c ->> 'category_code' = 'ZZGIFTS' THEN c || '{"is_active": false}' ELSE c END ORDER BY ord)
            FROM jsonb_array_elements(r -> 'categories') WITH ORDINALITY x(c, ord))));
  PERFORM fnd_items_profile_save(200000000002, item, 'zz-I1', 'zz item renamed', p_category => 'ZZGIFTS');
  INSERT INTO _t VALUES ('an item keeps its category after the category is made inactive', (SELECT item_name FROM fnd_items WHERE item_id = item) = 'zz item renamed');
  BEGIN PERFORM fnd_items_profile_save(200000000002, NULL, 'zz-I2', 'zz item 2', p_category => 'ZZGIFTS'); d := false; EXCEPTION WHEN OTHERS THEN d := true; END;
  INSERT INTO _t VALUES ('a new item can''t take an inactive category', d);

  -- units
  uoms := (SELECT jsonb_agg(CASE WHEN u ->> 'uom_code' = 'CS' THEN u || '{"base_unit": "PIECE"}' ELSE u END ORDER BY ord) FROM jsonb_array_elements(r -> 'uoms') WITH ORDINALITY x(u, ord));
  BEGIN PERFORM inv_item_setup_save(200000000002, jsonb_build_object('uoms', uoms)); d := false; EXCEPTION WHEN OTHERS THEN d := SQLERRM LIKE '%how many it holds%'; END;
  INSERT INTO _t VALUES ('Item Setup refuses a piece unit without a count', d);
  uoms := (SELECT jsonb_agg(CASE WHEN u ->> 'uom_code' = 'CS' THEN u || '{"base_unit": "PIECE", "base_qty": 48}' ELSE u END ORDER BY ord) FROM jsonb_array_elements(r -> 'uoms') WITH ORDINALITY x(u, ord))
          || jsonb_build_array(jsonb_build_object('uom_code', 'zz4doz', 'uom_name', 'zz 4 Doz', 'base_unit', 'PIECE', 'base_qty', 48));
  r := inv_item_setup_save(200000000002, jsonb_build_object('uoms', uoms));
  INSERT INTO _t VALUES ('Case holds 48 pieces once set, and a new unit is added',
      (SELECT (u ->> 'base_qty')::numeric FROM jsonb_array_elements(r -> 'uoms') u WHERE u ->> 'uom_code' = 'CS') = 48
      AND EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'uoms') u WHERE u ->> 'uom_code' = 'ZZ4DOZ'));
  SELECT (u ->> 'uom_id')::bigint INTO unused FROM jsonb_array_elements(r -> 'uoms') u WHERE u ->> 'uom_code' = 'ZZ4DOZ';
  r := inv_item_setup_save(200000000002, jsonb_build_object('deleted', jsonb_build_object('uoms', jsonb_build_array(unused))));
  INSERT INTO _t VALUES ('an unused unit can be deleted', NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'uoms') u WHERE u ->> 'uom_code' = 'ZZ4DOZ'));

  -- boxes
  r := inv_item_setup_save(200000000002, jsonb_build_object('boxes', r -> 'boxes' || jsonb_build_array(jsonb_build_object('box_name', 'zz Tote', 'packing_department', 'Bags'))));
  INSERT INTO _t VALUES ('a new box is added with its packing department',
      EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'boxes') b WHERE b ->> 'box_name' = 'zz Tote' AND b ->> 'packing_department' = 'Bags'));

  -- production code names
  PERFORM om_production_codes_save(200000000002, jsonb_build_object('production_code', 'MORNING', 'label', 'Morning', 'cutoff_time', '16:00'));
  INSERT INTO _t VALUES ('a production code''s name is saved on its own record and used by lists',
      (SELECT x ->> 'label' FROM jsonb_array_elements(om_production_codes_get(200000000002)) x WHERE x ->> 'production_code' = 'MORNING') = 'Morning'
      AND (SELECT x ->> 'label' FROM jsonb_array_elements(om_report_defaults_get(200000000002) -> 'production_codes') x WHERE x ->> 'value' = 'MORNING') = 'Morning');
END $$;

-- a customer user can't change item setup
RESET ROLE;
DO $$
DECLARE u bigint;
BEGIN
  INSERT INTO fnd_users (tenant_id, auth_user_id, user_name, user_type) VALUES (200000000002, gen_random_uuid(), 'zz setup customer', 'CUSTOMER_USER') RETURNING user_id INTO u;
  INSERT INTO fnd_user_tenants (tenant_id, user_id) VALUES (200000000002, u);
  PERFORM set_config('t.cust_user', u::text, false);
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('role','authenticated','app_metadata',
  json_build_object('tenant_id', 200000000002, 'allowed_tenant_ids', json_build_array(200000000002), 'app_user_id', current_setting('t.cust_user')::bigint))::text, true);
DO $$
DECLARE d boolean;
BEGIN
  BEGIN PERFORM inv_item_setup_save(200000000002, '{"boxes": []}'); d := false; EXCEPTION WHEN OTHERS THEN d := true; END;
  INSERT INTO _t VALUES ('a customer user can''t change item setup', d);
END $$;

RESET ROLE;
SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name AS result FROM _t;
DO $$
DECLARE bad int; total int;
BEGIN
  SELECT count(*) FILTER (WHERE NOT ok OR ok IS NULL), count(*) INTO bad, total FROM _t;
  IF bad > 0 THEN RAISE EXCEPTION '% of % item-setup tests failed', bad, total; END IF;
  RAISE NOTICE 'all % item-setup tests passed', total;
END $$;
ROLLBACK;
