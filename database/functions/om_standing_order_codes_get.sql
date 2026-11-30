-- ============================================================
-- om_standing_order_codes_get: the production codes the company's active standing orders use (Post Standing Orders' choices),
-- sorted. Reading follows the standing orders' row security.
-- ============================================================
CREATE OR REPLACE FUNCTION bps.om_standing_order_codes_get(p_tenant_id bigint)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
    SELECT COALESCE(jsonb_agg(code ORDER BY code), '[]'::jsonb)
      FROM (SELECT DISTINCT production_code AS code FROM om_standing_orders
             WHERE tenant_id = p_tenant_id AND is_active AND production_code IS NOT NULL) s;
$function$;

REVOKE EXECUTE ON FUNCTION bps.om_standing_order_codes_get(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_standing_order_codes_get(bigint) TO authenticated, service_role, bps_dev;
