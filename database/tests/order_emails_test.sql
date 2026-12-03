-- ============================================================
-- SQL tests for email orders intake (backlog 20, phase 2 and the follow-up after the first UAT test): om_inbound_email_receive
-- (webhook, service role), senders not registered, registering a sender, a blank Cus no (subject customer number, else the
-- sender's customer), grouped issues, After cutoff, duplicates, purge, Email tab functions and the orders address settings.
-- One transaction, ROLLED BACK; local DB only:
--   docker exec -i supabase_db_bps-local psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < database/tests/order_emails_test.sql
-- Assumes the Alpine Bakery migration with migration/add_order_import_standard_layout.sql and add_order_emails.sql applied;
-- add_order_emails_sender.sql applied; staff user 200000174045. Uses production dates 2034-07-17 to 2034-07-19, which have no other orders.
-- ============================================================
BEGIN;
SET search_path = bps, public;
CREATE TEMP TABLE _t (name text, ok boolean);
CREATE TEMP TABLE _id (k text PRIMARY KEY, v bigint);
GRANT ALL ON _t, _id TO PUBLIC;

-- ── Setup (trusted): account ZZM100 whose address orders@zzm.test may send orders; item ZZMA priced; inbox address ──
DO $$
DECLARE t bigint := 200000000002; acc bigint; dep bigint; pb bigint; ia bigint; ct bigint;
BEGIN
  INSERT INTO fnd_items (tenant_id, item_number, item_name, category_id, uom_id)
  VALUES (t, 'ZZMA', 'zz Mail Rye', (SELECT category_id FROM inv_item_categories WHERE tenant_id = t AND category_code = 'BREADS'),
          (SELECT uom_id FROM fnd_uom WHERE tenant_id = t AND uom_code = 'DOZ')) RETURNING item_id INTO ia;
  INSERT INTO fnd_customers (tenant_id, customer_name, customer_number, customer_type, is_active) VALUES (t, 'zz Mail Cafe', 'ZZM100', 'ACCOUNT', true) RETURNING customer_id INTO acc;
  UPDATE fnd_customers SET top_customer_id = acc WHERE customer_id = acc;
  INSERT INTO fnd_customers (tenant_id, customer_name, customer_number, customer_type, customer_parent_id, top_customer_id, is_active)
  VALUES (t, 'zz Mail Kitchen', 'ZZM101', 'DEPARTMENT', acc, acc, true) RETURNING customer_id INTO dep;
  INSERT INTO fnd_pricebooks (tenant_id, pricebook_name, is_active, owner_customer_id, currency_id) VALUES (t, 'zz Mail Cafe', true, acc, 200000000001) RETURNING pricebook_id INTO pb;
  INSERT INTO fnd_pricebook_items (tenant_id, pricebook_id, item_id, item_price, is_active) VALUES (t, pb, ia, 6, true);
  INSERT INTO fnd_customer_pricebooks (tenant_id, customer_id, pricebook_id, assignment_type, status, effective_start_date, is_active, precedence)
  VALUES (t, acc, pb, 'Default', 'Approved', '2026-01-01', true, 1);
  INSERT INTO fnd_contacts (tenant_id, entity_id, source_table, contact_type, card_name, is_active) VALUES (t, acc, 'fnd_customers', 'PERSON', 'Pat Buyer', true) RETURNING contact_id INTO ct;
  INSERT INTO fnd_contact_points (tenant_id, contact_id, type, value, can_send_orders) VALUES (t, ct, 'EMAIL', 'Orders@ZZM.test', true), (t, ct, 'EMAIL', 'chef@zzm.test', false);
  INSERT INTO om_order_inbox_addresses (tenant_id, email_address) VALUES (t, 'zz-orders@example.test');
  -- an old email from a sender not registered, which the next receive purges
  INSERT INTO om_inbound_emails (tenant_id, message_id, from_address, received_at, email_status, issue) VALUES (t, 'zz-old-hold', 'x@zzspam.test', now() - interval '40 days', 'REFUSED', 'Sender not registered');
  INSERT INTO om_inbound_email_attachments (tenant_id, inbound_email_id, file_name, storage_path)
  SELECT t, inbound_email_id, 'old.csv', 'old/path.csv' FROM om_inbound_emails WHERE message_id = 'zz-old-hold';
  INSERT INTO _id VALUES ('acc', acc), ('dep', dep);
END $$;

-- ── The webhook (claims of the service role; checked here as the admin so the tables can be read) ──
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true) \g /dev/null
INSERT INTO _t VALUES ('only the service role (not signed-in users) may execute the webhook function',
  has_function_privilege('service_role', 'bps.om_inbound_email_receive(jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'bps.om_inbound_email_receive(jsonb)', 'EXECUTE'));
DO $$
DECLARE
  r jsonb; r2 jsonb; e bigint; acc bigint := (SELECT v FROM _id WHERE k = 'acc'); dep bigint := (SELECT v FROM _id WHERE k = 'dep');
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
         'sent_at', '2026-12-01T10:00:00Z', 'text_body', 'Hi, attached.',
         'attachments', jsonb_build_array(jsonb_build_object('file_name', 'orders.csv', 'content_type', 'text/csv', 'size_bytes', 300, 'order_file', std),
                                          jsonb_build_object('file_name', 'logo (1).png', 'content_type', 'image/png', 'size_bytes', 9000))));
  e := (r ->> 'inbound_email_id')::bigint;
  INSERT INTO _id VALUES ('e1', e);
  INSERT INTO _t VALUES ('approved sender: IMPORTED, one import linked to the email', r ->> 'status' = 'IMPORTED'
    AND (SELECT count(*) FROM om_order_imports WHERE inbound_email_id = e AND production_date = '2034-07-17' AND production_code = 'MORNING' AND import_status = 'IMPORTED') = 1);
  INSERT INTO _t VALUES ('the sent time is kept, received is now; the customer and inbox are recorded',
    (SELECT sent_at = '2026-12-01T10:00:00Z' AND received_at > now() - interval '1 minute' AND customer_id = acc
            AND to_address = 'zz-orders@example.test' AND NOT after_cutoff
       FROM om_inbound_emails WHERE inbound_email_id = e));
  INSERT INTO _t VALUES ('every attachment gets a storage path under the tenant and email, in payload order',
    jsonb_array_length(r -> 'uploads') = 2 AND r -> 'uploads' -> 1 ->> 'storage_path' LIKE '200000000002/' || e || '/%-logo_1_.png');
  INSERT INTO _t VALUES ('on arrival, emails from senders not registered older than 7 days are purged and their files listed',
    r -> 'purged_paths' = '["old/path.csv"]'::jsonb AND NOT EXISTS (SELECT 1 FROM om_inbound_emails WHERE message_id = 'zz-old-hold'));

  r2 := bps.om_inbound_email_receive(jsonb_build_object('message_id', 'zz-m-1', 'from_address', 'orders@zzm.test', 'recipients', '["zz-orders@example.test"]'::jsonb,
          'attachments', jsonb_build_array(jsonb_build_object('file_name', 'orders.csv', 'order_file', std))));
  INSERT INTO _t VALUES ('a retry with the same message id is a DUPLICATE: same uploads, nothing imported again',
    r2 ->> 'status' = 'DUPLICATE' AND r2 -> 'uploads' = r -> 'uploads' AND (SELECT count(*) FROM om_order_imports WHERE inbound_email_id = e) = 1);

  -- received after the cutoff of 2034-07-18 LUNCH (2034-07-17 4 pm): moved there, then processed again
  r := bps.om_inbound_email_receive(jsonb_build_object('message_id', 'zz-m-2', 'from_address', 'orders@zzm.test', 'recipients', '["zz-orders@example.test"]'::jsonb,
         'attachments', jsonb_build_array(jsonb_build_object('file_name', 'late.csv', 'order_file',
           jsonb_build_object('layout', 'standard', 'rows', jsonb_build_array(row1 || '{"production_date":"2034-07-18","production_time":"LUNCH"}'::jsonb))))));
  UPDATE om_inbound_emails SET received_at = '2034-07-18T03:00:00Z' WHERE inbound_email_id = (r ->> 'inbound_email_id')::bigint;
  PERFORM bps.om_inbound_email_process(200000000002, (r ->> 'inbound_email_id')::bigint);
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
  INSERT INTO _id VALUES ('refused', (r ->> 'inbound_email_id')::bigint);
  INSERT INTO _t VALUES ('a file missing a production time is REFUSED with the problem and its rows',
    r ->> 'status' = 'REFUSED' AND (SELECT issue = E'The file was rejected: every row needs a production date and time.\nProduction time is missing: 1 row (row 1)'
                                      FROM om_inbound_emails WHERE inbound_email_id = (r ->> 'inbound_email_id')::bigint));

  r := bps.om_inbound_email_receive(jsonb_build_object('message_id', 'zz-m-5', 'from_address', 'orders@zzm.test', 'recipients', '["zz-orders@example.test"]'::jsonb,
         'attachments', jsonb_build_array(jsonb_build_object('file_name', 'scan.pdf', 'read_error', 'PDF files are not read yet'))));
  INSERT INTO _t VALUES ('no order file: NO_FILE', r ->> 'status' = 'NO_FILE');

  r := bps.om_inbound_email_receive(jsonb_build_object('message_id', 'zz-m-6', 'from_address', 'chef@zzm.test', 'recipients', '["zz-orders@example.test"]'::jsonb,
         'subject', 'Order for Friday', 'attachments', jsonb_build_array(jsonb_build_object('file_name', 'orders.csv', 'order_file', std))));
  INSERT INTO _id VALUES ('hold', (r ->> 'inbound_email_id')::bigint);
  INSERT INTO _t VALUES ('a sender not approved is REFUSED as Sender not registered, no customer; nothing imported',
    r ->> 'status' = 'REFUSED' AND NOT EXISTS (SELECT 1 FROM om_order_imports WHERE inbound_email_id = (r ->> 'inbound_email_id')::bigint)
    AND (SELECT customer_id IS NULL AND issue = 'Sender not registered' FROM om_inbound_emails WHERE inbound_email_id = (r ->> 'inbound_email_id')::bigint));

  -- a blank Cus no: the sender's customer; a customer number in the subject is ignored ...
  r := bps.om_inbound_email_receive(jsonb_build_object('message_id', 'zz-m-7', 'from_address', 'orders@zzm.test', 'recipients', '["zz-orders@example.test"]'::jsonb,
         'subject', 'Kitchen order ZZM101 for 12/05', 'attachments', jsonb_build_array(jsonb_build_object('file_name', 'k.csv', 'order_file',
           jsonb_build_object('layout', 'standard', 'rows', jsonb_build_array(row1 || '{"cus_no":"","production_date":"2034-07-18"}'::jsonb))))));
  INSERT INTO _t VALUES ('a blank Cus no takes the sender''s customer, not a customer number in the subject',
    r ->> 'status' = 'IMPORTED' AND (SELECT r2.customer_id = acc AND r2.severity IS NULL FROM om_order_import_rows r2 JOIN om_order_imports i USING (order_import_id)
                                      WHERE i.inbound_email_id = (r ->> 'inbound_email_id')::bigint));
  -- ... with no subject too; a Cus no given is still used; two rows with an unknown item for the grouped issues
  r := bps.om_inbound_email_receive(jsonb_build_object('message_id', 'zz-m-8', 'from_address', 'orders@zzm.test', 'recipients', '["zz-orders@example.test"]'::jsonb,
         'subject', 'Orders', 'attachments', jsonb_build_array(jsonb_build_object('file_name', 'm.csv', 'order_file',
           jsonb_build_object('layout', 'standard', 'rows', jsonb_build_array(row1 || '{"cus_no":"","production_time":"LUNCH"}'::jsonb,
             row1 || '{"production_time":"LUNCH","item_number":"ZZQQ"}'::jsonb, row1 || '{"production_time":"LUNCH","item_number":"ZZQQ","po_number":"PO-10"}'::jsonb))))));
  INSERT INTO _id VALUES ('e8', (r ->> 'inbound_email_id')::bigint);
  -- an email with an import waiting, for the archive test
  r := bps.om_inbound_email_receive(jsonb_build_object('message_id', 'zz-m-arch', 'from_address', 'orders@zzm.test', 'recipients', '["zz-orders@example.test"]'::jsonb,
         'subject', 'Orders', 'attachments', jsonb_build_array(jsonb_build_object('file_name', 'a.csv', 'order_file',
           jsonb_build_object('layout', 'standard', 'rows', jsonb_build_array(row1 || '{"production_date":"7/24/2034"}'::jsonb))))));
  INSERT INTO _id VALUES ('arch', (r ->> 'inbound_email_id')::bigint);
  INSERT INTO _t VALUES ('a blank Cus no takes the sender''s customer',
    (SELECT r2.customer_id = acc AND r2.severity IS NULL FROM om_order_import_rows r2 JOIN om_order_imports i USING (order_import_id)
      WHERE i.inbound_email_id = (r ->> 'inbound_email_id')::bigint AND r2.row_number = 1));

  -- a new address, unknown to every customer
  r := bps.om_inbound_email_receive(jsonb_build_object('message_id', 'zz-m-9', 'from_address', 'new.buyer@zzm.test', 'from_name', 'Nia Buyer',
         'recipients', '["zz-orders@example.test"]'::jsonb, 'attachments', jsonb_build_array(jsonb_build_object('file_name', 'n.csv', 'order_file',
           jsonb_build_object('layout', 'standard', 'rows', jsonb_build_array(row1 || '{"cus_no":"","production_date":"2034-07-19"}'::jsonb))))));
  INSERT INTO _id VALUES ('new', (r ->> 'inbound_email_id')::bigint);
