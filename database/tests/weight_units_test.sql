-- ============================================================
-- SQL tests for weight units in fnd_uom (uom_category WEIGHT): every tenant has G, KG, OZ, LB; they are fixed; items save a
-- weight unit by code; Item Setup lists the category; the Baker's List converts weights to pounds.
-- One transaction, ROLLED BACK; local DB only:
--   docker exec -i supabase_db_bps-local psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < database/tests/weight_units_test.sql
-- Assumes the Alpine Bakery migration: staff user 200000174045 (Company Administrator).
-- ============================================================
BEGIN;
SET search_path = bps, public;
CREATE TEMP TABLE _t (name text, ok boolean);
GRANT ALL ON _t TO PUBLIC;

INSERT INTO _t VALUES ('every tenant has the four weight units',
  NOT EXISTS (SELECT 1 FROM fnd_tenants t WHERE (SELECT count(*) FROM fnd_uom u WHERE u.tenant_id = t.tenant_id AND u.uom_category = 'WEIGHT'
                                                  AND u.uom_code IN ('G', 'KG', 'OZ', 'LB')) <> 4));
INSERT INTO _t VALUES ('every tenant has the volume and count units',
  NOT EXISTS (SELECT 1 FROM fnd_tenants t WHERE (SELECT count(*) FROM fnd_uom u WHERE u.tenant_id = t.tenant_id AND u.uom_category IN ('VOLUME', 'COUNT')) <> 5));
INSERT INTO _t VALUES ('sizes in grams and millilitres', (SELECT bool_and(CASE uom_code WHEN 'G' THEN base_qty = 1 WHEN 'KG' THEN base_qty = 1000
                                     WHEN 'OZ' THEN base_qty = 28.349523125 WHEN 'LB' THEN base_qty = 453.59237 WHEN 'ML' THEN base_qty = 1
                                     WHEN 'L' THEN base_qty = 1000 WHEN 'FL OZ' THEN base_qty = 29.573529563 WHEN 'GAL' THEN base_qty = 3785.411784
                                     WHEN 'EA' THEN base_qty = 1 END)
                                     FROM fnd_uom WHERE uom_category <> 'SALE'));
INSERT INTO _t VALUES ('every item weight unit is a WEIGHT unit of its tenant',
  NOT EXISTS (SELECT 1 FROM fnd_items i JOIN fnd_uom u ON u.uom_id = i.weight_uom_id WHERE u.uom_category <> 'WEIGHT' OR u.tenant_id <> i.tenant_id));

