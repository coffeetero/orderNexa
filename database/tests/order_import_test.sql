-- ============================================================
-- SQL tests for Import Orders: row checks, one order per cus no, replace on re-upload, production exclusion until approved,
-- approve / delete rules, row security. One transaction, ROLLED BACK; local DB only:
--   docker exec -i supabase_db_bps-local psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < database/tests/order_import_test.sql
-- Assumes the Alpine Bakery migration: account FEATHERSTONE BAKING (15700) with departments 15702 and 15703, account AR&C (11200),
-- items priced in Featherstone's pricing book (the items on old invoice 546222), staff user 200000174045, customer user 200000174046.
-- Runs as the staff user with the claims the sign-in hook builds. Uses production date 2033-03-07 MORNING (no other orders).
-- ============================================================
BEGIN;
SET search_path = bps, public;
CREATE TEMP TABLE _t (name text, ok boolean);
CREATE TEMP TABLE _v (k text PRIMARY KEY, v text);
GRANT ALL ON _t, _v TO PUBLIC;

-- test values: two priced items, one active item with no price for Featherstone
INSERT INTO _v SELECT 'item1', i.item_number FROM fnd_items i WHERE i.item_id IN (SELECT l.item_id FROM ar_transaction_lines l JOIN ar_transactions t USING (ar_transaction_id)
  WHERE t.tenant_id = 200000000002 AND t.document_number = '546222') ORDER BY i.item_number LIMIT 1;
INSERT INTO _v SELECT 'item2', i.item_number FROM fnd_items i WHERE i.item_id IN (SELECT l.item_id FROM ar_transaction_lines l JOIN ar_transactions t USING (ar_transaction_id)
  WHERE t.tenant_id = 200000000002 AND t.document_number = '546222') ORDER BY i.item_number DESC LIMIT 1;
INSERT INTO _v SELECT 'unpriced', i.item_number FROM fnd_items i WHERE i.tenant_id = 200000000002 AND i.is_active AND i.item_number IS NOT NULL
  AND NOT (bps.fnd_item_prices_map(200000000002, (SELECT customer_id FROM fnd_customers WHERE tenant_id = 200000000002 AND customer_number = '15700' AND customer_type = 'ACCOUNT'),
           DATE '2033-03-08', NULL) ? i.item_id::text) ORDER BY i.item_number LIMIT 1;
INSERT INTO _v SELECT 'account', customer_id::text FROM fnd_customers WHERE tenant_id = 200000000002 AND customer_number = '15700' AND customer_type = 'ACCOUNT';

SELECT set_config('request.jwt.claims', (bps.bps_access_token_hook(jsonb_build_object('user_id', '9b9b43b7-5a4c-4cbd-b5f4-b0585cbc393b',
  'claims', jsonb_build_object('role', 'authenticated', 'sub', '9b9b43b7-5a4c-4cbd-b5f4-b0585cbc393b', 'app_metadata', '{}'::jsonb))) -> 'claims')::text, true) \g /dev/null
SET LOCAL ROLE authenticated;

DO $$
DECLARE
  t bigint := 200000000002; acc bigint := (SELECT v FROM _v WHERE k = 'account')::bigint;
  i1 text := (SELECT v FROM _v WHERE k = 'item1'); i2 text := (SELECT v FROM _v WHERE k = 'item2'); np text := (SELECT v FROM _v WHERE k = 'unpriced');
  r jsonb; imp bigint; imp2 bigint; p jsonb; d boolean; n int; hand bigint;
  base jsonb := jsonb_build_object('customer_id', acc, 'production_date', '2033-03-07', 'production_code', 'MORNING', 'file_name', 'test.csv');
