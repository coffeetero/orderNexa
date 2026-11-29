-- ============================================================
-- om_report_bakers_get
-- Baker's Report data: for each production date in [p_from, p_to] and code (one code when given), the item totals grouped
-- by item category, with the dough type, unit and order count; category and run totals; and changed_since_print
-- (an order or order line created or changed after the last Baker's Report print). Staff only; does not stamp prints
-- (see om_production_runs_mark_printed).
-- Reads the orders by production date and code (2026-11-29), so it needs neither Post Orders to Production nor a production run:
-- orders loaded from the old system report too. A date + code is listed when it has orders or a run. The run, when there is one,
-- gives the delivery date and the print stamps; otherwise the delivery date comes from the production code's settings and the
-- print fields are empty (production_run_id is NULL). Orders with no production code form their own group (code NULL) under All codes.
-- Compound items are expanded into their components (om_production_item_quantities): quantities and totals count the items to bake, and
-- in_compounds is the part of an item's quantity that comes from compound items. The compound items themselves are listed in
-- compounds (to assemble) and are not part of the totals.
-- Returns { runs: [{ production_run_id, production_date, production_code, delivery_date, order_count, total_quantity,
--   last_printed_at, changed_since_print, compounds: [{ item_number, item_name, quantity, order_count }],
--   categories: [{ category, total_quantity, items: [{ item_number, item_name,
--   dough_type, unit_of_sale, quantity, in_compounds, order_count }] }] }] }
-- ============================================================
CREATE OR REPLACE FUNCTION bps.om_report_bakers_get(p_tenant_id bigint, p_from date, p_to date, p_production_code text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_code text := NULLIF(UPPER(TRIM(p_production_code)), '');
    v_runs jsonb;
BEGIN
    IF NOT bps.fnd_is_tenant_staff(p_tenant_id) THEN
        RAISE EXCEPTION 'Only tenant staff can run reports';
    END IF;
    IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN
        RAISE EXCEPTION 'A valid from date and to date are required';
    END IF;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'production_run_id',   r.production_run_id,
               'production_date',     g.production_date,
               'production_code',     g.production_code,
               'delivery_date',       COALESCE(r.delivery_date, g.production_date + COALESCE(pc.delivery_days_after, 0)),
               'order_count',         (SELECT COUNT(*) FROM om_orders o WHERE o.tenant_id = p_tenant_id AND o.production_date = g.production_date AND o.production_code IS NOT DISTINCT FROM g.production_code AND COALESCE(o.import_status, 'APPROVED') = 'APPROVED'),
               'total_quantity',      (SELECT COALESCE(SUM(q.quantity), 0) FROM om_production_item_quantities(p_tenant_id, g.production_date, g.production_code) q),
               'compounds',           COALESCE((SELECT jsonb_agg(jsonb_build_object('item_number', c.item_number, 'item_name', c.item_name, 'quantity', c.qty, 'order_count', c.orders) ORDER BY c.item_number)
                                          FROM (SELECT i.item_number, i.item_name, SUM(ol.quantity) AS qty, COUNT(DISTINCT ol.order_id) AS orders
                                                  FROM om_order_lines ol JOIN om_orders o ON o.order_id = ol.order_id AND o.tenant_id = ol.tenant_id
                                                  JOIN fnd_items i ON i.item_id = ol.item_id AND i.is_compound
                                                 WHERE o.tenant_id = p_tenant_id AND o.production_date = g.production_date AND o.production_code IS NOT DISTINCT FROM g.production_code AND ol.quantity <> 0 AND COALESCE(o.import_status, 'APPROVED') = 'APPROVED'
                                                 GROUP BY i.item_id, i.item_number, i.item_name) c), '[]'::jsonb),
               'last_printed_at',     r.baker_sheet_printed_at,
               'changed_since_print', r.baker_sheet_printed_at IS NOT NULL AND (
                    EXISTS (SELECT 1 FROM om_orders o WHERE o.tenant_id = p_tenant_id AND o.production_date = g.production_date AND o.production_code IS NOT DISTINCT FROM g.production_code AND o.updated_at > r.baker_sheet_printed_at)
                 OR EXISTS (SELECT 1 FROM om_order_lines ol JOIN om_orders o ON o.order_id = ol.order_id
                             WHERE o.tenant_id = p_tenant_id AND o.production_date = g.production_date AND o.production_code IS NOT DISTINCT FROM g.production_code AND ol.updated_at > r.baker_sheet_printed_at)),
               'categories', COALESCE((
                    SELECT jsonb_agg(jsonb_build_object('category', cat.category, 'total_quantity', cat.total, 'items', cat.items) ORDER BY cat.category)
                      FROM (
                        SELECT g.category, SUM(g.quantity) AS total,
                               jsonb_agg(jsonb_build_object('item_number', g.item_number, 'item_name', g.item_name, 'dough_type', g.dough_type,
                                                            'unit_of_sale', g.unit_of_sale, 'quantity', g.quantity, 'in_compounds', g.in_compounds, 'order_count', g.orders)
                                         ORDER BY g.dough_type NULLS LAST, g.item_name) AS items
                          FROM (
                            SELECT COALESCE(NULLIF(TRIM(i.category), ''), 'Uncategorised') AS category, i.item_number, COALESCE(i.item_name, MAX(ol.item_description)) AS item_name,
                                   i.dough_type, i.unit_of_sale, SUM(ol.quantity) AS quantity, COALESCE(SUM(ol.quantity) FILTER (WHERE ol.from_compound), 0) AS in_compounds, COUNT(DISTINCT ol.order_id) AS orders
                              FROM om_production_item_quantities(p_tenant_id, g.production_date, g.production_code) ol
                              LEFT JOIN fnd_items i ON i.item_id = ol.item_id
                             GROUP BY i.item_id, i.category, i.item_number, i.item_name, i.dough_type, i.unit_of_sale
                          ) g
                         GROUP BY g.category
                      ) cat
               ), '[]'::jsonb)
           ) ORDER BY g.production_date, g.production_code NULLS LAST), '[]'::jsonb)
      INTO v_runs
      FROM (SELECT DISTINCT o.production_date, o.production_code
              FROM om_orders o
             WHERE o.tenant_id = p_tenant_id AND o.production_date BETWEEN p_from AND p_to
               AND (v_code IS NULL OR o.production_code = v_code) AND COALESCE(o.import_status, 'APPROVED') = 'APPROVED'
            UNION
            SELECT r0.production_date, r0.production_code
              FROM om_production_runs r0
             WHERE r0.tenant_id = p_tenant_id AND r0.production_date BETWEEN p_from AND p_to
               AND (v_code IS NULL OR r0.production_code = v_code)) g
      LEFT JOIN om_production_runs r ON r.tenant_id = p_tenant_id AND r.production_date = g.production_date AND r.production_code = g.production_code
      LEFT JOIN om_production_codes pc ON pc.tenant_id = p_tenant_id AND pc.production_code = g.production_code;

    RETURN jsonb_build_object('runs', v_runs);
END;
$function$;
