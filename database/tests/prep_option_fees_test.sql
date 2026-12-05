-- ============================================================
-- SQL tests for prep option fees (backlog 23): prep options as items in the Prep Options category, unit factors, the line
-- fee from pricing books, item + prep line key, standing order posting, invoices, Item Management prep lists.
-- One transaction, ROLLED BACK; local DB only:
--   docker exec -i supabase_db_bps-local psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < database/tests/prep_option_fees_test.sql
-- Assumes the Alpine Bakery migration with migration/add_prep_option_fees.sql and add_prep_fee_typed.sql applied; staff user 200000174045.
-- Uses production date 2034-06-05 (a Monday) MORNING, which has no other orders.
-- ============================================================
BEGIN;
SET search_path = bps, public;
CREATE TEMP TABLE _t (name text, ok boolean);
CREATE TEMP TABLE _id (k text PRIMARY KEY, v bigint);
GRANT ALL ON _t, _id TO PUBLIC;

-- The tests use the prep items' original numbers; a bakery may have renumbered them (rolled back with the rest).
UPDATE fnd_items i SET item_number = CASE i.item_name WHEN 'Sliced' THEN 'SLCD' WHEN 'Bagged' THEN 'BG' ELSE 'CVRD' END
 WHERE i.item_type = 'PREP' AND i.tenant_id = 200000000002 AND i.item_name IN ('Sliced', 'Bagged', 'Covered');

-- ── Migration ────────────────────────────────────────────────────────────
INSERT INTO _t VALUES ('Prep Options category: no baking, no packing',
  EXISTS (SELECT 1 FROM inv_item_categories WHERE tenant_id = 200000000002 AND category_code = 'PREP' AND NOT requires_baking AND NOT requires_packing));
INSERT INTO _t VALUES ('SLCD per DOZ, BG per BAG, CVRD per PCS are prep option items',
  (SELECT count(*) FROM fnd_items i JOIN fnd_uom u ON u.uom_id = i.uom_id
    WHERE i.tenant_id = 200000000002 AND i.item_type = 'PREP'
      AND (i.item_number, i.item_name, u.uom_code) IN (('SLCD', 'Sliced', 'DOZ'), ('BG', 'Bagged', 'BAG'), ('CVRD', 'Covered', 'PCS'))) = 3);
INSERT INTO _t VALUES ('the old item JSONB prep columns are gone',
  NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'bps' AND table_name = 'fnd_items' AND column_name LIKE '%prep_options'));
INSERT INTO _t VALUES ('items allow prep options through fnd_item_prep_options', (SELECT count(*) FROM fnd_item_prep_options WHERE tenant_id = 200000000002) > 0);
INSERT INTO _t VALUES ('every order line prep option points at a prep item',
  NOT EXISTS (SELECT 1 FROM om_order_lines l, jsonb_array_elements(l.prep_options) e WHERE l.prep_options <> '[]'::jsonb AND NOT e ? 'item_id'));
INSERT INTO _t VALUES ('the ITEMPREP lookup list is retired', NOT EXISTS (SELECT 1 FROM fnd_valuesets WHERE valueset_code = 'ITEMPREP' AND is_active));
INSERT INTO _t VALUES ('the old BAGGED FEE item is inactive', NOT EXISTS (SELECT 1 FROM fnd_items WHERE item_number = '20005-515' AND is_active));

-- ── Setup (trusted): items in DOZ, PCS, 2DOZ and BAG, a customer whose book prices SLCD 0.04 and BG 0.10 (not CVRD) ──
DO $$
DECLARE t bigint := 200000000002; acc bigint; pb bigint; cat bigint; idoz bigint; ipcs bigint; i2dz bigint; ibag bigint;
        sl bigint; bg bigint; cv bigint; u record;
