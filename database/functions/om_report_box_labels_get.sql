-- ============================================================
-- om_report_box_labels_get: Packing Labels, one per bag or box (the old BPS "labels 4line Big Dark Letters", owner request
-- 2026-11-29; Box Labels was folded into Packing Labels the same day).
-- One label per box to pack, for the chosen customers and production dates (one code when given):
--   - The items are split into bags and boxes by om_pack_boxes_build (shared with the Bill of Lading's bag count).
--   - Boxes are numbered 1..N per customer, production date and time (box_no / box_count), in order number order.
--   - Route and stop: Routes Maintenance for the delivery date (production date + the code's delivery days) and code.
--   - p_ranges (optional): { "<customer_id>": [first, last] } prints only those label numbers for that customer (to reprint
--     some); the numbering and totals stay those of the whole set.
-- Approved orders only; only items whose category requires packing; compound items as ordered.
-- SECURITY DEFINER (reads the internal route plan, like om_report_packing_manager_get): the active company, staff access and
-- the report's own area (reports.packing-labels) are checked first; every read is limited to p_tenant_id.
-- Returns { printed_label, labels: [{ production_date, production_code, date_label ('Nov 23(AM)'), customer_id, customer_number,
--   customer_name, department,
--   order_number, box_name, box_no, box_count, route_name, stop_no, lines: [{ item_number, item_name, quantity, unit, prep }] }] }
-- prep: the first letters of the line's preparation options (C covered, W wrapped, S sliced).
-- ============================================================
DROP FUNCTION IF EXISTS bps.om_report_box_labels_get(bigint, date, date, text, bigint[]);
CREATE OR REPLACE FUNCTION bps.om_report_box_labels_get(p_tenant_id bigint, p_from date, p_to date, p_production_code text, p_customer_ids bigint[],
                                                         p_ranges jsonb DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_code  text := NULLIF(UPPER(TRIM(p_production_code)), '');
BEGIN
    PERFORM bps.fnd_assert_active_tenant(p_tenant_id);
    IF NOT bps.fnd_is_tenant_staff(p_tenant_id) THEN
        RAISE EXCEPTION 'Only tenant staff can run reports';
    END IF;
    IF NOT bps.fnd_has_access('reports.packing-labels', 'R') THEN   -- the report's own access area (fnd_reports, Admin › Company Roles)
        RAISE EXCEPTION 'Your role does not allow this report';
    END IF;
    IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN
        RAISE EXCEPTION 'A valid from date and to date are required';
    END IF;
    IF p_customer_ids IS NULL OR COALESCE(array_length(p_customer_ids, 1), 0) = 0 THEN
        RAISE EXCEPTION 'Select at least one customer';
    END IF;

    PERFORM bps.om_pack_boxes_build(p_tenant_id, p_from, p_to, v_code, p_customer_ids);   -- fills tmp_bl_box / tmp_bl_line

    RETURN (
      WITH ord AS (
          SELECT o.order_id, o.order_number, o.customer_id, o.department_event, o.production_date, o.production_code,
                 o.production_date + COALESCE(pc.delivery_days_after, 0) AS delivery_date, COALESCE(pc.label, o.production_code) AS time_name
            FROM om_orders o
            LEFT JOIN om_production_codes pc ON pc.tenant_id = o.tenant_id AND pc.production_code = o.production_code
           WHERE o.order_id IN (SELECT DISTINCT order_id FROM tmp_bl_box)
      ), plan AS (
          SELECT s.delivery_date, s.production_code, p.ship_to_customer_id, min(p.stop_no) AS stop_no, min(r.route_name) AS route_name
            FROM (SELECT DISTINCT delivery_date, production_code FROM ord) s
            CROSS JOIN LATERAL bps.om_route_plan(p_tenant_id, s.delivery_date, s.production_code) p
            JOIN om_routes r ON r.route_id = p.route_id
           GROUP BY s.delivery_date, s.production_code, p.ship_to_customer_id
      ), bx AS (
          SELECT b.box_seq, b.box_name, ord.*, c.customer_name, c.customer_number, pl.stop_no, pl.route_name,
                 row_number() OVER w AS box_no, count(*) OVER (PARTITION BY ord.production_date, ord.production_code, ord.customer_id) AS box_count
            FROM tmp_bl_box b
            JOIN ord ON ord.order_id = b.order_id
            JOIN fnd_customers c ON c.customer_id = ord.customer_id
            LEFT JOIN plan pl ON pl.delivery_date = ord.delivery_date AND pl.production_code = ord.production_code AND pl.ship_to_customer_id = ord.customer_id
          WINDOW w AS (PARTITION BY ord.production_date, ord.production_code, ord.customer_id
                       ORDER BY ord.order_number, b.box_sort NULLS LAST, b.box_legacy NULLS LAST, b.box_name NULLS LAST, b.kind, b.box_seq)
      )
      SELECT jsonb_build_object(
               'printed_label', to_char(now() AT TIME ZONE bps.fnd_tenant_time_zone(p_tenant_id), 'FMDay, MM.DD.YY FMHH12:MI AM'),
               'labels', COALESCE(jsonb_agg(jsonb_build_object(
                   'production_date', bx.production_date, 'production_code', bx.production_code,
                   'date_label', to_char(bx.production_date, 'Mon FMDD') || '(' || bx.time_name || ')',
                   'customer_id', bx.customer_id, 'customer_number', c2.cnum,
                   'customer_name', bx.customer_name, 'department', bx.department_event, 'order_number', bx.order_number,
                   'box_name', bx.box_name, 'box_no', bx.box_no, 'box_count', bx.box_count,
                   'route_name', bx.route_name, 'stop_no', bx.stop_no,
                   'lines', (SELECT jsonb_agg(jsonb_build_object('item_number', t.item_number, 'item_name', t.item_name,
                                     'quantity', trim_scale(t.quantity), 'unit', t.unit, 'prep', t.prep) ORDER BY t.line_seq)
                               FROM tmp_bl_line t WHERE t.box_seq = bx.box_seq))
                 ORDER BY bx.production_date, bx.production_code, bx.stop_no NULLS LAST, bx.customer_name, bx.box_no), '[]'::jsonb))
        FROM bx
        CROSS JOIN LATERAL (SELECT bx.customer_number AS cnum) c2
       WHERE p_ranges IS NULL OR NOT (p_ranges ? bx.customer_id::text)
          OR bx.box_no BETWEEN COALESCE((p_ranges -> bx.customer_id::text ->> 0)::int, 1) AND COALESCE((p_ranges -> bx.customer_id::text ->> 1)::int, 2147483647)
    );
END;
$function$;

REVOKE EXECUTE ON FUNCTION bps.om_report_box_labels_get(bigint, date, date, text, bigint[], jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_report_box_labels_get(bigint, date, date, text, bigint[], jsonb) TO authenticated, service_role, bps_dev;
