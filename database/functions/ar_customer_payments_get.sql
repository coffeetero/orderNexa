-- ============================================================
-- ar_customer_payments_get: a customer's payments, newest first, for the customer portal's Payments page:
-- [{ ar_payment_id, payment_number, payment_date, amount, payment_method, reference_number, voided }].
-- Row security decides what the caller may see (a customer user sees only their own account).
-- ============================================================
CREATE OR REPLACE FUNCTION bps.ar_customer_payments_get(p_customer_id bigint)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
    SELECT COALESCE(jsonb_agg(jsonb_build_object('ar_payment_id', p.ar_payment_id, 'payment_number', p.payment_number,
               'payment_date', p.payment_date, 'amount', p.amount, 'payment_method', p.payment_method,
               'reference_number', p.reference_number, 'voided', p.voided_at IS NOT NULL)
             ORDER BY p.payment_date DESC, p.ar_payment_id DESC), '[]'::jsonb)
      FROM ar_payments p WHERE p.customer_id = p_customer_id;
$function$;

REVOKE EXECUTE ON FUNCTION bps.ar_customer_payments_get(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.ar_customer_payments_get(bigint) TO authenticated, service_role, bps_dev;
