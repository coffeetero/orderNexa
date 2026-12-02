-- ============================================================
-- Email orders retention (owner 2026-12-01). An emailed order (the email, its attachment rows and its files in Storage)
-- is deleted after the tenant's email_orders_retain_days (default 22, 7 to 60); an email from a sender not registered
-- after a fixed 7 days. An email is kept while one of its imports waits for approval. Imports (with their file rows) and
-- orders stay; an approved import only loses its link to the email.
-- Deleting a row does not delete its file: the website removes the files through the Storage API (service role).
--   on arrival: om_inbound_email_receive deletes the tenant's due emails and returns purged_paths (the webhook removes them).
--   daily: /api/email/purge (Vercel Cron) asks om_inbound_emails_purge_due, removes the files, then om_inbound_emails_purge.
-- Needs fnd_tenants.email_orders_retain_days (migration/add_order_emails_sender.sql).
-- ============================================================

-- ------------------------------------------------------------
-- om_inbound_emails_due (internal): ids of the emails due for deletion; p_tenant_id NULL = every tenant.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION bps.om_inbound_emails_due(p_tenant_id bigint)
RETURNS SETOF bigint
LANGUAGE sql
STABLE
SET search_path TO 'bps', 'public'
AS $function$
    SELECT e.inbound_email_id
      FROM om_inbound_emails e
      JOIN fnd_tenants t ON t.tenant_id = e.tenant_id
     WHERE (p_tenant_id IS NULL OR e.tenant_id = p_tenant_id)
       AND e.received_at < now() - make_interval(days => CASE WHEN e.customer_id IS NULL THEN 7 ELSE t.email_orders_retain_days END)
       AND NOT EXISTS (SELECT 1 FROM om_order_imports i WHERE i.inbound_email_id = e.inbound_email_id AND i.import_status <> 'APPROVED');
$function$;
REVOKE EXECUTE ON FUNCTION bps.om_inbound_emails_due(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION bps.om_inbound_emails_due(bigint) TO service_role, bps_dev;

-- ------------------------------------------------------------
-- om_inbound_emails_purge_due: the daily job's list, every tenant, at most 500 emails a run.
-- Returns { email_ids: [...], storage_paths: [...] }.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION bps.om_inbound_emails_purge_due()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_ids bigint[];
BEGIN
    IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' AND NOT bps.fnd_is_trusted() THEN
        RAISE EXCEPTION 'Only the purge job can list emails due for deletion';
    END IF;
    v_ids := ARRAY(SELECT d FROM bps.om_inbound_emails_due(NULL) d ORDER BY d LIMIT 500);
    RETURN jsonb_build_object('email_ids', to_jsonb(v_ids),
             'storage_paths', COALESCE((SELECT jsonb_agg(a.storage_path) FROM om_inbound_email_attachments a
                                         WHERE a.inbound_email_id = ANY (v_ids) AND a.storage_path IS NOT NULL), '[]'::jsonb));
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.om_inbound_emails_purge_due() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION bps.om_inbound_emails_purge_due() TO service_role, bps_dev;

-- ------------------------------------------------------------
-- om_inbound_emails_purge: deletes the given emails that are still due (after their files were removed). Returns the count.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION bps.om_inbound_emails_purge(p_email_ids bigint[])
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_n integer;
BEGIN
    IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' AND NOT bps.fnd_is_trusted() THEN
        RAISE EXCEPTION 'Only the purge job can delete emails';
    END IF;
    WITH d AS (DELETE FROM om_inbound_emails
                WHERE inbound_email_id = ANY (p_email_ids) AND inbound_email_id IN (SELECT bps.om_inbound_emails_due(NULL))
               RETURNING 1)
    SELECT count(*) INTO v_n FROM d;
    RETURN v_n;
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.om_inbound_emails_purge(bigint[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION bps.om_inbound_emails_purge(bigint[]) TO service_role, bps_dev;

-- ------------------------------------------------------------
-- om_email_orders_settings_get / om_email_orders_settings_save: Company Settings › Email Orders.
-- get → { retain_days, unregistered_days }; save p_retain_days (7 to 60) → the settings.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION bps.om_email_orders_settings_get(p_tenant_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
BEGIN
    PERFORM bps.fnd_assert_active_tenant(p_tenant_id);
    RETURN (SELECT jsonb_build_object('retain_days', email_orders_retain_days, 'unregistered_days', 7)
              FROM fnd_tenants WHERE tenant_id = p_tenant_id);
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.om_email_orders_settings_get(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_email_orders_settings_get(bigint) TO authenticated, service_role, bps_dev;

CREATE OR REPLACE FUNCTION bps.om_email_orders_settings_save(p_tenant_id bigint, p_retain_days integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'bps', 'public'
AS $function$
BEGIN
    PERFORM bps.fnd_assert_active_tenant(p_tenant_id);
    IF NOT bps.fnd_has_access_any('{admin.channels}'::text[], 'W') AND NOT bps.fnd_is_trusted() THEN
        RAISE EXCEPTION 'You may not change the email order settings';
    END IF;
    IF p_retain_days IS NULL OR p_retain_days NOT BETWEEN 7 AND 60 THEN
        RAISE EXCEPTION 'Days to keep emailed orders must be from 7 to 60';
    END IF;
    UPDATE fnd_tenants SET email_orders_retain_days = p_retain_days, updated_at = now(), updated_by = bps.fnd_nav_app_user_id()
     WHERE tenant_id = p_tenant_id;
    RETURN bps.om_email_orders_settings_get(p_tenant_id);
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.om_email_orders_settings_save(bigint, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_email_orders_settings_save(bigint, integer) TO authenticated, service_role, bps_dev;