BEGIN
  SELECT category_id INTO cat FROM inv_item_categories WHERE tenant_id = t AND category_code = 'BREADS';
  SELECT item_id INTO sl FROM fnd_items WHERE tenant_id = t AND item_number = 'SLCD';
  SELECT item_id INTO bg FROM fnd_items WHERE tenant_id = t AND item_number = 'BG';
  SELECT item_id INTO cv FROM fnd_items WHERE tenant_id = t AND item_number = 'CVRD';
  FOR u IN SELECT * FROM (VALUES ('ZZDOZ', 'DOZ'), ('ZZPCS', 'PCS'), ('ZZ2DZ', '2DOZ'), ('ZZBAG', 'BAG')) x(num, unit) LOOP
    INSERT INTO fnd_items (tenant_id, item_number, item_name, category_id, uom_id)
    VALUES (t, u.num, 'zz ' || u.unit || ' item', cat, (SELECT uom_id FROM fnd_uom WHERE tenant_id = t AND uom_code = u.unit));
  END LOOP;
  SELECT item_id INTO idoz FROM fnd_items WHERE tenant_id = t AND item_number = 'ZZDOZ';
  SELECT item_id INTO ipcs FROM fnd_items WHERE tenant_id = t AND item_number = 'ZZPCS';
  SELECT item_id INTO i2dz FROM fnd_items WHERE tenant_id = t AND item_number = 'ZZ2DZ';
  SELECT item_id INTO ibag FROM fnd_items WHERE tenant_id = t AND item_number = 'ZZBAG';
  INSERT INTO fnd_item_prep_options (tenant_id, item_id, prep_item_id, is_default, sort_order) VALUES
    (t, idoz, sl, false, 1), (t, idoz, bg, false, 2), (t, ipcs, sl, true, 1), (t, ipcs, cv, false, 2), (t, ibag, bg, true, 1);

  INSERT INTO fnd_customers (tenant_id, customer_name, customer_type, is_active) VALUES (t, 'zz Prep Fees', 'ACCOUNT', true) RETURNING customer_id INTO acc;
  INSERT INTO fnd_pricebooks (tenant_id, pricebook_name, is_active, owner_customer_id, currency_id) VALUES (t, 'zz Prep Fees', true, acc, 200000000001) RETURNING pricebook_id INTO pb;
  INSERT INTO fnd_pricebook_items (tenant_id, pricebook_id, item_id, item_price, is_active) VALUES
    (t, pb, idoz, 6, true), (t, pb, ipcs, 4.25, true), (t, pb, i2dz, 11, true), (t, pb, ibag, 5.40, true), (t, pb, sl, 0.04, true), (t, pb, bg, 0.10, true);
  INSERT INTO fnd_customer_pricebooks (tenant_id, customer_id, pricebook_id, assignment_type, status, effective_start_date, is_active, precedence)
  VALUES (t, acc, pb, 'Default', 'Approved', '2026-01-01', true, 1);
  INSERT INTO _id VALUES ('acc', acc), ('pb', pb), ('idoz', idoz), ('ipcs', ipcs), ('i2dz', i2dz), ('ibag', ibag), ('sl', sl), ('bg', bg), ('cv', cv);

  -- unit factors
  INSERT INTO _t VALUES ('factor: same unit is 1', om_prep_fee_factor((SELECT uom_id FROM fnd_items WHERE item_id = idoz), (SELECT uom_id FROM fnd_items WHERE item_id = sl)) = 1);
  INSERT INTO _t VALUES ('factor: a PCS item pays 1/12 of a per-DOZ fee',
    round(om_prep_fee_factor((SELECT uom_id FROM fnd_items WHERE item_id = ipcs), (SELECT uom_id FROM fnd_items WHERE item_id = sl)), 6) = round(1 / 12.0, 6));
  INSERT INTO _t VALUES ('factor: a 2DOZ item pays twice a per-DOZ fee', om_prep_fee_factor((SELECT uom_id FROM fnd_items WHERE item_id = i2dz), (SELECT uom_id FROM fnd_items WHERE item_id = sl)) = 2);
  INSERT INTO _t VALUES ('factor: a per-BAG fee does not apply to a PCS item', om_prep_fee_factor((SELECT uom_id FROM fnd_items WHERE item_id = ipcs), (SELECT uom_id FROM fnd_items WHERE item_id = bg)) IS NULL);
END $$;

SELECT set_config('request.jwt.claims', (bps.bps_access_token_hook(jsonb_build_object('user_id', '9b9b43b7-5a4c-4cbd-b5f4-b0585cbc393b'::uuid,
  'claims', jsonb_build_object('role', 'authenticated', 'sub', '9b9b43b7-5a4c-4cbd-b5f4-b0585cbc393b', 'app_metadata', '{}'::jsonb))) -> 'claims')::text, true) \g /dev/null
SET LOCAL ROLE authenticated;

-- ── Order Entry: fees, line key ──────────────────────────────────────────
DO $$
DECLARE t bigint := 200000000002; acc bigint; idoz bigint; ipcs bigint; i2dz bigint; ibag bigint; sl bigint; bg bigint; cv bigint;
        r jsonb; o bigint; g jsonb; it jsonb; e boolean; ln jsonb;
