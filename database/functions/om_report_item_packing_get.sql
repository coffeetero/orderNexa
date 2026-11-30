-- ============================================================
-- om_report_item_packing_get: Item Packing Summary (the old BPS "Item Packing Summary Count" cards, owner request 2026-11-29).
-- One card per production date, production time and item ordered in [p_from, p_to] (one production code when given), from
-- the approved orders as sold (compound items are not expanded: a set is packed as a set). Per card:
--   sold        total quantity sold, in the item's unit of sale
--   per_batch   items per recipe = 1 / item weight (a recipe is 1 lb of dough, as in the old system); NULL without a weight
--   recipes     whole recipes = sold x item weight, rounded down; NULL without a weight
--   per_tray    items per tray = the item's box capacity (fnd_items.box_capacity_volume, the old box size); NULL when not set
--   trays       full trays = sold / per_tray, rounded down; items = what is left (owner decision: plain arithmetic, so 12 sold
--               at 2 per tray is 6 trays and 0 items)
-- Only items whose category requires baking (inv_item_categories.requires_baking; the old cards left out items like Pretzel Salt).
-- Cards are ordered by date, production time (om_production_codes order), item category (category order) and item number.
-- Staff only. Returns { from, to, production_code, printed_label, cards: [{ production_date, date_label, production_code,
--   time_name, item_id, item_number, item_name, category, sold, per_batch, recipes, per_tray, trays, items }] }
-- ============================================================
CREATE OR REPLACE FUNCTION bps.om_report_item_packing_get(p_tenant_id bigint, p_from date, p_to date, p_production_code text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_code text := NULLIF(UPPER(TRIM(p_production_code)), '');
BEGIN
    IF NOT bps.fnd_is_tenant_staff(p_tenant_id) THEN
        RAISE EXCEPTION 'Only tenant staff can run reports';
    END IF;
    IF NOT bps.fnd_has_access('reports.item-packing-summary', 'R') THEN   -- the report's own access area (fnd_reports, Admin › Company Roles)
        RAISE EXCEPTION 'Your role does not allow this report';
    END IF;
    IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN
        RAISE EXCEPTION 'A valid from date and to date are required';
    END IF;

    RETURN (
      WITH sold AS (
          SELECT o.tenant_id, o.production_date, o.production_code, ol.item_id, SUM(ol.quantity) AS sold
            FROM om_orders o JOIN om_order_lines ol ON ol.order_id = o.order_id AND ol.tenant_id = o.tenant_id
           WHERE o.tenant_id = p_tenant_id AND o.production_date BETWEEN p_from AND p_to
             AND (v_code IS NULL OR o.production_code = v_code) AND COALESCE(o.import_status, 'APPROVED') = 'APPROVED'
             AND ol.quantity <> 0
           GROUP BY o.tenant_id, o.production_date, o.production_code, ol.item_id
      ), c AS (
          SELECT s.production_date, s.production_code, COALESCE(p.label, s.production_code) AS time_name, p.display_order AS time_order,
                 i.item_id, i.item_number, COALESCE(i.item_name, i.item_description) AS item_name,
                 cat.category_name AS category, cat.sort_order AS cat_order, s.sold,
                 NULLIF(i.item_weight, 0) AS w, NULLIF(i.box_capacity_volume, 0) AS per_tray
            FROM sold s JOIN fnd_items i ON i.item_id = s.item_id
            JOIN inv_item_categories cat ON cat.category_id = i.category_id AND cat.requires_baking
            LEFT JOIN om_production_codes p ON p.tenant_id = s.tenant_id AND p.production_code = s.production_code
      )
      SELECT jsonb_build_object(
               'from', p_from, 'to', p_to, 'production_code', v_code,
               'printed_label', to_char(now() AT TIME ZONE bps.fnd_tenant_time_zone(p_tenant_id), 'FMDay, MM.DD.YY FMHH12:MI AM'),
               'cards', COALESCE(jsonb_agg(jsonb_build_object(
                   'production_date', c.production_date, 'date_label', to_char(c.production_date, 'Dy., MM.DD.YY'),
                   'production_code', c.production_code, 'time_name', c.time_name,
                   'item_id', c.item_id, 'item_number', c.item_number, 'item_name', c.item_name, 'category', c.category,
                   'sold', trim_scale(c.sold),
                   'per_batch', round(1 / c.w, 1),
                   'recipes', floor(c.sold * c.w),
                   'per_tray', trim_scale(c.per_tray),
                   'trays', floor(c.sold / c.per_tray),
                   'items', trim_scale(c.sold - floor(c.sold / c.per_tray) * c.per_tray))
                 ORDER BY c.production_date, c.time_order NULLS LAST, c.production_code, c.cat_order NULLS LAST, c.category, c.item_number), '[]'::jsonb))
        FROM c
    );
END;
$function$;
