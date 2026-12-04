-- ============================================================
-- om_order_is_invoiced
-- True when the order is on an AR invoice that has a number and is not cancelled (posted to AR).
-- SECURITY DEFINER so callers who may change orders but not read receivables (for example a role with only
-- Post Standing Orders) still see that an order is invoiced and leave it alone. Returns only true/false, and only for
-- the caller's active tenant.
-- ============================================================
CREATE OR REPLACE FUNCTION bps.om_order_is_invoiced(p_tenant_id bigint, p_order_id bigint)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'bps', 'public'
AS $function$
BEGIN
    PERFORM bps.fnd_assert_active_tenant(p_tenant_id);
    RETURN EXISTS (
        SELECT 1 FROM ar_transaction_lines l
          JOIN ar_transactions t ON t.ar_transaction_id = l.ar_transaction_id AND t.tenant_id = l.tenant_id
         WHERE l.tenant_id = p_tenant_id AND l.order_id = p_order_id
           AND t.document_number IS NOT NULL AND t.status <> 'CANCELLED');
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.om_order_is_invoiced(bigint, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_order_is_invoiced(bigint, bigint) TO authenticated, service_role, bps_dev;