BEGIN
  -- a hand-entered order in the same slot must survive every import action
  hand := (bps.om_orders_save(t, NULL, NULL, jsonb_build_object('customer_id', acc, 'production_date', '2033-03-07', 'production_code', 'MORNING',
           'department_event', 'HAND', 'lines', jsonb_build_array(jsonb_build_object('item_id', (SELECT item_id FROM fnd_items WHERE tenant_id = t AND item_number = i1),
           'quantity', 1, 'unit_price', 1)))) ->> 'order_id')::bigint;

  -- 1) a file with good rows and every kind of problem
  r := bps.om_order_import_upload(t, base || jsonb_build_object('rows', jsonb_build_array(
         jsonb_build_object('cus_no', '15702', 'item_number', i1, 'item_desc', 'x', 'qty', '2'),
         jsonb_build_object('cus_no', '15702', 'item_number', i2, 'item_desc', (SELECT item_name FROM fnd_items WHERE tenant_id = t AND item_number = i2), 'qty', '3'),
         jsonb_build_object('cus_no', '15703', 'item_number', i1, 'item_desc', (SELECT item_name FROM fnd_items WHERE tenant_id = t AND item_number = i1), 'qty', '1.5'),
         jsonb_build_object('cus_no', '99999999', 'item_number', i1, 'item_desc', '', 'qty', '1'),
         jsonb_build_object('cus_no', '11200', 'item_number', i1, 'item_desc', '', 'qty', '1'),
         jsonb_build_object('cus_no', '15703', 'item_number', 'NOPE-1', 'item_desc', '', 'qty', '1'),
         jsonb_build_object('cus_no', '15702', 'item_number', i1, 'item_desc', '', 'qty', '0'),
         jsonb_build_object('cus_no', '15703', 'item_number', np, 'item_desc', '', 'qty', '1'))));
  imp := (r ->> 'order_import_id')::bigint;
  INSERT INTO _t VALUES ('upload keeps all 8 rows, 5 with errors, 1 warning', (r ->> 'row_count')::int = 8 AND (r ->> 'error_count')::int = 5 AND (r ->> 'warning_count')::int = 1);
  INSERT INTO _t VALUES ('import is ISSUES', r ->> 'import_status' = 'ISSUES');
  INSERT INTO _t VALUES ('one order per cus no from the good rows (15702: 2 lines, 15703: 1 line)', (r ->> 'order_count')::int = 2
     AND (SELECT count(*) FROM om_order_lines l JOIN om_orders o USING (order_id) WHERE o.order_import_id = imp) = 3);
  INSERT INTO _t VALUES ('unknown customer number is reported', EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'rows') x WHERE x ->> 'cus_no' = '99999999' AND x ->> 'issue' LIKE '%not found'));
  INSERT INTO _t VALUES ('a customer of another account is reported', EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'rows') x WHERE x ->> 'cus_no' = '11200' AND x ->> 'issue' LIKE '%another account'));
  INSERT INTO _t VALUES ('unknown item, zero quantity and missing price are errors',
     (SELECT count(*) FROM jsonb_array_elements(r -> 'rows') x WHERE x ->> 'severity' = 'ERROR' AND (x ->> 'issue' LIKE 'Item%not found' OR x ->> 'issue' LIKE 'Quantity%' OR x ->> 'issue' LIKE 'No price%')) = 3);
  INSERT INTO _t VALUES ('a different description is only a warning and the line is still imported',
     EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'rows') x WHERE x ->> 'severity' = 'WARNING' AND x ->> 'order_number' IS NOT NULL));
  INSERT INTO _t VALUES ('lines are priced from the pricing book (amount = qty x price)',
     (SELECT bool_and(l.extended_amount = round(l.quantity * l.unit_price, 2) AND l.unit_price > 0) FROM om_order_lines l JOIN om_orders o USING (order_id) WHERE o.order_import_id = imp));
  INSERT INTO _t VALUES ('orders are marked Import; 15702 (has a bad row) ISSUES, 15703 also ISSUES (unknown item, no price)',
     (SELECT bool_and(order_source = 'Import' AND import_status = 'ISSUES') FROM om_orders WHERE order_import_id = imp));
  INSERT INTO _t VALUES ('import total = sum of its orders', (r ->> 'total_amount')::numeric = (SELECT SUM(amount) FROM om_orders WHERE order_import_id = imp));

  BEGIN PERFORM bps.om_order_import_approve(t, imp); d := false; EXCEPTION WHEN OTHERS THEN d := true; END;
  INSERT INTO _t VALUES ('approve is refused while rows have errors', d);

  -- 2) production leaves unapproved imports out
  p := bps.om_production_runs_process(t, DATE '2033-03-07', DATE '2033-03-07', 'MORNING') -> 0;
  INSERT INTO _t VALUES ('process run counts only the hand order and reports 2 waiting for approval', (p ->> 'orders')::int = 1 AND (p ->> 'orders_waiting_approval')::int = 2);
  INSERT INTO _t VALUES ('the invoice holds only the hand order', (SELECT count(DISTINCT (l.snapshot_data ->> 'order_id')) FROM ar_transaction_lines l JOIN ar_transactions x USING (ar_transaction_id)
     WHERE x.production_run_id = (p ->> 'production_run_id')::bigint) = 1);
  INSERT INTO _t VALUES ('baker''s quantities leave imported orders out', (SELECT count(DISTINCT q.order_id) FROM om_production_item_quantities(t, DATE '2033-03-07', 'MORNING') q) = 1);
  INSERT INTO _t VALUES ('runs list shows the waiting orders', EXISTS (SELECT 1 FROM jsonb_array_elements(bps.om_production_runs_get(t, DATE '2033-03-07', DATE '2033-03-07')) x
     WHERE (x ->> 'orders_waiting_approval')::int = 2 AND (x ->> 'order_count')::int = 1));

  -- 3) a corrected file replaces the unapproved import
  r := bps.om_order_import_upload(t, base || jsonb_build_object('rows', jsonb_build_array(
         jsonb_build_object('cus_no', '15702', 'item_number', i1, 'item_desc', '', 'qty', '2'),
         jsonb_build_object('cus_no', '15703', 'item_number', i2, 'item_desc', '', 'qty', '4'))));
  imp2 := (r ->> 'order_import_id')::bigint;
  INSERT INTO _t VALUES ('re-upload replaces the unapproved import and its orders', NOT EXISTS (SELECT 1 FROM om_order_imports WHERE order_import_id = imp)
     AND (SELECT count(*) FROM om_orders WHERE order_import_id = imp) = 0 AND (r ->> 'order_count')::int = 2);
  INSERT INTO _t VALUES ('a clean file is IMPORTED (ready to approve)', r ->> 'import_status' = 'IMPORTED' AND (r ->> 'error_count')::int = 0);
  INSERT INTO _t VALUES ('the hand-entered order is untouched', EXISTS (SELECT 1 FROM om_orders WHERE order_id = hand AND order_import_id IS NULL));

  -- 4) approve, then production includes the orders
  r := bps.om_order_import_approve(t, imp2);
  INSERT INTO _t VALUES ('approve marks the import and its orders APPROVED and asks to reprocess the processed run',
     r ->> 'import_status' = 'APPROVED' AND (r ->> 'needs_reprocess')::boolean
     AND (SELECT bool_and(import_status = 'APPROVED') FROM om_orders WHERE order_import_id = imp2));
  p := bps.om_production_runs_process(t, DATE '2033-03-07', DATE '2033-03-07', 'MORNING') -> 0;
  INSERT INTO _t VALUES ('after approval the run has 3 orders, none waiting', (p ->> 'orders')::int = 3 AND (p ->> 'orders_waiting_approval')::int = 0);
  INSERT INTO _t VALUES ('one invoice for the account includes the imported orders',
     (SELECT x.amount FROM ar_transactions x WHERE x.production_run_id = (p ->> 'production_run_id')::bigint AND x.status <> 'CANCELLED')
       = (SELECT SUM(amount) FROM om_orders WHERE production_run_id = (p ->> 'production_run_id')::bigint));

  BEGIN PERFORM bps.om_order_import_delete(t, imp2); d := false; EXCEPTION WHEN OTHERS THEN d := true; END;
  INSERT INTO _t VALUES ('an approved import cannot be deleted', d);
  BEGIN PERFORM bps.om_order_import_upload(t, base || jsonb_build_object('rows', jsonb_build_array(jsonb_build_object('cus_no', '15702', 'item_number', i1, 'item_desc', '', 'qty', '1'))));
        d := EXISTS (SELECT 1 FROM om_order_imports WHERE order_import_id = imp2 AND import_status = 'APPROVED'); EXCEPTION WHEN OTHERS THEN d := false; END;
  INSERT INTO _t VALUES ('a new upload never replaces an approved import', d);

  -- 5) delete an unapproved import
  r := bps.om_order_import_upload(t, jsonb_build_object('customer_id', acc, 'production_date', '2033-03-07', 'production_code', 'LUNCH', 'rows',
         jsonb_build_array(jsonb_build_object('cus_no', '15702', 'item_number', i1, 'item_desc', '', 'qty', '1'))));
  n := (bps.om_order_import_delete(t, (r ->> 'order_import_id')::bigint) ->> 'deleted_orders')::int;
  INSERT INTO _t VALUES ('deleting an unapproved import removes it and its orders', n = 1 AND NOT EXISTS (SELECT 1 FROM om_order_imports WHERE order_import_id = (r ->> 'order_import_id')::bigint));

  -- 6) input checks
  BEGIN PERFORM bps.om_order_import_upload(t, base || jsonb_build_object('customer_id', (SELECT customer_id FROM fnd_customers WHERE tenant_id = t AND customer_number = '15702'), 'rows', '[{"cus_no":"15702"}]'::jsonb));
        d := false; EXCEPTION WHEN OTHERS THEN d := true; END;
  INSERT INTO _t VALUES ('the picked customer must be an account', d);
  BEGIN PERFORM bps.om_order_import_upload(t, base || jsonb_build_object('rows', '[]'::jsonb)); d := false; EXCEPTION WHEN OTHERS THEN d := true; END;
  INSERT INTO _t VALUES ('an empty file is refused', d);
  INSERT INTO _t VALUES ('imports list shows the approved import', EXISTS (SELECT 1 FROM jsonb_array_elements(bps.om_order_imports_get(t, DATE '2033-03-01', DATE '2033-03-31')) x
     WHERE (x ->> 'order_import_id')::bigint = imp2));
