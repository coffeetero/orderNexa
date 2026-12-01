-- ============================================================
-- fnd_item_spec_sheets_get
-- Customer portal › Spec Sheets: the items whose spec sheet a customer may open (active, Show in portal, priced for the
-- customer today), as [{ item_id, item_number, item_name, has_image }] by item name. p_customer_id must be in the caller's
-- scope (staff with all customers pass too). SECURITY DEFINER for the same reason as fnd_item_spec_sheet_get.
-- ============================================================
CREATE OR REPLACE FUNCTION bps.fnd_item_spec_sheets_get(p_tenant_id bigint, p_customer_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
  v_prices jsonb;
BEGIN
  PERFORM bps.fnd_assert_active_tenant(p_tenant_id);
  IF p_customer_id IS NULL OR NOT bps.fnd_customer_in_scope(p_customer_id)
     OR NOT EXISTS (SELECT 1 FROM fnd_customers c WHERE c.tenant_id = p_tenant_id AND c.customer_id = p_customer_id) THEN
    RAISE EXCEPTION 'Customer not found';
  END IF;
  v_prices := bps.fnd_item_prices_map(p_tenant_id, p_customer_id, (now() AT TIME ZONE bps.fnd_tenant_time_zone(p_tenant_id))::date, NULL);
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object('item_id', i.item_id, 'item_number', i.item_number, 'item_name', initcap(i.item_name),
                                        'has_image', i.image_path IS NOT NULL) ORDER BY i.item_name, i.item_number)
      FROM fnd_items i
     WHERE i.tenant_id = p_tenant_id AND i.is_active AND i.spec_show_in_portal AND v_prices ? i.item_id::text), '[]'::jsonb);
END
$function$;

REVOKE EXECUTE ON FUNCTION bps.fnd_item_spec_sheets_get(bigint, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.fnd_item_spec_sheets_get(bigint, bigint) TO authenticated, service_role, bps_dev;
