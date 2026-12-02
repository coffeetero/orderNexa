-- ============================================================
-- SQL tests for the inbox (migration add_inbox_messages.sql, functions/fnd_inbox_messages.sql): the public topics list,
-- submitting a website message (checks, where it is emailed, sending limits), recording the email outcome, and row security.
-- One transaction, ROLLED BACK; local DB only:
--   docker exec -i supabase_db_bps-local psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < database/tests/inbox_messages_test.sql
-- Assumes the Alpine Bakery tenant (slug alpinebakerynj) with its starting topics.
-- ============================================================
BEGIN;
SET search_path = bps, public;
CREATE TEMP TABLE _t (name text, ok boolean);
GRANT ALL ON _t TO PUBLIC;

CREATE FUNCTION pg_temp.refused(p_sql text, p_msg text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN false;
EXCEPTION WHEN OTHERS THEN
  RETURN SQLERRM LIKE p_msg;
END $$;

DO $$
DECLARE t bigint := 200000000002; topics jsonb; samples bigint; r jsonb; n int;
BEGIN
  DELETE FROM fnd_inbox_messages WHERE tenant_id = t;
  UPDATE fnd_inbox_topics SET send_to = 'Sales@ZZ.test, , ops@zz.test, not-an-email' WHERE tenant_id = t AND topic_name = 'Samples';
  UPDATE fnd_inbox_topics SET send_to = NULL WHERE tenant_id = t AND topic_name = 'Delivery';
  UPDATE fnd_tenants SET email_reply_to = 'office@zz.test' WHERE tenant_id = t;

  topics := fnd_inbox_topics_public('AlpineBakeryNJ', 'WEBSITE');
  INSERT INTO _t VALUES ('website lists the 6 starting topics, New Account Inquiry first', jsonb_array_length(topics) = 6
    AND topics->0->>'topic_name' = 'New Account Inquiry' AND topics->1->>'topic_name' = 'Orders' AND topics->5->>'topic_name' = 'Other / not sure');
  INSERT INTO _t VALUES ('portal leaves out New Account Inquiry', jsonb_array_length(fnd_inbox_topics_public('alpinebakerynj', 'PORTAL')) = 5
    AND NOT fnd_inbox_topics_public('alpinebakerynj', 'PORTAL') @> '[{"topic_name": "New Account Inquiry"}]');
  INSERT INTO _t VALUES ('unknown company lists nothing', fnd_inbox_topics_public('nobody', 'WEBSITE') = '[]'::jsonb);
  UPDATE fnd_inbox_topics SET is_active = false WHERE tenant_id = t AND topic_name = 'Billing / invoices';
  INSERT INTO _t VALUES ('inactive topics are not listed', jsonb_array_length(fnd_inbox_topics_public('alpinebakerynj', 'WEBSITE')) = 5);

  SELECT inbox_topic_id INTO samples FROM fnd_inbox_topics WHERE tenant_id = t AND topic_name = 'Samples';
  r := fnd_inbox_message_submit('alpinebakerynj', jsonb_build_object('inbox_topic_id', samples, 'name', '  Pat  ', 'company', 'Cafe ZZ', 'email', ' Pat@Cafe.TEST ', 'phone', '201 555 0100', 'message', ' Samples please '), 'ip-a');
  INSERT INTO _t VALUES ('submit saves the message, trimmed, email lower case, status NEW',
    EXISTS (SELECT 1 FROM fnd_inbox_messages WHERE inbox_message_id = (r->>'inbox_message_id')::bigint AND tenant_id = t AND source = 'WEBSITE'
            AND sender_name = 'Pat' AND email = 'pat@cafe.test' AND message_text = 'Samples please' AND message_status = 'NEW' AND client_ip_hash = 'ip-a'));
  INSERT INTO _t VALUES ('send_to: the topic''s valid addresses, lower case', r->'send_to' = '["ops@zz.test", "sales@zz.test"]'::jsonb);
  INSERT INTO _t VALUES ('returns topic, company and sender', r->>'topic_name' = 'Samples' AND r->>'tenant_name' IS NOT NULL AND r->'sender' ? 'sender_name');

  r := fnd_inbox_message_submit('alpinebakerynj', jsonb_build_object('inbox_topic_id', (SELECT inbox_topic_id FROM fnd_inbox_topics WHERE tenant_id = t AND topic_name = 'Delivery'), 'name', 'Lee', 'company', 'Co', 'email', 'lee@x.test', 'phone', NULL, 'message', 'Late truck'), NULL);
  INSERT INTO _t VALUES ('a topic with no addresses falls back to Replies go to', r->'send_to' = '["office@zz.test"]'::jsonb);

  PERFORM fnd_inbox_message_emailed((r->>'inbox_message_id')::bigint, 'office@zz.test', '');
  INSERT INTO _t VALUES ('email outcome recorded', EXISTS (SELECT 1 FROM fnd_inbox_messages WHERE inbox_message_id = (r->>'inbox_message_id')::bigint
    AND emailed_to = 'office@zz.test' AND email_error IS NULL));
END $$;

INSERT INTO _t VALUES ('refuses an unknown company', pg_temp.refused(
  $q$SELECT fnd_inbox_message_submit('nobody', jsonb_build_object('inbox_topic_id', 1, 'name', 'a', 'company', 'Co', 'email', 'a@b.test', 'phone', null, 'message', 'x'), null)$q$, 'Unknown company'));
INSERT INTO _t VALUES ('refuses a topic of another company or none', pg_temp.refused(
  $q$SELECT fnd_inbox_message_submit('alpinebakerynj', jsonb_build_object('inbox_topic_id', -1, 'name', 'a', 'company', 'Co', 'email', 'a@b.test', 'phone', null, 'message', 'x'), null)$q$, 'Choose what your message is about'));
INSERT INTO _t VALUES ('refuses an inactive topic', pg_temp.refused(
  $q$SELECT fnd_inbox_message_submit('alpinebakerynj', jsonb_build_object('inbox_topic_id', (SELECT inbox_topic_id FROM fnd_inbox_topics WHERE tenant_id = 200000000002 AND topic_name = 'Billing / invoices'), 'name', 'a', 'company', 'Co', 'email', 'a@b.test', 'phone', null, 'message', 'x'), null)$q$, 'Choose what your message is about'));
INSERT INTO _t VALUES ('refuses a blank name', pg_temp.refused(
  $q$SELECT fnd_inbox_message_submit('alpinebakerynj', jsonb_build_object('inbox_topic_id', (SELECT inbox_topic_id FROM fnd_inbox_topics WHERE tenant_id = 200000000002 AND topic_name = 'Orders'), 'name', '  ', 'company', 'Co', 'email', 'a@b.test', 'phone', null, 'message', 'x'), null)$q$, 'Enter your name'));
INSERT INTO _t VALUES ('refuses a bad email', pg_temp.refused(
  $q$SELECT fnd_inbox_message_submit('alpinebakerynj', jsonb_build_object('inbox_topic_id', (SELECT inbox_topic_id FROM fnd_inbox_topics WHERE tenant_id = 200000000002 AND topic_name = 'Orders'), 'name', 'a', 'company', 'Co', 'email', 'not-an-email', 'phone', null, 'message', 'x'), null)$q$, 'Enter a valid email address'));
INSERT INTO _t VALUES ('refuses a blank message', pg_temp.refused(
  $q$SELECT fnd_inbox_message_submit('alpinebakerynj', jsonb_build_object('inbox_topic_id', (SELECT inbox_topic_id FROM fnd_inbox_topics WHERE tenant_id = 200000000002 AND topic_name = 'Orders'), 'name', 'a', 'company', 'Co', 'email', 'a@b.test', 'phone', null, 'message', ' '), null)$q$, 'Enter your message'));
INSERT INTO _t VALUES ('refuses a message over 4,000 characters', pg_temp.refused(
  $q$SELECT fnd_inbox_message_submit('alpinebakerynj', jsonb_build_object('inbox_topic_id', (SELECT inbox_topic_id FROM fnd_inbox_topics WHERE tenant_id = 200000000002 AND topic_name = 'Orders'), 'name', 'a', 'company', 'Co', 'email', 'a@b.test', 'phone', null, 'message', repeat('x', 4001)), null)$q$, 'The message is too long%'));

-- sending limits: 5 an hour from one address, 3 an hour from one email
DO $$
DECLARE o bigint := (SELECT inbox_topic_id FROM fnd_inbox_topics WHERE tenant_id = 200000000002 AND topic_name = 'Orders');
BEGIN
  FOR i IN 1..4 LOOP PERFORM fnd_inbox_message_submit('alpinebakerynj', jsonb_build_object('inbox_topic_id', o, 'name', 'b', 'company', 'Co', 'email', format('b%s@x.test', i), 'phone', null, 'message', 'x'), 'ip-a'); END LOOP;
  FOR i IN 1..3 LOOP PERFORM fnd_inbox_message_submit('alpinebakerynj', jsonb_build_object('inbox_topic_id', o, 'name', 'c', 'company', 'Co', 'email', 'same@x.test', 'phone', null, 'message', 'x'), format('ip-c%s', i)); END LOOP;
END $$;
INSERT INTO _t VALUES ('a 6th message in an hour from one address is refused', pg_temp.refused(
  $q$SELECT fnd_inbox_message_submit('alpinebakerynj', jsonb_build_object('inbox_topic_id', (SELECT inbox_topic_id FROM fnd_inbox_topics WHERE tenant_id = 200000000002 AND topic_name = 'Orders'), 'name', 'b', 'company', 'Co', 'email', 'b9@x.test', 'phone', null, 'message', 'x'), 'ip-a')$q$, 'Too many messages%'));
INSERT INTO _t VALUES ('a 4th message in an hour from one email is refused', pg_temp.refused(
  $q$SELECT fnd_inbox_message_submit('alpinebakerynj', jsonb_build_object('inbox_topic_id', (SELECT inbox_topic_id FROM fnd_inbox_topics WHERE tenant_id = 200000000002 AND topic_name = 'Orders'), 'name', 'c', 'company', 'Co', 'email', 'SAME@x.test', 'phone', null, 'message', 'x'), 'ip-new')$q$, 'Too many messages%'));
UPDATE fnd_inbox_messages SET received_at = now() - interval '2 hours' WHERE client_ip_hash = 'ip-a';
INSERT INTO _t VALUES ('after an hour the address may send again', NOT pg_temp.refused(
  $q$SELECT fnd_inbox_message_submit('alpinebakerynj', jsonb_build_object('inbox_topic_id', (SELECT inbox_topic_id FROM fnd_inbox_topics WHERE tenant_id = 200000000002 AND topic_name = 'Orders'), 'name', 'b', 'company', 'Co', 'email', 'b10@x.test', 'phone', null, 'message', 'x'), 'ip-a')$q$, '%'));


-- current customer, order number, call back and the registered contact match
DO $$
DECLARE t bigint := 200000000002; acc bigint; ct bigint; r jsonb; m fnd_inbox_messages%ROWTYPE;
        o bigint := (SELECT inbox_topic_id FROM fnd_inbox_topics WHERE tenant_id = 200000000002 AND topic_name = 'Orders');
        s bigint := (SELECT inbox_topic_id FROM fnd_inbox_topics WHERE tenant_id = 200000000002 AND topic_name = 'Samples');
BEGIN
  INSERT INTO fnd_customers (tenant_id, customer_name, customer_number, customer_type, is_active) VALUES (t, 'zz Inbox Cafe', 'ZZI100', 'ACCOUNT', true) RETURNING customer_id INTO acc;
  INSERT INTO fnd_contacts (tenant_id, entity_id, source_table, contact_type, card_name, is_active) VALUES (t, acc, 'fnd_customers', 'PERSON', 'Pat', true) RETURNING contact_id INTO ct;
  INSERT INTO fnd_contact_points (tenant_id, contact_id, type, value) VALUES (t, ct, 'EMAIL', 'Chef@ZZInbox.test');

  r := fnd_inbox_message_submit('alpinebakerynj', jsonb_build_object('inbox_topic_id', o::text, 'name', 'Chef', 'email', 'chef@zzinbox.test',
         'message', 'Missing rolls', 'current_customer', true, 'company', 'zz Inbox Cafe', 'order_reference', '41234',
         'reply_preference', 'CALL', 'phone', '201 555 0100', 'best_time_to_call', 'mornings'), 'ip-k');
  SELECT * INTO m FROM fnd_inbox_messages WHERE inbox_message_id = (r->>'inbox_message_id')::bigint;
  INSERT INTO _t VALUES ('a registered email links the customer (known contact)', m.customer_id = acc AND r->>'known_customer' = 'zz Inbox Cafe (ZZI100)');
  INSERT INTO _t VALUES ('current customer: order number, call back and best time kept',
    m.is_current_customer AND m.order_reference = '41234' AND m.reply_preference = 'CALL'
    AND m.best_time_to_call = 'mornings' AND r->'kept'->>'order_reference' = '41234');

  r := fnd_inbox_message_submit('alpinebakerynj', jsonb_build_object('inbox_topic_id', s, 'name', 'New', 'email', 'new@else.test',
         'message', 'Hi', 'company', 'Else Inc', 'current_customer', false, 'order_reference', '501', 'best_time_to_call', 'noon'), 'ip-n');
  SELECT * INTO m FROM fnd_inbox_messages WHERE inbox_message_id = (r->>'inbox_message_id')::bigint;
  INSERT INTO _t VALUES ('not a current customer: order number kept on a topic that asks; Email answer drops best time; unknown sender not linked',
    NOT m.is_current_customer AND m.order_reference = '501' AND m.reply_preference = 'EMAIL'
    AND m.best_time_to_call IS NULL AND m.customer_id IS NULL AND r->>'known_customer' IS NULL);

  r := fnd_inbox_message_submit('alpinebakerynj', jsonb_build_object('inbox_topic_id', (SELECT inbox_topic_id FROM fnd_inbox_topics WHERE tenant_id = t AND topic_name = 'New Account Inquiry'), 'name', 'Cur', 'email', 'cur@else.test',
         'message', 'Hi', 'current_customer', false, 'order_reference', '502'), 'ip-q');
  SELECT * INTO m FROM fnd_inbox_messages WHERE inbox_message_id = (r->>'inbox_message_id')::bigint;
  INSERT INTO _t VALUES ('New Account Inquiry, not a current customer: no order number kept, no company needed', m.order_reference IS NULL AND m.company_name IS NULL);
  r := fnd_inbox_message_submit('alpinebakerynj', jsonb_build_object('inbox_topic_id', (SELECT inbox_topic_id FROM fnd_inbox_topics WHERE tenant_id = t AND topic_name = 'New Account Inquiry'), 'name', 'Cur2', 'email', 'cur2@else.test',
         'message', 'Hi', 'current_customer', true, 'order_reference', '503'), 'ip-q2');
  SELECT * INTO m FROM fnd_inbox_messages WHERE inbox_message_id = (r->>'inbox_message_id')::bigint;
  INSERT INTO _t VALUES ('a current customer may give an order number on any topic', m.order_reference = '503');
  r := fnd_inbox_message_submit('alpinebakerynj', jsonb_build_object('inbox_topic_id', (SELECT inbox_topic_id FROM fnd_inbox_topics WHERE tenant_id = t AND topic_name = 'Other / not sure'), 'name', 'Oth', 'email', 'oth@else.test',
         'message', 'Hi'), 'ip-o');
  INSERT INTO _t VALUES ('Other / not sure needs no company', r ? 'inbox_message_id');
END $$;
INSERT INTO _t VALUES ('Orders without a company is refused', pg_temp.refused(
  $q$SELECT fnd_inbox_message_submit('alpinebakerynj', jsonb_build_object('inbox_topic_id', (SELECT inbox_topic_id FROM fnd_inbox_topics WHERE tenant_id = 200000000002 AND topic_name = 'Orders'),
     'name', 'a', 'email', 'noco@x.test', 'message', 'x'), 'ip-y')$q$, 'Enter your company name'));
INSERT INTO _t VALUES ('topics say which require a company', fnd_inbox_topics_public('alpinebakerynj', 'WEBSITE') @> '[{"topic_name": "Delivery", "requires_company": true}, {"topic_name": "Other / not sure", "requires_company": false}, {"topic_name": "New Account Inquiry", "requires_company": false}]');
INSERT INTO _t VALUES ('Call me back with no phone is refused', pg_temp.refused(
  $q$SELECT fnd_inbox_message_submit('alpinebakerynj', jsonb_build_object('inbox_topic_id', (SELECT inbox_topic_id FROM fnd_inbox_topics WHERE tenant_id = 200000000002 AND topic_name = 'Orders'),
     'name', 'a', 'company', 'Co', 'email', 'call@x.test', 'message', 'x', 'reply_preference', 'CALL'), 'ip-z')$q$, 'Enter your phone number%'));
INSERT INTO _t VALUES ('topics say which ask for an order number', fnd_inbox_topics_public('alpinebakerynj', 'WEBSITE') @> '[{"topic_name": "Samples", "asks_order_number": true}, {"topic_name": "New Account Inquiry", "asks_order_number": false}]');

-- the public functions are for the server only; the tables are closed to visitors
INSERT INTO _t VALUES ('anon cannot run the submit function', NOT has_function_privilege('anon', 'bps.fnd_inbox_message_submit(text,jsonb,text)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'bps.fnd_inbox_topics_public(text,text)', 'EXECUTE'));
INSERT INTO _t VALUES ('anon has no access to the inbox tables', NOT has_table_privilege('anon', 'bps.fnd_inbox_messages', 'SELECT')
  AND NOT has_table_privilege('anon', 'bps.fnd_inbox_topics', 'SELECT'));
INSERT INTO _t VALUES ('row security is on', (SELECT bool_and(relrowsecurity) FROM pg_class WHERE oid IN ('bps.fnd_inbox_messages'::regclass, 'bps.fnd_inbox_topics'::regclass)));

SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name AS result FROM _t;
DO $$
DECLARE bad int; total int;
BEGIN
  SELECT count(*) FILTER (WHERE ok IS NOT TRUE), count(*) INTO bad, total FROM _t;
  IF bad > 0 THEN RAISE EXCEPTION '% of % inbox tests failed', bad, total; END IF;
  RAISE NOTICE 'all % inbox tests passed', total;
END $$;
ROLLBACK;
