-- ============================================================
-- om_report_label_customers_get: the customer list for Packing Labels (owner request 2026-11-29): every customer with labels
-- for the production dates (one code when given), with customer number, route, stop and how many labels (bags) they get.
-- Uses om_report_box_labels_get, so the counts are exactly what printing would produce.
-- Returns [{ customer_id, customer_name, customer_number, route_name, stop_no, label_count }] in route stop order, then name.
-- Staff with the Packing Labels report only (checked by om_report_box_labels_get).
-- ============================================================
CREATE OR REPLACE FUNCTION bps.om_report_label_customers_get(p_tenant_id bigint, p_from date, p_to date, p_production_code text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_code text := NULLIF(UPPER(TRIM(p_production_code)), '');
    v_ids  bigint[];
    v_all  jsonb;
BEGIN
    SELECT array_agg(DISTINCT o.customer_id) INTO v_ids
      FROM om_orders o
     WHERE o.tenant_id = p_tenant_id AND o.production_date BETWEEN p_from AND p_to
       AND (v_code IS NULL OR o.production_code = v_code) AND COALESCE(o.import_status, 'APPROVED') = 'APPROVED';
    IF v_ids IS NULL THEN RETURN '[]'::jsonb; END IF;
    v_all := bps.om_report_box_labels_get(p_tenant_id, p_from, p_to, v_code, v_ids) -> 'labels';
    RETURN COALESCE((
        SELECT jsonb_agg(jsonb_build_object('customer_id', customer_id, 'customer_name', customer_name, 'customer_number', customer_number,
                 'route_name', route_name, 'stop_no', stop_no, 'label_count', label_count)
                 ORDER BY stop_no NULLS LAST, customer_name)
          FROM (SELECT (l ->> 'customer_id')::bigint AS customer_id, min(l ->> 'customer_name') AS customer_name,
                       min(l ->> 'customer_number') AS customer_number, min(l ->> 'route_name') AS route_name,
                       min((l ->> 'stop_no')::int) AS stop_no,
                       count(DISTINCT (l ->> 'production_date') || '|' || (l ->> 'production_code') || '|' || (l ->> 'box_no')) AS label_count
                  FROM jsonb_array_elements(v_all) l
                 GROUP BY (l ->> 'customer_id')::bigint) c), '[]'::jsonb);
END;
$function$;

REVOKE EXECUTE ON FUNCTION bps.om_report_label_customers_get(bigint, date, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_report_label_customers_get(bigint, date, date, text) TO authenticated, service_role, bps_dev;
