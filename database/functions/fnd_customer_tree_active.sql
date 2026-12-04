-- ============================================================
-- fnd_customer_tree_active
-- True when the customer and every customer above it (parent, its parent, up to the account) are active.
-- An inactive account or parent hides all of its sites and departments.
-- SECURITY DEFINER so the answer does not depend on which parents the caller may read; returns only true/false,
-- and only for the caller's active tenant.
-- ============================================================
CREATE OR REPLACE FUNCTION bps.fnd_customer_tree_active(p_tenant_id bigint, p_customer_id bigint)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'bps', 'public'
AS $function$
BEGIN
    PERFORM bps.fnd_assert_active_tenant(p_tenant_id);
    RETURN NOT EXISTS (
        WITH RECURSIVE up AS (
            SELECT c.customer_id, c.customer_parent_id, c.is_active, ARRAY[c.customer_id] AS path
              FROM fnd_customers c
             WHERE c.tenant_id = p_tenant_id AND c.customer_id = p_customer_id
            UNION ALL
            SELECT p.customer_id, p.customer_parent_id, p.is_active, up.path || p.customer_id
              FROM up JOIN fnd_customers p ON p.tenant_id = p_tenant_id AND p.customer_id = up.customer_parent_id
             WHERE NOT p.customer_id = ANY (up.path)
        )
        SELECT 1 FROM up WHERE NOT up.is_active)
      AND EXISTS (SELECT 1 FROM fnd_customers WHERE tenant_id = p_tenant_id AND customer_id = p_customer_id);
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.fnd_customer_tree_active(bigint, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.fnd_customer_tree_active(bigint, bigint) TO authenticated, service_role, bps_dev;
