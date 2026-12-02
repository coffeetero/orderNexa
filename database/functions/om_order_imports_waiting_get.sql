-- ============================================================
-- om_order_imports_waiting_get
-- Imports not approved yet, whatever their production date, for the Enter Orders sidebar "Imports Waiting Approval".
-- Oldest production date first, then production time order. received_at is when the email arrived (emailed) or when the file was uploaded.
-- is_past: the production date is before today in the tenant's time zone.
-- Returns [{ order_import_id, customer_name, customer_number, production_date, production_code, import_status, order_count,
--   error_count, source ('EMAIL' | 'UPLOAD'), received_at, is_past }]
-- ============================================================
CREATE OR REPLACE FUNCTION bps.om_order_imports_waiting_get(p_tenant_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_today date := (now() AT TIME ZONE COALESCE(bps.fnd_tenant_time_zone(p_tenant_id), 'UTC'))::date;
BEGIN
    PERFORM bps.fnd_assert_active_tenant(p_tenant_id);
    RETURN COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
                 'order_import_id', i.order_import_id, 'customer_name', c.customer_name, 'customer_number', c.customer_number,
                 'production_date', i.production_date, 'production_code', i.production_code, 'import_status', i.import_status,
                 'order_count', i.order_count, 'error_count', i.error_count,
                 'source', CASE WHEN i.inbound_email_id IS NULL THEN 'UPLOAD' ELSE 'EMAIL' END,
                 'received_at', CASE WHEN e.inbound_email_id IS NULL THEN i.created_at ELSE e.received_at END,
                 'is_past', i.production_date < v_today)
                 ORDER BY i.production_date, pc.display_order, i.production_code, c.customer_name, i.created_at)
          FROM om_order_imports i
          JOIN fnd_customers c ON c.customer_id = i.customer_id
          LEFT JOIN om_inbound_emails e ON e.inbound_email_id = i.inbound_email_id
          LEFT JOIN om_production_codes pc ON pc.tenant_id = i.tenant_id AND pc.production_code = i.production_code
         WHERE i.tenant_id = p_tenant_id AND i.import_status <> 'APPROVED'), '[]'::jsonb);
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.om_order_imports_waiting_get(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_order_imports_waiting_get(bigint) TO authenticated, service_role, bps_dev;
