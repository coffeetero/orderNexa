-- ============================================================
-- om_orders_find
-- Order Entry › Customer box commands /o, /i, /po: finds orders by number across all dates.
--   p_kind 'ORDER'   : order number, exact or its last part after the dash ("5360" finds "0117-5360")
--   p_kind 'INVOICE' : the issued invoice number (om_order_invoice_get), exact
--   p_kind 'PO'      : PO number, exact (ignoring case and spaces)
-- Returns the same header shape as the om_orders_get_v2 list (newest production date first, at most 50).
-- SECURITY INVOKER: row access follows the om_orders policies.
-- ============================================================
CREATE OR REPLACE FUNCTION bps.om_orders_find(p_tenant_id bigint, p_kind text, p_number text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_kind   TEXT := UPPER(TRIM(p_kind));
    v_number TEXT := UPPER(REPLACE(TRIM(p_number), ' ', ''));
    v_result JSONB;
BEGIN
    IF p_tenant_id IS NULL THEN
        RAISE EXCEPTION 'p_tenant_id is required';
    END IF;
    IF v_kind NOT IN ('ORDER', 'INVOICE', 'PO') THEN
        RAISE EXCEPTION 'p_kind must be ORDER, INVOICE or PO';
    END IF;
    IF v_number = '' THEN
        RETURN '[]'::JSONB;
    END IF;

    SELECT jsonb_agg(row_data ORDER BY production_date_sort DESC, order_id_sort DESC)
      INTO v_result
      FROM (
        SELECT jsonb_build_object(
            'order_id',         o.order_id,
            'order_number',     o.order_number,
            'po_number',        o.po_number,
            'order_date',       o.order_date,
            'production_date',  o.production_date,
            'production_code',  o.production_code,
            'department_event', o.department_event,
            'import_status',    o.import_status,
            'amount',           o.amount,
            'customer_id',      o.customer_id,
            'customer_name',    o.customer_name,
            'customer_number',  c.customer_number
        ) || bps.om_order_invoice_get(p_tenant_id, o.order_id) AS row_data,
        o.production_date AS production_date_sort,
        o.order_id AS order_id_sort
        FROM om_orders o
        LEFT JOIN fnd_customers c ON c.customer_id = o.customer_id AND c.tenant_id = o.tenant_id
       WHERE o.tenant_id = p_tenant_id
         AND CASE v_kind
               WHEN 'ORDER' THEN UPPER(o.order_number) = v_number OR o.order_number LIKE '%-' || v_number
               WHEN 'PO'    THEN UPPER(REPLACE(o.po_number, ' ', '')) = v_number
               ELSE o.order_id IN (
                      SELECT l.order_id
                        FROM ar_transaction_lines l
                        JOIN ar_transactions t ON t.ar_transaction_id = l.ar_transaction_id
                       WHERE l.tenant_id = p_tenant_id
                         AND t.transaction_type = 'INV' AND t.status NOT IN ('DRAFT', 'CANCELLED')
                         AND UPPER(t.document_number) = v_number)
             END
       ORDER BY o.production_date DESC, o.order_id DESC
       LIMIT 50
    ) sub;

    RETURN COALESCE(v_result, '[]'::JSONB);
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.om_orders_find(bigint, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_orders_find(bigint, text, text) TO authenticated, service_role;