END $$;

-- ── Relay export: since and as_of (owner 2026-12-03) ──
DO $$
DECLARE t bigint := 200000000002; x jsonb;
BEGIN
  x := bps.om_inbound_emails_export(t, 7);
  INSERT INTO _t VALUES ('export returns as_of (the cloud time) and the emails of the last days',
     (x ->> 'as_of')::timestamptz = now() AND EXISTS (SELECT 1 FROM jsonb_array_elements(x -> 'emails') e WHERE e ->> 'message_id' LIKE 'zz-m-%'));
  INSERT INTO _t VALUES ('export since now still lists this transaction''s emails; since a later time lists none of them',
     EXISTS (SELECT 1 FROM jsonb_array_elements(bps.om_inbound_emails_export(t, 7, now()) -> 'emails') e WHERE e ->> 'message_id' LIKE 'zz-m-%')
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(bps.om_inbound_emails_export(t, 7, TIMESTAMPTZ '2035-01-01') -> 'emails') e WHERE e ->> 'message_id' LIKE 'zz-m-%'));
END $$;

-- ── Staff: the Email tab, the hold list, approving a sender, deleting ──
SELECT set_config('request.jwt.claims', (bps.bps_access_token_hook(jsonb_build_object('user_id', '9b9b43b7-5a4c-4cbd-b5f4-b0585cbc393b',
  'claims', jsonb_build_object('role', 'authenticated', 'sub', '9b9b43b7-5a4c-4cbd-b5f4-b0585cbc393b', 'app_metadata', '{}'::jsonb))) -> 'claims')::text, true) \g /dev/null
