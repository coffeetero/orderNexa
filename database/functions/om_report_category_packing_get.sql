-- ============================================================
-- om_report_category_packing_get: Item Category Packing by Customer (the old BPS report, owner request 2026-11-29).
-- What each customer gets, per production date and time: one section per customer, items by item number with the total
-- ordered (all the customer's orders and departments together).
--   - Only items whose category requires packing (inv_item_categories.requires_packing).
--   - Compound items are packed as ordered (not expanded). Approved orders only.
--   - Customers in Routes Maintenance stop order for the delivery date (production date + the code's delivery days) and
--     production code (om_route_plan); customers with no stop come last, by name.
-- SECURITY DEFINER (like om_report_packing_manager_get) because it reads the internal route plan; the active company and
-- staff access are checked first and every read is limited to p_tenant_id. Staff only.
-- Returns { from, to, production_code, printed_label, customers: [{ production_date, date_label, production_code, time_name,
--   customer_name, customer_number, stop_no, lines: [{ item_number, item_name, quantity }] }] }
-- ============================================================
CREATE OR REPLACE FUNCTION bps.om_report_category_packing_get(p_tenant_id bigint, p_from date, p_to date, p_production_code text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_code text := NULLIF(UPPER(TRIM(p_production_code)), '');
BEGIN
    PERFORM bps.fnd_assert_active_tenant(p_tenant_id);
    IF NOT bps.fnd_is_tenant_staff(p_tenant_id) THEN
        RAISE EXCEPTION 'Only tenant staff can run reports';
    END IF;
    IF NOT bps.fnd_has_access('reports.category-packing', 'R') THEN   -- the report's own access area (fnd_reports, Admin › Company Roles)
        RAISE EXCEPTION 'Your role does not allow this report';
    END IF;
    IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN
        RAISE EXCEPTION 'A valid from date and to date are required';
    END IF;

    RETURN (
      WITH ord AS (
          SELECT o.order_id, o.customer_id, o.production_date, o.production_code,
                 o.production_date + COALESCE(pc.delivery_days_after, 0) AS delivery_date
            FROM om_orders o
            LEFT JOIN om_production_codes pc ON pc.tenant_id = o.tenant_id AND pc.production_code = o.production_code
           WHERE o.tenant_id = p_tenant_id AND o.production_date BETWEEN p_from AND p_to
             AND (v_code IS NULL OR o.production_code = v_code) AND COALESCE(o.import_status, 'APPROVED') = 'APPROVED'
      ), plan AS (
          SELECT s.delivery_date, s.production_code, p.ship_to_customer_id, min(p.stop_no) AS stop_no
            FROM (SELECT DISTINCT delivery_date, production_code FROM ord) s
            CROSS JOIN LATERAL bps.om_route_plan(p_tenant_id, s.delivery_date, s.production_code) p
           WHERE p.route_id IS NOT NULL
           GROUP BY s.delivery_date, s.production_code, p.ship_to_customer_id
      ), ln AS (        -- one row per date, time, customer and item
          SELECT ord.production_date, ord.production_code, ord.delivery_date, ord.customer_id,
                 i.item_number, COALESCE(i.item_name, i.item_description) AS item_name, SUM(ol.quantity) AS quantity
            FROM ord JOIN om_order_lines ol ON ol.order_id = ord.order_id AND ol.quantity <> 0
            JOIN fnd_items i ON i.item_id = ol.item_id
            JOIN inv_item_categories cat ON cat.category_id = i.category_id AND cat.requires_packing
           GROUP BY ord.production_date, ord.production_code, ord.delivery_date, ord.customer_id, i.item_number, i.item_name, i.item_description
      ), cu AS (        -- one row per date, time and customer
          SELECT ln.production_date, ln.production_code, c.customer_name, c.customer_number, pl.stop_no,
                 COALESCE(t.label, ln.production_code) AS time_name, t.display_order AS time_order,
                 jsonb_agg(jsonb_build_object('item_number', ln.item_number, 'item_name', ln.item_name, 'quantity', ln.quantity)
                           ORDER BY ln.item_number, ln.item_name) AS lines
            FROM ln
            JOIN fnd_customers c ON c.customer_id = ln.customer_id
            LEFT JOIN plan pl ON pl.delivery_date = ln.delivery_date AND pl.production_code = ln.production_code AND pl.ship_to_customer_id = ln.customer_id
            LEFT JOIN om_production_codes t ON t.tenant_id = p_tenant_id AND t.production_code = ln.production_code
           GROUP BY ln.production_date, ln.production_code, ln.customer_id, c.customer_name, c.customer_number, pl.stop_no, t.label, t.display_order
      )
      SELECT jsonb_build_object(
               'from', p_from, 'to', p_to, 'production_code', v_code,
               'printed_label', to_char(now() AT TIME ZONE bps.fnd_tenant_time_zone(p_tenant_id), 'FMDay, MM.DD.YY FMHH12:MI AM'),
               'customers', COALESCE(jsonb_agg(jsonb_build_object(
                   'production_date', production_date, 'date_label', to_char(production_date, 'Dy, MM.DD.YY'),
                   'production_code', production_code, 'time_name', time_name, 'customer_name', customer_name,
                   'customer_number', customer_number, 'stop_no', stop_no, 'lines', lines)
                 ORDER BY production_date, time_order NULLS LAST, production_code, stop_no NULLS LAST, customer_name), '[]'::jsonb))
        FROM cu
    );
END;
$function$;

REVOKE EXECUTE ON FUNCTION bps.om_report_category_packing_get(bigint, date, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_report_category_packing_get(bigint, date, date, text) TO authenticated, service_role, bps_dev;
