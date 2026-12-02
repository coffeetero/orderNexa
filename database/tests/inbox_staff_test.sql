-- ============================================================
-- SQL tests for Organizer › Inbox (functions/fnd_inbox.sql): who sees which message, the views and counts, the badge,
-- changing a message, and the Inbox Topics setup. One transaction, ROLLED BACK; local DB only:
--   docker exec -i supabase_db_bps-local psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < database/tests/inbox_staff_test.sql
-- Assumes the Alpine Bakery tenant with its starting topics and the seeded administrator 200000174045.
-- ============================================================
BEGIN;
SET search_path = bps, public;
CREATE TEMP TABLE _t (name text, ok boolean);
CREATE TEMP TABLE _ids (k text PRIMARY KEY, v bigint);
GRANT ALL ON _t, _ids TO PUBLIC;

CREATE FUNCTION pg_temp.refused(p_sql text, p_msg text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN false;
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM NOT LIKE p_msg THEN RAISE NOTICE 'refused with: %', SQLERRM; END IF;
  RETURN SQLERRM LIKE p_msg;
END $$;
CREATE FUNCTION pg_temp.as_user(p_user bigint) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'app_metadata',
    jsonb_build_object('tenant_id', 200000000002, 'allowed_tenant_ids', jsonb_build_array(200000000002), 'app_user_id', p_user))::text, true);
$$;
CREATE FUNCTION pg_temp.id(p_k text) RETURNS bigint LANGUAGE sql AS $$ SELECT v FROM _ids WHERE k = p_k $$;
CREATE FUNCTION pg_temp.ids(j jsonb) RETURNS bigint[] LANGUAGE sql AS $$
  SELECT COALESCE(array_agg((e->>'inbox_message_id')::bigint ORDER BY (e->>'inbox_message_id')::bigint), '{}') FROM jsonb_array_elements(j->'messages') e $$;

-- ── setup: a Packer role who sees Orders, a packer, an outsider with no inbox access, four messages ──
DO $$
DECLARE t bigint := 200000000002; r_pack bigint; r_out bigint; u_pack bigint; u_out bigint; t_orders bigint; t_samples bigint; t_delivery bigint;
BEGIN
  DELETE FROM fnd_inbox_messages WHERE tenant_id = t;
  INSERT INTO fnd_roles (tenant_id, role_name, role_audience) VALUES (t, 'zz Packer', 'TENANT') RETURNING role_id INTO r_pack;
  INSERT INTO fnd_roles (tenant_id, role_name, role_audience) VALUES (t, 'zz Outsider', 'TENANT') RETURNING role_id INTO r_out;
  INSERT INTO fnd_role_area_access (tenant_id, role_id, area_key, can_read, can_write) VALUES (t, r_pack, 'organizer.inbox', true, true),
    (t, r_out, 'orders.enter', true, true);
  INSERT INTO fnd_users (tenant_id, auth_user_id, user_name, user_type) VALUES (t, gen_random_uuid(), 'zz packer', 'TENANCY_USER') RETURNING user_id INTO u_pack;
  INSERT INTO fnd_users (tenant_id, auth_user_id, user_name, user_type) VALUES (t, gen_random_uuid(), 'zz outsider', 'TENANCY_USER') RETURNING user_id INTO u_out;
  INSERT INTO fnd_user_tenants (tenant_id, user_id) VALUES (t, u_pack), (t, u_out);
  INSERT INTO fnd_user_roles (tenant_id, user_id, role_id) VALUES (t, u_pack, r_pack), (t, u_out, r_out);

  SELECT inbox_topic_id INTO t_orders FROM fnd_inbox_topics WHERE tenant_id = t AND topic_name = 'Orders';
  SELECT inbox_topic_id INTO t_samples FROM fnd_inbox_topics WHERE tenant_id = t AND topic_name = 'Samples';
  SELECT inbox_topic_id INTO t_delivery FROM fnd_inbox_topics WHERE tenant_id = t AND topic_name = 'Delivery';
  DELETE FROM fnd_inbox_topic_roles WHERE tenant_id = t;
  INSERT INTO fnd_inbox_topic_roles (tenant_id, inbox_topic_id, role_id) VALUES (t, t_orders, r_pack);

  INSERT INTO _ids VALUES ('u_pack', u_pack), ('u_out', u_out), ('r_pack', r_pack), ('t_orders', t_orders), ('t_samples', t_samples), ('t_delivery', t_delivery);
  WITH x AS (INSERT INTO fnd_inbox_messages (tenant_id, inbox_topic_id, source, sender_name, company_name, email, message_text, order_reference, received_at)
    VALUES (t, t_orders, 'WEBSITE', 'Ann Orders', 'Cafe One', 'ann@zz.test', 'Where is my order', '999999999', now() - interval '4 min') RETURNING inbox_message_id) INSERT INTO _ids SELECT 'm1', inbox_message_id FROM x;
  WITH x AS (INSERT INTO fnd_inbox_messages (tenant_id, inbox_topic_id, source, sender_name, email, message_text, received_at)
    VALUES (t, t_samples, 'WEBSITE', 'Bob Samples', 'bob@zz.test', E'Samples please\nsecond line', now() - interval '3 min') RETURNING inbox_message_id) INSERT INTO _ids SELECT 'm2', inbox_message_id FROM x;
  WITH x AS (INSERT INTO fnd_inbox_messages (tenant_id, inbox_topic_id, source, sender_name, email, message_text, assigned_user_id, received_at)
    VALUES (t, t_delivery, 'WEBSITE', 'Cy Delivery', 'cy@zz.test', 'Late truck', u_pack, now() - interval '2 min') RETURNING inbox_message_id) INSERT INTO _ids SELECT 'm3', inbox_message_id FROM x;
  WITH x AS (INSERT INTO fnd_inbox_messages (tenant_id, inbox_topic_id, source, sender_name, email, phone, message_text, reply_preference, message_status, received_at)
    VALUES (t, t_samples, 'WEBSITE', 'Di Call', 'di@zz.test', '201', 'Call me', 'CALL', 'ARCHIVED', now() - interval '1 min') RETURNING inbox_message_id) INSERT INTO _ids SELECT 'm4', inbox_message_id FROM x;
