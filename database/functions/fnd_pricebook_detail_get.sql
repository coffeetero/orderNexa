-- ============================================================
-- fnd_pricebook_detail_get: one pricing book with its item lines, customer assignments and status.
-- This file holds the live definition (from migration/add_pricebook_status_and_disable.sql); since 2026-11-29 the item
-- category comes from inv_item_categories (still the category code).
-- ============================================================
CREATE OR REPLACE FUNCTION bps.fnd_pricebook_detail_get(p_tenant_id bigint, p_pricebook_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'bps', 'public'
AS $function$
BEGIN
  PERFORM bps.fnd_assert_active_tenant(p_tenant_id);
  RETURN jsonb_build_object(
    'items', COALESCE((SELECT jsonb_agg(jsonb_build_object('pricebook_item_id', i.pricebook_item_id, 'item_id', i.item_id, 'item_number', it.item_number,
        'item_name', it.item_name, 'category', cat.category_code, 'item_price', i.item_price, 'is_active', i.is_active) ORDER BY cat.category_code, it.item_number)
        FROM bps.fnd_pricebook_items i JOIN bps.fnd_items it ON it.item_id = i.item_id JOIN bps.inv_item_categories cat ON cat.category_id = it.category_id WHERE i.pricebook_id = p_pricebook_id AND i.tenant_id = p_tenant_id), '[]'::jsonb),
    'assignments', COALESCE((SELECT jsonb_agg(jsonb_build_object('customer_id', cp.customer_id, 'customer_name', c.customer_name, 'assignment_type', cp.assignment_type,
        'status', cp.status, 'is_active', cp.is_active, 'effective_start_date', cp.effective_start_date, 'effective_end_date', cp.effective_end_date,
        'precedence', cp.precedence) ORDER BY c.customer_name, cp.precedence)
        FROM bps.fnd_customer_pricebooks cp JOIN bps.fnd_customers c ON c.customer_id = cp.customer_id
       WHERE cp.pricebook_id = p_pricebook_id AND cp.tenant_id = p_tenant_id), '[]'::jsonb));
END $function$;

REVOKE EXECUTE ON FUNCTION bps.fnd_pricebook_detail_get(bigint, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.fnd_pricebook_detail_get(bigint, bigint) TO authenticated, service_role, bps_dev;
