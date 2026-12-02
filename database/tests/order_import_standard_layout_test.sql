-- ============================================================
-- SQL tests for the standard order file layout (email orders phase 1, backlog 20):
--   Cus no | Customer | Dept/Event | Production date | Production time | PO Number | Item no | Item description | Qty | Prep Options | Notes
-- one import per production date and time, PO splits orders, prep options by name, notes on the line, the Total row,
-- required date and time, replacing a pending import per slot. One transaction, ROLLED BACK; local DB only:
--   docker exec -i supabase_db_bps-local psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < database/tests/order_import_standard_layout_test.sql
-- Assumes the Alpine Bakery migration with migration/add_prep_option_fees.sql and add_order_import_standard_layout.sql applied;
-- staff user 200000174045. Uses production dates 2034-07-10 and 2034-07-11, which have no other orders.
-- ============================================================
BEGIN;
SET search_path = bps, public;
CREATE TEMP TABLE _t (name text, ok boolean);
CREATE TEMP TABLE _id (k text PRIMARY KEY, v bigint);
GRANT ALL ON _t, _id TO PUBLIC;

-- ── Setup (trusted): account ZZE100 with department ZZE101; item ZZEA allows Sliced and Bagged; the book prices ZZEA,
--    ZZEB and Sliced (not Bagged) ──
DO $$
DECLARE t bigint := 200000000002; acc bigint; dep bigint; pb bigint; cat bigint; ia bigint; ib bigint; sl bigint; bg bigint;
BEGIN
  SELECT category_id INTO cat FROM inv_item_categories WHERE tenant_id = t AND category_code = 'BREADS';
  SELECT i.item_id INTO sl FROM fnd_items i JOIN inv_item_categories c USING (category_id) WHERE i.tenant_id = t AND c.is_prep_option AND i.item_name = 'Sliced';
  SELECT i.item_id INTO bg FROM fnd_items i JOIN inv_item_categories c USING (category_id) WHERE i.tenant_id = t AND c.is_prep_option AND i.item_name = 'Bagged';
  INSERT INTO fnd_items (tenant_id, item_number, item_name, category_id, uom_id)
  VALUES (t, 'ZZEA', 'zz Email Rye', cat, (SELECT uom_id FROM fnd_uom WHERE tenant_id = t AND uom_code = 'DOZ')) RETURNING item_id INTO ia;
  INSERT INTO fnd_items (tenant_id, item_number, item_name, category_id, uom_id)
  VALUES (t, 'ZZEB', 'zz Email Roll', cat, (SELECT uom_id FROM fnd_uom WHERE tenant_id = t AND uom_code = 'DOZ')) RETURNING item_id INTO ib;
  INSERT INTO fnd_item_prep_options (tenant_id, item_id, prep_item_id, is_default, sort_order) VALUES (t, ia, sl, false, 1), (t, ia, bg, false, 2);
  INSERT INTO fnd_customers (tenant_id, customer_name, customer_number, customer_type, is_active)
  VALUES (t, 'zz Email Orders', 'ZZE100', 'ACCOUNT', true) RETURNING customer_id INTO acc;
  INSERT INTO fnd_customers (tenant_id, customer_name, customer_number, customer_type, customer_parent_id, top_customer_id, is_active)
  VALUES (t, 'zz Email Kitchen', 'ZZE101', 'DEPARTMENT', acc, acc, true) RETURNING customer_id INTO dep;
  INSERT INTO fnd_pricebooks (tenant_id, pricebook_name, is_active, owner_customer_id, currency_id) VALUES (t, 'zz Email Orders', true, acc, 200000000001) RETURNING pricebook_id INTO pb;
  INSERT INTO fnd_pricebook_items (tenant_id, pricebook_id, item_id, item_price, is_active) VALUES (t, pb, ia, 6, true), (t, pb, ib, 3, true), (t, pb, sl, 0.04, true);
  INSERT INTO fnd_customer_pricebooks (tenant_id, customer_id, pricebook_id, assignment_type, status, effective_start_date, is_active, precedence)
  VALUES (t, acc, pb, 'Default', 'Approved', '2026-01-01', true, 1);
  INSERT INTO _id VALUES ('acc', acc), ('dep', dep), ('ia', ia), ('ib', ib), ('sl', sl);
END $$;

SELECT set_config('request.jwt.claims', (bps.bps_access_token_hook(jsonb_build_object('user_id', '9b9b43b7-5a4c-4cbd-b5f4-b0585cbc393b',
  'claims', jsonb_build_object('role', 'authenticated', 'sub', '9b9b43b7-5a4c-4cbd-b5f4-b0585cbc393b', 'app_metadata', '{}'::jsonb))) -> 'claims')::text, true) \g /dev/null
SET LOCAL ROLE authenticated;

DO $$
DECLARE
  t bigint := 200000000002; acc bigint := (SELECT v FROM _id WHERE k = 'acc'); sl bigint := (SELECT v FROM _id WHERE k = 'sl');
  r jsonb; r2 jsonb; imp1 bigint; imp2 bigint; msg text;
  base jsonb := jsonb_build_object('customer_id', acc, 'file_name', 'email.csv', 'layout', 'standard');