END $$;

-- ── administrator: sees everything; "for me" is unassigned messages on topics with no roles ──
SELECT FROM pg_temp.as_user(200000174045);
SET LOCAL ROLE authenticated;
DO $$
DECLARE j jsonb;
BEGIN
  j := fnd_inbox_get(200000000002, 'ALL');
  INSERT INTO _t VALUES ('admin: All shows the 3 open messages, newest first', pg_temp.ids(j) = ARRAY[pg_temp.id('m1'), pg_temp.id('m2'), pg_temp.id('m3')]
    AND (j->'messages'->0->>'inbox_message_id')::bigint = pg_temp.id('m3'));
  INSERT INTO _t VALUES ('admin: For me = unassigned on a topic with no roles', pg_temp.ids(fnd_inbox_get(200000000002, 'MINE')) = ARRAY[pg_temp.id('m2')]);
  INSERT INTO _t VALUES ('admin: Archived view', pg_temp.ids(fnd_inbox_get(200000000002, 'ARCHIVED')) = ARRAY[pg_temp.id('m4')]);
  INSERT INTO _t VALUES ('admin: Unassigned view', pg_temp.ids(fnd_inbox_get(200000000002, 'UNASSIGNED')) = ARRAY[pg_temp.id('m1'), pg_temp.id('m2')]);
  INSERT INTO _t VALUES ('admin: topic view', pg_temp.ids(fnd_inbox_get(200000000002, 'TOPIC', pg_temp.id('t_orders'))) = ARRAY[pg_temp.id('m1')]);
  INSERT INTO _t VALUES ('admin: search by company', pg_temp.ids(fnd_inbox_get(200000000002, 'ALL', NULL, 'cafe ONE')) = ARRAY[pg_temp.id('m1')]);
  INSERT INTO _t VALUES ('counts of new messages per view', j->'counts' = '{"MINE": 1, "ME": 0, "ALL": 3, "UNASSIGNED": 2, "CALL": 0}'::jsonb);
  INSERT INTO _t VALUES ('topic new counts', (SELECT (e->>'new_count')::int FROM jsonb_array_elements(j->'topics') e WHERE e->>'topic_name' = 'Samples') = 1);
  INSERT INTO _t VALUES ('staff to assign: administrator and packer, not the outsider',
    j->'staff' @> jsonb_build_array(jsonb_build_object('user_id', pg_temp.id('u_pack')), jsonb_build_object('user_id', 200000174045))
    AND NOT j->'staff' @> jsonb_build_array(jsonb_build_object('user_id', pg_temp.id('u_out'))));
  INSERT INTO _t VALUES ('message shows topic, assigned name and who sees it',
    (SELECT e->>'topic_name' = 'Orders' AND e->>'seen_by' = 'zz Packer' FROM jsonb_array_elements(j->'messages') e WHERE (e->>'inbox_message_id')::bigint = pg_temp.id('m1'))
    AND (SELECT e->>'assigned_name' = 'zz packer' FROM jsonb_array_elements(j->'messages') e WHERE (e->>'inbox_message_id')::bigint = pg_temp.id('m3')));
  j := fnd_inbox_badge_get(200000000002);
  INSERT INTO _t VALUES ('admin badge: 1 new, first line only', (j->>'enabled')::boolean AND (j->>'new_count')::int = 1
    AND j->'latest'->0->>'first_line' = 'Samples please');
  INSERT INTO _t VALUES ('unknown view refused', pg_temp.refused($q$SELECT fnd_inbox_get(200000000002, 'NOPE')$q$, 'Unknown view'));
