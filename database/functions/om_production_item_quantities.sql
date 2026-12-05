-- ============================================================
-- om_production_item_quantities (was om_run_item_quantities, which took a production run; 2026-11-29)
-- The items to produce for one production date and code, read from the orders themselves (not from a production run, so
-- orders loaded from the old system count too). A NULL code matches orders with no production code.
-- A simple item's order line is returned as ordered (from_compound = false); a compound item's line is replaced by its
-- components, quantity ordered x component quantity (from_compound = true). One level, since compound items hold only
-- simple items. A compound item with no components returns nothing. Used by the Baker's Report.
-- ============================================================
DROP FUNCTION IF EXISTS bps.om_run_item_quantities(bigint, bigint);

CREATE OR REPLACE FUNCTION bps.om_production_item_quantities(p_tenant_id bigint, p_production_date date, p_production_code text)
RETURNS TABLE (order_id bigint, item_id bigint, item_description text, quantity numeric, from_compound boolean)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $$
    SELECT ol.order_id, ol.item_id, ol.item_description, ol.quantity, false
      FROM om_order_lines ol
      JOIN om_orders o ON o.order_id = ol.order_id AND o.tenant_id = ol.tenant_id
      LEFT JOIN fnd_items i ON i.item_id = ol.item_id
     WHERE o.tenant_id = p_tenant_id AND o.production_date = p_production_date AND o.production_code IS NOT DISTINCT FROM p_production_code
       AND ol.quantity <> 0 AND COALESCE(o.import_status, 'APPROVED') = 'APPROVED' AND (i.item_type IS NULL OR i.item_type <> 'COMPOUND')
    UNION ALL
    SELECT ol.order_id, b.item_id, NULL::text, ol.quantity * b.quantity, true
      FROM om_order_lines ol
      JOIN om_orders o ON o.order_id = ol.order_id AND o.tenant_id = ol.tenant_id
      JOIN fnd_items p ON p.item_id = ol.item_id AND p.item_type = 'COMPOUND'
      JOIN fnd_item_bom b ON b.parent_item_id = p.item_id AND b.tenant_id = p.tenant_id
     WHERE o.tenant_id = p_tenant_id AND o.production_date = p_production_date AND o.production_code IS NOT DISTINCT FROM p_production_code
       AND ol.quantity <> 0 AND COALESCE(o.import_status, 'APPROVED') = 'APPROVED'
$$;

REVOKE EXECUTE ON FUNCTION bps.om_production_item_quantities(bigint, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_production_item_quantities(bigint, date, text) TO authenticated, service_role, bps_dev;
