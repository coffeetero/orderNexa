-- Inbox (migration add_inbox_messages.sql). The public Contact us form on a company's site calls these through the
-- server (service role): the company comes from the site's address (tenant slug), never from the form.

-- Topics a form lists ("What is this about?"), in order. p_source: WEBSITE or PORTAL.
CREATE OR REPLACE FUNCTION bps.fnd_inbox_topics_public(p_tenant_slug text, p_source text)
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'bps', 'public'
AS $function$
    SELECT COALESCE(jsonb_agg(jsonb_build_object('inbox_topic_id', tp.inbox_topic_id, 'topic_name', tp.topic_name,
                                                  'asks_order_number', tp.asks_order_number, 'requires_company', tp.requires_company)
                              ORDER BY tp.display_order, tp.topic_name), '[]'::jsonb)
      FROM fnd_inbox_topics tp JOIN fnd_tenants t ON t.tenant_id = tp.tenant_id
     WHERE t.tenant_slug = lower(btrim(p_tenant_slug)) AND tp.is_active
       AND CASE upper(p_source) WHEN 'WEBSITE' THEN tp.for_website WHEN 'PORTAL' THEN tp.for_portal ELSE false END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.fnd_inbox_topics_public(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION bps.fnd_inbox_topics_public(text, text) TO service_role, bps_dev;

-- Saves a website message and says where to email it. p_form: { inbox_topic_id, name, company, email, phone, message,
-- current_customer (bool), order_reference, reply_preference (EMAIL | CALL), best_time_to_call }.
-- Refuses: unknown company or topic, missing name / email / message, no company on a topic that requires it, a bad email,
-- Call me back with no phone, text too long, and more than 5 messages from one address (client_ip_hash) or 3 from one
-- email in the last hour. The existing order number is kept on topics that ask for it or from a current customer.
-- The sender's email is matched to the company's registered customer contacts (active EMAIL contact points): a match
-- links the customer ("Known contact").
-- Returns { inbox_message_id, topic_name, tenant_name, known_customer, kept: {references kept}, send_to: [emails], sender } — send_to is the topic's
-- addresses, else the company's "Replies go to" address; sender is fnd_email_sender_get (the company's name and From).
CREATE OR REPLACE FUNCTION bps.fnd_inbox_message_submit(p_tenant_slug text, p_form jsonb, p_client_ip_hash text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_tenant   fnd_tenants%ROWTYPE;
    v_topic    fnd_inbox_topics%ROWTYPE;
    v_name     text := NULLIF(btrim(p_form->>'name'), '');
    v_company  text := NULLIF(btrim(p_form->>'company'), '');
    v_email    text := lower(NULLIF(btrim(p_form->>'email'), ''));
    v_phone    text := NULLIF(btrim(p_form->>'phone'), '');
    v_message  text := NULLIF(btrim(p_form->>'message'), '');
    v_current  boolean := COALESCE((p_form->>'current_customer')::boolean, false);
    v_order    text := NULLIF(btrim(p_form->>'order_reference'), '');
    v_reply    text := CASE WHEN upper(p_form->>'reply_preference') = 'CALL' THEN 'CALL' ELSE 'EMAIL' END;
    v_time     text := NULLIF(btrim(p_form->>'best_time_to_call'), '');
    v_customer bigint;
    v_known    text;
    v_send_to  text[];
    v_id       bigint;
BEGIN
    SELECT * INTO v_tenant FROM fnd_tenants WHERE tenant_slug = lower(btrim(p_tenant_slug));
    IF NOT FOUND THEN RAISE EXCEPTION 'Unknown company'; END IF;
    SELECT * INTO v_topic FROM fnd_inbox_topics
     WHERE inbox_topic_id = CASE WHEN p_form->>'inbox_topic_id' ~ '^\d{1,18}$' THEN (p_form->>'inbox_topic_id')::bigint END
       AND tenant_id = v_tenant.tenant_id AND is_active AND for_website;
    IF NOT FOUND THEN RAISE EXCEPTION 'Choose what your message is about'; END IF;
    IF v_name IS NULL THEN RAISE EXCEPTION 'Enter your name'; END IF;
    IF v_topic.requires_company AND v_company IS NULL THEN RAISE EXCEPTION 'Enter your company name'; END IF;
    IF v_email IS NULL OR v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'Enter a valid email address'; END IF;
    IF v_reply = 'CALL' AND v_phone IS NULL THEN RAISE EXCEPTION 'Enter your phone number so we can call you back'; END IF;
    IF v_message IS NULL THEN RAISE EXCEPTION 'Enter your message'; END IF;
    IF length(v_name) > 120 OR length(v_company) > 120 OR length(v_email) > 254 OR length(v_phone) > 40
       OR length(v_order) > 60 OR length(v_time) > 120 THEN
        RAISE EXCEPTION 'A field is too long';
    END IF;
    IF length(v_message) > 4000 THEN RAISE EXCEPTION 'The message is too long (4,000 characters at most)'; END IF;
    IF (p_client_ip_hash IS NOT NULL AND (SELECT count(*) FROM fnd_inbox_messages
          WHERE client_ip_hash = p_client_ip_hash AND received_at > now() - interval '1 hour') >= 5)
       OR (SELECT count(*) FROM fnd_inbox_messages
            WHERE tenant_id = v_tenant.tenant_id AND email = v_email AND received_at > now() - interval '1 hour') >= 3 THEN
        RAISE EXCEPTION 'Too many messages. Please try again later or call us.';
    END IF;
    IF NOT (v_topic.asks_order_number OR v_current) THEN v_order := NULL; END IF;
    IF v_reply <> 'CALL' THEN v_time := NULL; END IF;

    SELECT cu.customer_id, cu.customer_name || COALESCE(' (' || cu.customer_number || ')', '') INTO v_customer, v_known
      FROM fnd_contact_points cp
      JOIN fnd_contacts ct ON ct.contact_id = cp.contact_id AND ct.source_table = 'fnd_customers' AND ct.is_active
      JOIN fnd_customers cu ON cu.customer_id = ct.entity_id AND cu.is_active AND cu.tenant_id = v_tenant.tenant_id
     WHERE cp.tenant_id = v_tenant.tenant_id AND cp.type = 'EMAIL' AND cp.is_active AND lower(btrim(cp.value)) = v_email
     ORDER BY cp.can_send_orders DESC, cu.customer_id LIMIT 1;

    v_send_to := ARRAY(SELECT DISTINCT lower(btrim(a)) FROM unnest(string_to_array(COALESCE(NULLIF(btrim(v_topic.send_to), ''),
                                                                                          v_tenant.email_reply_to, ''), ',')) a
                        WHERE btrim(a) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$');

    INSERT INTO fnd_inbox_messages (tenant_id, inbox_topic_id, source, sender_name, company_name, email, phone, message_text,
                                    is_current_customer, order_reference, reply_preference, best_time_to_call,
                                    customer_id, assigned_user_id, client_ip_hash)
    VALUES (v_tenant.tenant_id, v_topic.inbox_topic_id, 'WEBSITE', v_name, v_company, v_email, v_phone, v_message,
            v_current, v_order, v_reply, v_time, v_customer, v_topic.assigned_user_id, NULLIF(btrim(p_client_ip_hash), ''))
    RETURNING inbox_message_id INTO v_id;

    RETURN jsonb_build_object('inbox_message_id', v_id, 'topic_name', v_topic.topic_name, 'tenant_name', v_tenant.tenant_name,
                              'known_customer', v_known, 'send_to', to_jsonb(v_send_to),
                              'kept', jsonb_build_object('order_reference', v_order, 'best_time_to_call', v_time),
                              'sender', fnd_email_sender_get(v_tenant.tenant_id, 'CUSTOMER_USER'));
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.fnd_inbox_message_submit(text, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION bps.fnd_inbox_message_submit(text, jsonb, text) TO service_role, bps_dev;

-- Records where the message was emailed, or why it was not.
CREATE OR REPLACE FUNCTION bps.fnd_inbox_message_emailed(p_inbox_message_id bigint, p_emailed_to text, p_email_error text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'bps', 'public'
AS $function$
    UPDATE fnd_inbox_messages SET emailed_to = NULLIF(btrim(p_emailed_to), ''), email_error = NULLIF(btrim(p_email_error), ''),
                                  updated_at = now()
     WHERE inbox_message_id = p_inbox_message_id;
$function$;
REVOKE EXECUTE ON FUNCTION bps.fnd_inbox_message_emailed(bigint, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION bps.fnd_inbox_message_emailed(bigint, text, text) TO service_role, bps_dev;