SET LOCAL ROLE authenticated;
DO $$
DECLARE t bigint := 200000000002; l jsonb; h jsonb; g jsonb; d boolean; hold bigint := (SELECT v FROM _id WHERE k = 'hold'); e1 bigint := (SELECT v FROM _id WHERE k = 'e1');
  dep bigint := (SELECT v FROM _id WHERE k = 'dep'); nw bigint := (SELECT v FROM _id WHERE k = 'new'); imp bigint;
BEGIN
  BEGIN PERFORM bps.om_inbound_email_receive('{"message_id":"zz-x","from_address":"a@b.c"}'::jsonb); d := false; EXCEPTION WHEN OTHERS THEN d := true; END;
  INSERT INTO _t VALUES ('signed-in users cannot call the webhook function', d);

  l := (SELECT jsonb_agg(x) FROM jsonb_array_elements(bps.om_inbound_emails_get(t, 30)) x WHERE x ->> 'from_address' LIKE '%zzm.test');
  INSERT INTO _t VALUES ('Email tab: every email, senders not registered included, with its status, sent time and files',
    jsonb_array_length(l) = 10
    AND (SELECT array_agg(x ->> 'status' ORDER BY x ->> 'status') FROM jsonb_array_elements(l) x)
        = '{ISSUES,NO_FILE,READY,READY,READY,READY,REFUSED,REFUSED,SENDER,SENDER}'::text[]
    AND (SELECT x -> 'files' = '["orders.csv", "logo (1).png"]'::jsonb AND x ->> 'sent_at' IS NOT NULL FROM jsonb_array_elements(l) x WHERE (x ->> 'inbound_email_id')::bigint = e1));
  h := (SELECT jsonb_agg(x) FROM jsonb_array_elements(bps.om_inbound_emails_get(t, 30)) x WHERE (x ->> 'inbound_email_id')::bigint = hold);
  INSERT INTO _t VALUES ('a sender not registered: suggests the customer with an address at the same domain',
    h -> 0 ->> 'suggested_customer_id' = (SELECT v FROM _id WHERE k = 'acc')::text AND h -> 0 ->> 'issue' = 'Sender not registered');

  g := bps.om_inbound_email_get(t, e1);
  INSERT INTO _t VALUES ('email detail: checks for sender, cutoff and Total row; the import and attachments; no issues',
    (SELECT count(*) FROM jsonb_array_elements(g -> 'checks') c WHERE (c ->> 'ok')::boolean) = 3 AND g -> 'issues' = '[]'::jsonb
    AND jsonb_array_length(g -> 'imports') = 1 AND (g -> 'imports' -> 0 ->> 'quantity')::numeric = 12 AND jsonb_array_length(g -> 'attachments') = 2);
  g := bps.om_inbound_email_get(t, (SELECT v FROM _id WHERE k = 'e8'));
  INSERT INTO _t VALUES ('email detail: the same issue on several rows shows once with its rows',
    g -> 'issues' = '[{"severity":"ERROR","text":"Item ZZQQ not found: 2 rows (rows 2–3)"}]'::jsonb);
  g := bps.om_inbound_email_get(t, (SELECT v FROM _id WHERE k = 'refused'));
  INSERT INTO _t VALUES ('email detail: a refused file''s problems, once each',
    g -> 'issues' = '[{"severity":"ERROR","text":"bad.csv: The file was rejected: every row needs a production date and time."},{"severity":"ERROR","text":"Production time is missing: 1 row (row 1)"}]'::jsonb);

  g := bps.om_inbound_email_approve_sender(t, hold, (SELECT v FROM _id WHERE k = 'acc'));
  INSERT INTO _t VALUES ('approving the sender ticks the customer''s address and imports the email',
    g ->> 'email_status' = 'IMPORTED' AND jsonb_array_length(g -> 'imports') = 1
    AND (SELECT can_send_orders FROM fnd_contact_points WHERE value = 'chef@zzm.test'));
  INSERT INTO _t VALUES ('the later email for the same date and time replaced the first email''s pending import',
    NOT EXISTS (SELECT 1 FROM om_order_imports WHERE inbound_email_id = e1)
    AND (SELECT x ->> 'status' FROM jsonb_array_elements(bps.om_inbound_emails_get(t, 30)) x WHERE (x ->> 'inbound_email_id')::bigint = e1) = 'REPLACED');

  g := bps.om_inbound_email_approve_sender(t, nw, dep);
  INSERT INTO _t VALUES ('registering a new address under a department adds a contact person with it approved, then imports for that department',
    g ->> 'email_status' = 'IMPORTED'
    AND EXISTS (SELECT 1 FROM fnd_contacts c JOIN fnd_contact_points cp ON cp.contact_id = c.contact_id
                 WHERE c.entity_id = dep AND c.contact_type = 'PERSON' AND c.card_name = 'Orders' AND c.display_name = 'Nia Buyer'
                   AND cp.value = 'new.buyer@zzm.test' AND cp.can_send_orders)
    AND (SELECT r.customer_id = dep FROM om_order_import_rows r JOIN om_order_imports i USING (order_import_id) WHERE i.inbound_email_id = nw));
  BEGIN PERFORM bps.om_inbound_email_approve_sender(t, nw, dep); d := false; EXCEPTION WHEN OTHERS THEN d := true; END;
  INSERT INTO _t VALUES ('a registered sender cannot be registered again from the email', d);

  g := bps.om_inbound_email_delete(t, hold);
  INSERT INTO _t VALUES ('deleting an email removes its pending imports and orders and lists its files',
    (g ->> 'deleted_orders')::int = 1 AND jsonb_array_length(g -> 'storage_paths') = 1 AND NOT EXISTS (SELECT 1 FROM om_inbound_emails WHERE inbound_email_id = hold));

  -- archive: hidden from the default list, shown with p_archived, restorable
  d := EXISTS (SELECT 1 FROM om_order_imports WHERE inbound_email_id = (SELECT v FROM _id WHERE k = 'arch') AND import_status <> 'APPROVED');
  PERFORM bps.om_inbound_email_archive(t, (SELECT v FROM _id WHERE k = 'arch'), true);
  INSERT INTO _t VALUES ('archive removes the email''s imports not approved, with their orders',
    d AND NOT EXISTS (SELECT 1 FROM om_order_imports WHERE inbound_email_id = (SELECT v FROM _id WHERE k = 'arch')));
  g := bps.om_inbound_email_archive(t, e1, true);
  INSERT INTO _t VALUES ('archive: the email leaves the default list and shows with Show archived',
    (g ->> 'archived')::boolean
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(bps.om_inbound_emails_get(t, 30)) x WHERE (x ->> 'inbound_email_id')::bigint = e1)
    AND (SELECT (x ->> 'archived')::boolean FROM jsonb_array_elements(bps.om_inbound_emails_get(t, 30, true)) x WHERE (x ->> 'inbound_email_id')::bigint = e1));
  g := bps.om_inbound_email_archive(t, e1, false);
  INSERT INTO _t VALUES ('archive: restoring puts it back in the inbox', NOT (g ->> 'archived')::boolean
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(bps.om_inbound_emails_get(t, 30)) x WHERE (x ->> 'inbound_email_id')::bigint = e1));

  -- delete works whatever the status; approved imports and their orders stay
  imp := (SELECT order_import_id FROM om_order_imports WHERE inbound_email_id = nw LIMIT 1);
  PERFORM bps.om_order_import_approve(t, imp);
  g := bps.om_inbound_email_delete(t, nw);
  INSERT INTO _t VALUES ('delete: an email with an approved import is deleted; the approved import and its orders stay',
    (g ->> 'kept_imports')::int = 1 AND (g ->> 'deleted_orders')::int = 0 AND NOT EXISTS (SELECT 1 FROM om_inbound_emails WHERE inbound_email_id = nw)
    AND EXISTS (SELECT 1 FROM om_order_imports i JOIN om_orders o ON o.order_import_id = i.order_import_id
                 WHERE i.order_import_id = imp AND i.import_status = 'APPROVED' AND i.inbound_email_id IS NULL));
  g := bps.om_inbound_email_delete(t, (SELECT v FROM _id WHERE k = 'refused'));
  INSERT INTO _t VALUES ('delete: a rejected email is deleted', (g ->> 'deleted_orders')::int = 0
    AND NOT EXISTS (SELECT 1 FROM om_inbound_emails WHERE inbound_email_id = (SELECT v FROM _id WHERE k = 'refused')));

  g := bps.om_order_inbox_addresses_save(t, COALESCE((SELECT jsonb_agg(jsonb_build_object('inbox_address_id', inbox_address_id, 'email_address', email_address))
                                               FROM om_order_inbox_addresses WHERE tenant_id = t AND NOT is_given AND email_address <> 'zz-orders@example.test'), '[]'::jsonb)
                                           || '[{"email_address":" Forward@ZZM.test "}]'::jsonb);
  INSERT INTO _t VALUES ('settings: an address is added (lower case), one left out removed, the given one kept',
    EXISTS (SELECT 1 FROM jsonb_array_elements(g) x WHERE x ->> 'email_address' = 'forward@zzm.test')
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(g) x WHERE x ->> 'email_address' = 'zz-orders@example.test')
    AND (g -> 0 ->> 'is_given')::boolean);
  BEGIN PERFORM bps.om_order_inbox_addresses_save(t, '[{"email_address":"other@orders.ordernexa.com"}]'::jsonb); d := false; EXCEPTION WHEN OTHERS THEN d := true; END;
  INSERT INTO _t VALUES ('settings: an orders.ordernexa.com address cannot be added', d);

  -- retention setting (default 14 days, 7 to 60; senders not registered 7)
  g := bps.om_email_orders_settings_get(t);
  INSERT INTO _t VALUES ('retention: the default is 14 days, 7 for senders not registered', (g ->> 'retain_days')::int = 14 AND (g ->> 'unregistered_days')::int = 7);
  BEGIN PERFORM bps.om_email_orders_settings_save(t, 61); d := false; EXCEPTION WHEN OTHERS THEN d := true; END;
  INSERT INTO _t VALUES ('retention: more than 60 days is refused', d);
  INSERT INTO _t VALUES ('retention: staff save 10 days', (bps.om_email_orders_settings_save(t, 10) ->> 'retain_days')::int = 10);
  BEGIN PERFORM bps.om_inbound_emails_purge_due(); d := false; EXCEPTION WHEN OTHERS THEN d := true; END;
  INSERT INTO _t VALUES ('retention: signed-in users cannot run the purge', d
    AND NOT has_function_privilege('authenticated', 'bps.om_inbound_emails_purge(bigint[])', 'EXECUTE'));
