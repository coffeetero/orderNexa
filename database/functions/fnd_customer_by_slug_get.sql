-- ============================================================
-- fnd_customer_by_slug_get: the customer behind a customer-portal address (/<account_slug>), as { customer_id,
-- customer_name }, or NULL. Row security decides whether the caller may see it.
-- ============================================================
CREATE OR REPLACE FUNCTION bps.fnd_customer_by_slug_get(p_slug text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
    SELECT (SELECT jsonb_build_object('customer_id', c.customer_id, 'customer_name', c.customer_name)
              FROM fnd_customers c WHERE c.account_slug = p_slug ORDER BY c.customer_id LIMIT 1);
$function$;

REVOKE EXECUTE ON FUNCTION bps.fnd_customer_by_slug_get(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.fnd_customer_by_slug_get(text) TO authenticated, service_role, bps_dev;
