-- ============================================================
-- SQL tests for Enter Orders › Move (om_orders_move_list, om_orders_move, om_order_move_reason).
-- One transaction, ROLLED BACK; local DB only:
--   docker exec -i supabase_db_bps-local psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < database/tests/order_move_test.sql
-- Assumes the Alpine Bakery migration; staff user 9b9b43b7-…. Uses MORNING on 2034-06-04, 06-05, 06-12, 06-19 and 06-26
-- (Mondays with no other orders).
-- ============================================================
BEGIN;
SET search_path = bps, public;
CREATE TEMP TABLE _t (name text, ok boolean);
CREATE TEMP TABLE _id (k text PRIMARY KEY, v bigint);
GRANT ALL ON _t, _id TO PUBLIC;

-- ── Setup (trusted): an account with two items; a later book from 2034-06-10 raises both prices ──
DO $$
DECLARE t bigint := 200000000002; acc bigint; pa bigint; pb bigint; cat bigint; i1 bigint; i2 bigint;
BEGIN
  SELECT category_id INTO cat FROM inv_item_categories WHERE tenant_id = t AND category_code = 'BREADS';
  INSERT INTO fnd_items (tenant_id, item_number, item_name, category_id, uom_id)
  VALUES (t, 'ZZMV1', 'zz move 1', cat, (SELECT uom_id FROM fnd_uom WHERE tenant_id = t AND uom_code = 'DOZ')) RETURNING item_id INTO i1;
  INSERT INTO fnd_items (tenant_id, item_number, item_name, category_id, uom_id)
  VALUES (t, 'ZZMV2', 'zz move 2', cat, (SELECT uom_id FROM fnd_uom WHERE tenant_id = t AND uom_code = 'DOZ')) RETURNING item_id INTO i2;
  INSERT INTO fnd_customers (tenant_id, customer_name, customer_type, is_active) VALUES (t, 'zz Move', 'ACCOUNT', true) RETURNING customer_id INTO acc;
  INSERT INTO fnd_pricebooks (tenant_id, pricebook_name, is_active, owner_customer_id, currency_id) VALUES (t, 'zz Move A', true, acc, 200000000001) RETURNING pricebook_id INTO pa;
  INSERT INTO fnd_pricebooks (tenant_id, pricebook_name, is_active, owner_customer_id, currency_id) VALUES (t, 'zz Move B', true, acc, 200000000001) RETURNING pricebook_id INTO pb;
  INSERT INTO fnd_pricebook_items (tenant_id, pricebook_id, item_id, item_price, is_active) VALUES
    (t, pa, i1, 6, true), (t, pa, i2, 4, true), (t, pb, i1, 7, true), (t, pb, i2, 5, true);
  INSERT INTO fnd_customer_pricebooks (tenant_id, customer_id, pricebook_id, assignment_type, status, effective_start_date, is_active, precedence) VALUES
    (t, acc, pa, 'Default', 'Approved', '2026-01-01', true, 1),
    (t, acc, pb, 'Seasonal', 'Approved', '2034-06-10', true, 0);
  INSERT INTO _id VALUES ('acc', acc), ('i1', i1), ('i2', i2);
END $$;

SELECT set_config('request.jwt.claims', (bps.bps_access_token_hook(jsonb_build_object('user_id', '9b9b43b7-5a4c-4cbd-b5f4-b0585cbc393b'::uuid,
  'claims', jsonb_build_object('role', 'authenticated', 'sub', '9b9b43b7-5a4c-4cbd-b5f4-b0585cbc393b', 'app_metadata', '{}'::jsonb))) -> 'claims')::text, true) \g /dev/null
SET LOCAL ROLE authenticated;

-- ── Staff: two orders on 06-05 (ZZ A, ZZ B); ZZ B already has one on 06-12 ──
DO $$
DECLARE t bigint := 200000000002; acc bigint; i1 bigint; i2 bigint; o1 bigint; o2 bigint; o3 bigint;
BEGIN
  SELECT v INTO acc FROM _id WHERE k = 'acc'; SELECT v INTO i1 FROM _id WHERE k = 'i1'; SELECT v INTO i2 FROM _id WHERE k = 'i2';
  o1 := (om_orders_save(t, NULL, NULL, jsonb_build_object('customer_id', acc, 'production_date', '2034-06-05', 'production_code', 'MORNING',
          'department_event', 'ZZ A', 'lines', jsonb_build_array(
            jsonb_build_object('item_id', i1, 'quantity', 2, 'unit_price', 6),        -- book price
            jsonb_build_object('item_id', i2, 'quantity', 3, 'unit_price', 9)))))->>'order_id';  -- typed price
  o2 := (om_orders_save(t, NULL, NULL, jsonb_build_object('customer_id', acc, 'production_date', '2034-06-05', 'production_code', 'MORNING',
          'department_event', 'ZZ B', 'lines', jsonb_build_array(jsonb_build_object('item_id', i1, 'quantity', 1, 'unit_price', 6)))))->>'order_id';
  o3 := (om_orders_save(t, NULL, NULL, jsonb_build_object('customer_id', acc, 'production_date', '2034-06-12', 'production_code', 'MORNING',
          'department_event', 'ZZ B', 'lines', jsonb_build_array(jsonb_build_object('item_id', i1, 'quantity', 1, 'unit_price', 7)))))->>'order_id';
  INSERT INTO _id VALUES ('o1', o1), ('o2', o2), ('o3', o3);
END $$;