END $$;

-- 8) export: a slot's orders as import rows, and the file imports back as the same orders (2033-03-14 → 2033-03-21 MORNING)
DO $$
DECLARE
  t bigint := 200000000002; acc bigint := (SELECT v FROM _v WHERE k = 'account')::bigint;
  dep bigint := (SELECT customer_id FROM fnd_customers WHERE tenant_id = 200000000002 AND customer_number = '15702');
  it1 bigint := (SELECT item_id FROM fnd_items WHERE tenant_id = 200000000002 AND item_number = (SELECT v FROM _v WHERE k = 'item1') ORDER BY is_active DESC LIMIT 1);
  it2 bigint := (SELECT item_id FROM fnd_items WHERE tenant_id = 200000000002 AND item_number = (SELECT v FROM _v WHERE k = 'item2') ORDER BY is_active DESC LIMIT 1);
  slot jsonb := jsonb_build_object('production_date', '2033-03-14', 'production_code', 'MORNING');
  ex jsonb; r jsonb; d boolean;
BEGIN
  PERFORM bps.om_orders_save(t, NULL, NULL, slot || jsonb_build_object('customer_id', acc, 'department_event', 'BEO', 'lines', jsonb_build_array(
            jsonb_build_object('item_id', it1, 'quantity', 2, 'unit_price', 1), jsonb_build_object('item_id', it2, 'quantity', 3, 'unit_price', 1))));
  PERFORM bps.om_orders_save(t, NULL, NULL, slot || jsonb_build_object('customer_id', acc, 'department_event', 'Lunch, 2nd floor', 'lines', jsonb_build_array(
            jsonb_build_object('item_id', it1, 'quantity', 1.5, 'unit_price', 1))));
  PERFORM bps.om_orders_save(t, NULL, NULL, slot || jsonb_build_object('customer_id', dep, 'lines', jsonb_build_array(
            jsonb_build_object('item_id', it2, 'quantity', 4, 'unit_price', 1))));

  ex := bps.om_order_export_get(t, acc, DATE '2033-03-14', ARRAY['morning']);
  INSERT INTO _t VALUES ('export has one row per order line of the account and its departments', jsonb_array_length(ex) = 4);
  INSERT INTO _t VALUES ('export rows carry cus no, item, item name, quantity and event',
     EXISTS (SELECT 1 FROM jsonb_array_elements(ex) x WHERE x ->> 'cus_no' = '15700' AND x ->> 'department_event' = 'LUNCH, 2ND FLOOR' AND x ->> 'qty' = '1.5'
               AND x ->> 'item_desc' = (SELECT item_name FROM fnd_items WHERE item_id = it1))
     -- a department's order is stored under its account (15700) with the department as event
     AND EXISTS (SELECT 1 FROM jsonb_array_elements(ex) x WHERE x ->> 'cus_no' = '15700' AND x ->> 'department_event' = 'ORDER' AND x ->> 'qty' = '4'));
  INSERT INTO _t VALUES ('export with all times (NULL or empty) includes the morning orders',
     jsonb_array_length(bps.om_order_export_get(t, acc, DATE '2033-03-14', NULL)) = 4 AND jsonb_array_length(bps.om_order_export_get(t, acc, DATE '2033-03-14', '{}')) = 4);
  INSERT INTO _t VALUES ('export of other times only leaves the morning orders out',
     jsonb_array_length(bps.om_order_export_get(t, acc, DATE '2033-03-14', ARRAY['NOON', 'EVENING'])) = 0);
  INSERT INTO _t VALUES ('export accounts lists the account (not its department) for that date and times',
     bps.om_order_export_accounts(t, DATE '2033-03-14', ARRAY['MORNING']) @> to_jsonb(ARRAY[acc])
     AND NOT bps.om_order_export_accounts(t, DATE '2033-03-14', NULL) @> to_jsonb(ARRAY[dep])
     AND NOT bps.om_order_export_accounts(t, DATE '2033-03-14', ARRAY['NOON']) @> to_jsonb(ARRAY[acc])
     AND NOT bps.om_order_export_accounts(t, DATE '2033-03-28', NULL) @> to_jsonb(ARRAY[acc]));
  INSERT INTO _t VALUES ('export of an empty slot is an empty list', jsonb_array_length(bps.om_order_export_get(t, acc, DATE '2033-03-28', ARRAY['MORNING'])) = 0);

  INSERT INTO _t VALUES ('export rows are the standard layout: production date and time, PO, prep options and notes',
     (SELECT bool_and(x ->> 'production_date' = '03/14/2033' AND x ->> 'production_time' = 'MORNING' AND x ? 'po_number'
                      AND x ? 'prep_options' AND x ? 'notes') FROM jsonb_array_elements(ex) x));
  r := bps.om_order_import_upload(t, jsonb_build_object('customer_id', acc, 'layout', 'standard', 'rows',
          (SELECT jsonb_agg(x || jsonb_build_object('production_date', '03/21/2033')) FROM jsonb_array_elements(ex) x)));
  INSERT INTO _t VALUES ('the exported file, dated a week later, imports in the standard layout with no errors (events that are not departments only warn)',
     (r ->> 'error_count')::int = 0
     AND (SELECT bool_and(x ->> 'issue' LIKE '%kept as an event') FROM jsonb_array_elements(r -> 'rows') x WHERE x ->> 'issue' IS NOT NULL));
  r := bps.om_order_import_upload(t, jsonb_build_object('customer_id', acc, 'production_date', '2033-03-21', 'production_code', 'MORNING', 'rows', ex));
  INSERT INTO _t VALUES ('the exported file imports with no errors or warnings', (r ->> 'error_count')::int = 0 AND (r ->> 'warning_count')::int = 0);
  INSERT INTO _t VALUES ('the import makes one order per customer and event (3 orders)', (r ->> 'order_count')::int = 3);
  INSERT INTO _t VALUES ('the imported orders match the exported ones (customer, event, item, quantity)', NOT EXISTS (
     (SELECT o.customer_id, o.department_event, l.item_id, l.quantity FROM om_orders o JOIN om_order_lines l USING (order_id)
       WHERE o.tenant_id = t AND o.production_date = '2033-03-14' AND o.production_code = 'MORNING'
      EXCEPT
      SELECT o.customer_id, o.department_event, l.item_id, l.quantity FROM om_orders o JOIN om_order_lines l USING (order_id)
       WHERE o.order_import_id = (r ->> 'order_import_id')::bigint)
     UNION ALL
     (SELECT o.customer_id, o.department_event, l.item_id, l.quantity FROM om_orders o JOIN om_order_lines l USING (order_id)
       WHERE o.order_import_id = (r ->> 'order_import_id')::bigint
      EXCEPT
      SELECT o.customer_id, o.department_event, l.item_id, l.quantity FROM om_orders o JOIN om_order_lines l USING (order_id)
       WHERE o.tenant_id = t AND o.production_date = '2033-03-14' AND o.production_code = 'MORNING')));
  INSERT INTO _t VALUES ('import rows keep the event', EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'rows') x WHERE x ->> 'department_event' = 'BEO'));

  -- customer name column: blank is fine, a misspelling or the account's name passes, an unrelated name is a warning
  r := bps.om_order_import_upload(t, jsonb_build_object('customer_id', acc, 'production_date', '2033-04-04', 'production_code', 'MORNING', 'rows', jsonb_build_array(
         jsonb_build_object('cus_no', '15700', 'customer_name', '', 'item_number', (SELECT item_number FROM fnd_items WHERE item_id = it1), 'qty', '1'),
         jsonb_build_object('cus_no', '15700', 'customer_name', regexp_replace((SELECT customer_name FROM fnd_customers WHERE customer_id = acc), 'IN', 'N'),
                            'department_event', 'EV2', 'item_number', (SELECT item_number FROM fnd_items WHERE item_id = it1), 'qty', '1'),
         jsonb_build_object('cus_no', '15702', 'customer_name', (SELECT lower(customer_name) FROM fnd_customers WHERE customer_id = acc),
                            'item_number', (SELECT item_number FROM fnd_items WHERE item_id = it1), 'qty', '1'),
         jsonb_build_object('cus_no', '15700', 'customer_name', 'Zebra Pizza Co', 'department_event', 'EV3', 'item_number', (SELECT item_number FROM fnd_items WHERE item_id = it1), 'qty', '1'))));
  INSERT INTO _t VALUES ('customer name: blank, misspelled or the account name give no warning; an unrelated name warns',
     (SELECT count(*) FROM jsonb_array_elements(r -> 'rows') x WHERE x ->> 'issue' LIKE 'Customer name differs%') = 1
     AND EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'rows') x WHERE x ->> 'file_customer_name' = 'Zebra Pizza Co' AND x ->> 'severity' = 'WARNING')
     AND (r ->> 'error_count')::int = 0);

  -- the same item twice for one customer and event: the later row is an error, the first becomes the line (backlog 23)
  r := bps.om_order_import_upload(t, jsonb_build_object('customer_id', acc, 'production_date', '2033-04-11', 'production_code', 'MORNING', 'rows', jsonb_build_array(
         jsonb_build_object('cus_no', '15700', 'item_number', (SELECT item_number FROM fnd_items WHERE item_id = it1), 'qty', '2'),
         jsonb_build_object('cus_no', '15700', 'item_number', (SELECT item_number FROM fnd_items WHERE item_id = it1), 'qty', '3'))));
  INSERT INTO _t VALUES ('a repeated item for the same customer is an error on the later row; the first is imported',
     (r ->> 'error_count')::int = 1
     AND EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'rows') x WHERE (x ->> 'row_number')::int = 2 AND x ->> 'issue' LIKE '%is already on row 1%')
     AND (SELECT count(*) FROM om_order_lines l JOIN om_orders o USING (order_id) WHERE o.order_import_id = (r ->> 'order_import_id')::bigint) = 1);

  BEGIN PERFORM bps.om_order_export_get(t, dep, DATE '2033-03-14', ARRAY['MORNING']); d := false; EXCEPTION WHEN OTHERS THEN d := true; END;
  INSERT INTO _t VALUES ('export needs an account (not a department)', d);