END $$;

DO $$
DECLARE t bigint := 200000000002; v timestamptz;
BEGIN
  UPDATE bps.fnd_tenants SET email_pulled_through = NULL WHERE tenant_id = t;
  INSERT INTO _t VALUES ('never pulled: the pull mark is empty', bps.om_email_pulled_through_get(t) IS NULL);
  v := bps.om_email_pulled_through_mark(t, TIMESTAMPTZ '2034-07-01 10:00+00');
  PERFORM bps.om_email_pulled_through_mark(t, TIMESTAMPTZ '2034-06-01 10:00+00');
  INSERT INTO _t VALUES ('the pull mark only moves forward', bps.om_email_pulled_through_get(t) = TIMESTAMPTZ '2034-07-01 10:00+00');
END $$;

-- ── Retention: the daily purge (10 days now; senders not registered 7) ──
RESET ROLE;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true) \g /dev/null
DO $$
DECLARE t bigint := 200000000002; acc bigint := (SELECT v FROM _id WHERE k = 'acc'); e8 bigint := (SELECT v FROM _id WHERE k = 'e8');
  old_reg bigint; old_un bigint; new_un bigint; imp bigint; d jsonb; n int;
BEGIN
  INSERT INTO om_inbound_emails (tenant_id, message_id, from_address, received_at, customer_id, email_status)
  VALUES (t, 'zz-old-reg', 'orders@zzm.test', now() - interval '12 days', acc, 'NO_FILE') RETURNING inbound_email_id INTO old_reg;
  INSERT INTO om_inbound_email_attachments (tenant_id, inbound_email_id, file_name, storage_path) VALUES (t, old_reg, 'r.csv', 'reg/old.csv');
  INSERT INTO om_inbound_emails (tenant_id, message_id, from_address, received_at, email_status, issue)
  VALUES (t, 'zz-old-un', 'x@zzspam.test', now() - interval '8 days', 'REFUSED', 'Sender not registered') RETURNING inbound_email_id INTO old_un;
  INSERT INTO om_inbound_emails (tenant_id, message_id, from_address, received_at, email_status, issue)
  VALUES (t, 'zz-new-un', 'y@zzspam.test', now() - interval '5 days', 'REFUSED', 'Sender not registered') RETURNING inbound_email_id INTO new_un;
  UPDATE om_inbound_emails SET received_at = now() - interval '15 days' WHERE inbound_email_id = e8;
  imp := (SELECT order_import_id FROM om_order_imports WHERE inbound_email_id = e8 LIMIT 1);

  d := bps.om_inbound_emails_purge_due();
  INSERT INTO _t VALUES ('purge list: emails past the tenant''s days and senders not registered past 7 days, with their files',
    d -> 'email_ids' @> to_jsonb(ARRAY[old_reg, old_un]) AND d -> 'storage_paths' @> '["reg/old.csv"]'::jsonb);
  INSERT INTO _t VALUES ('purge list: a sender not registered within 7 days and an email whose import waits for approval are kept',
    NOT d -> 'email_ids' @> to_jsonb(ARRAY[new_un]) AND NOT d -> 'email_ids' @> to_jsonb(ARRAY[e8]));

  UPDATE om_order_imports SET import_status = 'APPROVED' WHERE order_import_id = imp;
  INSERT INTO _t VALUES ('purge list: once its import is approved the email is due', bps.om_inbound_emails_purge_due() -> 'email_ids' @> to_jsonb(ARRAY[e8]));
  n := bps.om_inbound_emails_purge(ARRAY[old_reg, old_un, new_un, e8]);
  INSERT INTO _t VALUES ('purge deletes only the due emails and their attachment rows',
    n = 3 AND EXISTS (SELECT 1 FROM om_inbound_emails WHERE inbound_email_id = new_un)
    AND NOT EXISTS (SELECT 1 FROM om_inbound_emails WHERE inbound_email_id IN (old_reg, old_un, e8))
    AND NOT EXISTS (SELECT 1 FROM om_inbound_email_attachments WHERE inbound_email_id = old_reg));
  INSERT INTO _t VALUES ('the approved import and its orders stay, without the email link',
    (SELECT inbound_email_id IS NULL AND import_status = 'APPROVED' FROM om_order_imports WHERE order_import_id = imp)
    AND EXISTS (SELECT 1 FROM om_orders WHERE order_import_id = imp) AND EXISTS (SELECT 1 FROM om_order_import_rows WHERE order_import_id = imp));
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