BEGIN
  SELECT v INTO acc FROM _id WHERE k = 'acc'; SELECT v INTO idoz FROM _id WHERE k = 'idoz'; SELECT v INTO ipcs FROM _id WHERE k = 'ipcs';
  SELECT v INTO i2dz FROM _id WHERE k = 'i2dz'; SELECT v INTO ibag FROM _id WHERE k = 'ibag';
  SELECT v INTO sl FROM _id WHERE k = 'sl'; SELECT v INTO bg FROM _id WHERE k = 'bg'; SELECT v INTO cv FROM _id WHERE k = 'cv';

  -- the catalogue Order Entry reads
  g := om_items_get_v2(t, acc, true, '2034-06-05', 'MORNING');
  SELECT x INTO it FROM jsonb_array_elements(g) x WHERE (x->>'item_id')::bigint = ipcs;
  INSERT INTO _t VALUES ('catalogue: an item lists its prep options with fee, unit and factor; defaults pre-ticked',
    jsonb_array_length(it->'allowed_prep_options') = 2
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(it->'allowed_prep_options') p WHERE p->>'value' = 'SLCD' AND (p->>'fee')::numeric = 0.04
                AND p->>'unit' = 'DOZ' AND round((p->>'factor')::numeric, 6) = round(1 / 12.0, 6))
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(it->'allowed_prep_options') p WHERE p->>'value' = 'CVRD' AND p->'fee' = 'null'::jsonb)
    AND (SELECT array_agg(p->>'value') FROM jsonb_array_elements(it->'default_prep_options') p) = ARRAY['SLCD']);
  INSERT INTO _t VALUES ('catalogue: prep option items are flagged (kept out of item search)',
    EXISTS (SELECT 1 FROM jsonb_array_elements(g) x WHERE (x->>'item_id')::bigint = sl AND (x->>'is_prep_option')::boolean)
    AND (SELECT (x->>'is_prep_option')::boolean FROM jsonb_array_elements(g) x WHERE (x->>'item_id')::bigint = ipcs) = false);

  r := om_orders_save(t, NULL, NULL, jsonb_build_object('customer_id', acc, 'production_date', '2034-06-05', 'production_code', 'MORNING', 'delivery_amount', 15,
         'lines', jsonb_build_array(
           jsonb_build_object('client_temp_id', 'a', 'item_id', idoz, 'item_description', 'doz', 'quantity', 10, 'unit_price', 6, 'prep_options', jsonb_build_array(jsonb_build_object('item_id', sl))),
           jsonb_build_object('client_temp_id', 'b', 'item_id', idoz, 'item_description', 'doz', 'quantity', 4, 'unit_price', 6),
           jsonb_build_object('client_temp_id', 'c', 'item_id', ipcs, 'item_description', 'pcs', 'quantity', 24, 'unit_price', 4.25, 'prep_options', '["slcd", "CVRD"]'::jsonb),
           jsonb_build_object('client_temp_id', 'd', 'item_id', ibag, 'item_description', 'bag', 'quantity', 6, 'unit_price', 5.40, 'prep_options', '[{"value":"BG"}]'::jsonb),
           jsonb_build_object('client_temp_id', 'e', 'item_id', i2dz, 'item_description', '2dz', 'quantity', 3, 'unit_price', 11, 'prep_options', '["SLCD"]'::jsonb),
           jsonb_build_object('client_temp_id', 'f', 'item_id', ipcs, 'item_description', 'pcs bag', 'quantity', 5, 'unit_price', 4.25, 'prep_options', '["BG"]'::jsonb))));
  o := (r->>'order_id')::bigint;
  INSERT INTO _id VALUES ('o', o);
  INSERT INTO _t VALUES ('fee: 10 DOZ sliced at 0.04/DOZ = 0.40', (SELECT prep_fee FROM om_order_lines WHERE order_id = o AND item_id = idoz AND quantity = 10) = 0.40);
  INSERT INTO _t VALUES ('fee: no prep options, no fee; the same item without prep is its own line',
    (SELECT prep_fee FROM om_order_lines WHERE order_id = o AND item_id = idoz AND quantity = 4) = 0 AND (SELECT count(*) FROM om_order_lines WHERE order_id = o AND item_id = idoz) = 2);
  INSERT INTO _t VALUES ('fee: 24 PCS sliced = 2 DOZ x 0.04 = 0.08; covered has no price and adds 0',
    (SELECT prep_fee FROM om_order_lines WHERE order_id = o AND item_id = ipcs AND quantity = 24) = 0.08);
  INSERT INTO _t VALUES ('fee: 6 BAG bagged at 0.10/BAG = 0.60', (SELECT prep_fee FROM om_order_lines WHERE order_id = o AND item_id = ibag) = 0.60);
  INSERT INTO _t VALUES ('fee: 3 x 2DOZ sliced = 6 DOZ x 0.04 = 0.24', (SELECT prep_fee FROM om_order_lines WHERE order_id = o AND item_id = i2dz) = 0.24);
  INSERT INTO _t VALUES ('fee: a per-BAG option on a PCS item adds 0', (SELECT prep_fee FROM om_order_lines WHERE order_id = o AND item_id = ipcs AND quantity = 5) = 0);
  INSERT INTO _t VALUES ('typed codes are stored as prep items with number and name',
    (SELECT prep_options FROM om_order_lines WHERE order_id = o AND item_id = ipcs AND quantity = 24)
      = jsonb_build_array(jsonb_build_object('item_id', cv, 'value', 'CVRD', 'label', 'Covered'), jsonb_build_object('item_id', sl, 'value', 'SLCD', 'label', 'Sliced')));
  INSERT INTO _t VALUES ('order: prep fees summed apart from the goods amount',
    (SELECT prep_fee_amount = 1.32 AND amount = 60 + 24 + 102 + 32.40 + 33 + 21.25 FROM om_orders WHERE order_id = o));
  INSERT INTO _t VALUES ('save returns each line''s fee', EXISTS (SELECT 1 FROM jsonb_array_elements(r->'line_refs') x WHERE x->>'client_temp_id' = 'a' AND (x->>'prep_fee')::numeric = 0.40));

  g := om_orders_get_v2(t, o, p_return_headers_only => false);
  INSERT INTO _t VALUES ('order read: lines carry prep_fee, the order prep_fee_amount',
    (g->>'prep_fee_amount')::numeric = 1.32 AND EXISTS (SELECT 1 FROM jsonb_array_elements(g->'lines') x WHERE (x->>'item_id')::bigint = ibag AND (x->>'prep_fee')::numeric = 0.60));

  -- same item + same prep options twice: refused (any order of options, ids or codes)
  ln := jsonb_build_array(
          jsonb_build_object('item_id', ipcs, 'quantity', 1, 'unit_price', 1, 'prep_options', '["SLCD","CVRD"]'::jsonb),
          jsonb_build_object('item_id', ipcs, 'quantity', 2, 'unit_price', 1, 'prep_options', jsonb_build_array(jsonb_build_object('item_id', cv), jsonb_build_object('item_id', sl))));
  BEGIN
    PERFORM om_orders_save(t, NULL, NULL, jsonb_build_object('customer_id', acc, 'production_date', '2034-06-05', 'production_code', 'MORNING', 'department_event', 'ZZ DUP', 'lines', ln));
    e := false;
  EXCEPTION WHEN OTHERS THEN e := SQLERRM LIKE 'An item is on the order twice with the same prep options%';
  END;
  INSERT INTO _t VALUES ('the same item with the same prep options twice is refused', e);
  BEGIN
    PERFORM om_orders_save(t, NULL, NULL, jsonb_build_object('customer_id', acc, 'production_date', '2034-06-05', 'production_code', 'MORNING', 'department_event', 'ZZ BAD',
              'lines', jsonb_build_array(jsonb_build_object('item_id', ipcs, 'quantity', 1, 'unit_price', 1, 'prep_options', '["ZZDOZ"]'::jsonb))));
    e := false;
  EXCEPTION WHEN OTHERS THEN e := SQLERRM LIKE 'Not a prep option: ZZDOZ%';
  END;
  INSERT INTO _t VALUES ('an ordinary item is not accepted as a prep option', e);

  -- resave: a removed line's item + prep options can be taken by a new line in the same save; a sample pays no fee
  SELECT jsonb_agg(jsonb_build_object('order_line_id', l.order_line_id, 'item_id', l.item_id, 'quantity', l.quantity, 'unit_price', l.unit_price,
                                      'prep_options', l.prep_options) ORDER BY l.order_line_id)
    INTO ln FROM om_order_lines l WHERE l.order_id = o AND NOT (l.item_id = idoz AND l.quantity = 10);
  ln := ln || jsonb_build_array(jsonb_build_object('item_id', idoz, 'quantity', 12, 'unit_price', 0, 'is_sample', true, 'prep_options', '["SLCD"]'::jsonb));
  r := om_orders_save(t, NULL, o, jsonb_build_object('customer_id', acc, 'production_date', '2034-06-05', 'production_code', 'MORNING', 'delivery_amount', 15, 'lines', ln));
  INSERT INTO _t VALUES ('resave: a new line takes the item + prep options of a removed one',
    (SELECT count(*) FROM om_order_lines WHERE order_id = o AND item_id = idoz) = 2 AND (r->>'deleted_lines')::int = 1);
  INSERT INTO _t VALUES ('a sample line pays no prep fee', (SELECT prep_fee FROM om_order_lines WHERE order_id = o AND item_id = idoz AND is_sample) = 0);
  INSERT INTO _t VALUES ('resave: order prep fees recomputed', (SELECT prep_fee_amount FROM om_orders WHERE order_id = o) = 0.92);
  r := om_orders_save(t, NULL, o, jsonb_build_object('customer_id', acc, 'production_date', '2034-06-05', 'production_code', 'MORNING', 'delivery_amount', 15,
         'lines', (SELECT jsonb_agg(jsonb_build_object('order_line_id', l.order_line_id, 'item_id', l.item_id, 'quantity', l.quantity, 'unit_price', l.unit_price,
                                    'is_sample', l.is_sample, 'prep_options', l.prep_options)) FROM om_order_lines l WHERE l.order_id = o)));
  INSERT INTO _t VALUES ('resave unchanged keeps the fees', (SELECT prep_fee_amount FROM om_orders WHERE order_id = o) = 0.92);

  -- invoices: Post Orders to Production adds a PREP line per line with a fee; Print Invoices shows it in the item's row
  PERFORM om_production_runs_process(t, DATE '2034-06-05', DATE '2034-06-05', NULL);
  INSERT INTO _t VALUES ('invoice: one PREP line per order line with a fee, amount = the fee, right after its item',
    (SELECT count(*) FROM ar_transaction_lines l JOIN ar_transactions x USING (ar_transaction_id)
      WHERE x.customer_id = acc AND x.transaction_type = 'INV' AND l.source_type = 'PREP') = 3
    AND EXISTS (SELECT 1 FROM ar_transaction_lines p JOIN ar_transaction_lines i ON i.ar_transaction_id = p.ar_transaction_id AND i.line_number = p.line_number - 1
                 JOIN ar_transactions x ON x.ar_transaction_id = p.ar_transaction_id
                WHERE x.customer_id = acc AND p.source_type = 'PREP' AND p.amount = 0.60 AND i.source_type = 'ITEM' AND i.item_id = ibag
                  AND p.item_description = 'Prep: Bagged'));
  INSERT INTO _t VALUES ('invoice: amount = goods + prep fees + delivery',
    (SELECT amount FROM ar_transactions WHERE customer_id = acc AND transaction_type = 'INV' AND status <> 'CANCELLED')
      = (SELECT amount + prep_fee_amount + delivery_charge FROM om_orders WHERE order_id = o));
  g := ar_invoices_print_get(t, '2034-06-05', '2034-06-05', 'MORNING', ARRAY[acc]);
  INSERT INTO _t VALUES ('Print Invoices: prep fee in the item row (amount includes it) and a prep fees total',
    (g->'invoices'->0->>'prep_amount')::numeric = 0.92
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(g->'invoices'->0->'groups'->0->'lines') x
                 WHERE x->>'description' = 'zz BAG item' AND (x->>'prep_fee')::numeric = 0.60 AND (x->>'amount')::numeric = 33.00)
    AND (g->'invoices'->0->>'other_amount')::numeric = 0
    AND (g->'invoices'->0->'groups'->0->>'subtotal')::numeric = (SELECT amount + prep_fee_amount FROM om_orders WHERE order_id = o));
