-- ============================================================
-- om_report_packing_manager_get: Packing Manager's List (the old BPS report, owner request 2026-11-29).
-- The bags and cake boxes the packing manager prepares, per production date and time, grouped by box department, route and
-- stop, one line per order and box:
--   - Only boxes with a packing department (inv_boxes.packing_department: the paper bags and cake boxes; cartons have none).
--   - boxes = for one order, the sum over its lines packed in that box of quantity / the item's box capacity
--     (fnd_items.box_capacity_volume), rounded up; lines whose item has no capacity count one box each.
--   - Route and stop: Routes Maintenance for the order's delivery date (production date + the code's delivery days) and
--     production code (om_route_plan); orders with no stop are listed under "No route".
-- Approved orders only; compound items are packed as ordered (not expanded); only items whose category requires packing.
-- Order: production date, time, department, route sort order, stop, customer, box order, boxes.
-- SECURITY DEFINER (like om_route_sheet_get) because it reads the internal route plan (om_route_plan); the active company and
-- staff access are checked first and every read is limited to p_tenant_id. Staff only. Returns { from, to, production_code, printed_label, groups: [{ production_date, date_label, production_code,
--   time_name, department, route_name, stops: [{ stop_no, lines: [{ customer_name, box_name, boxes }] }] }] }
-- ============================================================
CREATE OR REPLACE FUNCTION bps.om_report_packing_manager_get(p_tenant_id bigint, p_from date, p_to date, p_production_code text DEFAULT NULL)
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
    IF NOT bps.fnd_has_access('reports.packing-manager', 'R') THEN   -- the report's own access area (fnd_reports, Admin › Company Roles)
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
      ), slots AS (
          SELECT DISTINCT delivery_date, production_code FROM ord
      ), plan AS (
          SELECT s.delivery_date, s.production_code, p.ship_to_customer_id, p.route_id, p.stop_no
            FROM slots s CROSS JOIN LATERAL bps.om_route_plan(p_tenant_id, s.delivery_date, s.production_code) p
           WHERE p.route_id IS NOT NULL
      ), ln AS (        -- one row per order and box
          SELECT ord.order_id, ord.customer_id, ord.production_date, ord.production_code, ord.delivery_date,
                 b.box_id, b.box_name, b.packing_department, b.sort_order AS box_sort, b.legacy_box_id,
                 ceil(SUM(CASE WHEN COALESCE(i.box_capacity_volume, 0) > 0 THEN ol.quantity / i.box_capacity_volume ELSE 1 END)) AS boxes
            FROM ord JOIN om_order_lines ol ON ol.order_id = ord.order_id AND ol.quantity <> 0
            JOIN fnd_items i ON i.item_id = ol.item_id
            JOIN inv_item_categories cat ON cat.category_id = i.category_id AND cat.requires_packing
            JOIN inv_boxes b ON b.box_id = i.box_id AND b.packing_department IS NOT NULL
           GROUP BY ord.order_id, ord.customer_id, ord.production_date, ord.production_code, ord.delivery_date,
                    b.box_id, b.box_name, b.packing_department, b.sort_order, b.legacy_box_id
      ), placed AS (
          SELECT ln.*, c.customer_name, pl.route_id, pl.stop_no, r.route_name, r.sort_order AS route_sort,
                 COALESCE(t.label, ln.production_code) AS time_name, t.display_order AS time_order
            FROM ln
            JOIN fnd_customers c ON c.customer_id = ln.customer_id
            LEFT JOIN plan pl ON pl.delivery_date = ln.delivery_date AND pl.production_code = ln.production_code AND pl.ship_to_customer_id = ln.customer_id
            LEFT JOIN om_routes r ON r.route_id = pl.route_id
            LEFT JOIN om_production_codes t ON t.tenant_id = p_tenant_id AND t.production_code = ln.production_code
      ), st AS (        -- one row per group (date, time, department, route) and stop
          SELECT production_date, production_code, time_name, time_order, packing_department, route_id, route_name, route_sort, stop_no,
                 jsonb_agg(jsonb_build_object('customer_name', customer_name, 'box_name', box_name, 'boxes', boxes)
                           ORDER BY customer_name, box_sort, legacy_box_id, boxes) AS lines
            FROM placed
           GROUP BY production_date, production_code, time_name, time_order, packing_department, route_id, route_name, route_sort, stop_no
      ), gr AS (
          SELECT production_date, production_code, time_name, time_order, packing_department, route_name, route_sort,
                 jsonb_agg(jsonb_build_object('stop_no', stop_no, 'lines', lines) ORDER BY stop_no NULLS LAST) AS stops
            FROM st
           GROUP BY production_date, production_code, time_name, time_order, packing_department, route_id, route_name, route_sort
      )
      SELECT jsonb_build_object(
               'from', p_from, 'to', p_to, 'production_code', v_code,
               'printed_label', to_char(now() AT TIME ZONE bps.fnd_tenant_time_zone(p_tenant_id), 'FMDay, MM.DD.YY FMHH12:MI AM'),
               'groups', COALESCE(jsonb_agg(jsonb_build_object(
                   'production_date', production_date, 'date_label', to_char(production_date, 'Dy., MM.DD.YY'),
                   'production_code', production_code, 'time_name', time_name, 'department', packing_department,
                   'route_name', COALESCE(route_name, 'No route'), 'stops', stops)
                 ORDER BY production_date, time_order NULLS LAST, production_code, packing_department, route_sort NULLS LAST, route_name), '[]'::jsonb))
        FROM gr
    );
END;
$function$;

REVOKE EXECUTE ON FUNCTION bps.om_report_packing_manager_get(bigint, date, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_report_packing_manager_get(bigint, date, date, text) TO authenticated, service_role, bps_dev;