BEGIN
  -- 1) two slots (MORNING by code, LUNCH by its label PM), two POs, prep options by name, notes, a Total row that is off
  r := bps.om_order_import_upload(t, base || jsonb_build_object('file_total', '99', 'rows', jsonb_build_array(
         jsonb_build_object('cus_no', 'ZZE101', 'production_date', '2034-07-10', 'production_time', 'morning', 'po_number', 'PO-1',
                            'item_number', 'ZZEA', 'item_desc', 'zz Email Rye', 'qty', '10', 'prep_options', 'sliced', 'notes', 'Leave at back door'),
         jsonb_build_object('cus_no', 'ZZE101', 'production_date', '7/10/2034', 'production_time', 'MORNING', 'po_number', 'PO-1',
                            'item_number', 'ZZEA', 'item_desc', 'zz Email Rye', 'qty', '4'),
         jsonb_build_object('cus_no', 'ZZE101', 'production_date', '2034-07-10', 'production_time', 'MORNING', 'po_number', 'PO-2',
                            'item_number', 'ZZEB', 'item_desc', 'zz Email Roll', 'qty', '2'),
         jsonb_build_object('cus_no', 'ZZE101', 'production_date', '2034-07-10', 'production_time', 'MORNING', 'po_number', 'PO-1',
                            'item_number', 'ZZEA', 'item_desc', 'zz Email Rye', 'qty', '1', 'prep_options', 'Sliced'),
         jsonb_build_object('cus_no', 'ZZE101', 'production_date', '2034-07-10', 'production_time', 'MORNING', 'po_number', 'PO-1',
                            'item_number', 'ZZEB', 'item_desc', 'zz Email Roll', 'qty', '1', 'prep_options', 'sliced'),
         jsonb_build_object('cus_no', 'ZZE101', 'production_date', '2034-07-10', 'production_time', 'MORNING', 'po_number', 'PO-1',
                            'item_number', 'ZZEA', 'item_desc', 'zz Email Rye', 'qty', '1', 'prep_options', 'bagged,sliced'),
         jsonb_build_object('cus_no', 'ZZE100', 'production_date', '2034-07-11', 'production_time', 'pm',
                            'item_number', 'ZZEB', 'item_desc', 'zz Email Roll', 'qty', '5'))));
  imp1 := (r -> 'file_imports' -> 0 ->> 'order_import_id')::bigint;
  imp2 := (r -> 'file_imports' -> 1 ->> 'order_import_id')::bigint;
  INSERT INTO _t VALUES ('one file, one import per production date and time (2034-07-10 MORNING, 2034-07-11 LUNCH)',
    jsonb_array_length(r -> 'file_imports') = 2
    AND r -> 'file_imports' -> 0 ->> 'production_code' = 'MORNING' AND r -> 'file_imports' -> 1 ->> 'production_code' = 'LUNCH'
    AND r -> 'file_imports' -> 1 ->> 'production_date' = '2034-07-11' AND (r ->> 'order_import_id')::bigint = imp1);
  INSERT INTO _t VALUES ('rows keep their file row numbers in each import',
    (SELECT array_agg(row_number ORDER BY row_number) FROM om_order_import_rows WHERE order_import_id = imp1) = '{1,2,3,4,5,6}'
    AND (SELECT array_agg(row_number) FROM om_order_import_rows WHERE order_import_id = imp2) = '{7}');
  INSERT INTO _t VALUES ('different POs become separate orders, each with its PO number',
    (SELECT array_agg(po_number ORDER BY po_number) FROM om_orders WHERE order_import_id = imp1) = '{PO-1,PO-2}');
  INSERT INTO _t VALUES ('prep option by name (any case) is saved on the line with its fee: 10 DOZ sliced x 0.04 = 0.40',
    EXISTS (SELECT 1 FROM om_order_lines l JOIN om_orders o USING (order_id) WHERE o.order_import_id = imp1 AND l.quantity = 10
             AND l.prep_options @> jsonb_build_array(jsonb_build_object('item_id', sl)) AND l.prep_fee = 0.40));
  INSERT INTO _t VALUES ('the same item without prep options is its own line', EXISTS (SELECT 1 FROM om_order_lines l JOIN om_orders o USING (order_id)
    WHERE o.order_import_id = imp1 AND l.quantity = 4 AND l.prep_options = '[]'::jsonb));
  INSERT INTO _t VALUES ('the note is saved on the order line',
    EXISTS (SELECT 1 FROM om_order_lines l JOIN om_orders o USING (order_id) WHERE o.order_import_id = imp1 AND l.notes = 'Leave at back door'));
  INSERT INTO _t VALUES ('the same item with the same prep options again (same PO) is an error on the later row',
    (SELECT issue LIKE 'Item ZZEA with the same prep options is already on row 1%' FROM om_order_import_rows WHERE order_import_id = imp1 AND row_number = 4));
  INSERT INTO _t VALUES ('a prep option the item does not allow is an error',
    (SELECT severity = 'ERROR' AND issue = 'Item ZZEB has no prep option sliced' FROM om_order_import_rows WHERE order_import_id = imp1 AND row_number = 5));
  INSERT INTO _t VALUES ('a prep option the customer''s pricing books do not price is an error',
    (SELECT severity = 'ERROR' AND issue = 'Not in the customer''s pricing book: Bagged' FROM om_order_import_rows WHERE order_import_id = imp1 AND row_number = 6));
  INSERT INTO _t VALUES ('a Total row that differs is a warning on the file''s last row (in the second import), not an error',
    (SELECT severity = 'WARNING' AND issue = 'The file''s Total row says 99, the rows add up to 24' FROM om_order_import_rows WHERE order_import_id = imp2 AND row_number = 7)
    AND (SELECT import_status = 'IMPORTED' AND warning_count = 1 FROM om_order_imports WHERE order_import_id = imp2));
  INSERT INTO _t VALUES ('the first import has issues (3 error rows); the account-level row is an order of its own in LUNCH',
    (SELECT import_status = 'ISSUES' AND error_count = 3 AND order_count = 2 FROM om_order_imports WHERE order_import_id = imp1)
    AND (SELECT count(*) FROM om_orders WHERE order_import_id = imp2) = 1);
  INSERT INTO _t VALUES ('om_order_import_get returns the new columns',
    EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'rows') x WHERE x ->> 'po_number' = 'PO-1' AND x ->> 'prep_labels' = 'Sliced'
             AND x ->> 'notes' = 'Leave at back door' AND x ->> 'production_time' = 'morning' AND x ->> 'production_date_text' = '2034-07-10'));

  -- 2) a later file for the same account, date and time replaces that pending import only; a matching Total gives no warning
  r2 := bps.om_order_import_upload(t, base || jsonb_build_object('file_total', '3', 'rows', jsonb_build_array(
         jsonb_build_object('cus_no', 'ZZE101', 'production_date', '2034-07-10', 'production_time', 'AM',
                            'item_number', 'ZZEA', 'item_desc', 'zz Email Rye', 'qty', '3'))));
  INSERT INTO _t VALUES ('re-upload replaces the pending 2034-07-10 MORNING import and its orders',
    NOT EXISTS (SELECT 1 FROM om_order_imports WHERE order_import_id = imp1)
    AND (SELECT count(*) FROM om_orders o JOIN om_order_imports i USING (order_import_id)
          WHERE i.customer_id = acc AND i.production_date = '2034-07-10') = 1
    AND (r2 ->> 'import_status') = 'IMPORTED' AND (r2 ->> 'warning_count')::int = 0);
  INSERT INTO _t VALUES ('the 2034-07-11 LUNCH import from the first file is untouched', EXISTS (SELECT 1 FROM om_order_imports WHERE order_import_id = imp2));

  -- 3) production date and time are required on every row
  BEGIN
    PERFORM bps.om_order_import_upload(t, base || jsonb_build_object('rows', jsonb_build_array(
      jsonb_build_object('cus_no', 'ZZE101', 'production_date', '2034-07-10', 'production_time', 'MORNING', 'item_number', 'ZZEA', 'qty', '1'),
      jsonb_build_object('cus_no', 'ZZE101', 'production_date', '', 'production_time', 'MORNING', 'item_number', 'ZZEA', 'qty', '1'),
      jsonb_build_object('cus_no', 'ZZE101', 'production_date', '2/30/2034', 'production_time', 'MORNING', 'item_number', 'ZZEA', 'qty', '1'),
      jsonb_build_object('cus_no', 'ZZE101', 'production_date', '2034-07-10', 'production_time', '', 'item_number', 'ZZEA', 'qty', '1'),
      jsonb_build_object('cus_no', 'ZZE101', 'production_date', '2034-07-10', 'production_time', 'NOON', 'item_number', 'ZZEA', 'qty', '1'))));
    msg := NULL;
  EXCEPTION WHEN OTHERS THEN msg := SQLERRM;
  END;
  INSERT INTO _t VALUES ('missing or unknown production date or time refuses the file, naming each row',
    msg = 'Every row needs a production date and time. Fix row 2: production date is missing; row 3: production date 2/30/2034 is not a date; '
          || 'row 4: production time is missing; row 5: production time NOON is not a production code');
  INSERT INTO _t VALUES ('a refused file changes nothing', (SELECT count(*) FROM om_order_imports WHERE customer_id = acc) = 2);
END $$;

RESET ROLE;
SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name AS result FROM _t;
DO $$
DECLARE bad int; total int;
BEGIN
  SELECT count(*) FILTER (WHERE ok IS NOT TRUE), count(*) INTO bad, total FROM _t;
  IF bad > 0 THEN RAISE EXCEPTION '% of % standard-layout import tests failed', bad, total; END IF;
  RAISE NOTICE 'all % standard-layout import tests passed', total;
END $$;
ROLLBACK;