END $$;

-- ── Standing orders: posting adds lines with their fee ──────────────────
DO $$
DECLARE t bigint := 200000000002; acc bigint; idoz bigint; ibag bigint; r jsonb; o bigint;
BEGIN
  SELECT v INTO acc FROM _id WHERE k = 'acc'; SELECT v INTO idoz FROM _id WHERE k = 'idoz'; SELECT v INTO ibag FROM _id WHERE k = 'ibag';
  RESET ROLE;
  UPDATE fnd_customers SET is_standing_order = true WHERE customer_id = acc;
  SET LOCAL ROLE authenticated;
  PERFORM om_standing_orders_save(t, acc, ARRAY['TUE'], 'MORNING', jsonb_build_array(
    jsonb_build_object('item_id', idoz, 'quantity', 10, 'prep_options', '["SLCD"]'::jsonb),
    jsonb_build_object('item_id', idoz, 'quantity', 5)));
  INSERT INTO _t VALUES ('standing order: typed codes stored as prep items',
    EXISTS (SELECT 1 FROM om_standing_orders WHERE customer_id = acc AND prep_options @> '[{"value":"SLCD","label":"Sliced"}]' AND prep_options->0 ? 'item_id'));
  r := om_standing_orders_post(t, '2034-06-06', '2034-06-06', ARRAY['MORNING'], ARRAY[acc]);
  o := (r->'results'->0->>'order_id')::bigint;
  INSERT INTO _t VALUES ('posting a new order: the sliced line pays its fee', (SELECT prep_fee FROM om_order_lines WHERE order_id = o AND item_id = idoz AND quantity = 10) = 0.40
    AND (SELECT prep_fee_amount FROM om_orders WHERE order_id = o) = 0.40);
  PERFORM om_standing_orders_save(t, acc, ARRAY['TUE'], 'MORNING', jsonb_build_array(
    jsonb_build_object('item_id', idoz, 'quantity', 10, 'prep_options', '["SLCD"]'::jsonb),
    jsonb_build_object('item_id', idoz, 'quantity', 5),
    jsonb_build_object('item_id', ibag, 'quantity', 2, 'prep_options', '["BG"]'::jsonb)));
  r := om_standing_orders_post(t, '2034-06-06', '2034-06-06', ARRAY['MORNING'], ARRAY[acc]);
  INSERT INTO _t VALUES ('re-posting adds the new line with its fee and updates the order''s prep fees',
    r->'results'->0->>'status' = 'ADDED' AND (SELECT prep_fee FROM om_order_lines WHERE order_id = o AND item_id = ibag) = 0.20
    AND (SELECT prep_fee_amount FROM om_orders WHERE order_id = o) = 0.60);
