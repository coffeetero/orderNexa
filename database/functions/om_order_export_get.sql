-- ============================================================
-- om_order_export_get
-- The orders of one account (the account and its departments/sites) for a production date and times, as rows of the
-- standard order file (owner 2026-12-02; the same layout Import Orders and emailed orders read):
--   [{ cus_no, customer_name, department_event, production_date (MM/DD/YYYY), production_time, po_number, item_number,
--      item_desc, qty, prep_options (names, comma separated), notes }]
-- so the file imports back, uploaded or emailed, as the same orders. Every order in the slot (entered, standing, imported
-- approved or not). item_desc is the item's current name (no description warning on import); lines with a quantity of 0
-- or less are left out (the import refuses them), and so are samples (only staff start samples; a file has no Sample
-- column). p_production_codes: the production times to include (NULL or empty = all; owner 2026-12-02). Staff only (row
-- security applies).
-- om_order_export_accounts: the customer accounts with such lines on that date and times (Export Orders lists only those).
-- ============================================================
DROP FUNCTION IF EXISTS bps.om_order_export_get(bigint, bigint, date, text);
CREATE OR REPLACE FUNCTION bps.om_order_export_get(p_tenant_id bigint, p_account_id bigint, p_production_date date, p_production_codes text[])
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v jsonb;
BEGIN
    IF NOT bps.fnd_is_tenant_staff(p_tenant_id) THEN
        RAISE EXCEPTION 'Only tenant staff can export orders';
    END IF;
    IF p_account_id IS NULL OR NOT EXISTS (SELECT 1 FROM fnd_customers WHERE tenant_id = p_tenant_id AND customer_id = p_account_id
                                              AND upper(btrim(customer_type)) = 'ACCOUNT') THEN
        RAISE EXCEPTION 'Pick the customer account to export';
    END IF;
    IF p_production_date IS NULL THEN
        RAISE EXCEPTION 'Production date is required';
    END IF;

    WITH RECURSIVE tree(customer_id) AS (
        SELECT p_account_id
        UNION ALL
        SELECT c.customer_id FROM fnd_customers c JOIN tree ON c.customer_parent_id = tree.customer_id
         WHERE c.tenant_id = p_tenant_id AND upper(btrim(c.customer_type)) <> 'ACCOUNT'
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'cus_no', c.customer_number, 'customer_name', c.customer_name, 'department_event', o.department_event,
               'production_date', to_char(o.production_date, 'MM/DD/YYYY'), 'production_time', o.production_code,
               'po_number', COALESCE(o.po_number, ''), 'item_number', i.item_number, 'item_desc', i.item_name,
               'qty', trim_scale(l.quantity)::text,
               'prep_options', COALESCE((SELECT string_agg(p ->> 'label', ',' ORDER BY p.ord) FROM jsonb_array_elements(
                                   CASE WHEN jsonb_typeof(l.prep_options) = 'array' THEN l.prep_options ELSE '[]'::jsonb END)
                                   WITH ORDINALITY AS p(p, ord)), ''),
               'notes', COALESCE(l.notes, ''))
             ORDER BY c.customer_number, o.production_code, o.department_event, o.order_number, l.order_line_id), '[]'::jsonb)
      INTO v
      FROM om_orders o
      JOIN tree t ON t.customer_id = o.customer_id
      JOIN fnd_customers c ON c.customer_id = o.customer_id
      JOIN om_order_lines l ON l.order_id = o.order_id
      JOIN fnd_items i ON i.item_id = l.item_id
     WHERE o.tenant_id = p_tenant_id AND o.production_date = p_production_date
       AND (COALESCE(cardinality(p_production_codes), 0) = 0 OR o.production_code IN (SELECT upper(btrim(x)) FROM unnest(p_production_codes) AS x)) AND l.quantity > 0 AND NOT COALESCE(l.is_sample, false);
    RETURN v;
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.om_order_export_get(bigint, bigint, date, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_order_export_get(bigint, bigint, date, text[]) TO authenticated, service_role, bps_dev;

CREATE OR REPLACE FUNCTION bps.om_order_export_accounts(p_tenant_id bigint, p_production_date date, p_production_codes text[])
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v jsonb;
BEGIN
    IF NOT bps.fnd_is_tenant_staff(p_tenant_id) THEN
        RAISE EXCEPTION 'Only tenant staff can export orders';
    END IF;
    IF p_production_date IS NULL THEN
        RETURN '[]'::jsonb;
    END IF;

    -- Walk each ordering customer up to its account (the first ACCOUNT at or above it).
    WITH RECURSIVE up(customer_id, at_id, is_account, depth) AS (
        SELECT DISTINCT o.customer_id, c.customer_id, upper(btrim(c.customer_type)) = 'ACCOUNT', 0
          FROM om_orders o
          JOIN om_order_lines l ON l.order_id = o.order_id
          JOIN fnd_customers c ON c.customer_id = o.customer_id
         WHERE o.tenant_id = p_tenant_id AND o.production_date = p_production_date
           AND (COALESCE(cardinality(p_production_codes), 0) = 0 OR o.production_code IN (SELECT upper(btrim(x)) FROM unnest(p_production_codes) AS x))
           AND l.quantity > 0 AND NOT COALESCE(l.is_sample, false)
        UNION ALL
        SELECT up.customer_id, p.customer_id, upper(btrim(p.customer_type)) = 'ACCOUNT', up.depth + 1
          FROM up
          JOIN fnd_customers c ON c.customer_id = up.at_id
          JOIN fnd_customers p ON p.customer_id = c.customer_parent_id AND p.tenant_id = p_tenant_id
         WHERE NOT up.is_account AND up.depth < 20
    )
    SELECT COALESCE(jsonb_agg(DISTINCT at_id), '[]'::jsonb) INTO v FROM up WHERE is_account;
    RETURN v;
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.om_order_export_accounts(bigint, date, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_order_export_accounts(bigint, date, text[]) TO authenticated, service_role, bps_dev;