-- ── Trusted: a standing order posting points at o1; the 06-19 run is closed ──
RESET ROLE;
DO $$
DECLARE t bigint := 200000000002; run bigint;
BEGIN
  INSERT INTO om_standing_order_postings (tenant_id, customer_id, production_date, production_code, order_id, lines_added)
  VALUES (t, (SELECT v FROM _id WHERE k = 'acc'), '2034-06-05', 'MORNING', (SELECT v FROM _id WHERE k = 'o1'), 1);
  run := om_production_run_get_or_create(t, '2034-06-19', 'MORNING');   -- made first: an UPDATE does not see rows its own WHERE inserts
  UPDATE om_production_runs SET run_status = 'CLOSED' WHERE production_run_id = run;
  run := om_production_run_get_or_create(t, '2034-06-26', 'MORNING');
  UPDATE om_production_runs SET run_status = 'PROCESSED' WHERE production_run_id = run;
END $$;
SET LOCAL ROLE authenticated;

DO $$
DECLARE t bigint := 200000000002; o1 bigint; o2 bigint; i1 bigint; i2 bigint; r jsonb;
BEGIN
  SELECT v INTO o1 FROM _id WHERE k = 'o1'; SELECT v INTO o2 FROM _id WHERE k = 'o2';
  SELECT v INTO i1 FROM _id WHERE k = 'i1'; SELECT v INTO i2 FROM _id WHERE k = 'i2';

  -- the list
  r := om_orders_move_list(t, o1, '2034-06-12', 'MORNING');
  INSERT INTO _t VALUES ('list: the account''s two orders on the same date and time, current first',
    jsonb_array_length(r->'orders') = 2 AND (r->'orders'->0->>'order_id')::bigint = o1 AND (r->'orders'->0->>'is_current')::boolean);
  INSERT INTO _t VALUES ('list: the current order can move', r->'orders'->0->'reason' = 'null'::jsonb);
  INSERT INTO _t VALUES ('list: an order whose Dept/Event already has one at the target says so',
    r->'orders'->1->>'reason' LIKE 'Already has an order on % 06/12/2034 AM');
  INSERT INTO _t VALUES ('list: gives the target delivery date', r->>'delivery_date' IS NOT NULL);
  INSERT INTO _t VALUES ('reason: the same date and time', om_order_move_reason(t, o1, '2034-06-05', 'MORNING') = 'Already on this date and time');
  INSERT INTO _t VALUES ('reason: a past date', om_order_move_reason(t, o1, '2020-01-06', 'MORNING') = 'Pick today or a later date');
  INSERT INTO _t VALUES ('reason: a target run already posted to production', om_order_move_reason(t, o1, '2034-06-26', 'MORNING') = 'That date and time is already posted to production');
  INSERT INTO _t VALUES ('reason: an earlier date not yet processed is fine', om_order_move_reason(t, o1, '2034-06-04', 'MORNING') IS NULL);
  INSERT INTO _t VALUES ('reason: a closed target run', om_order_move_reason(t, o1, '2034-06-19', 'MORNING') LIKE 'The run it would move to is closed%');

  -- the move
  r := om_orders_move(t, ARRAY[o1, o2], '2034-06-12', 'MORNING');
  INSERT INTO _t VALUES ('move: moves the one that can, skips the clash with its reason',
    jsonb_array_length(r->'moved') = 1 AND (r->'moved'->0->>'order_id')::bigint = o1
    AND jsonb_array_length(r->'skipped') = 1 AND (r->'skipped'->0->>'order_id')::bigint = o2 AND r->'skipped'->0->>'reason' LIKE 'Already has an order%');
  INSERT INTO _t VALUES ('move: the order has the new date, time and run',
    EXISTS (SELECT 1 FROM om_orders o JOIN om_production_runs pr ON pr.production_run_id = o.production_run_id
             WHERE o.order_id = o1 AND o.production_date = '2034-06-12' AND o.production_code = 'MORNING'
               AND pr.production_date = '2034-06-12' AND pr.production_code = 'MORNING'));
  INSERT INTO _t VALUES ('move: a book-priced line takes the new book price', (SELECT unit_price FROM om_order_lines WHERE order_id = o1 AND item_id = i1) = 7);
  INSERT INTO _t VALUES ('move: a typed price stays', (SELECT unit_price FROM om_order_lines WHERE order_id = o1 AND item_id = i2) = 9);
  INSERT INTO _t VALUES ('move: totals are worked out again', (SELECT amount FROM om_orders WHERE order_id = o1) = 2 * 7 + 3 * 9);
  INSERT INTO _t VALUES ('move: the skipped order stays where it was',
    EXISTS (SELECT 1 FROM om_orders WHERE order_id = o2 AND production_date = '2034-06-05'));
END $$;

RESET ROLE;
INSERT INTO _t VALUES ('move: the standing order posting lets the moved order go',
  EXISTS (SELECT 1 FROM om_standing_order_postings WHERE customer_id = (SELECT v FROM _id WHERE k = 'acc') AND production_date = '2034-06-05' AND order_id IS NULL));

DO $$
DECLARE e text;
BEGIN
  BEGIN
    PERFORM om_orders_move(200000000002, ARRAY[]::bigint[], '2034-06-12', 'MORNING');
  EXCEPTION WHEN OTHERS THEN e := SQLERRM;
  END;
  INSERT INTO _t VALUES ('move: no ticked order is refused', e = 'Tick at least one order to move');
END $$;

SELECT name, CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS result FROM _t;
DO $$
DECLARE f int := (SELECT count(*) FROM _t WHERE ok IS NOT TRUE); n int := (SELECT count(*) FROM _t);
BEGIN
  IF f > 0 THEN RAISE EXCEPTION '% of % order move tests failed', f, n; END IF;
  RAISE NOTICE 'all % order move tests passed', n;
END $$;
ROLLBACK;
