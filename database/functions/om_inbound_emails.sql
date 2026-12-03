-- ============================================================
-- Email orders (backlog 20, phase 2): functions for emails posted by Postmark's inbound webhook.
-- Owner decisions 2026-12-01: only senders approved on a customer's email address are imported; an email from anyone else
-- is REFUSED as "Sender not registered" (no reply), shown in the Email tab where staff add the sender to a customer, and
-- deleted after 7 days (other emails after the tenant's retention, see om_inbound_emails_retention.sql); the subject is not used; the customer is the approved sender's customer (rows may leave Cus no
-- blank; a Cus no given must be inside the sender's account); every import waits for staff approval; an email after a production time's
-- cutoff is marked After cutoff. Files are read by the website (lib/orders/import-csv.ts) and imported through
-- om_order_import_upload.
-- ============================================================

-- ------------------------------------------------------------
-- om_inbound_email_process (internal)
-- Imports the order files of an email whose customer is known and sets its status:
--   IMPORTED (at least one import), REFUSED (order files that could not be imported; issue = the first reason),
--   NO_FILE (no order file attached). After cutoff when any import's production run cutoff (plus the customer's extra
--   minutes) is before the email was received. Runs as the caller: staff, or the trusted webhook path.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION bps.om_inbound_email_process(p_tenant_id bigint, p_email_id bigint)
RETURNS text
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_email   om_inbound_emails%ROWTYPE;
    v_att     record;
    v_res     jsonb;
    v_status  text;
    v_issue   text;
    v_top     bigint;
BEGIN
    IF NOT bps.fnd_is_tenant_staff(p_tenant_id) THEN
        RAISE EXCEPTION 'Only tenant staff can import orders';
    END IF;
    SELECT * INTO v_email FROM om_inbound_emails WHERE tenant_id = p_tenant_id AND inbound_email_id = p_email_id;
    IF v_email.inbound_email_id IS NULL THEN RAISE EXCEPTION 'Email not found'; END IF;
    IF v_email.customer_id IS NULL THEN RAISE EXCEPTION 'The email has no customer yet'; END IF;
    SELECT COALESCE(top_customer_id, customer_id) INTO v_top FROM fnd_customers WHERE customer_id = v_email.customer_id;


    FOR v_att IN SELECT * FROM om_inbound_email_attachments WHERE inbound_email_id = p_email_id AND order_file IS NOT NULL
                  ORDER BY attachment_id LOOP
        IF COALESCE(v_att.order_file ->> 'layout', '') <> 'standard' THEN
            UPDATE om_inbound_email_attachments SET read_error =
                   'The file has the six-column layout; emailed orders need the standard layout with production date and time (download the template from Import Orders)'
             WHERE attachment_id = v_att.attachment_id;
            CONTINUE;
        END IF;
        BEGIN
            v_res := bps.om_order_import_upload(p_tenant_id, v_att.order_file || jsonb_build_object(
                       'customer_id', v_top, 'sender_customer_id', v_email.customer_id, 'file_name', v_att.file_name));
            UPDATE om_order_imports SET inbound_email_id = p_email_id
             WHERE order_import_id IN (SELECT (x ->> 'order_import_id')::bigint FROM jsonb_array_elements(v_res -> 'file_imports') x);
            UPDATE om_inbound_email_attachments SET read_error = NULL WHERE attachment_id = v_att.attachment_id;
        EXCEPTION WHEN others THEN
            UPDATE om_inbound_email_attachments SET read_error = SQLERRM WHERE attachment_id = v_att.attachment_id;
        END;
    END LOOP;

    -- REFUSED: an order file that could not be imported; NO_FILE: none, with why another attachment was not read (e.g. a PDF)
    SELECT a.read_error INTO v_issue FROM om_inbound_email_attachments a
     WHERE a.inbound_email_id = p_email_id AND a.order_file IS NOT NULL AND a.read_error IS NOT NULL ORDER BY a.attachment_id LIMIT 1;
    v_status := CASE WHEN EXISTS (SELECT 1 FROM om_order_imports WHERE inbound_email_id = p_email_id) THEN 'IMPORTED'
                     WHEN v_issue IS NOT NULL THEN 'REFUSED' ELSE 'NO_FILE' END;
    IF v_status = 'NO_FILE' THEN
        SELECT COALESCE(min(a.file_name || ': ' || a.read_error), 'No order file attached (CSV, Excel or PDF file in the standard layout)') INTO v_issue
          FROM om_inbound_email_attachments a WHERE a.inbound_email_id = p_email_id AND a.read_error IS NOT NULL;
    END IF;
    UPDATE om_inbound_emails e SET
           email_status = v_status,
           issue = v_issue,
           after_cutoff = EXISTS (SELECT 1 FROM om_order_imports i WHERE i.inbound_email_id = p_email_id
                                    AND e.received_at > bps.om_production_cutoff_calc(p_tenant_id, i.production_date, i.production_code)
                                        + make_interval(mins => COALESCE(bps.om_customer_cutoff_extra_minutes(p_tenant_id, i.customer_id), 0))),
           updated_at = now(), updated_by = bps.fnd_nav_app_user_id()
     WHERE e.inbound_email_id = p_email_id;
    RETURN v_status;
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.om_inbound_email_process(bigint, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_inbound_email_process(bigint, bigint) TO authenticated, service_role, bps_dev;

-- ------------------------------------------------------------
-- om_inbound_email_receive (webhook only, service role)
-- p_payload: { message_id, from_address, from_name, recipients: [addresses: To, Cc, the Postmark recipient, forwarding
--   headers], subject, sent_at (the email's Date header), text_body, attachments: [{ file_name, content_type, size_bytes,
--   order_file, read_error }] }. received_at is when it arrives here.
-- The first recipient that is one of a tenant's orders addresses decides the tenant. Returns
--   { status: NO_TENANT | DUPLICATE | IMPORTED | REFUSED | NO_FILE, tenant_id, inbound_email_id,
--     uploads: [{ index, storage_path }] (where to store each attachment, in payload order), purged_paths: [...] }
-- The sender must be an active EMAIL contact point with can_send_orders on one active customer, else REFUSED with
-- "Sender not registered" (no customer). The tenant's emails past their retention are deleted here (purged_paths: their files). A message id already received returns
-- DUPLICATE with the same uploads, so a retry stores the files again and imports nothing twice.
-- SECURITY DEFINER: the service role has no table grants in bps; only the service role may execute it.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION bps.om_inbound_email_receive(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_msg      text := NULLIF(btrim(p_payload ->> 'message_id'), '');
    v_from     text := lower(btrim(p_payload ->> 'from_address'));
    v_inbox    record;
    v_email    bigint;
    v_cust     bigint;
    v_matches  int;
    v_subject  text := left(NULLIF(btrim(p_payload ->> 'subject'), ''), 500);
    v_purged   jsonb;
    v_status   text;
BEGIN
    IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' AND NOT bps.fnd_is_trusted() THEN
        RAISE EXCEPTION 'Only the email webhook can receive emails';
    END IF;
    IF v_msg IS NULL OR COALESCE(v_from, '') = '' THEN
        RAISE EXCEPTION 'message_id and from_address are required';
    END IF;
    -- the webhook acts for no user: trusted for this transaction (row security and staff checks pass)
    PERFORM set_config('request.jwt.claims', '', true);

    SELECT inbound_email_id INTO v_email FROM om_inbound_emails WHERE message_id = v_msg;
    IF v_email IS NOT NULL THEN
        RETURN (SELECT jsonb_build_object('status', 'DUPLICATE', 'tenant_id', e.tenant_id, 'inbound_email_id', e.inbound_email_id,
                  'uploads', COALESCE((SELECT jsonb_agg(jsonb_build_object('index', a.n - 1, 'storage_path', a.storage_path) ORDER BY a.n)
                                         FROM (SELECT storage_path, row_number() OVER (ORDER BY attachment_id) AS n
                                                 FROM om_inbound_email_attachments WHERE inbound_email_id = e.inbound_email_id) a), '[]'::jsonb),
                  'purged_paths', '[]'::jsonb)
                  FROM om_inbound_emails e WHERE e.inbound_email_id = v_email);
    END IF;

    SELECT a.* INTO v_inbox
      FROM jsonb_array_elements_text(COALESCE(p_payload -> 'recipients', '[]'::jsonb)) WITH ORDINALITY r(addr, n)
      JOIN om_order_inbox_addresses a ON a.email_address = lower(btrim(r.addr))
     ORDER BY r.n LIMIT 1;
    IF v_inbox.inbox_address_id IS NULL THEN
        RETURN jsonb_build_object('status', 'NO_TENANT', 'uploads', '[]'::jsonb, 'purged_paths', '[]'::jsonb);
    END IF;
    UPDATE om_order_inbox_addresses SET last_email_at = now() WHERE inbox_address_id = v_inbox.inbox_address_id;

    -- the tenant's emails past their retention (om_inbound_emails_retention.sql): the rows go here, the webhook removes their files
    SELECT COALESCE(jsonb_agg(a.storage_path) FILTER (WHERE a.storage_path IS NOT NULL), '[]'::jsonb) INTO v_purged
      FROM om_inbound_email_attachments a
     WHERE a.inbound_email_id IN (SELECT bps.om_inbound_emails_due(v_inbox.tenant_id));
    DELETE FROM om_inbound_emails WHERE inbound_email_id IN (SELECT bps.om_inbound_emails_due(v_inbox.tenant_id));

    -- the sender: an approved email address of exactly one active customer
    SELECT min(c.entity_id), count(DISTINCT c.entity_id) INTO v_cust, v_matches
      FROM fnd_contact_points cp
      JOIN fnd_contacts c ON c.contact_id = cp.contact_id AND c.source_table = 'fnd_customers' AND c.is_active
      JOIN fnd_customers cu ON cu.customer_id = c.entity_id AND cu.is_active
     WHERE cp.tenant_id = v_inbox.tenant_id AND cp.type = 'EMAIL' AND cp.can_send_orders AND cp.is_active
       AND lower(btrim(cp.value)) = v_from;

    INSERT INTO om_inbound_emails (tenant_id, message_id, from_address, from_name, to_address, recipients, subject,
                                   sent_at, received_at, text_body, customer_id, email_status, issue)
    VALUES (v_inbox.tenant_id, v_msg, v_from, left(NULLIF(btrim(p_payload ->> 'from_name'), ''), 200), v_inbox.email_address,
            ARRAY(SELECT left(lower(btrim(x)), 320) FROM jsonb_array_elements_text(COALESCE(p_payload -> 'recipients', '[]'::jsonb)) x LIMIT 20),
            v_subject,
            NULLIF(p_payload ->> 'sent_at', '')::timestamptz,
            now(),
            left(p_payload ->> 'text_body', 100000),
            CASE WHEN v_matches = 1 THEN v_cust END,
            CASE WHEN v_matches = 1 THEN 'NO_FILE' ELSE 'REFUSED' END,
            CASE WHEN v_matches > 1 THEN 'Sender registered for ' || v_matches || ' customers; pick one'
                 WHEN v_matches = 0 THEN 'Sender not registered' END)
    RETURNING inbound_email_id INTO v_email;

    INSERT INTO om_inbound_email_attachments (tenant_id, inbound_email_id, file_name, content_type, size_bytes, order_file, read_error)
    SELECT v_inbox.tenant_id, v_email, left(COALESCE(NULLIF(btrim(a ->> 'file_name'), ''), 'attachment'), 200), left(a ->> 'content_type', 100),
           NULLIF(a ->> 'size_bytes', '')::int, CASE WHEN jsonb_typeof(a -> 'order_file') = 'object' THEN a -> 'order_file' END,
           left(NULLIF(a ->> 'read_error', ''), 1000)
      FROM jsonb_array_elements(COALESCE(p_payload -> 'attachments', '[]'::jsonb)) WITH ORDINALITY x(a, n)
     ORDER BY n;
    UPDATE om_inbound_email_attachments SET
           storage_path = tenant_id || '/' || inbound_email_id || '/' || attachment_id || '-' || regexp_replace(file_name, '[^A-Za-z0-9._-]+', '_', 'g')
     WHERE inbound_email_id = v_email;

    v_status := 'REFUSED';
    IF v_matches = 1 THEN
        v_status := bps.om_inbound_email_process(v_inbox.tenant_id, v_email);
    END IF;

    RETURN jsonb_build_object('status', v_status, 'tenant_id', v_inbox.tenant_id, 'inbound_email_id', v_email,
             'uploads', COALESCE((SELECT jsonb_agg(jsonb_build_object('index', a.n - 1, 'storage_path', a.storage_path) ORDER BY a.n)
                                    FROM (SELECT storage_path, row_number() OVER (ORDER BY attachment_id) AS n
                                            FROM om_inbound_email_attachments WHERE inbound_email_id = v_email) a), '[]'::jsonb),
             'purged_paths', v_purged);
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.om_inbound_email_receive(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION bps.om_inbound_email_receive(jsonb) TO service_role, bps_dev;

-- ------------------------------------------------------------
-- om_inbound_emails_get
-- The Email tab: emails received in the last p_days, newest first; archived ones only with p_archived. Returns [{ inbound_email_id, sent_at, received_at,
--   from_address, from_name, subject, customer_id, customer_name, customer_number, email_status, issue, after_cutoff,
--   files: [attachment names], imports: [{ order_import_id, production_date, production_code, import_status, error_count }],
--   status: READY | ISSUES | APPROVED | REFUSED | SENDER (sender not registered: pick the customer) | NO_FILE | REPLACED,
--   suggested_customer_id, suggested_customer (SENDER: a customer with an email address at the same domain), archived }].
-- ------------------------------------------------------------
DROP FUNCTION IF EXISTS bps.om_inbound_emails_get(bigint, boolean, integer);
DROP FUNCTION IF EXISTS bps.om_inbound_emails_get(bigint, integer);
CREATE OR REPLACE FUNCTION bps.om_inbound_emails_get(p_tenant_id bigint, p_days integer DEFAULT 7, p_archived boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
BEGIN
    PERFORM bps.fnd_assert_active_tenant(p_tenant_id);
    RETURN COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
                 'inbound_email_id', e.inbound_email_id, 'sent_at', e.sent_at, 'received_at', e.received_at, 'from_address', e.from_address,
                 'from_name', e.from_name, 'subject', e.subject, 'customer_id', e.customer_id,
                 'customer_name', c.customer_name, 'customer_number', c.customer_number, 'email_status', e.email_status,
                 'issue', e.issue, 'after_cutoff', e.after_cutoff,
                 'files', (SELECT COALESCE(jsonb_agg(a.file_name ORDER BY a.attachment_id), '[]'::jsonb) FROM om_inbound_email_attachments a WHERE a.inbound_email_id = e.inbound_email_id),
                 'imports', COALESCE(im.list, '[]'::jsonb),
                 'status', CASE WHEN e.customer_id IS NULL THEN 'SENDER'
                                WHEN e.email_status <> 'IMPORTED' THEN e.email_status
                                WHEN im.list IS NULL THEN 'REPLACED'
                                WHEN im.any_issues THEN 'ISSUES' WHEN im.all_approved THEN 'APPROVED' ELSE 'READY' END,
                 'suggested_customer_id', sg.customer_id, 'suggested_customer', sg.label, 'archived', e.archived_at IS NOT NULL)
               ORDER BY e.received_at DESC, e.inbound_email_id DESC)
          FROM om_inbound_emails e
          LEFT JOIN fnd_customers c ON c.customer_id = e.customer_id
          LEFT JOIN LATERAL (
              SELECT jsonb_agg(jsonb_build_object('order_import_id', i.order_import_id, 'production_date', i.production_date,
                       'production_code', i.production_code, 'import_status', i.import_status, 'error_count', i.error_count)
                       ORDER BY i.production_date, i.production_code) AS list,
                     bool_or(i.import_status = 'ISSUES') AS any_issues, bool_and(i.import_status = 'APPROVED') AS all_approved
                FROM om_order_imports i WHERE i.inbound_email_id = e.inbound_email_id) im ON TRUE
          LEFT JOIN LATERAL (
              SELECT cu.customer_id, cu.customer_name || COALESCE(' (' || cu.customer_number || ')', '') AS label
                FROM fnd_contact_points cp
                JOIN fnd_contacts ct ON ct.contact_id = cp.contact_id AND ct.source_table = 'fnd_customers'
                JOIN fnd_customers cu ON cu.customer_id = ct.entity_id AND cu.is_active
               WHERE e.customer_id IS NULL AND cp.tenant_id = p_tenant_id AND cp.type = 'EMAIL' AND cp.is_active
                 AND split_part(lower(btrim(cp.value)), '@', 2) = split_part(e.from_address, '@', 2)
               ORDER BY cp.can_send_orders DESC, cu.customer_id LIMIT 1) sg ON TRUE
         WHERE e.tenant_id = p_tenant_id AND (p_archived OR e.archived_at IS NULL)
           AND e.received_at >= now() - make_interval(days => GREATEST(COALESCE(p_days, 7), 1))), '[]'::jsonb);
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.om_inbound_emails_get(bigint, integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_inbound_emails_get(bigint, integer, boolean) TO authenticated, service_role, bps_dev;

-- ------------------------------------------------------------
-- om_inbound_email_get
-- One email for review: header, text, attachments, its imports (with delivery dates, orders, quantities and totals),
--   checks: [{ ok boolean, text }]: approved sender; cutoff; the file's Total row matches,
--   issues: [{ severity ERROR | WARNING, text }]: each distinct problem once with its rows, e.g. "Item 11674 not found:
--   2 rows (rows 12, 40)": the lines of a refused file, the import rows' issues grouped, attachments that were not read.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION bps.om_inbound_email_get(p_tenant_id bigint, p_email_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE v jsonb; e om_inbound_emails%ROWTYPE; v_checks jsonb := '[]'::jsonb; v_issues jsonb;
BEGIN
    PERFORM bps.fnd_assert_active_tenant(p_tenant_id);
    SELECT * INTO e FROM om_inbound_emails WHERE tenant_id = p_tenant_id AND inbound_email_id = p_email_id;
    IF e.inbound_email_id IS NULL THEN RAISE EXCEPTION 'Email not found'; END IF;

    IF e.customer_id IS NOT NULL THEN
        v_checks := v_checks || jsonb_build_object('ok', true, 'text', 'Approved sender: ' ||
                      (SELECT customer_name || COALESCE(' (' || customer_number || ')', '') FROM fnd_customers WHERE customer_id = e.customer_id));
    END IF;
    IF e.email_status = 'IMPORTED' THEN
        v_checks := v_checks || CASE WHEN e.after_cutoff
            THEN jsonb_build_object('ok', false, 'text', 'After cutoff: received after the production time''s cutoff')
            ELSE jsonb_build_object('ok', true, 'text', 'Before the cutoff') END;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM om_order_import_rows r JOIN om_order_imports i USING (order_import_id)
                    WHERE i.inbound_email_id = p_email_id AND r.issue LIKE '%Total row says%')
       AND EXISTS (SELECT 1 FROM om_inbound_email_attachments a WHERE a.inbound_email_id = p_email_id AND a.order_file ->> 'file_total' IS NOT NULL)
          AND EXISTS (SELECT 1 FROM om_order_imports WHERE inbound_email_id = p_email_id) THEN
        v_checks := v_checks || jsonb_build_object('ok', true, 'text', 'The file''s Total row matches its lines');
    END IF;

    -- distinct issues, each once: a refused file's lines, then the import rows' issues grouped (errors first), then files not read
    SELECT COALESCE(jsonb_agg(jsonb_build_object('severity', x.severity, 'text', x.text) ORDER BY x.k1, x.k2, x.k3), '[]'::jsonb) INTO v_issues
      FROM (SELECT 'ERROR' AS severity, CASE WHEN l.n = 1 THEN a.file_name || ': ' ELSE '' END || l.line AS text, 1 AS k1, a.attachment_id AS k2, l.n AS k3
              FROM om_inbound_email_attachments a, regexp_split_to_table(a.read_error, E'\n') WITH ORDINALITY l(line, n)
             WHERE a.inbound_email_id = p_email_id AND a.order_file IS NOT NULL AND a.read_error IS NOT NULL AND btrim(l.line) <> ''
            UNION ALL
            SELECT g.severity, g.issue || ': ' || bps.om_rows_note(g.rows), CASE g.severity WHEN 'ERROR' THEN 2 ELSE 3 END, g.first_row, 0
              FROM (SELECT r.severity, r.issue, array_agg(r.row_number) AS rows, min(r.row_number) AS first_row
                      FROM om_order_import_rows r JOIN om_order_imports i USING (order_import_id)
                     WHERE i.inbound_email_id = p_email_id AND r.severity IS NOT NULL AND r.issue IS NOT NULL
                     GROUP BY r.severity, r.issue) g
            UNION ALL
            SELECT 'WARNING', a.file_name || ': ' || a.read_error, 4, a.attachment_id, 0
              FROM om_inbound_email_attachments a
             WHERE a.inbound_email_id = p_email_id AND a.order_file IS NULL AND a.read_error IS NOT NULL) x;

    SELECT jsonb_build_object(
        'inbound_email_id', e.inbound_email_id, 'sent_at', e.sent_at, 'received_at', e.received_at, 'from_address', e.from_address,
        'from_name', e.from_name, 'to_address', e.to_address, 'subject', e.subject, 'text_body', e.text_body,
        'customer_id', e.customer_id, 'email_status', e.email_status, 'issue', e.issue, 'after_cutoff', e.after_cutoff,
        'archived', e.archived_at IS NOT NULL,
        'checks', v_checks, 'issues', v_issues,
        'attachments', COALESCE((SELECT jsonb_agg(jsonb_build_object('attachment_id', a.attachment_id, 'file_name', a.file_name,
                          'size_bytes', a.size_bytes, 'is_order_file', a.order_file IS NOT NULL, 'read_error', a.read_error,
                          'layout', a.order_file ->> 'layout') ORDER BY a.attachment_id)
                          FROM om_inbound_email_attachments a WHERE a.inbound_email_id = e.inbound_email_id), '[]'::jsonb),
        'imports', COALESCE((SELECT jsonb_agg(jsonb_build_object('order_import_id', i.order_import_id, 'production_date', i.production_date,
                          'production_code', i.production_code, 'delivery_date', bps.om_delivery_date_calc(p_tenant_id, i.production_date, i.production_code),
                          'order_count', i.order_count, 'row_count', i.row_count, 'error_count', i.error_count, 'warning_count', i.warning_count,
                          'quantity', (SELECT COALESCE(sum(r.quantity), 0) FROM om_order_import_rows r WHERE r.order_import_id = i.order_import_id AND r.order_line_id IS NOT NULL),
                          'total_amount', i.total_amount, 'import_status', i.import_status) ORDER BY i.production_date, i.production_code)
                          FROM om_order_imports i WHERE i.inbound_email_id = e.inbound_email_id), '[]'::jsonb))
      INTO v;
    RETURN v;
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.om_inbound_email_get(bigint, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_inbound_email_get(bigint, bigint) TO authenticated, service_role, bps_dev;

-- ------------------------------------------------------------
-- om_inbound_email_attachment_path
-- The storage path of one attachment, for the download route (row security decides who may see it).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION bps.om_inbound_email_attachment_path(p_tenant_id bigint, p_attachment_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE v jsonb;
BEGIN
    PERFORM bps.fnd_assert_active_tenant(p_tenant_id);
    SELECT jsonb_build_object('storage_path', storage_path, 'file_name', file_name, 'content_type', content_type) INTO v
      FROM om_inbound_email_attachments WHERE tenant_id = p_tenant_id AND attachment_id = p_attachment_id;
    IF v IS NULL THEN RAISE EXCEPTION 'Attachment not found'; END IF;
    RETURN v;
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.om_inbound_email_attachment_path(bigint, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_inbound_email_attachment_path(bigint, bigint) TO authenticated, service_role, bps_dev;

-- ------------------------------------------------------------
-- om_inbound_email_approve_sender
-- An email whose sender is not registered: registers the sender for p_customer_id (the account or a department/site):
-- ticks can_send_orders on that customer's matching EMAIL address, or adds a contact person (card Orders, the sender's name) with the
-- address, then imports the email. Returns om_inbound_email_get.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION bps.om_inbound_email_approve_sender(p_tenant_id bigint, p_email_id bigint, p_customer_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_from    text;
    v_name    text;
    v_point   bigint;
    v_contact bigint;
    v_actor   bigint := bps.fnd_nav_app_user_id();
BEGIN
    IF NOT bps.fnd_is_tenant_staff(p_tenant_id) THEN
        RAISE EXCEPTION 'Only tenant staff can approve senders';
    END IF;
    SELECT from_address, from_name INTO v_from, v_name FROM om_inbound_emails
     WHERE tenant_id = p_tenant_id AND inbound_email_id = p_email_id AND customer_id IS NULL;
    IF v_from IS NULL THEN RAISE EXCEPTION 'The email''s sender is already registered'; END IF;
    IF NOT EXISTS (SELECT 1 FROM fnd_customers WHERE tenant_id = p_tenant_id AND customer_id = p_customer_id AND is_active) THEN
        RAISE EXCEPTION 'Pick an active customer';
    END IF;

    -- one customer per address: clear it on any other customer
    UPDATE fnd_contact_points cp SET can_send_orders = false, updated_by = v_actor
      FROM fnd_contacts c
     WHERE c.contact_id = cp.contact_id AND c.source_table = 'fnd_customers' AND c.entity_id <> p_customer_id
       AND cp.tenant_id = p_tenant_id AND cp.type = 'EMAIL' AND cp.can_send_orders AND lower(btrim(cp.value)) = v_from;

    SELECT cp.contact_point_id INTO v_point
      FROM fnd_contact_points cp JOIN fnd_contacts c ON c.contact_id = cp.contact_id AND c.source_table = 'fnd_customers' AND c.entity_id = p_customer_id
     WHERE cp.tenant_id = p_tenant_id AND cp.type = 'EMAIL' AND lower(btrim(cp.value)) = v_from
     ORDER BY cp.is_active DESC LIMIT 1;
    IF v_point IS NOT NULL THEN
        UPDATE fnd_contact_points SET can_send_orders = true, is_active = true, updated_by = v_actor WHERE contact_point_id = v_point;
    ELSE
        INSERT INTO fnd_contacts (tenant_id, entity_id, source_table, contact_type, card_name, display_name, is_primary, is_active, created_by, updated_by)
        VALUES (p_tenant_id, p_customer_id, 'fnd_customers', 'PERSON', 'Orders', left(COALESCE(v_name, v_from), 200), false, true, v_actor, v_actor)
        RETURNING contact_id INTO v_contact;
        INSERT INTO fnd_contact_points (tenant_id, contact_id, type, value, label, sequence, can_send_orders, created_by, updated_by)
        VALUES (p_tenant_id, v_contact, 'EMAIL', v_from, 'Orders', 1, true, v_actor, v_actor);
    END IF;

    UPDATE om_inbound_emails SET customer_id = p_customer_id, issue = NULL, updated_at = now(), updated_by = v_actor
     WHERE inbound_email_id = p_email_id;
    PERFORM bps.om_inbound_email_process(p_tenant_id, p_email_id);
    RETURN bps.om_inbound_email_get(p_tenant_id, p_email_id);
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.om_inbound_email_approve_sender(bigint, bigint, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_inbound_email_approve_sender(bigint, bigint, bigint) TO authenticated, service_role, bps_dev;

-- ------------------------------------------------------------
-- om_inbound_email_delete
-- Deletes an email of any status, its attachments and its imports that are not approved (with their orders). Approved
-- imports and their orders are never touched; they only lose the link to the email (owner 2026-12-01: staff keep the
-- inbox clean). Returns { deleted_orders, kept_imports, storage_paths } (the website removes the stored files).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION bps.om_inbound_email_delete(p_tenant_id bigint, p_email_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE v_paths jsonb; v_orders int; v_kept int;
BEGIN
    IF NOT bps.fnd_is_tenant_staff(p_tenant_id) THEN
        RAISE EXCEPTION 'Only tenant staff can delete emails';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM om_inbound_emails WHERE tenant_id = p_tenant_id AND inbound_email_id = p_email_id) THEN
        RAISE EXCEPTION 'Email not found';
    END IF;
    SELECT COALESCE(jsonb_agg(storage_path) FILTER (WHERE storage_path IS NOT NULL), '[]'::jsonb) INTO v_paths
      FROM om_inbound_email_attachments WHERE inbound_email_id = p_email_id;
    WITH d AS (DELETE FROM om_orders o USING om_order_imports i
                WHERE o.order_import_id = i.order_import_id AND i.inbound_email_id = p_email_id AND i.import_status <> 'APPROVED'
               RETURNING o.order_id)
    SELECT count(*) INTO v_orders FROM d;
    DELETE FROM om_order_imports WHERE inbound_email_id = p_email_id AND import_status <> 'APPROVED';
    SELECT count(*) INTO v_kept FROM om_order_imports WHERE inbound_email_id = p_email_id;
    DELETE FROM om_inbound_emails WHERE inbound_email_id = p_email_id;
    RETURN jsonb_build_object('deleted_orders', v_orders, 'kept_imports', v_kept, 'storage_paths', v_paths);
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.om_inbound_email_delete(bigint, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_inbound_email_delete(bigint, bigint) TO authenticated, service_role, bps_dev;

-- ------------------------------------------------------------
-- om_inbound_email_archive
-- Archives (p_archived true) or restores an email: archived emails leave the Email tab's default list ("Show archived"
-- shows them) and are still deleted by the retention period. Archiving also removes the email's imports that are not
-- approved, with their orders (owner 2026-12-03: emails are archived, not deleted; one click clears a wrong file); approved
-- imports stay. Restoring does not bring them back. Returns the email (om_inbound_email_get).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION bps.om_inbound_email_archive(p_tenant_id bigint, p_email_id bigint, p_archived boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
BEGIN
    IF NOT bps.fnd_is_tenant_staff(p_tenant_id) THEN
        RAISE EXCEPTION 'Only tenant staff can archive emails';
    END IF;
    UPDATE om_inbound_emails SET archived_at = CASE WHEN p_archived THEN COALESCE(archived_at, now()) END, updated_at = now()
     WHERE tenant_id = p_tenant_id AND inbound_email_id = p_email_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Email not found'; END IF;
    IF p_archived THEN
        DELETE FROM om_orders o USING om_order_imports i
         WHERE o.order_import_id = i.order_import_id AND i.tenant_id = p_tenant_id AND i.inbound_email_id = p_email_id AND i.import_status <> 'APPROVED';
        DELETE FROM om_order_imports WHERE tenant_id = p_tenant_id AND inbound_email_id = p_email_id AND import_status <> 'APPROVED';
    END IF;
    RETURN bps.om_inbound_email_get(p_tenant_id, p_email_id);
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.om_inbound_email_archive(bigint, bigint, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_inbound_email_archive(bigint, bigint, boolean) TO authenticated, service_role, bps_dev;
