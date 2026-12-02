-- ============================================================
-- SQL tests for email orders intake (backlog 20, phase 2): om_inbound_email_receive (webhook, service role), the hold
-- list, approving a sender, After cutoff, duplicates, purge, Email tab functions and the orders address settings.
-- One transaction, ROLLED BACK; local DB only:
--   docker exec -i supabase_db_bps-local psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < database/tests/order_emails_test.sql
-- Assumes the Alpine Bakery migration with migration/add_order_import_standard_layout.sql and add_order_emails.sql applied;
-- staff user 200000174045. Uses production dates 2034-07-17 and 2034-07-18, which have no other orders.
-- ============================================================
BEGIN;
SET search_path = bps, public;
CREATE TEMP TABLE _t (name text, ok boolean);
CREATE TEMP TABLE _id (k text PRIMARY KEY, v bigint);
GRANT ALL ON _t, _id TO PUBLIC;

-- ── Setup (trusted): account ZZM100 whose address orders@zzm.test may send orders; item ZZMA priced; inbox address ──
DO $$
DECLARE t bigint := 200000000002; acc bigint; pb bigint; ia bigint; ct bigint;
BEGIN
  INSERT INTO fnd_items (tenant_id, item_number, item_name, category_id, uom_id)
  VALUES (t, 'ZZMA', 'zz Mail Rye', (SELECT category_id FROM inv_item_categories WHERE tenant_id = t AND category_code = 'BREADS'),
          (SELECT uom_id FROM fnd_uom WHERE tenant_id = t AND uom_code = 'DOZ')) RETURNING item_id INTO ia;
  INSERT INTO fnd_customers (tenant_id, customer_name, customer_number, customer_type, is_active) VALUES (t, 'zz Mail Cafe', 'ZZM100', 'ACCOUNT', true) RETURNING customer_id INTO acc;
  UPDATE fnd_customers SET top_customer_id = acc WHERE customer_id = acc;
  INSERT INTO fnd_pricebooks (tenant_id, pricebook_name, is_active, owner_customer_id, currency_id) VALUES (t, 'zz Mail Cafe', true, acc, 200000000001) RETURNING pricebook_id INTO pb;
  INSERT INTO fnd_pricebook_items (tenant_id, pricebook_id, item_id, item_price, is_active) VALUES (t, pb, ia, 6, true);
  INSERT INTO fnd_customer_pricebooks (tenant_id, customer_id, pricebook_id, assignment_type, status, effective_start_date, is_active, precedence)
  VALUES (t, acc, pb, 'Default', 'Approved', '2026-01-01', true, 1);
  INSERT INTO fnd_contacts (tenant_id, entity_id, source_table, contact_type, card_name, is_active) VALUES (t, acc, 'fnd_customers', 'PERSON', 'Pat Buyer', true) RETURNING contact_id INTO ct;
  INSERT INTO fnd_contact_points (tenant_id, contact_id, type, value, can_send_orders) VALUES (t, ct, 'EMAIL', 'Orders@ZZM.test', true), (t, ct, 'EMAIL', 'chef@zzm.test', false);
  INSERT INTO om_order_inbox_addresses (tenant_id, email_address) VALUES (t, 'zz-orders@example.test');
  -- an old held email that the next receive purges
  INSERT INTO om_inbound_emails (tenant_id, message_id, from_address, received_at, email_status) VALUES (t, 'zz-old-hold', 'x@zzspam.test', now() - interval '40 days', 'HOLD');
  INSERT INTO om_inbound_email_attachments (tenant_id, inbound_email_id, file_name, storage_path)
  SELECT t, inbound_email_id, 'old.csv', 'old/path.csv' FROM om_inbound_emails WHERE message_id = 'zz-old-hold';
  INSERT INTO _id VALUES ('acc', acc);
END $$;

