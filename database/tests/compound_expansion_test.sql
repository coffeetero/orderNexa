-- ============================================================
-- SQL tests for compound item expansion in production reports (om_production_item_quantities, Baker's Report).
-- One transaction, ROLLED BACK; local DB only:
--   docker exec -i supabase_db_bps-local psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q < database/tests/compound_expansion_test.sql
-- ============================================================
BEGIN;
SET search_path = bps, public;
CREATE TEMP TABLE _t (name text, ok boolean);
CREATE TEMP TABLE _id (k text PRIMARY KEY, v bigint);
GRANT ALL ON _t, _id TO PUBLIC;

DO $$
DECLARE acc bigint; s1 bigint; s2 bigint; bk bigint; empty_bk bigint;
BEGIN
  INSERT INTO fnd_customers (tenant_id, customer_name, customer_type, is_active) VALUES (200000000002, 'zz Expansion Account', 'ACCOUNT', true) RETURNING customer_id INTO acc;
  INSERT INTO fnd_items (tenant_id, item_number, item_name, category_id, uom_id) VALUES (200000000002, 'zz-S1', 'zz Small Breads', (SELECT category_id FROM inv_item_categories WHERE tenant_id = 200000000002 AND category_code = 'BREADS'), (SELECT uom_id FROM fnd_uom WHERE tenant_id = 200000000002 AND uom_code = 'PCS')) RETURNING item_id INTO s1;
  INSERT INTO fnd_items (tenant_id, item_number, item_name, category_id, uom_id) VALUES (200000000002, 'zz-S2', 'zz Small Baguettes', (SELECT category_id FROM inv_item_categories WHERE tenant_id = 200000000002 AND category_code = 'BREADS'), (SELECT uom_id FROM fnd_uom WHERE tenant_id = 200000000002 AND uom_code = 'PCS')) RETURNING item_id INTO s2;
  INSERT INTO fnd_items (tenant_id, item_number, item_name, category_id, uom_id, item_type) VALUES (200000000002, 'zz-BK', 'zz Gift Basket', (SELECT category_id FROM inv_item_categories WHERE tenant_id = 200000000002 AND category_code = 'BREADS'), (SELECT uom_id FROM fnd_uom WHERE tenant_id = 200000000002 AND uom_code = 'PCS'), 'COMPOUND') RETURNING item_id INTO bk;
  INSERT INTO fnd_items (tenant_id, item_number, item_name, category_id, uom_id, item_type) VALUES (200000000002, 'zz-EMPTY', 'zz Empty Basket', (SELECT category_id FROM inv_item_categories WHERE tenant_id = 200000000002 AND category_code = 'BREADS'), (SELECT uom_id FROM fnd_uom WHERE tenant_id = 200000000002 AND uom_code = 'PCS'), 'COMPOUND') RETURNING item_id INTO empty_bk;
  INSERT INTO fnd_item_bom (tenant_id, parent_item_id, item_id, quantity) VALUES (200000000002, bk, s1, 2), (200000000002, bk, s2, 3);
  INSERT INTO _id VALUES ('acc', acc), ('s1', s1), ('s2', s2), ('bk', bk), ('ebk', empty_bk);
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('role','authenticated','app_metadata',
  json_build_object('tenant_id', 200000000002, 'allowed_tenant_ids', json_build_array(200000000002), 'app_user_id', 200000174045))::text, true);

DO $$
DECLARE acc bigint; s1 bigint; s2 bigint; bk bigint; ebk bigint; r jsonb; run jsonb; it jsonb;
BEGIN
  SELECT v INTO acc FROM _id WHERE k='acc'; SELECT v INTO s1 FROM _id WHERE k='s1'; SELECT v INTO s2 FROM _id WHERE k='s2';
  SELECT v INTO bk FROM _id WHERE k='bk'; SELECT v INTO ebk FROM _id WHERE k='ebk';
  -- order 1: 2 baskets + 1 small bread; order 2: 4 small baguettes; order 3: 1 empty basket
  PERFORM om_orders_save(200000000002, NULL, NULL, jsonb_build_object('customer_id', acc, 'production_date', '2033-05-05', 'production_code', 'MORNING', 'department_event', 'ONE',
     'lines', jsonb_build_array(jsonb_build_object('item_id', bk, 'item_description', 'Basket', 'quantity', 2, 'unit_price', 30),
                                jsonb_build_object('item_id', s1, 'item_description', 'Bread', 'quantity', 1, 'unit_price', 1))));
  PERFORM om_orders_save(200000000002, NULL, NULL, jsonb_build_object('customer_id', acc, 'production_date', '2033-05-05', 'production_code', 'MORNING', 'department_event', 'TWO',
     'lines', jsonb_build_array(jsonb_build_object('item_id', s2, 'item_description', 'Baguette', 'quantity', 4, 'unit_price', 2))));
  PERFORM om_orders_save(200000000002, NULL, NULL, jsonb_build_object('customer_id', acc, 'production_date', '2033-05-05', 'production_code', 'MORNING', 'department_event', 'THREE',
     'lines', jsonb_build_array(jsonb_build_object('item_id', ebk, 'item_description', 'Empty', 'quantity', 1, 'unit_price', 5))));

  r := om_report_bakers_get(200000000002, DATE '2033-05-05', DATE '2033-05-05', NULL);
  SELECT x INTO it FROM jsonb_array_elements(r -> 'doughs') d, jsonb_array_elements(d -> 'shapes') sh, jsonb_array_elements(sh -> 'items') x WHERE x ->> 'item_number' = 'zz-S1';
  INSERT INTO _t VALUES ('a basket is expanded: small breads = 2 baskets x 2 + 1 ordered alone = 5', (it ->> 'quantity')::numeric = 5);
  SELECT x INTO it FROM jsonb_array_elements(r -> 'doughs') d, jsonb_array_elements(d -> 'shapes') sh, jsonb_array_elements(sh -> 'items') x WHERE x ->> 'item_number' = 'zz-S2';
  INSERT INTO _t VALUES ('small baguettes = 2 baskets x 3 + 4 ordered alone = 10', (it ->> 'quantity')::numeric = 10);
  INSERT INTO _t VALUES ('the total counts the items to bake (5 + 10), not the baskets', (r ->> 'quantity')::numeric = 15);
  INSERT INTO _t VALUES ('the baskets themselves are not listed', NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'doughs') d, jsonb_array_elements(d -> 'shapes') sh, jsonb_array_elements(sh -> 'items') x WHERE x ->> 'item_number' IN ('zz-BK', 'zz-EMPTY')));
  INSERT INTO _t VALUES ('all 3 orders are counted', (r ->> 'order_count')::int = 3);
  RESET ROLE;
END $$;

SELECT name, CASE WHEN ok THEN 'ok' ELSE 'FAIL' END AS result FROM _t WHERE NOT ok;
SELECT count(*) FILTER (WHERE ok) AS passed, count(*) FILTER (WHERE NOT ok) AS failed FROM _t;
ROLLBACK;
