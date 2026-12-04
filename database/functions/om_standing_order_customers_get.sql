-- ============================================================
-- om_standing_order_customers_get (Manage Standing Orders sidebar)
-- Customers with a standing order for a weekday and production time: at least one active line (0 quantities count:
-- they are reminders) that has not ended before today. Only customers with the standing order flag whose account and
-- every parent above them are active (fnd_customer_tree_active), as posting.
-- Runs as the caller: the om_standing_orders policies decide which customers they may see (area and customer scope).
-- Returns [{ customer_id, customer_number, customer_name, customer_type, customer_parent_id, line_count, total_qty }]
-- (total_qty = sum of those lines' quantities).
-- ============================================================
CREATE OR REPLACE FUNCTION bps.om_standing_order_customers_get(p_tenant_id bigint, p_production_dow text, p_production_code text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_today date := (now() AT TIME ZONE bps.fnd_tenant_time_zone(p_tenant_id))::date;
BEGIN
    PERFORM bps.fnd_assert_active_tenant(p_tenant_id);
    RETURN COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
                   'customer_id', c.customer_id, 'customer_number', COALESCE(c.customer_number, ''), 'customer_name', c.customer_name,
                   'customer_type', c.customer_type, 'customer_parent_id', c.customer_parent_id, 'line_count', s.line_count,
                   'total_qty', s.total_qty)
                 ORDER BY c.customer_number, c.customer_id)
          FROM (SELECT so.customer_id, count(*) AS line_count, trim_scale(sum(so.quantity)) AS total_qty
                  FROM om_standing_orders so
                 WHERE so.tenant_id = p_tenant_id AND so.production_dow = UPPER(p_production_dow)
                   AND so.production_code = UPPER(p_production_code) AND so.is_active
                   AND (so.effective_to IS NULL OR so.effective_to >= v_today)
                 GROUP BY so.customer_id) s
          JOIN fnd_customers c ON c.tenant_id = p_tenant_id AND c.customer_id = s.customer_id
         WHERE c.is_standing_order AND bps.fnd_customer_tree_active(p_tenant_id, c.customer_id)
    ), '[]'::jsonb);
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.om_standing_order_customers_get(bigint, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_standing_order_customers_get(bigint, text, text) TO authenticated, service_role, bps_dev;