END $$;

-- 6b) Enter Orders sidebar: om_order_imports_waiting_get lists imports not approved yet, oldest date first; approving removes one
DO $$
DECLARE
  t bigint := 200000000002; acc bigint := (SELECT v FROM _v WHERE k = 'account')::bigint; i1 text := (SELECT v FROM _v WHERE k = 'item1');
  a bigint; b bigint; w jsonb;
BEGIN
  a := (bps.om_order_import_upload(t, jsonb_build_object('customer_id', acc, 'production_date', '2033-05-03', 'production_code', 'MORNING', 'file_name', 'w1.csv',
        'rows', jsonb_build_array(jsonb_build_object('cus_no', '15702', 'item_number', i1, 'qty', '2')))) ->> 'order_import_id')::bigint;
  b := (bps.om_order_import_upload(t, jsonb_build_object('customer_id', acc, 'production_date', '2033-05-02', 'production_code', 'MORNING', 'file_name', 'w2.csv',
        'rows', jsonb_build_array(jsonb_build_object('cus_no', '15702', 'item_number', 'NOPE-1', 'qty', '1'),
                                  jsonb_build_object('cus_no', '15703', 'item_number', i1, 'qty', '1')))) ->> 'order_import_id')::bigint;
  w := bps.om_order_imports_waiting_get(t);
  INSERT INTO _t VALUES ('waiting list holds both new imports, the earlier production date first',
     (SELECT min(o) FROM jsonb_array_elements(w) WITH ORDINALITY x(e, o) WHERE (e ->> 'order_import_id')::bigint = b)
   < (SELECT min(o) FROM jsonb_array_elements(w) WITH ORDINALITY x(e, o) WHERE (e ->> 'order_import_id')::bigint = a));
  INSERT INTO _t VALUES ('waiting entry: customer, orders, errors, uploaded source and received time',
     EXISTS (SELECT 1 FROM jsonb_array_elements(w) e WHERE (e ->> 'order_import_id')::bigint = b AND e ->> 'customer_number' = '15700'
       AND (e ->> 'order_count')::int = 1 AND (e ->> 'error_count')::int = 1 AND e ->> 'import_status' = 'ISSUES' AND e ->> 'source' = 'UPLOAD'
       AND e ->> 'received_at' IS NOT NULL AND (e ->> 'is_past')::boolean = false));
  INSERT INTO _t VALUES ('is_past is true exactly for production dates before today, and no approved import is listed',
     NOT EXISTS (SELECT 1 FROM jsonb_array_elements(w) e WHERE (e ->> 'is_past')::boolean <> ((e ->> 'production_date')::date < current_date)
       OR e ->> 'import_status' = 'APPROVED'));
  PERFORM bps.om_order_import_approve(t, a);
  INSERT INTO _t VALUES ('an approved import leaves the waiting list',
     NOT EXISTS (SELECT 1 FROM jsonb_array_elements(bps.om_order_imports_waiting_get(t)) e WHERE (e ->> 'order_import_id')::bigint = a));