END $$;

-- ── Prep options from the pricing book, staff typed fee (2026-12-01, migration/add_prep_fee_typed.sql) ──
DO $$
DECLARE t bigint := 200000000002; acc bigint; idoz bigint; ipcs bigint; sl bigint; cv bigint; o bigint; r jsonb; ln bigint; e boolean; g jsonb;
BEGIN
  SELECT v INTO acc FROM _id WHERE k = 'acc'; SELECT v INTO idoz FROM _id WHERE k = 'idoz'; SELECT v INTO ipcs FROM _id WHERE k = 'ipcs';
  SELECT v INTO sl FROM _id WHERE k = 'sl'; SELECT v INTO cv FROM _id WHERE k = 'cv';
  -- staff: an option the book doesn't price (CVRD) with a typed fee; a typed fee over a priced one
  r := om_orders_save(t, NULL, NULL, jsonb_build_object('customer_id', acc, 'production_date', '2034-06-05', 'production_code', 'MORNING', 'department_event', 'ZZ TYPED',
         'lines', jsonb_build_array(
           jsonb_build_object('client_temp_id', 'p', 'item_id', ipcs, 'quantity', 24, 'unit_price', 4.25, 'prep_options', '["CVRD"]'::jsonb, 'prep_fee_typed', true, 'prep_fee', 3.456),
           jsonb_build_object('client_temp_id', 'q', 'item_id', idoz, 'quantity', 10, 'unit_price', 6, 'prep_options', '["SLCD"]'::jsonb, 'prep_fee_typed', true, 'prep_fee', 1),
           jsonb_build_object('client_temp_id', 's', 'item_id', idoz, 'quantity', 2, 'unit_price', 0, 'is_sample', true, 'prep_options', '[]'::jsonb, 'prep_fee_typed', true, 'prep_fee', 9))));
  o := (r->>'order_id')::bigint;
  INSERT INTO _id VALUES ('o2', o);
  INSERT INTO _t VALUES ('staff: an option not in the pricing book is saved with the typed fee (rounded to cents)',
    (SELECT prep_fee = 3.46 AND prep_fee_typed FROM om_order_lines WHERE order_id = o AND item_id = ipcs));
  INSERT INTO _t VALUES ('staff: a typed fee replaces the calculated one on any line',
    (SELECT prep_fee = 1 AND prep_fee_typed FROM om_order_lines WHERE order_id = o AND item_id = idoz AND NOT is_sample));
  INSERT INTO _t VALUES ('a sample pays no prep fee even when one is typed',
    (SELECT prep_fee = 0 AND NOT prep_fee_typed FROM om_order_lines WHERE order_id = o AND is_sample));
  INSERT INTO _t VALUES ('order prep fees include the typed fees', (SELECT prep_fee_amount FROM om_orders WHERE order_id = o) = 4.46);
  INSERT INTO _t VALUES ('save returns prep_fee_typed per line',
    EXISTS (SELECT 1 FROM jsonb_array_elements(r->'line_refs') x WHERE x->>'client_temp_id' = 'p' AND (x->>'prep_fee_typed')::boolean));
  g := om_orders_get_v2(t, o, p_return_headers_only => false);
  INSERT INTO _t VALUES ('order read: lines carry prep_fee_typed',
    EXISTS (SELECT 1 FROM jsonb_array_elements(g->'lines') x WHERE (x->>'item_id')::bigint = ipcs AND (x->>'prep_fee_typed')::boolean));
  -- the quantity changes: the typed fee stays; cleared (typed false): calculated again
  SELECT order_line_id INTO ln FROM om_order_lines WHERE order_id = o AND item_id = idoz AND NOT is_sample;
  PERFORM om_orders_save(t, NULL, o, jsonb_build_object('customer_id', acc, 'production_date', '2034-06-05', 'production_code', 'MORNING',
            'lines', (SELECT jsonb_agg(jsonb_build_object('order_line_id', l.order_line_id, 'item_id', l.item_id, 'unit_price', l.unit_price, 'is_sample', l.is_sample,
                         'prep_options', l.prep_options, 'prep_fee_typed', l.prep_fee_typed, 'prep_fee', l.prep_fee,
                         'quantity', CASE WHEN l.order_line_id = ln THEN 20 ELSE l.quantity END)) FROM om_order_lines l WHERE l.order_id = o)));
  INSERT INTO _t VALUES ('a typed fee stays when the quantity changes', (SELECT prep_fee = 1 AND prep_fee_typed AND quantity = 20 FROM om_order_lines WHERE order_line_id = ln));
  PERFORM om_orders_save(t, NULL, o, jsonb_build_object('customer_id', acc, 'production_date', '2034-06-05', 'production_code', 'MORNING',
            'lines', (SELECT jsonb_agg(jsonb_build_object('order_line_id', l.order_line_id, 'item_id', l.item_id, 'unit_price', l.unit_price, 'is_sample', l.is_sample,
                         'prep_options', l.prep_options, 'quantity', l.quantity,
                         'prep_fee_typed', l.prep_fee_typed AND l.order_line_id <> ln, 'prep_fee', l.prep_fee)) FROM om_order_lines l WHERE l.order_id = o)));
  INSERT INTO _t VALUES ('back to calculated: 20 DOZ sliced = 0.80', (SELECT prep_fee = 0.80 AND NOT prep_fee_typed FROM om_order_lines WHERE order_line_id = ln));
  BEGIN
    PERFORM om_orders_save(t, NULL, NULL, jsonb_build_object('customer_id', acc, 'production_date', '2034-06-05', 'production_code', 'MORNING', 'department_event', 'ZZ NEG',
              'lines', jsonb_build_array(jsonb_build_object('item_id', idoz, 'quantity', 1, 'unit_price', 6, 'prep_options', '["SLCD"]'::jsonb, 'prep_fee_typed', true, 'prep_fee', -1))));
    e := false;
  EXCEPTION WHEN OTHERS THEN e := SQLERRM LIKE 'A prep fee cannot be negative%';
  END;
  INSERT INTO _t VALUES ('a negative typed fee is refused', e);

  -- (the refusal for someone other than staff is not tested here: customers can't order in the portal yet, and a customer
  -- login can't see this test customer's orders.)
  RESET ROLE;
  -- health check: the CVRD line with a typed fee is not listed, the earlier order's untyped CVRD line is; a standing order with CVRD is listed
  UPDATE om_order_lines SET prep_fee_typed = false WHERE order_id = o;
  SET LOCAL ROLE authenticated;
  PERFORM om_standing_orders_save(t, acc, ARRAY['WED'], 'MORNING', jsonb_build_array(jsonb_build_object('item_id', ipcs, 'quantity', 6, 'prep_options', '["CVRD"]'::jsonb)));
  RESET ROLE;
  INSERT INTO _t VALUES ('health check: orders with an option not in the pricing book and no typed fee are listed',
    (SELECT count(*) FROM fnd_hc_prep_not_priced(t) h WHERE h.record_type = 'ORDER' AND h.customer_id = acc) = 2
    AND EXISTS (SELECT 1 FROM fnd_hc_prep_not_priced(t) h WHERE h.record_id = (SELECT v FROM _id WHERE k = 'o') AND h.findings LIKE '%: Covered on 1 line is not in the pricing book (no fee).'));
  UPDATE om_order_lines SET prep_fee_typed = true WHERE order_id = o AND item_id = ipcs;
  INSERT INTO _t VALUES ('health check: a typed fee clears the order finding',
    NOT EXISTS (SELECT 1 FROM fnd_hc_prep_not_priced(t) h WHERE h.record_id = o));
  INSERT INTO _t VALUES ('health check: a standing order with an option not in the pricing book is listed',
    EXISTS (SELECT 1 FROM fnd_hc_prep_not_priced(t) h WHERE h.record_type = 'STANDING_ORDER' AND h.customer_id = acc AND h.findings LIKE 'Standing order for zz Prep Fees (Wed MORNING): Covered%'));
  INSERT INTO _t VALUES ('health check: in the catalog', EXISTS (SELECT 1 FROM fnd_health_catalog() WHERE check_code = 'prep_not_priced'));
  SET LOCAL ROLE authenticated;