SELECT set_config('request.jwt.claims', (bps.bps_access_token_hook(jsonb_build_object('user_id', '9b9b43b7-5a4c-4cbd-b5f4-b0585cbc393b'::uuid,
  'claims', jsonb_build_object('role', 'authenticated', 'sub', '9b9b43b7-5a4c-4cbd-b5f4-b0585cbc393b', 'app_metadata', '{}'::jsonb))) -> 'claims')::text, true) \g /dev/null
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  t bigint := 200000000002; e boolean; r jsonb; i bigint; g bigint;
BEGIN
  SELECT uom_id INTO g FROM fnd_uom WHERE tenant_id = t AND uom_code = 'G';

  BEGIN UPDATE fnd_uom SET base_qty = 2 WHERE uom_id = g; e := false; EXCEPTION WHEN OTHERS THEN e := SQLERRM LIKE '%is fixed%'; END;
  INSERT INTO _t VALUES ('a weight unit size cannot change', e);
  BEGIN UPDATE fnd_uom SET is_active = false WHERE uom_id = g; e := false; EXCEPTION WHEN OTHERS THEN e := true; END;
  INSERT INTO _t VALUES ('a weight unit cannot be made inactive', e);
  BEGIN DELETE FROM fnd_uom WHERE uom_id = g; e := false; EXCEPTION WHEN OTHERS THEN e := SQLERRM LIKE '%can''t be deleted%'; END;
  INSERT INTO _t VALUES ('a weight unit cannot be deleted', e);
  BEGIN UPDATE fnd_uom SET uom_category = 'WEIGHT' WHERE tenant_id = t AND uom_code = 'DOZ'; e := false; EXCEPTION WHEN OTHERS THEN e := true; END;
  INSERT INTO _t VALUES ('a selling unit cannot be turned into a weight unit', e);
  UPDATE fnd_uom SET uom_name = 'Grams (g)', sort_order = 5 WHERE uom_id = g;
  INSERT INTO _t VALUES ('a weight unit name and order can change', (SELECT uom_name = 'Grams (g)' FROM fnd_uom WHERE uom_id = g));

  r := bps.inv_item_setup_get(t);
  INSERT INTO _t VALUES ('item setup lists the category', (SELECT bool_or(u ->> 'uom_code' = 'G' AND u ->> 'uom_category' = 'WEIGHT')
                                                             AND bool_or(u ->> 'uom_code' = 'DOZ' AND u ->> 'uom_category' = 'SALE')
                                                            FROM jsonb_array_elements(r -> 'uoms') u));

  SELECT x.item_id INTO i FROM fnd_items x WHERE x.tenant_id = t AND x.is_active ORDER BY x.item_id LIMIT 1;
  r := bps.fnd_items_profile_get(t, false, i);
  PERFORM bps.fnd_items_profile_save(p_tenant_id => t, p_item_id => i, p_item_number => r ->> 'item_number', p_item_name => r ->> 'item_name',
    p_category => r ->> 'category', p_unit_of_sale => r ->> 'unit_of_sale', p_item_weight => 10, p_weight_uom => 'g',
    p_box_id => (r ->> 'box_id')::bigint, p_is_compound => (r ->> 'is_compound')::boolean);
  INSERT INTO _t VALUES ('item saves a weight unit by code', bps.fnd_items_profile_get(t, false, i) ->> 'weight_uom' = 'G'
                         AND (SELECT weight_uom_id = g FROM fnd_items WHERE item_id = i));
  BEGIN PERFORM bps.fnd_items_profile_save(p_tenant_id => t, p_item_id => i, p_item_number => r ->> 'item_number', p_item_name => r ->> 'item_name',
    p_category => r ->> 'category', p_unit_of_sale => r ->> 'unit_of_sale', p_weight_uom => 'DOZ'); e := false;
  EXCEPTION WHEN OTHERS THEN e := SQLERRM LIKE 'Weight unit % not found'; END;
  INSERT INTO _t VALUES ('a selling unit is refused as a weight unit', e);
  PERFORM bps.fnd_items_profile_save(p_tenant_id => t, p_item_id => i, p_item_number => r ->> 'item_number', p_item_name => r ->> 'item_name',
    p_category => r ->> 'category', p_unit_of_sale => r ->> 'unit_of_sale', p_weight_uom => '', p_box_id => (r ->> 'box_id')::bigint,
    p_is_compound => (r ->> 'is_compound')::boolean);
  INSERT INTO _t VALUES ('a blank weight unit clears it', (SELECT weight_uom_id IS NULL FROM fnd_items WHERE item_id = i));
END $$;
RESET ROLE;

-- Baker's List: an item weighed in grams is added up in pounds
DO $$
DECLARE
  t bigint := 200000000002; d date; i bigint; r jsonb; before numeric; after numeric;
  q text := '$.doughs[*].times[*].shapes[*].items[*] ? (@.item_id == $id)';
BEGIN
  FOR d IN SELECT DISTINCT o.production_date FROM om_orders o WHERE o.tenant_id = t AND o.production_date IS NOT NULL
                AND COALESCE(o.import_status, 'APPROVED') = 'APPROVED' ORDER BY 1 DESC LIMIT 30 LOOP
    r := bps.om_report_bakers_get(t, d, d, NULL, 1);
    SELECT (x ->> 'item_id')::bigint INTO i FROM jsonb_path_query(r, '$.doughs[*].times[*].shapes[*].items[*] ? (@.weight > 1)') x LIMIT 1;
    EXIT WHEN i IS NOT NULL;
  END LOOP;
  IF i IS NULL THEN INSERT INTO _t VALUES ('baker''s list converts grams (no data to test)', true); RETURN; END IF;
  before := (jsonb_path_query_first(r, q::jsonpath, jsonb_build_object('id', i)) ->> 'weight')::numeric;
  UPDATE fnd_items SET weight_uom_id = (SELECT uom_id FROM fnd_uom WHERE tenant_id = t AND uom_code = 'G') WHERE item_id = i;
  after := (jsonb_path_query_first(bps.om_report_bakers_get(t, d, d, NULL, 1), q::jsonpath, jsonb_build_object('id', i)) ->> 'weight')::numeric;
  INSERT INTO _t VALUES ('baker''s list converts grams to pounds', abs(after - before / 453.59237) < 0.01);
END $$;

SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name AS result FROM _t;
DO $$
DECLARE bad int; total int;
BEGIN
  SELECT count(*) FILTER (WHERE NOT ok OR ok IS NULL), count(*) INTO bad, total FROM _t;
  IF bad > 0 THEN RAISE EXCEPTION '% of % weight unit tests failed', bad, total; END IF;
  RAISE NOTICE 'all % weight unit tests passed', total;
END $$;
ROLLBACK;