END $$;

-- 7) a customer user cannot see imports
RESET ROLE;
SELECT set_config('request.jwt.claims', (bps.bps_access_token_hook(jsonb_build_object('user_id', '006f6c23-5efa-4f31-b0f3-b36ad4d587e7',
  'claims', jsonb_build_object('role', 'authenticated', 'sub', '006f6c23-5efa-4f31-b0f3-b36ad4d587e7', 'app_metadata', '{}'::jsonb))) -> 'claims')::text, true) \g /dev/null
SET LOCAL ROLE authenticated;
DO $$
DECLARE d boolean;
BEGIN
  INSERT INTO _t VALUES ('customer user sees no imports or import rows', (SELECT count(*) FROM om_order_imports) = 0 AND (SELECT count(*) FROM om_order_import_rows) = 0);
  BEGIN PERFORM bps.om_order_import_upload(200000000002, '{}'::jsonb); d := false; EXCEPTION WHEN OTHERS THEN d := true; END;
  INSERT INTO _t VALUES ('customer user cannot upload', d);
  BEGIN PERFORM bps.om_order_export_get(200000000002, (SELECT v FROM _v WHERE k = 'account')::bigint, DATE '2033-03-14', ARRAY['MORNING']); d := false; EXCEPTION WHEN OTHERS THEN d := true; END;
  INSERT INTO _t VALUES ('customer user cannot export', d);
  INSERT INTO _t VALUES ('customer user gets no waiting imports', bps.om_order_imports_waiting_get(200000000002) = '[]'::jsonb);
END $$;

RESET ROLE;
SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name AS result FROM _t;
DO $$
DECLARE bad int; total int;
BEGIN
  SELECT count(*) FILTER (WHERE NOT ok), count(*) INTO bad, total FROM _t;
  IF bad > 0 THEN RAISE EXCEPTION '% of % order-import tests failed', bad, total; END IF;
  RAISE NOTICE 'all % order-import tests passed', total;
END $$;
ROLLBACK;