END $$;

-- ── Renumbered prep options (2026-12-01): reads show the prep item's current number and name ──
DO $$
DECLARE t bigint := 200000000002; o bigint; acc bigint; sl bigint; g jsonb;
BEGIN
  SELECT v INTO o FROM _id WHERE k = 'o2'; SELECT v INTO acc FROM _id WHERE k = 'acc'; SELECT v INTO sl FROM _id WHERE k = 'sl';
  RESET ROLE;
  UPDATE fnd_items SET item_number = 'ZZ12', item_name = 'Sliced thin' WHERE item_id = sl;
  SET LOCAL ROLE authenticated;
  g := om_orders_get_v2(t, o, p_return_headers_only => false);
  INSERT INTO _t VALUES ('order read: a renumbered prep option comes back with its current number and name',
    EXISTS (SELECT 1 FROM jsonb_array_elements(g->'lines') x, jsonb_array_elements(x->'prep_options') p
             WHERE (p->>'item_id')::bigint = sl AND p->>'value' = 'ZZ12' AND p->>'label' = 'Sliced thin')
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(g->'lines') x, jsonb_array_elements(x->'prep_options') p WHERE p->>'value' = 'SLCD'));
  g := om_standing_orders_get(t, acc, 'TUE', 'MORNING');
  INSERT INTO _t VALUES ('standing order read: a renumbered prep option comes back with its current number',
    EXISTS (SELECT 1 FROM jsonb_array_elements(g) x, jsonb_array_elements(x->'prep_options') p WHERE p->>'value' = 'ZZ12'));
