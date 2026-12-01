-- ============================================================
-- om_report_bakers_get: Baker's Production Lists #1 and #2 (the old BPS layouts, owner requests 2026-11-29).
-- For the production dates in [p_from, p_to] (one production code when given), the items to bake:
--   List #1 (p_list = 1): all production times added together; dough -> shape and unit weight -> items.
--   List #2 (p_list = 2): dough -> production time (AM, PM…) -> shape and unit weight -> items, each item with its machine
--                         setting (fnd_items.machine_setting, the old MchSet/Wt column).
--   - Orders are read by production date and code (om_production_item_quantities), so neither Post Orders to Production nor a
--     production run is needed and orders loaded from the old system report too. Compound items are expanded into their
--     components (counted under the components' doughs); the compound items themselves are not listed.
--   - Dough and shape names and order come from Admin › Lookup Codes (ITEMDOUGH, ITEMSHAPE); items with no dough or shape come
--     last; the same shape at several weights is listed lightest first, as the old report did. Production times are named and
--     ordered by om_production_codes.
--   - weight = quantity x the item's weight (item_weight, in its weight unit); unit = the item's unit of sale name (fnd_uom).
--   - pieces = quantity x pieces per unit (fnd_uom.base_qty for units counted in pieces: Pcs 1, Doz 12, 5 Doz 60); NULL for
--     units that are not counted in pieces (Lb, or not set yet: Tray, Box…). A group's pieces are given only when every item in
--     it has them.
--   - last_printed_at / changed_since_print: from the production runs in the range (Baker's Report print stamps), when any.
--   - date_label ('Friday, 10.30.26' or 'Monday, 11.23.26 - Wednesday, 11.25.26') and printed_label (now, company time zone).
-- Staff only; does not stamp prints (see om_production_runs_mark_printed).
-- Returns { list, from, to, date_label, printed_label, production_code, order_count, quantity, weight, last_printed_at,
--   changed_since_print, doughs: [{ dough_code, dough_name, quantity, weight,
--     times: [{ production_code, time_name, quantity, pieces, weight, shapes }],   -- List #2 (List #1: one time, code NULL)
--     shapes: [{ shape_code, shape_name, unit_weight, weight_uom, quantity, pieces, weight,
--                items: [{ item_id, item_number, item_name, machine_setting, unit, unit_pieces, quantity, pieces, weight }] }] }] }
--   (doughs[].shapes is filled when a dough has one time: always on List #1).
-- ============================================================
DROP FUNCTION IF EXISTS bps.om_report_bakers_get(bigint, date, date, text);

CREATE OR REPLACE FUNCTION bps.om_report_bakers_get(p_tenant_id bigint, p_from date, p_to date, p_production_code text DEFAULT NULL,
                                                    p_list integer DEFAULT 1)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_code    text := NULLIF(UPPER(TRIM(p_production_code)), '');
    v_by_time boolean := COALESCE(p_list, 1) = 2;
    v_printed timestamptz;
    v_result  jsonb;
BEGIN
    IF NOT bps.fnd_is_tenant_staff(p_tenant_id) THEN
        RAISE EXCEPTION 'Only tenant staff can run reports';
    END IF;
    IF NOT bps.fnd_has_access('reports.bakers-list-' || CASE WHEN p_list = 2 THEN 2 ELSE 1 END, 'R') THEN   -- the report's own access area (fnd_reports, Admin › Company Roles)
        RAISE EXCEPTION 'Your role does not allow this report';
    END IF;
    IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN
        RAISE EXCEPTION 'A valid from date and to date are required';
    END IF;
    IF COALESCE(p_list, 1) NOT IN (1, 2) THEN
        RAISE EXCEPTION 'Unknown Baker''s list %', p_list;
    END IF;

    SELECT max(r.baker_sheet_printed_at) INTO v_printed
      FROM om_production_runs r
     WHERE r.tenant_id = p_tenant_id AND r.production_date BETWEEN p_from AND p_to AND (v_code IS NULL OR r.production_code = v_code);

    WITH slots AS (   -- every production date + code in the range with approved orders
        SELECT DISTINCT o.production_date, o.production_code
          FROM om_orders o
         WHERE o.tenant_id = p_tenant_id AND o.production_date BETWEEN p_from AND p_to
           AND (v_code IS NULL OR o.production_code = v_code) AND COALESCE(o.import_status, 'APPROVED') = 'APPROVED'
    ), q AS (
        SELECT CASE WHEN v_by_time THEN s.production_code END AS pc, x.item_id, x.quantity
          FROM slots s CROSS JOIN LATERAL bps.om_production_item_quantities(p_tenant_id, s.production_date, s.production_code) x
    ), lk AS (        -- lookup codes: dough, shape
        SELECT s.valueset_code AS list, upper(v.value) AS code, v.label, v.display_order
          FROM fnd_valueset_values v JOIN fnd_valuesets s ON s.valueset_id = v.valueset_id
         WHERE s.tenant_id = p_tenant_id AND s.valueset_code IN ('ITEMDOUGH', 'ITEMSHAPE')
    ), it AS (        -- one row per production time (List #2) and item: quantity, pieces, weight
        SELECT q.pc, i.item_id, i.item_number, COALESCE(i.item_name, i.item_description) AS item_name,
               NULLIF(btrim(i.machine_setting), '') AS machine_setting,
               NULLIF(upper(btrim(i.dough_type)), '') AS dough_code, NULLIF(upper(btrim(i.shape)), '') AS shape_code,
               COALESCE(i.item_weight, 0) AS unit_weight, COALESCE(w.uom_code, 'LB') AS weight_uom,
               u.uom_name AS unit, CASE WHEN u.base_unit = 'PIECE' THEN trim_scale(u.base_qty) END AS unit_pieces,
               -- weight in pounds: the item's weight unit converted (fnd_uom.base_qty = grams per unit; LB when none), 2026-11-30
               SUM(q.quantity) AS quantity, SUM(q.quantity) * COALESCE(i.item_weight, 0) * COALESCE(w.base_qty / 453.59237, 1) AS weight
          FROM q JOIN fnd_items i ON i.item_id = q.item_id
          JOIN fnd_uom u ON u.uom_id = i.uom_id
          LEFT JOIN fnd_uom w ON w.uom_id = i.weight_uom_id
         GROUP BY q.pc, i.item_id, u.uom_id, w.uom_id
        HAVING SUM(q.quantity) <> 0
    ), sh AS (        -- one row per dough, time, shape and unit weight
        SELECT it.dough_code, it.pc, it.shape_code, it.unit_weight, it.weight_uom,
               SUM(it.quantity) AS quantity, SUM(it.weight) AS weight,
               CASE WHEN bool_and(it.unit_pieces IS NOT NULL) THEN SUM(it.quantity * it.unit_pieces) END AS pieces,
               jsonb_agg(jsonb_build_object('item_id', it.item_id, 'item_number', it.item_number, 'item_name', it.item_name,
                         'machine_setting', it.machine_setting, 'unit', it.unit, 'unit_pieces', it.unit_pieces, 'quantity', it.quantity,
                         'pieces', trim_scale(it.quantity * it.unit_pieces), 'weight', round(it.weight, 2)) ORDER BY it.item_number) AS items
          FROM it GROUP BY it.dough_code, it.pc, it.shape_code, it.unit_weight, it.weight_uom
    ), tm AS (        -- one row per dough and time
        SELECT sh.dough_code, sh.pc, SUM(sh.quantity) AS quantity, SUM(sh.weight) AS weight,
               CASE WHEN bool_and(sh.pieces IS NOT NULL) THEN SUM(sh.pieces) END AS pieces,
               jsonb_agg(jsonb_build_object('shape_code', sh.shape_code, 'shape_name', COALESCE(s.label, sh.shape_code, ''),
                         'unit_weight', sh.unit_weight, 'weight_uom', sh.weight_uom,
                         'quantity', sh.quantity, 'pieces', trim_scale(sh.pieces), 'weight', round(sh.weight, 2), 'items', sh.items)
                         ORDER BY s.display_order NULLS LAST, sh.shape_code NULLS LAST, sh.unit_weight) AS shapes
          FROM sh LEFT JOIN lk s ON s.list = 'ITEMSHAPE' AND s.code = sh.shape_code
         GROUP BY sh.dough_code, sh.pc
    ), dg AS (        -- one row per dough
        SELECT tm.dough_code, SUM(tm.quantity) AS quantity, SUM(tm.weight) AS weight,
               jsonb_agg(jsonb_build_object('production_code', tm.pc, 'time_name', COALESCE(p.label, tm.pc),
                         'quantity', tm.quantity, 'pieces', trim_scale(tm.pieces), 'weight', round(tm.weight, 2), 'shapes', tm.shapes)
                         ORDER BY p.display_order NULLS LAST, tm.pc NULLS LAST) AS times,
               (array_agg(tm.shapes))[1] AS first_shapes, count(*) AS n_times
          FROM tm LEFT JOIN om_production_codes p ON p.tenant_id = p_tenant_id AND p.production_code = tm.pc
         GROUP BY tm.dough_code
    )
    SELECT jsonb_build_object(
             'list', COALESCE(p_list, 1), 'from', p_from, 'to', p_to, 'production_code', v_code,
             'date_label', to_char(p_from, 'FMDay, MM.DD.YY') || CASE WHEN p_to > p_from THEN ' - ' || to_char(p_to, 'FMDay, MM.DD.YY') ELSE '' END,
             'printed_label', to_char(now() AT TIME ZONE bps.fnd_tenant_time_zone(p_tenant_id), 'Dy., MM.DD.YY HH12:MIam'),
             'order_count', (SELECT count(*) FROM om_orders o JOIN slots s ON s.production_date = o.production_date AND s.production_code IS NOT DISTINCT FROM o.production_code
                              WHERE o.tenant_id = p_tenant_id AND COALESCE(o.import_status, 'APPROVED') = 'APPROVED'),
             'quantity', COALESCE((SELECT SUM(quantity) FROM dg), 0),
             'weight', round(COALESCE((SELECT SUM(weight) FROM dg), 0), 2),
             'last_printed_at', v_printed,
             'changed_since_print', v_printed IS NOT NULL AND (
                  EXISTS (SELECT 1 FROM om_orders o JOIN slots s ON s.production_date = o.production_date AND s.production_code IS NOT DISTINCT FROM o.production_code
                           WHERE o.tenant_id = p_tenant_id AND o.updated_at > v_printed)
               OR EXISTS (SELECT 1 FROM om_order_lines ol JOIN om_orders o ON o.order_id = ol.order_id
                            JOIN slots s ON s.production_date = o.production_date AND s.production_code IS NOT DISTINCT FROM o.production_code
                           WHERE o.tenant_id = p_tenant_id AND ol.updated_at > v_printed)),
             'doughs', COALESCE((
                SELECT jsonb_agg(jsonb_build_object('dough_code', dg.dough_code, 'dough_name', COALESCE(d.label, dg.dough_code, 'No dough'),
                                 'quantity', dg.quantity, 'weight', round(dg.weight, 2), 'times', dg.times,
                                 'shapes', CASE WHEN dg.n_times = 1 THEN dg.first_shapes ELSE '[]'::jsonb END)
                                 ORDER BY d.display_order NULLS LAST, dg.dough_code NULLS LAST)
                  FROM dg LEFT JOIN lk d ON d.list = 'ITEMDOUGH' AND d.code = dg.dough_code), '[]'::jsonb))
      INTO v_result;

    RETURN v_result;
END;
$function$;
