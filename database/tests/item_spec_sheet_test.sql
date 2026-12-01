-- ============================================================
-- SQL tests for Item Management › Specification Sheet: spec fields saved through fnd_items_profile_save, the printable
-- values of fnd_item_spec_sheet_get, picture paths (fnd_item_image_set), and who may read a sheet (staff, customers in the
-- portal). One transaction, ROLLED BACK; local DB only:
--   docker exec -i supabase_db_bps-local psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < database/tests/item_spec_sheet_test.sql
-- Assumes the Alpine Bakery migration: staff user 200000174045 (Company Administrator) and customer user 200000174046
-- (FEATHERSTONE BAKING, 200013779779).
-- ============================================================
BEGIN;
SET search_path = bps, public;
CREATE TEMP TABLE _t (name text, ok boolean);
CREATE TEMP TABLE _v (k text PRIMARY KEY, v text);
GRANT ALL ON _t, _v TO PUBLIC;
CREATE TEMP TABLE _as (k text PRIMARY KEY, auth uuid);
GRANT ALL ON _as TO PUBLIC;
INSERT INTO _as VALUES ('staff', '9b9b43b7-5a4c-4cbd-b5f4-b0585cbc393b'), ('cust', '006f6c23-5efa-4f31-b0f3-b36ad4d587e7');

