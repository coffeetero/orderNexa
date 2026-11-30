-- ============================================================
-- om_report_box_labels_get: Packing Labels, one per bag or box (the old BPS "labels 4line Big Dark Letters", owner request
-- 2026-11-29; Box Labels was folded into Packing Labels the same day).
-- One label per box to pack, for the chosen customers and production dates (one code when given):
--   - Per order (department / event), per box (the item's box, in box order), the items are split into boxes by the item's
--     box capacity (fnd_items.box_capacity_volume): each full box holds one item at capacity; what is left of the items in
--     that box is packed together, in order line order, while it fits (the shares quantity / capacity add up to 1 at most),
--     then a new box starts. An item with no capacity takes a box of its own.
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
    l       record;
    v_key   text := '';
    v_box   integer := 0;      -- running box id
    v_rem   integer;           -- the open remainder box for the current order and box type
    v_fill  numeric;
    v_share numeric;
    v_full  integer;
    v_left  numeric;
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

    DROP TABLE IF EXISTS tmp_bl_line, tmp_bl_box;
    CREATE TEMP TABLE tmp_bl_box (box_seq integer, kind integer, order_id bigint, box_sort integer, box_legacy integer, box_name text) ON COMMIT DROP;
    CREATE TEMP TABLE tmp_bl_line (box_seq integer, line_seq bigint, item_number text, item_name text, quantity numeric, unit text, prep text) ON COMMIT DROP;

    FOR l IN
        SELECT o.order_id, ol.order_line_id, i.item_number, COALESCE(i.item_name, i.item_description) AS item_name, ol.quantity,
               NULLIF(i.box_capacity_volume, 0) AS cap, u.uom_name AS unit,
               (SELECT string_agg(left(COALESCE(p ->> 'label', p ->> 'value', p #>> '{}'), 1), '' ORDER BY ord)
                  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(ol.prep_options) = 'array' THEN ol.prep_options ELSE '[]'::jsonb END)
                       WITH ORDINALITY x(p, ord)) AS prep,
               b.box_id, b.sort_order AS box_sort, b.legacy_box_id AS box_legacy, b.box_name
          FROM om_orders o
          JOIN om_order_lines ol ON ol.order_id = o.order_id AND ol.tenant_id = o.tenant_id AND ol.quantity > 0
          JOIN fnd_items i ON i.item_id = ol.item_id
          JOIN inv_item_categories cat ON cat.category_id = i.category_id AND cat.requires_packing
          JOIN fnd_uom u ON u.uom_id = i.uom_id
          LEFT JOIN inv_boxes b ON b.box_id = i.box_id
         WHERE o.tenant_id = p_tenant_id AND o.production_date BETWEEN p_from AND p_to AND o.customer_id = ANY (p_customer_ids)
           AND (v_code IS NULL OR o.production_code = v_code) AND COALESCE(o.import_status, 'APPROVED') = 'APPROVED'
         ORDER BY o.order_id, b.sort_order NULLS LAST, b.legacy_box_id NULLS LAST, b.box_name NULLS LAST, ol.order_line_id
    LOOP
        IF v_key IS DISTINCT FROM l.order_id || '|' || COALESCE(l.box_id::text, '') THEN
            v_key := l.order_id || '|' || COALESCE(l.box_id::text, '');
            v_rem := NULL; v_fill := 0;
        END IF;
        IF l.cap IS NULL THEN          -- no capacity: the line takes a box of its own
            v_box := v_box + 1;
            INSERT INTO tmp_bl_box VALUES (v_box, 1, l.order_id, l.box_sort, l.box_legacy, l.box_name);
            INSERT INTO tmp_bl_line VALUES (v_box, l.order_line_id, l.item_number, l.item_name, l.quantity, l.unit, l.prep);
            CONTINUE;
        END IF;
        v_full := floor(l.quantity / l.cap);
        FOR k IN 1..v_full LOOP        -- full boxes of this item
            v_box := v_box + 1;
            INSERT INTO tmp_bl_box VALUES (v_box, 1, l.order_id, l.box_sort, l.box_legacy, l.box_name);
            INSERT INTO tmp_bl_line VALUES (v_box, l.order_line_id, l.item_number, l.item_name, l.cap, l.unit, l.prep);
        END LOOP;
        v_left := l.quantity - v_full * l.cap;
        IF v_left > 0 THEN             -- what is left joins the open remainder box while it fits
            v_share := v_left / l.cap;
            IF v_rem IS NULL OR v_fill + v_share > 1.0000001 THEN
                v_box := v_box + 1; v_rem := v_box; v_fill := 0;
                INSERT INTO tmp_bl_box VALUES (v_box, 2, l.order_id, l.box_sort, l.box_legacy, l.box_name);
            END IF;
            v_fill := v_fill + v_share;
            INSERT INTO tmp_bl_line VALUES (v_rem, l.order_line_id, l.item_number, l.item_name, v_left, l.unit, l.prep);
        END IF;
    END LOOP;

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
