-- ============================================================
-- Organizer › Inbox (staff side of the inbox; migration add_inbox_messages.sql). Owner approved mockup
-- docs/design/mockups/inbox.html (2026-12-02).
-- Who sees a message: company administrators (a system tenant role), the staff member it is assigned to, and the roles
-- set on its topic (fnd_inbox_topic_roles). A topic with no roles: administrators only. Read state is shared: once
-- anyone opens a NEW message it is READ for everyone, like a shared mailbox.
--   fnd_inbox_is_admin       the caller holds a system role of the tenant (Company Administrator)
--   fnd_inbox_sees           may the caller see this message
--   fnd_inbox_for_me         the message is for the caller: assigned to them, a topic role of theirs, or (administrators)
--                            unassigned on a topic with no roles. Drives the default view, the badge and the Dashboard.
--   fnd_inbox_get            the screen: messages of a view, counts per view and topic, topics, staff to assign
--   fnd_inbox_badge_get      top bar and Dashboard: new messages for the caller and the latest 5 (no access: enabled false)
--   fnd_inbox_message_update status (NEW / READ / ARCHIVED), assigned staff member, topic
--   fnd_inbox_topics_get / fnd_inbox_topics_save   Admin › Company Settings › Inbox Topics (admin.channels)
-- ============================================================

CREATE OR REPLACE FUNCTION bps.fnd_inbox_is_admin(p_tenant_id bigint, p_user_id bigint)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path TO 'bps', 'public'
AS $function$
    SELECT EXISTS (SELECT 1 FROM fnd_user_roles ur JOIN fnd_roles r ON r.role_id = ur.role_id
                    WHERE ur.tenant_id = p_tenant_id AND ur.user_id = p_user_id AND r.is_system AND r.is_active
                      AND r.role_audience = 'TENANT');