-- 1) staff: save, read, image path
SELECT set_config('request.jwt.claims', (bps.bps_access_token_hook(jsonb_build_object('user_id', auth,
  'claims', jsonb_build_object('role', 'authenticated', 'sub', auth, 'app_metadata', '{}'::jsonb))) -> 'claims')::text, true) FROM _as WHERE k = 'staff' \g /dev/null
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  t bigint := 200000000002; c bigint := 200013779779; i bigint; other bigint; s jsonb; p jsonb; r jsonb; e boolean;
BEGIN
  -- an item priced for the customer today, and one that is not
  p := bps.fnd_item_prices_map(t, c, (now() AT TIME ZONE bps.fnd_tenant_time_zone(t))::date, NULL);
  SELECT x.item_id INTO i FROM fnd_items x WHERE x.tenant_id = t AND x.is_active AND p ? x.item_id::text ORDER BY x.item_id LIMIT 1;
  SELECT x.item_id INTO other FROM fnd_items x WHERE x.tenant_id = t AND x.is_active AND NOT p ? x.item_id::text ORDER BY x.item_id LIMIT 1;
  INSERT INTO _v VALUES ('item', i), ('other', other);
  SELECT bps.fnd_items_profile_get(t, false, i) INTO r;

  PERFORM bps.fnd_items_profile_save(p_tenant_id => t, p_item_id => i, p_item_number => r ->> 'item_number', p_item_name => 'BRIOCHE TEST # 5',
    p_category => r ->> 'category', p_unit_of_sale => r ->> 'unit_of_sale', p_item_weight => 0.16, p_weight_uom => 'LB', p_box_qty_per_box => 600,
    p_box_id => (r ->> 'box_id')::bigint, p_is_compound => (r ->> 'is_compound')::boolean,
    p_spec => '{"spec_product_length":"1.5","spec_product_width":"1.5","spec_product_height":"0.75","spec_case_length":"20.25",
                "spec_case_width":"20.25","spec_case_height":"6.5","spec_net_case_weight":"14.86","spec_gross_case_weight":"16.36",
                "shelf_life_days":"90","shelf_life_storage":"frozen","spec_show_in_portal":true,
                "spec_unit_weight":"10","spec_unit_weight_uom":"g","spec_case_pack":"600"}');
  r := bps.fnd_items_profile_get(t, false, i);
  INSERT INTO _t VALUES ('profile_get returns the spec fields', (r ->> 'spec_case_width')::numeric = 20.25 AND r ->> 'shelf_life_storage' = 'FROZEN'
                         AND (r ->> 'spec_show_in_portal')::boolean AND NOT (r ->> 'has_image')::boolean);

  s := bps.fnd_item_spec_sheet_get(t, i);
  INSERT INTO _t VALUES ('sheet: name in title case', s ->> 'item_name' = 'Brioche Test # 5');
  INSERT INTO _t VALUES ('sheet: product dimensions', s ->> 'product_dimensions' = '1.5" x 1.5" x 0.75"');
  INSERT INTO _t VALUES ('sheet: case dimensions', s ->> 'case_dimensions' = '20.25" x 20.25" x 6.5"');
  INSERT INTO _t VALUES ('sheet: own unit weight and case pack, not Weight or Qty / Box', s ->> 'unit_weight' = '10 g' AND s ->> 'net_case_weight' = '14.86 lb'
                         AND s ->> 'gross_case_weight' = '16.36 lb' AND s ->> 'case_pack' = '600 pcs');
  INSERT INTO _t VALUES ('sheet: shelf life', s ->> 'shelf_life' = '90 days (Frozen)');
  INSERT INTO _t VALUES ('sheet: no label without an approved one', s -> 'label' = 'null'::jsonb OR s ->> 'label' IS NULL);

  -- an approved label is included
  PERFORM bps.inv_item_nutrition_save(t, jsonb_build_object('item_id', i, 'serving_size_text', '1 roll', 'serving_size_g', 50,
    'servings_per_container', 1, 'nutrients', jsonb_build_object('calories', 150, 'total_fat', 4.5, 'saturated_fat', 1.5, 'trans_fat', 0,
    'cholesterol', 0, 'sodium', 170, 'total_carbohydrate', 24, 'dietary_fiber', 0.8, 'total_sugars', 5, 'added_sugars', 3.4, 'protein', 3,
    'vitamin_d', 0, 'calcium', 20, 'iron', 1.4, 'potassium', 70), 'ingredient_statement', 'Wheat Flour, Water', 'allergens', jsonb_build_object('wheat', true)));
  s := bps.fnd_item_spec_sheet_get(t, i);
  INSERT INTO _t VALUES ('sheet: staff see a draft label too', s ->> 'nutrition_status' = 'DRAFT' AND s -> 'label' ->> 'contains_statement' = 'Contains: Wheat');
  INSERT INTO _v VALUES ('draft_ok', '1');
  PERFORM bps.inv_item_nutrition_approve(t, i);
  s := bps.fnd_item_spec_sheet_get(t, i);
  INSERT INTO _t VALUES ('sheet: approved label is included', s -> 'label' ->> 'contains_statement' = 'Contains: Wheat'
                         AND s -> 'label' -> 'calories' ->> 0 = '150');

  -- bad values
  BEGIN PERFORM bps.fnd_items_profile_save(p_tenant_id => t, p_item_id => i, p_item_number => r ->> 'item_number', p_item_name => 'X',
    p_category => r ->> 'category', p_unit_of_sale => r ->> 'unit_of_sale', p_spec => '{"shelf_life_days":"-1"}'); e := false;
  EXCEPTION WHEN OTHERS THEN e := SQLERRM LIKE '%cannot be negative%'; END;
  INSERT INTO _t VALUES ('negative shelf life is refused', e);
  BEGIN PERFORM bps.fnd_items_profile_save(p_tenant_id => t, p_item_id => i, p_item_number => r ->> 'item_number', p_item_name => 'X',
    p_category => r ->> 'category', p_unit_of_sale => r ->> 'unit_of_sale', p_spec => '{"shelf_life_storage":"WARM"}'); e := false;
  EXCEPTION WHEN OTHERS THEN e := SQLERRM LIKE 'Storage must be%'; END;
  INSERT INTO _t VALUES ('unknown storage is refused', e);
  BEGIN PERFORM bps.fnd_items_profile_save(p_tenant_id => t, p_item_id => i, p_item_number => r ->> 'item_number', p_item_name => 'X',
    p_category => r ->> 'category', p_unit_of_sale => r ->> 'unit_of_sale', p_spec => '{"spec_case_length":"abc"}'); e := false;
  EXCEPTION WHEN OTHERS THEN e := SQLERRM LIKE '%must be numbers%'; END;
  INSERT INTO _t VALUES ('a size that is not a number is refused', e);
  BEGIN PERFORM bps.fnd_items_profile_save(p_tenant_id => t, p_item_id => i, p_item_number => r ->> 'item_number', p_item_name => 'X',
    p_category => r ->> 'category', p_unit_of_sale => r ->> 'unit_of_sale', p_spec => '{"spec_unit_weight":"10","spec_unit_weight_uom":"DOZ"}'); e := false;
  EXCEPTION WHEN OTHERS THEN e := SQLERRM LIKE 'Weight unit % not found'; END;
  INSERT INTO _t VALUES ('unit weight needs a weight unit', e);
  BEGIN PERFORM bps.fnd_items_profile_save(p_tenant_id => t, p_item_id => i, p_item_number => r ->> 'item_number', p_item_name => 'X',
    p_category => r ->> 'category', p_unit_of_sale => r ->> 'unit_of_sale', p_spec => '{"spec_case_pack":"2.5"}'); e := false;
  EXCEPTION WHEN OTHERS THEN e := SQLERRM LIKE '%must be numbers%'; END;
  INSERT INTO _t VALUES ('case pack must be a whole number', e);

  -- picture path
  BEGIN PERFORM bps.fnd_item_image_set(t, i, '200000000001/' || i || '-1.png'); e := false; EXCEPTION WHEN OTHERS THEN e := true; END;
  INSERT INTO _t VALUES ('image path in another tenant folder is refused', e);
  BEGIN PERFORM bps.fnd_item_image_set(t, i, t || '/' || other || '-1.png'); e := false; EXCEPTION WHEN OTHERS THEN e := true; END;
  INSERT INTO _t VALUES ('image path of another item is refused', e);
  r := bps.fnd_item_image_set(t, i, t || '/' || i || '-1.png', true);
  INSERT INTO _t VALUES ('check only changes nothing', (SELECT image_path IS NULL FROM fnd_items WHERE item_id = i));
  r := bps.fnd_item_image_set(t, i, t || '/' || i || '-1.png');
  r := bps.fnd_item_image_set(t, i, t || '/' || i || '-2.png');
  INSERT INTO _t VALUES ('replacing returns the old path', r ->> 'old_path' = t || '/' || i || '-1.png' AND r ->> 'image_updated_at' IS NOT NULL);
  INSERT INTO _t VALUES ('sheet carries the image path', bps.fnd_item_spec_sheet_get(t, i) ->> 'image_path' = t || '/' || i || '-2.png');

  UPDATE fnd_items SET spec_show_in_portal = true WHERE item_id = other;