END $$;
RESET ROLE;

-- ── packer: sees Orders (role) and the message assigned to them; not Samples ──
SELECT FROM pg_temp.as_user(pg_temp.id('u_pack'));
SET LOCAL ROLE authenticated;
DO $$
DECLARE j jsonb;
BEGIN
  INSERT INTO _t VALUES ('packer: All = role topic + assigned', pg_temp.ids(fnd_inbox_get(200000000002, 'ALL')) = ARRAY[pg_temp.id('m1'), pg_temp.id('m3')]);
  INSERT INTO _t VALUES ('packer: Assigned to me', pg_temp.ids(fnd_inbox_get(200000000002, 'ME')) = ARRAY[pg_temp.id('m3')]);
  INSERT INTO _t VALUES ('packer badge: 2 new', (fnd_inbox_badge_get(200000000002)->>'new_count')::int = 2);
  INSERT INTO _t VALUES ('packer cannot change a message they do not see',
    pg_temp.refused(format($q$SELECT fnd_inbox_message_update(200000000002, %s, '{"message_status": "READ"}')$q$, pg_temp.id('m2')), 'Message not found'));
  j := fnd_inbox_message_update(200000000002, pg_temp.id('m1'), jsonb_build_object('message_status', 'READ', 'assigned_user_id', pg_temp.id('u_pack')));
  INSERT INTO _t VALUES ('packer marks read and takes it', j->>'message_status' = 'READ' AND (j->>'assigned_user_id')::bigint = pg_temp.id('u_pack'));
  INSERT INTO _t VALUES ('badge drops to 1 after reading', (fnd_inbox_badge_get(200000000002)->>'new_count')::int = 1);
  INSERT INTO _t VALUES ('cannot assign to someone without the inbox',
    pg_temp.refused(format($q$SELECT fnd_inbox_message_update(200000000002, %s, '{"assigned_user_id": %s}')$q$, pg_temp.id('m1'), pg_temp.id('u_out')), 'Choose a staff member who uses the inbox'));
  INSERT INTO _t VALUES ('unknown status refused',
    pg_temp.refused(format($q$SELECT fnd_inbox_message_update(200000000002, %s, '{"message_status": "GONE"}')$q$, pg_temp.id('m1')), 'Unknown status'));
  INSERT INTO _t VALUES ('packer cannot see the topics setup', pg_temp.refused($q$SELECT fnd_inbox_topics_get(200000000002)$q$, 'You are not allowed%'));
  INSERT INTO _t VALUES ('packer cannot read the table directly', NOT EXISTS (SELECT 1 FROM fnd_inbox_messages));
END $$;
RESET ROLE;
INSERT INTO _t VALUES ('read state and assignment saved with who changed it', EXISTS (SELECT 1 FROM fnd_inbox_messages WHERE inbox_message_id = pg_temp.id('m1')
  AND message_status = 'READ' AND assigned_user_id = pg_temp.id('u_pack') AND updated_by = pg_temp.id('u_pack')));

-- ── outsider: no inbox access ──
SELECT FROM pg_temp.as_user(pg_temp.id('u_out'));
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  INSERT INTO _t VALUES ('outsider: inbox refused', pg_temp.refused($q$SELECT fnd_inbox_get(200000000002, 'MINE')$q$, 'You do not have access to the inbox'));
  INSERT INTO _t VALUES ('outsider: badge disabled, no error', fnd_inbox_badge_get(200000000002) = '{"enabled": false, "new_count": 0, "latest": []}'::jsonb);
END $$;
RESET ROLE;