$function$;
REVOKE EXECUTE ON FUNCTION bps.fnd_inbox_is_admin(bigint, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION bps.fnd_inbox_is_admin(bigint, bigint) TO service_role, bps_dev;

CREATE OR REPLACE FUNCTION bps.fnd_inbox_for_me(m bps.fnd_inbox_messages, p_user_id bigint, p_admin boolean)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path TO 'bps', 'public'
AS $function$
    SELECT m.assigned_user_id IS NOT DISTINCT FROM p_user_id AND p_user_id IS NOT NULL
        OR EXISTS (SELECT 1 FROM fnd_inbox_topic_roles tr JOIN fnd_user_roles ur ON ur.role_id = tr.role_id AND ur.user_id = p_user_id
                    WHERE tr.inbox_topic_id = m.inbox_topic_id)
        OR (p_admin AND m.assigned_user_id IS NULL
            AND NOT EXISTS (SELECT 1 FROM fnd_inbox_topic_roles tr WHERE tr.inbox_topic_id = m.inbox_topic_id));
$function$;
REVOKE EXECUTE ON FUNCTION bps.fnd_inbox_for_me(bps.fnd_inbox_messages, bigint, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION bps.fnd_inbox_for_me(bps.fnd_inbox_messages, bigint, boolean) TO service_role, bps_dev;

CREATE OR REPLACE FUNCTION bps.fnd_inbox_sees(m bps.fnd_inbox_messages, p_user_id bigint, p_admin boolean)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path TO 'bps', 'public'
AS $function$
    SELECT p_admin OR bps.fnd_inbox_for_me(m, p_user_id, false);
$function$;
REVOKE EXECUTE ON FUNCTION bps.fnd_inbox_sees(bps.fnd_inbox_messages, bigint, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION bps.fnd_inbox_sees(bps.fnd_inbox_messages, bigint, boolean) TO service_role, bps_dev;

-- One message for the screen.
CREATE OR REPLACE FUNCTION bps.fnd_inbox_message_json(m bps.fnd_inbox_messages)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path TO 'bps', 'public'
AS $function$
    SELECT jsonb_build_object(
      'inbox_message_id', m.inbox_message_id, 'source', m.source, 'message_status', m.message_status,
      'inbox_topic_id', m.inbox_topic_id, 'topic_name', tp.topic_name,
      'sender_name', m.sender_name, 'company_name', m.company_name, 'email', m.email, 'phone', m.phone,
      'message_text', m.message_text, 'is_current_customer', m.is_current_customer,
      'order_reference', m.order_reference,
      'order_id', (SELECT o.order_id FROM om_orders o WHERE o.tenant_id = m.tenant_id AND m.order_reference IS NOT NULL
                     AND o.order_number::text = btrim(m.order_reference) ORDER BY o.order_id DESC LIMIT 1),
      'reply_preference', m.reply_preference, 'best_time_to_call', m.best_time_to_call,
      'customer_id', m.customer_id,
      'customer_label', (SELECT c.customer_name || COALESCE(' (' || c.customer_number || ')', '') FROM fnd_customers c WHERE c.customer_id = m.customer_id),
      'assigned_user_id', m.assigned_user_id, 'assigned_name', (SELECT u.user_name FROM fnd_users u WHERE u.user_id = m.assigned_user_id),
      'emailed_to', m.emailed_to, 'email_error', m.email_error, 'received_at', m.received_at,
      'seen_by', (SELECT string_agg(r.role_name, ', ' ORDER BY r.role_name) FROM fnd_inbox_topic_roles tr JOIN fnd_roles r ON r.role_id = tr.role_id
                   WHERE tr.inbox_topic_id = m.inbox_topic_id))
      FROM (SELECT 1) one LEFT JOIN fnd_inbox_topics tp ON tp.inbox_topic_id = m.inbox_topic_id;
$function$;
REVOKE EXECUTE ON FUNCTION bps.fnd_inbox_message_json(bps.fnd_inbox_messages) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION bps.fnd_inbox_message_json(bps.fnd_inbox_messages) TO service_role, bps_dev;

-- The screen. p_view: MINE (default: for me and my roles), ME (assigned to me), ALL, UNASSIGNED, CALL (call backs),
-- ARCHIVED, or TOPIC with p_topic_id. Not archived except in ARCHIVED. p_search: name, company, email, order no.
-- Returns { messages: [...] newest first (300 at most), counts: { MINE, ME, ALL, UNASSIGNED, CALL } (new messages),
-- topics: [{ inbox_topic_id, topic_name, new_count }], staff: [{ user_id, user_name }], can_edit }.
CREATE OR REPLACE FUNCTION bps.fnd_inbox_get(p_tenant_id bigint, p_view text, p_topic_id bigint DEFAULT NULL, p_search text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_me    bigint := fnd_current_user_id();
    v_admin boolean;
    v_view  text := upper(COALESCE(NULLIF(btrim(p_view), ''), 'MINE'));
    v_q     text := NULLIF(lower(btrim(p_search)), '');
BEGIN
    PERFORM fnd_assert_active_tenant(p_tenant_id);
    IF v_me IS NULL OR NOT fnd_has_access('organizer.inbox', 'R') THEN
        RAISE EXCEPTION 'You do not have access to the inbox' USING ERRCODE = '42501';
    END IF;
    IF v_view NOT IN ('MINE', 'ME', 'ALL', 'UNASSIGNED', 'CALL', 'ARCHIVED', 'TOPIC') THEN RAISE EXCEPTION 'Unknown view'; END IF;
    v_admin := fnd_inbox_is_admin(p_tenant_id, v_me);

    RETURN (
      WITH vis AS (
        SELECT m.*, fnd_inbox_for_me(m, v_me, v_admin) AS for_me
          FROM fnd_inbox_messages m
         WHERE m.tenant_id = p_tenant_id AND m.parent_message_id IS NULL AND fnd_inbox_sees(m, v_me, v_admin)),
      open_ AS (SELECT * FROM vis WHERE message_status <> 'ARCHIVED')
      SELECT jsonb_build_object(
        'messages', COALESCE((
          SELECT jsonb_agg(fnd_inbox_message_json(x.m) ORDER BY x.received_at DESC)
            FROM (SELECT v AS m, v.received_at
                    FROM fnd_inbox_messages v JOIN vis ON vis.inbox_message_id = v.inbox_message_id
                   WHERE CASE v_view
                           WHEN 'ARCHIVED' THEN vis.message_status = 'ARCHIVED'
                           ELSE vis.message_status <> 'ARCHIVED' AND CASE v_view
                             WHEN 'MINE' THEN vis.for_me
                             WHEN 'ME' THEN vis.assigned_user_id = v_me
                             WHEN 'UNASSIGNED' THEN vis.assigned_user_id IS NULL
                             WHEN 'CALL' THEN vis.reply_preference = 'CALL'
                             WHEN 'TOPIC' THEN vis.inbox_topic_id = p_topic_id
                             ELSE true END END
                     AND (v_q IS NULL OR lower(concat_ws(' ', vis.sender_name, vis.company_name, vis.email, vis.order_reference)) LIKE '%' || v_q || '%')
                   ORDER BY v.received_at DESC LIMIT 300) x), '[]'::jsonb),
        'counts', jsonb_build_object(
          'MINE', (SELECT count(*) FROM open_ WHERE message_status = 'NEW' AND for_me),
          'ME', (SELECT count(*) FROM open_ WHERE message_status = 'NEW' AND assigned_user_id = v_me),
          'ALL', (SELECT count(*) FROM open_ WHERE message_status = 'NEW'),
          'UNASSIGNED', (SELECT count(*) FROM open_ WHERE message_status = 'NEW' AND assigned_user_id IS NULL),
          'CALL', (SELECT count(*) FROM open_ WHERE message_status = 'NEW' AND reply_preference = 'CALL')),
        'topics', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('inbox_topic_id', t.inbox_topic_id, 'topic_name', t.topic_name,
                   'new_count', (SELECT count(*) FROM open_ o WHERE o.inbox_topic_id = t.inbox_topic_id AND o.message_status = 'NEW'))
                   ORDER BY t.display_order, t.topic_name)
            FROM fnd_inbox_topics t WHERE t.tenant_id = p_tenant_id AND (t.is_active OR EXISTS (SELECT 1 FROM vis WHERE vis.inbox_topic_id = t.inbox_topic_id))), '[]'::jsonb),
        'staff', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('user_id', u.user_id, 'user_name', u.user_name) ORDER BY u.user_name)
            FROM fnd_users u
           WHERE u.user_type = 'TENANCY_USER' AND u.is_active
             AND EXISTS (SELECT 1 FROM fnd_user_tenants ut WHERE ut.user_id = u.user_id AND ut.tenant_id = p_tenant_id)
             AND EXISTS (SELECT 1 FROM fnd_user_roles ur JOIN fnd_role_area_access ra ON ra.role_id = ur.role_id
                          WHERE ur.user_id = u.user_id AND ur.tenant_id = p_tenant_id AND ra.area_key = 'organizer.inbox')), '[]'::jsonb),
        'can_edit', fnd_has_access('organizer.inbox', 'W')));
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.fnd_inbox_get(bigint, text, bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.fnd_inbox_get(bigint, text, bigint, text) TO authenticated, service_role, bps_dev;

-- Top bar envelope and Dashboard panel: { enabled, new_count, latest: [5 newest new messages for me] }.
-- Never raises for a missing access: it answers enabled false, so every page can ask.
CREATE OR REPLACE FUNCTION bps.fnd_inbox_badge_get(p_tenant_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_me    bigint := fnd_current_user_id();
    v_admin boolean;
BEGIN
    IF v_me IS NULL OR p_tenant_id IS DISTINCT FROM fnd_active_tenant_id() OR NOT fnd_has_access('organizer.inbox', 'R') THEN
        RETURN jsonb_build_object('enabled', false, 'new_count', 0, 'latest', '[]'::jsonb);
    END IF;
    v_admin := fnd_inbox_is_admin(p_tenant_id, v_me);
    RETURN (
      WITH mine AS (
        SELECT m.* FROM fnd_inbox_messages m
         WHERE m.tenant_id = p_tenant_id AND m.message_status = 'NEW' AND m.parent_message_id IS NULL AND fnd_inbox_for_me(m, v_me, v_admin))
      SELECT jsonb_build_object('enabled', true, 'new_count', (SELECT count(*) FROM mine),
        'latest', COALESCE((SELECT jsonb_agg(jsonb_build_object('inbox_message_id', x.inbox_message_id, 'sender_name', x.sender_name,
                   'company_name', x.company_name, 'topic_name', x.topic_name, 'reply_preference', x.reply_preference,
                   'received_at', x.received_at, 'first_line', split_part(x.message_text, E'\n', 1)) ORDER BY x.received_at DESC)
                  FROM (SELECT mine.*, t.topic_name FROM mine LEFT JOIN fnd_inbox_topics t ON t.inbox_topic_id = mine.inbox_topic_id
                         ORDER BY mine.received_at DESC LIMIT 5) x), '[]'::jsonb)));
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.fnd_inbox_badge_get(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.fnd_inbox_badge_get(bigint) TO authenticated, service_role, bps_dev;

-- Changes one message the caller sees: p_changes { message_status?: NEW | READ | ARCHIVED, assigned_user_id?: id | null,
-- inbox_topic_id? }; only the keys sent. Opening a NEW message sends READ. Needs organizer.inbox write.
-- The staff member must be one who can use the inbox. Returns the message (fnd_inbox_message_json).
CREATE OR REPLACE FUNCTION bps.fnd_inbox_message_update(p_tenant_id bigint, p_inbox_message_id bigint, p_changes jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_me    bigint := fnd_current_user_id();
    v_admin boolean;
    m       fnd_inbox_messages%ROWTYPE;
    v_user  bigint;
BEGIN
    PERFORM fnd_assert_active_tenant(p_tenant_id);
    IF v_me IS NULL OR NOT fnd_has_access('organizer.inbox', 'W') THEN
        RAISE EXCEPTION 'You are not allowed to change inbox messages' USING ERRCODE = '42501';
    END IF;
    v_admin := fnd_inbox_is_admin(p_tenant_id, v_me);
    SELECT * INTO m FROM fnd_inbox_messages WHERE inbox_message_id = p_inbox_message_id AND tenant_id = p_tenant_id FOR UPDATE;
    IF NOT FOUND OR NOT fnd_inbox_sees(m, v_me, v_admin) THEN RAISE EXCEPTION 'Message not found'; END IF;

    IF p_changes ? 'message_status' THEN
        IF upper(p_changes->>'message_status') NOT IN ('NEW', 'READ', 'ARCHIVED') THEN RAISE EXCEPTION 'Unknown status'; END IF;
        m.message_status := upper(p_changes->>'message_status');
    END IF;
    IF p_changes ? 'assigned_user_id' THEN
        v_user := NULLIF(p_changes->>'assigned_user_id', '')::bigint;
        IF v_user IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM fnd_users u JOIN fnd_user_tenants ut ON ut.user_id = u.user_id AND ut.tenant_id = p_tenant_id
             WHERE u.user_id = v_user AND u.is_active AND u.user_type = 'TENANCY_USER'
               AND EXISTS (SELECT 1 FROM fnd_user_roles ur JOIN fnd_role_area_access ra ON ra.role_id = ur.role_id
                            WHERE ur.user_id = u.user_id AND ur.tenant_id = p_tenant_id AND ra.area_key = 'organizer.inbox')) THEN
            RAISE EXCEPTION 'Choose a staff member who uses the inbox';
        END IF;
        m.assigned_user_id := v_user;
    END IF;
    IF p_changes ? 'inbox_topic_id' THEN
        IF NOT EXISTS (SELECT 1 FROM fnd_inbox_topics WHERE inbox_topic_id = (p_changes->>'inbox_topic_id')::bigint AND tenant_id = p_tenant_id) THEN
            RAISE EXCEPTION 'Unknown topic';
        END IF;
        m.inbox_topic_id := (p_changes->>'inbox_topic_id')::bigint;
    END IF;
    UPDATE fnd_inbox_messages SET message_status = m.message_status, assigned_user_id = m.assigned_user_id,
                                  inbox_topic_id = m.inbox_topic_id, updated_at = now(), updated_by = v_me
     WHERE inbox_message_id = m.inbox_message_id;
    RETURN fnd_inbox_message_json(m);
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.fnd_inbox_message_update(bigint, bigint, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.fnd_inbox_message_update(bigint, bigint, jsonb) TO authenticated, service_role, bps_dev;

-- Admin › Company Settings › Inbox Topics: { topics: [{ inbox_topic_id, topic_name, for_website, for_portal,
-- asks_order_number, requires_company, send_to, role_ids, message_count, is_active }], roles: [{ role_id, role_name }] }.
CREATE OR REPLACE FUNCTION bps.fnd_inbox_topics_get(p_tenant_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'bps', 'public'
AS $function$
BEGIN
    PERFORM fnd_assert_active_tenant(p_tenant_id);
    IF NOT fnd_has_access('admin.channels', 'R') THEN
        RAISE EXCEPTION 'You are not allowed to see the inbox topics' USING ERRCODE = '42501';
    END IF;
    RETURN jsonb_build_object(
      'topics', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('inbox_topic_id', t.inbox_topic_id, 'topic_name', t.topic_name, 'for_website', t.for_website,
                 'for_portal', t.for_portal, 'asks_order_number', t.asks_order_number, 'requires_company', t.requires_company,
                 'send_to', t.send_to, 'is_active', t.is_active,
                 'role_ids', COALESCE((SELECT jsonb_agg(tr.role_id ORDER BY tr.role_id) FROM fnd_inbox_topic_roles tr WHERE tr.inbox_topic_id = t.inbox_topic_id), '[]'::jsonb),
                 'message_count', (SELECT count(*) FROM fnd_inbox_messages m WHERE m.inbox_topic_id = t.inbox_topic_id))
                 ORDER BY t.display_order, t.topic_name)
          FROM fnd_inbox_topics t WHERE t.tenant_id = p_tenant_id), '[]'::jsonb),
      'roles', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('role_id', r.role_id, 'role_name', r.role_name) ORDER BY r.role_name)
          FROM fnd_roles r WHERE r.tenant_id = p_tenant_id AND r.role_audience = 'TENANT' AND r.is_active), '[]'::jsonb),
      'can_edit', fnd_has_access('admin.channels', 'W'));
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.fnd_inbox_topics_get(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.fnd_inbox_topics_get(bigint) TO authenticated, service_role, bps_dev;

-- Saves the whole list in order (the first is the Contact us form's default). Each topic { inbox_topic_id (null = new),
-- topic_name, for_website, for_portal, asks_order_number, requires_company, send_to, role_ids, is_active }. A topic left
-- out is deleted, which is refused when messages use it (clear Active instead). Names unique; send_to a comma separated
-- list of emails. Needs admin.channels write. Returns fnd_inbox_topics_get.
CREATE OR REPLACE FUNCTION bps.fnd_inbox_topics_save(p_tenant_id bigint, p_topics jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_me   bigint := fnd_current_user_id();
    t      jsonb;
    i      int := 0;
    v_id   bigint;
    v_name text;
    v_send text;
    v_keep bigint[] := '{}';
BEGIN
    PERFORM fnd_assert_active_tenant(p_tenant_id);
    IF NOT fnd_has_access('admin.channels', 'W') THEN
        RAISE EXCEPTION 'You are not allowed to change the inbox topics' USING ERRCODE = '42501';
    END IF;
    IF jsonb_typeof(p_topics) <> 'array' OR jsonb_array_length(p_topics) = 0 THEN RAISE EXCEPTION 'Keep at least one topic'; END IF;
    IF (SELECT count(DISTINCT lower(btrim(x->>'topic_name'))) FROM jsonb_array_elements(p_topics) x) <> jsonb_array_length(p_topics) THEN
        RAISE EXCEPTION 'Two topics have the same name';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_topics) x WHERE COALESCE((x->>'is_active')::boolean, true) AND COALESCE((x->>'for_website')::boolean, true)) THEN
        RAISE EXCEPTION 'Keep at least one active topic on the website';
    END IF;

    -- topics left out
    IF EXISTS (SELECT 1 FROM fnd_inbox_topics tp JOIN fnd_inbox_messages m ON m.inbox_topic_id = tp.inbox_topic_id
                WHERE tp.tenant_id = p_tenant_id
                  AND tp.inbox_topic_id NOT IN (SELECT (x->>'inbox_topic_id')::bigint FROM jsonb_array_elements(p_topics) x WHERE x->>'inbox_topic_id' IS NOT NULL)) THEN
        RAISE EXCEPTION 'A topic with messages cannot be deleted: clear Active instead';
    END IF;

    FOR t IN SELECT x FROM jsonb_array_elements(p_topics) x LOOP
        i := i + 1;
        v_name := NULLIF(btrim(t->>'topic_name'), '');
        IF v_name IS NULL THEN RAISE EXCEPTION 'Topic % has no name', i; END IF;
        IF length(v_name) > 60 THEN RAISE EXCEPTION 'Topic name "%" is too long (60 characters at most)', v_name; END IF;
        v_send := NULLIF(array_to_string(ARRAY(SELECT lower(btrim(a)) FROM unnest(string_to_array(COALESCE(t->>'send_to', ''), ',')) a WHERE btrim(a) <> ''), ', '), '');
        IF EXISTS (SELECT 1 FROM unnest(string_to_array(COALESCE(v_send, ''), ',')) a WHERE btrim(a) <> '' AND btrim(a) !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') THEN
            RAISE EXCEPTION 'Also email for "%" has an address that is not valid', v_name;
        END IF;
        v_id := NULLIF(t->>'inbox_topic_id', '')::bigint;
        IF v_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fnd_inbox_topics WHERE inbox_topic_id = v_id AND tenant_id = p_tenant_id) THEN
            RAISE EXCEPTION 'Unknown topic';
        END IF;
        IF v_id IS NULL THEN
            INSERT INTO fnd_inbox_topics (tenant_id, topic_name, display_order, created_by, updated_by) VALUES (p_tenant_id, '~' || gen_random_uuid(), i, v_me, v_me)
            RETURNING inbox_topic_id INTO v_id;
        END IF;
        v_keep := v_keep || v_id;
        -- names may swap between rows: park them first, set below
        UPDATE fnd_inbox_topics SET topic_name = '~' || inbox_topic_id WHERE inbox_topic_id = v_id;
    END LOOP;
    DELETE FROM fnd_inbox_topics WHERE tenant_id = p_tenant_id AND NOT (inbox_topic_id = ANY (v_keep));

    i := 0;
    FOR t IN SELECT x FROM jsonb_array_elements(p_topics) x LOOP
        i := i + 1;
        v_id := v_keep[i];
        v_send := NULLIF(array_to_string(ARRAY(SELECT lower(btrim(a)) FROM unnest(string_to_array(COALESCE(t->>'send_to', ''), ',')) a WHERE btrim(a) <> ''), ', '), '');
        UPDATE fnd_inbox_topics SET topic_name = btrim(t->>'topic_name'), display_order = i,
               for_website = COALESCE((t->>'for_website')::boolean, true), for_portal = COALESCE((t->>'for_portal')::boolean, true),
               asks_order_number = COALESCE((t->>'asks_order_number')::boolean, false),
               requires_company = COALESCE((t->>'requires_company')::boolean, false),
               send_to = v_send, is_active = COALESCE((t->>'is_active')::boolean, true), updated_at = now(), updated_by = v_me
         WHERE inbox_topic_id = v_id;
        DELETE FROM fnd_inbox_topic_roles WHERE inbox_topic_id = v_id;
        INSERT INTO fnd_inbox_topic_roles (tenant_id, inbox_topic_id, role_id, created_by)
        SELECT p_tenant_id, v_id, r.role_id, v_me FROM fnd_roles r
         WHERE r.tenant_id = p_tenant_id AND r.role_audience = 'TENANT'
           AND r.role_id IN (SELECT (x #>> '{}')::bigint FROM jsonb_array_elements(COALESCE(t->'role_ids', '[]'::jsonb)) x);
    END LOOP;
    RETURN fnd_inbox_topics_get(p_tenant_id);
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.fnd_inbox_topics_save(bigint, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.fnd_inbox_topics_save(bigint, jsonb) TO authenticated, service_role, bps_dev;