END $$;
RESET ROLE;

-- 2) customer user
SELECT set_config('request.jwt.claims', (bps.bps_access_token_hook(jsonb_build_object('user_id', auth,
  'claims', jsonb_build_object('role', 'authenticated', 'sub', auth, 'app_metadata', '{}'::jsonb))) -> 'claims')::text, true) FROM _as WHERE k = 'cust' \g /dev/null
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  t bigint := 200000000002; c bigint := 200013779779; e boolean; l jsonb;
  i bigint := (SELECT v::bigint FROM _v WHERE k = 'item'); other bigint := (SELECT v::bigint FROM _v WHERE k = 'other');
BEGIN
  INSERT INTO _t VALUES ('customer reads a shown, priced item', bps.fnd_item_spec_sheet_get(t, i, c) ->> 'case_pack' = '600 pcs');
  BEGIN PERFORM bps.fnd_item_spec_sheet_get(t, i); e := false; EXCEPTION WHEN OTHERS THEN e := true; END;
  INSERT INTO _t VALUES ('customer without a customer id is refused', e);
  BEGIN PERFORM bps.fnd_item_spec_sheet_get(t, other, c); e := false; EXCEPTION WHEN OTHERS THEN e := true; END;
  INSERT INTO _t VALUES ('customer cannot read an item not priced for them', e);
  BEGIN PERFORM bps.fnd_item_spec_sheet_get(t, i, (SELECT x.customer_id FROM fnd_customers x WHERE x.tenant_id = t AND NOT bps.fnd_customer_in_scope(x.customer_id) LIMIT 1)); e := false;
  EXCEPTION WHEN OTHERS THEN e := true; END;
  INSERT INTO _t VALUES ('customer cannot use another customer', e);
  l := bps.fnd_item_spec_sheets_get(t, c);
  INSERT INTO _t VALUES ('portal list has the shown item only', l @> jsonb_build_array(jsonb_build_object('item_id', i, 'has_image', true))
                         AND NOT l @> jsonb_build_array(jsonb_build_object('item_id', other)));
  BEGIN PERFORM bps.fnd_item_image_set(t, i, NULL); e := false; EXCEPTION WHEN OTHERS THEN e := true; END;
  INSERT INTO _t VALUES ('customer cannot change the picture', e);
END $$;
RESET ROLE;

-- 3) a draft label is never shown to customers
UPDATE inv_item_nutrition SET status = 'DRAFT', approved_at = NULL, approved_by = NULL WHERE item_id = (SELECT v::bigint FROM _v WHERE k = 'item');
SET LOCAL ROLE authenticated;
DO $$
DECLARE s jsonb;
BEGIN
  s := bps.fnd_item_spec_sheet_get(200000000002, (SELECT v::bigint FROM _v WHERE k = 'item'), 200013779779);
  INSERT INTO _t VALUES ('customer sheet leaves out a draft label', s ->> 'label' IS NULL AND s ->> 'case_pack' = '600 pcs');
END $$;
RESET ROLE;

-- 4) hidden again: the customer loses it
UPDATE fnd_items SET spec_show_in_portal = false WHERE item_id = (SELECT v::bigint FROM _v WHERE k = 'item');
SET LOCAL ROLE authenticated;
DO $$
DECLARE e boolean;
BEGIN
  BEGIN PERFORM bps.fnd_item_spec_sheet_get(200000000002, (SELECT v::bigint FROM _v WHERE k = 'item'), 200013779779); e := false;
  EXCEPTION WHEN OTHERS THEN e := true; END;
  INSERT INTO _t VALUES ('customer cannot read an item not shown in the portal', e);
END $$;
RESET ROLE;

SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name AS result FROM _t;
DO $$
DECLARE bad int; total int;
BEGIN
  SELECT count(*) FILTER (WHERE NOT ok OR ok IS NULL), count(*) INTO bad, total FROM _t;
  IF bad > 0 THEN RAISE EXCEPTION '% of % spec sheet tests failed', bad, total; END IF;
  RAISE NOTICE 'all % spec sheet tests passed', total;
END $$;
ROLLBACK;