-- ── Inbox Topics setup (administrator) ──
SELECT FROM pg_temp.as_user(200000174045);
SET LOCAL ROLE authenticated;
DO $$
DECLARE j jsonb; topics jsonb; kept jsonb;
BEGIN
  j := fnd_inbox_topics_get(200000000002);
  INSERT INTO _t VALUES ('topics setup lists the 6 topics with roles and counts', jsonb_array_length(j->'topics') = 6
    AND (SELECT e->'role_ids' = jsonb_build_array(pg_temp.id('r_pack')) AND (e->>'message_count')::int = 1 FROM jsonb_array_elements(j->'topics') e WHERE e->>'topic_name' = 'Orders')
    AND j->'roles' @> jsonb_build_array(jsonb_build_object('role_name', 'zz Packer')) AND NOT j->'roles' @> '[{"role_name": "Customer Staff"}]');
  topics := j->'topics';
  -- drop Billing / invoices (no messages), swap the first two names' order, add a new topic with the packer role
  kept := (SELECT jsonb_agg(e ORDER BY CASE e->>'topic_name' WHEN 'Orders' THEN 0 ELSE ord END) FROM jsonb_array_elements(topics) WITH ORDINALITY x(e, ord) WHERE e->>'topic_name' <> 'Billing / invoices')
          || jsonb_build_array(jsonb_build_object('inbox_topic_id', null, 'topic_name', 'Wholesale', 'for_website', true, 'for_portal', false,
               'asks_order_number', false, 'requires_company', true, 'send_to', ' A@ZZ.test , b@zz.test', 'role_ids', jsonb_build_array(pg_temp.id('r_pack')), 'is_active', true));
  j := fnd_inbox_topics_save(200000000002, kept);
  INSERT INTO _t VALUES ('save: order, delete unused, add new with roles and tidy addresses', jsonb_array_length(j->'topics') = 6
    AND j->'topics'->0->>'topic_name' = 'Orders' AND j->'topics'->5->>'topic_name' = 'Wholesale'
    AND j->'topics'->5->>'send_to' = 'a@zz.test, b@zz.test' AND j->'topics'->5->'role_ids' = jsonb_build_array(pg_temp.id('r_pack'))
    AND NOT j->'topics' @> '[{"topic_name": "Billing / invoices"}]');
  INSERT INTO _t VALUES ('save: a topic with messages cannot be deleted', pg_temp.refused(format($q$SELECT fnd_inbox_topics_save(200000000002, %L)$q$,
    (SELECT jsonb_agg(e) FROM jsonb_array_elements(j->'topics') e WHERE e->>'topic_name' <> 'Samples')), 'A topic with messages cannot be deleted%'));
  INSERT INTO _t VALUES ('save: duplicate names refused', pg_temp.refused(format($q$SELECT fnd_inbox_topics_save(200000000002, %L)$q$,
    j->'topics' || jsonb_build_array(jsonb_build_object('topic_name', 'orders '))), 'Two topics have the same name'));
  INSERT INTO _t VALUES ('save: bad address refused', pg_temp.refused(format($q$SELECT fnd_inbox_topics_save(200000000002, %L)$q$,
    jsonb_set(j->'topics', '{0,send_to}', '"nope"')), 'Also email for "Orders" has an address that is not valid'));
  INSERT INTO _t VALUES ('save: names can swap between rows', jsonb_array_length(fnd_inbox_topics_save(200000000002,
    jsonb_set(jsonb_set(j->'topics', '{0,topic_name}', to_jsonb(j->'topics'->1->>'topic_name')), '{1,topic_name}', '"Orders"'))->'topics') = 6);
END $$;
RESET ROLE;
INSERT INTO _t VALUES ('public form follows the new order', fnd_inbox_topics_public('alpinebakerynj', 'WEBSITE')->1->>'topic_name' = 'Orders');

INSERT INTO _t VALUES ('anon cannot run the inbox functions', NOT has_function_privilege('anon', 'bps.fnd_inbox_get(bigint,text,bigint,text)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'bps.fnd_inbox_is_admin(bigint,bigint)', 'EXECUTE'));

SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name AS result FROM _t;
DO $$
DECLARE bad int; total int;
BEGIN
  SELECT count(*) FILTER (WHERE ok IS NOT TRUE), count(*) INTO bad, total FROM _t;
  IF bad > 0 THEN RAISE EXCEPTION '% of % inbox staff tests failed', bad, total; END IF;
  RAISE NOTICE 'all % inbox staff tests passed', total;
END $$;
ROLLBACK;