END $$;

-- ── Item Management: allowed and default prep lists are prep item ids ───
DO $$
DECLARE t bigint := 200000000002; idoz bigint; sl bigint; bg bigint; p jsonb; l jsonb;
BEGIN
  SELECT v INTO idoz FROM _id WHERE k = 'idoz'; SELECT v INTO sl FROM _id WHERE k = 'sl'; SELECT v INTO bg FROM _id WHERE k = 'bg';
  p := fnd_items_profile_get(t, false, idoz);
  PERFORM fnd_items_profile_save(p_tenant_id => t, p_item_id => idoz, p_item_number => p->>'item_number', p_item_name => p->>'item_name',
            p_category => 'BREADS', p_unit_of_sale => 'DOZ',
            p_allowed_prep_options => jsonb_build_array(bg::text, sl::text), p_default_prep_options => jsonb_build_array(bg::text));
  p := fnd_items_profile_get(t, false, idoz);
  INSERT INTO _t VALUES ('profile: allowed prep options saved in order, the default ticked',
    p->'allowed_prep_options' = jsonb_build_array(bg::text, sl::text) AND p->'default_prep_options' = jsonb_build_array(bg::text));
  l := fnd_items_profile_get(t, false, NULL);
  INSERT INTO _t VALUES ('profile list: prep option items are flagged',
    EXISTS (SELECT 1 FROM jsonb_array_elements(l) x WHERE (x->>'item_id')::bigint = sl AND (x->>'is_prep_option')::boolean));