-- ── The webhook (claims of the service role; checked here as the admin so the tables can be read) ──
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true) \g /dev/null
INSERT INTO _t VALUES ('only the service role (not signed-in users) may execute the webhook function',
  has_function_privilege('service_role', 'bps.om_inbound_email_receive(jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'bps.om_inbound_email_receive(jsonb)', 'EXECUTE'));
DO $$
DECLARE
  r jsonb; r2 jsonb; e bigint;
  row1 jsonb := jsonb_build_object('cus_no', 'ZZM100', 'customer_name', '', 'department_event', '', 'production_date', '7/17/2034', 'production_time', 'MORNING',
                  'po_number', 'PO-9', 'item_number', 'ZZMA', 'item_desc', 'zz Mail Rye', 'qty', '12', 'prep_options', '', 'notes', '');
  std jsonb;
BEGIN
  std := jsonb_build_object('layout', 'standard', 'file_total', '12', 'rows', jsonb_build_array(row1));
  r := bps.om_inbound_email_receive(jsonb_build_object('message_id', 'zz-m-0', 'from_address', 'orders@zzm.test', 'recipients', '["nobody@example.test"]'::jsonb));
  INSERT INTO _t VALUES ('an email to no tenant''s address is not stored', r ->> 'status' = 'NO_TENANT' AND NOT EXISTS (SELECT 1 FROM om_inbound_emails WHERE message_id = 'zz-m-0'));

  -- the tenant is found by any recipient (the original To kept by a forward), the sender by its approved address (any case)
  r := bps.om_inbound_email_receive(jsonb_build_object('message_id', 'zz-m-1', 'from_address', 'ORDERS@zzm.test', 'from_name', 'Pat',
         'recipients', '["abc123@inbound.postmarkapp.com", "Zz-Orders@Example.test"]'::jsonb, 'subject', 'Zz Cafe orders for 7/18/2034',
         'received_at', '2026-12-01T10:00:00Z', 'text_body', 'Hi, attached.',
         'attachments', jsonb_build_array(jsonb_build_object('file_name', 'orders.csv', 'content_type', 'text/csv', 'size_bytes', 300, 'order_file', std),
                                          jsonb_build_object('file_name', 'logo (1).png', 'content_type', 'image/png', 'size_bytes', 9000))));
  e := (r ->> 'inbound_email_id')::bigint;
  INSERT INTO _id VALUES ('e1', e);
  INSERT INTO _t VALUES ('approved sender: IMPORTED, one import linked to the email', r ->> 'status' = 'IMPORTED'
    AND (SELECT count(*) FROM om_order_imports WHERE inbound_email_id = e AND production_date = '2034-07-17' AND production_code = 'MORNING' AND import_status = 'IMPORTED') = 1);
  INSERT INTO _t VALUES ('the subject date is read; the customer and inbox are recorded',
    (SELECT subject_date = '2034-07-18' AND customer_id = (SELECT v FROM _id WHERE k = 'acc') AND to_address = 'zz-orders@example.test' AND NOT after_cutoff
       FROM om_inbound_emails WHERE inbound_email_id = e));
  INSERT INTO _t VALUES ('every attachment gets a storage path under the tenant and email, in payload order',
    jsonb_array_length(r -> 'uploads') = 2 AND r -> 'uploads' -> 1 ->> 'storage_path' LIKE '200000000002/' || e || '/%-logo_1_.png');
  INSERT INTO _t VALUES ('held emails older than 30 days are purged and their files listed',
    r -> 'purged_paths' = '["old/path.csv"]'::jsonb AND NOT EXISTS (SELECT 1 FROM om_inbound_emails WHERE message_id = 'zz-old-hold'));

  r2 := bps.om_inbound_email_receive(jsonb_build_object('message_id', 'zz-m-1', 'from_address', 'orders@zzm.test', 'recipients', '["zz-orders@example.test"]'::jsonb,
          'attachments', jsonb_build_array(jsonb_build_object('file_name', 'orders.csv', 'order_file', std))));
  INSERT INTO _t VALUES ('a retry with the same message id is a DUPLICATE: same uploads, nothing imported again',
    r2 ->> 'status' = 'DUPLICATE' AND r2 -> 'uploads' = r -> 'uploads' AND (SELECT count(*) FROM om_order_imports WHERE inbound_email_id = e) = 1);

  -- received after the cutoff of 2034-07-18 LUNCH (2034-07-17 4 pm)
  r := bps.om_inbound_email_receive(jsonb_build_object('message_id', 'zz-m-2', 'from_address', 'orders@zzm.test', 'recipients', '["zz-orders@example.test"]'::jsonb,
         'received_at', '2034-07-18T03:00:00Z', 'attachments', jsonb_build_array(jsonb_build_object('file_name', 'late.csv', 'order_file',
           jsonb_build_object('layout', 'standard', 'rows', jsonb_build_array(row1 || '{"production_date":"2034-07-18","production_time":"LUNCH"}'::jsonb))))));
  INSERT INTO _t VALUES ('an email after the cutoff is imported and marked After cutoff',
    r ->> 'status' = 'IMPORTED' AND (SELECT after_cutoff FROM om_inbound_emails WHERE inbound_email_id = (r ->> 'inbound_email_id')::bigint));

  r := bps.om_inbound_email_receive(jsonb_build_object('message_id', 'zz-m-3', 'from_address', 'orders@zzm.test', 'recipients', '["zz-orders@example.test"]'::jsonb,
         'attachments', jsonb_build_array(jsonb_build_object('file_name', 'old.csv', 'order_file',
           '{"layout":"export","rows":[{"cus_no":"ZZM100","item_number":"ZZMA","qty":"1"}]}'::jsonb))));
  INSERT INTO _t VALUES ('a six-column file is REFUSED with the reason', r ->> 'status' = 'REFUSED'
    AND (SELECT issue LIKE 'The file has the six-column layout%' FROM om_inbound_emails WHERE inbound_email_id = (r ->> 'inbound_email_id')::bigint));

  r := bps.om_inbound_email_receive(jsonb_build_object('message_id', 'zz-m-4', 'from_address', 'orders@zzm.test', 'recipients', '["zz-orders@example.test"]'::jsonb,
         'attachments', jsonb_build_array(jsonb_build_object('file_name', 'bad.csv', 'order_file',
           jsonb_build_object('layout', 'standard', 'rows', jsonb_build_array(row1 || '{"production_time":""}'::jsonb))))));
  INSERT INTO _t VALUES ('a file missing a production time is REFUSED with the import''s message',
    r ->> 'status' = 'REFUSED' AND (SELECT issue LIKE 'Every row needs a production date and time%' FROM om_inbound_emails WHERE inbound_email_id = (r ->> 'inbound_email_id')::bigint));

  r := bps.om_inbound_email_receive(jsonb_build_object('message_id', 'zz-m-5', 'from_address', 'orders@zzm.test', 'recipients', '["zz-orders@example.test"]'::jsonb,
         'attachments', jsonb_build_array(jsonb_build_object('file_name', 'scan.pdf', 'read_error', 'PDF files are not read yet'))));
  INSERT INTO _t VALUES ('no order file: NO_FILE', r ->> 'status' = 'NO_FILE');

  r := bps.om_inbound_email_receive(jsonb_build_object('message_id', 'zz-m-6', 'from_address', 'chef@zzm.test', 'recipients', '["zz-orders@example.test"]'::jsonb,
         'subject', 'Order for Friday', 'attachments', jsonb_build_array(jsonb_build_object('file_name', 'orders.csv', 'order_file', std))));
  INSERT INTO _id VALUES ('hold', (r ->> 'inbound_email_id')::bigint);
  INSERT INTO _t VALUES ('a sender not approved goes to the hold list; nothing imported',
    r ->> 'status' = 'HOLD' AND NOT EXISTS (SELECT 1 FROM om_order_imports WHERE inbound_email_id = (r ->> 'inbound_email_id')::bigint));
END $$;

-- ── Staff: the Email tab, the hold list, approving a sender, deleting ──
SELECT set_config('request.jwt.claims', (bps.bps_access_token_hook(jsonb_build_object('user_id', '9b9b43b7-5a4c-4cbd-b5f4-b0585cbc393b',
  'claims', jsonb_build_object('role', 'authenticated', 'sub', '9b9b43b7-5a4c-4cbd-b5f4-b0585cbc393b', 'app_metadata', '{}'::jsonb))) -> 'claims')::text, true) \g /dev/null
SET LOCAL ROLE authenticated;
DO $$
DECLARE t bigint := 200000000002; l jsonb; h jsonb; g jsonb; d boolean; hold bigint := (SELECT v FROM _id WHERE k = 'hold'); e1 bigint := (SELECT v FROM _id WHERE k = 'e1');
BEGIN
  BEGIN PERFORM bps.om_inbound_email_receive('{"message_id":"zz-x","from_address":"a@b.c"}'::jsonb); d := false; EXCEPTION WHEN OTHERS THEN d := true; END;
  INSERT INTO _t VALUES ('signed-in users cannot call the webhook function', d);

  l := (SELECT jsonb_agg(x) FROM jsonb_array_elements(bps.om_inbound_emails_get(t, false, 30)) x WHERE x ->> 'from_address' LIKE '%zzm.test');
  INSERT INTO _t VALUES ('Email tab: the five emails from the approved sender with their status',
    jsonb_array_length(l) = 5 AND (SELECT array_agg(x ->> 'status' ORDER BY x ->> 'status') FROM jsonb_array_elements(l) x) = '{NO_FILE,READY,READY,REFUSED,REFUSED}'::text[]);
  h := (SELECT jsonb_agg(x) FROM jsonb_array_elements(bps.om_inbound_emails_get(t, true, 30)) x WHERE (x ->> 'inbound_email_id')::bigint = hold);
  INSERT INTO _t VALUES ('Hold list: the held email, suggesting the customer with an address at the same domain',
    h -> 0 ->> 'suggested_customer_id' = (SELECT v FROM _id WHERE k = 'acc')::text AND h -> 0 ->> 'issue' = 'Sender not approved for any customer');

  g := bps.om_inbound_email_get(t, e1);
  INSERT INTO _t VALUES ('email detail: checks for sender, subject date (delivery 7/18 matches), cutoff and Total row; the import and attachments',
    (SELECT count(*) FROM jsonb_array_elements(g -> 'checks') c WHERE (c ->> 'ok')::boolean) = 4
    AND jsonb_array_length(g -> 'imports') = 1 AND (g -> 'imports' -> 0 ->> 'quantity')::numeric = 12 AND jsonb_array_length(g -> 'attachments') = 2);

  g := bps.om_inbound_email_approve_sender(t, hold, (SELECT v FROM _id WHERE k = 'acc'));
  INSERT INTO _t VALUES ('approving the sender ticks the customer''s address and imports the email',
    g ->> 'email_status' = 'IMPORTED' AND jsonb_array_length(g -> 'imports') = 1
    AND (SELECT can_send_orders FROM fnd_contact_points WHERE value = 'chef@zzm.test'));
  INSERT INTO _t VALUES ('the later email for the same date and time replaced the first email''s pending import',
    NOT EXISTS (SELECT 1 FROM om_order_imports WHERE inbound_email_id = e1)
    AND (SELECT x ->> 'status' FROM jsonb_array_elements(bps.om_inbound_emails_get(t, false, 30)) x WHERE (x ->> 'inbound_email_id')::bigint = e1) = 'REPLACED');

  g := bps.om_inbound_email_delete(t, hold);
  INSERT INTO _t VALUES ('deleting an email removes its pending imports and orders and lists its files',
    (g ->> 'deleted_orders')::int = 1 AND jsonb_array_length(g -> 'storage_paths') = 1 AND NOT EXISTS (SELECT 1 FROM om_inbound_emails WHERE inbound_email_id = hold));

  g := bps.om_order_inbox_addresses_save(t, COALESCE((SELECT jsonb_agg(jsonb_build_object('inbox_address_id', inbox_address_id, 'email_address', email_address))
                                               FROM om_order_inbox_addresses WHERE tenant_id = t AND NOT is_given AND email_address <> 'zz-orders@example.test'), '[]'::jsonb)
                                           || '[{"email_address":" Forward@ZZM.test "}]'::jsonb);
  INSERT INTO _t VALUES ('settings: an address is added (lower case), one left out removed, the given one kept',
    EXISTS (SELECT 1 FROM jsonb_array_elements(g) x WHERE x ->> 'email_address' = 'forward@zzm.test')
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(g) x WHERE x ->> 'email_address' = 'zz-orders@example.test')
    AND (g -> 0 ->> 'is_given')::boolean);
  BEGIN PERFORM bps.om_order_inbox_addresses_save(t, '[{"email_address":"other@orders.ordernexa.com"}]'::jsonb); d := false; EXCEPTION WHEN OTHERS THEN d := true; END;
  INSERT INTO _t VALUES ('settings: an orders.ordernexa.com address cannot be added', d);
END $$;

RESET ROLE;
SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name AS result FROM _t;
DO $$
DECLARE bad int; total int;
BEGIN
  SELECT count(*) FILTER (WHERE ok IS NOT TRUE), count(*) INTO bad, total FROM _t;
  IF bad > 0 THEN RAISE EXCEPTION '% of % email order tests failed', bad, total; END IF;
  RAISE NOTICE 'all % email order tests passed', total;
END $$;
ROLLBACK;