END $$;

-- ── Prep groups are pick-one (2026-12-05): two options of one group on a line are refused ───
DO $$
DECLARE t bigint := 200000000002; acc bigint; ipcs bigint; sl bigint; bg bigint; cv bigint; e boolean; m text;
BEGIN
  SELECT v INTO acc FROM _id WHERE k = 'acc'; SELECT v INTO ipcs FROM _id WHERE k = 'ipcs';
  SELECT v INTO sl FROM _id WHERE k = 'sl'; SELECT v INTO bg FROM _id WHERE k = 'bg'; SELECT v INTO cv FROM _id WHERE k = 'cv';
  RESET ROLE;
  UPDATE fnd_items SET prep_group = CASE WHEN item_id = bg THEN 'SEEDS' ELSE 'SLICING' END WHERE item_id IN (sl, cv, bg);
  SET LOCAL ROLE authenticated;
  m := om_prep_group_clash(t, jsonb_build_array(jsonb_build_object('item_id', sl), jsonb_build_object('item_id', cv)));
  INSERT INTO _t VALUES ('group clash: two Slicing options are named', m LIKE 'Pick one Slicing option: Covered, Sliced%');
  INSERT INTO _t VALUES ('group clash: options of different groups are fine',
    om_prep_group_clash(t, jsonb_build_array(jsonb_build_object('item_id', sl), jsonb_build_object('item_id', bg))) IS NULL);
  BEGIN
    PERFORM om_orders_save(t, NULL, NULL, jsonb_build_object('customer_id', acc, 'production_date', '2034-06-05', 'production_code', 'MORNING', 'department_event', 'ZZ GRP',
              'lines', jsonb_build_array(jsonb_build_object('item_id', ipcs, 'quantity', 1, 'unit_price', 1, 'prep_options', jsonb_build_array(jsonb_build_object('item_id', sl), jsonb_build_object('item_id', cv))))));
    e := false;
  EXCEPTION WHEN OTHERS THEN e := SQLERRM LIKE 'Pick one Slicing option: Covered, Sliced%';
  END;
  INSERT INTO _t VALUES ('order save refuses two options of one group', e);
  BEGIN
    PERFORM om_standing_orders_save(t, acc, ARRAY['MON'], 'MORNING', jsonb_build_array(jsonb_build_object('item_id', ipcs, 'quantity', 1, 'prep_options', jsonb_build_array(jsonb_build_object('item_id', sl), jsonb_build_object('item_id', cv)))));
    e := false;
  EXCEPTION WHEN OTHERS THEN e := SQLERRM LIKE 'Pick one Slicing option%';
  END;
  INSERT INTO _t VALUES ('standing order save refuses two options of one group', e);

  -- Always (is_required, 2026-12-05): added on save even when its unit doesn't fit the item (per BAG on a PCS item: $0)
  RESET ROLE;
  INSERT INTO fnd_item_prep_options (tenant_id, item_id, prep_item_id, is_default, is_required, sort_order) VALUES (t, ipcs, bg, true, true, 3);
  SET LOCAL ROLE authenticated;
  m := (om_orders_save(t, NULL, NULL, jsonb_build_object('customer_id', acc, 'production_date', '2034-06-05', 'production_code', 'MORNING', 'department_event', 'ZZ REQ',
          'lines', jsonb_build_array(jsonb_build_object('item_id', ipcs, 'quantity', 3, 'unit_price', 1, 'prep_options', jsonb_build_array(jsonb_build_object('item_id', cv)))))))->>'order_id';
  INSERT INTO _t VALUES ('order save adds the item''s Always option, at no fee when it doesn''t fit',
    EXISTS (SELECT 1 FROM om_order_lines l WHERE l.order_id = m::bigint AND l.prep_options @> jsonb_build_array(jsonb_build_object('item_id', bg))
                                             AND l.prep_options @> jsonb_build_array(jsonb_build_object('item_id', cv)) AND l.prep_fee = 0));
  PERFORM om_standing_orders_save(t, acc, ARRAY['MON'], 'MORNING', jsonb_build_array(jsonb_build_object('item_id', ipcs, 'quantity', 1, 'prep_options', '[]'::jsonb)));
  INSERT INTO _t VALUES ('standing order save adds the item''s Always option',
    EXISTS (SELECT 1 FROM om_standing_orders so WHERE so.customer_id = acc AND so.item_id = ipcs
                                                 AND so.prep_options @> jsonb_build_array(jsonb_build_object('item_id', bg))));
END $$;

RESET ROLE;
SELECT name, CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS result FROM _t;
DO $$
DECLARE f int := (SELECT count(*) FROM _t WHERE ok IS NOT TRUE); n int := (SELECT count(*) FROM _t);
BEGIN
  IF f > 0 THEN RAISE EXCEPTION '% of % prep option fee tests failed', f, n; END IF;
  RAISE NOTICE 'all % prep option fee tests passed', n;
END $$;
ROLLBACK;
