-- ============================================================
-- fnd_item_spec_sheet_get
-- One item's Product Specification Sheet, every value ready to print (website/lib/pdf/spec-sheet.ts only draws it):
--   { company_name, item_id, item_number, item_name, product_dimensions, unit_weight, net_case_weight, gross_case_weight,
--     case_pack, case_dimensions, shelf_life, image_path, image_updated_at, nutrition_status, label }
-- label is inv_nutrition_label_build of the item's Nutrition Label: for staff whether Draft or Approved (owner request
-- 2026-12-01: preview, print and email always show it); for portal customers only when Approved. NULL when there is none.
-- Who may read it:
--   staff with R on Item Profiles, Manage Items or Nutrition Labels (p_customer_id ignored);
--   a customer user, for p_customer_id in their scope, when the item is active, marked Show in portal and priced for that
--   customer today (its pricing books, fnd_item_prices_map).
-- SECURITY DEFINER because customers cannot read inv_item_nutrition; the checks above stand in for row security.
-- ============================================================
CREATE OR REPLACE FUNCTION bps.fnd_item_spec_sheet_get(p_tenant_id bigint, p_item_id bigint, p_customer_id bigint DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
  i      fnd_items%ROWTYPE;
  v_prof jsonb;
  v_stat text;
  v_today date;
  v_staff boolean;
  dims   text;
BEGIN
  PERFORM bps.fnd_assert_active_tenant(p_tenant_id);
  SELECT * INTO i FROM fnd_items WHERE tenant_id = p_tenant_id AND item_id = p_item_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Item not found'; END IF;

  v_staff := bps.fnd_is_tenant_staff(p_tenant_id)
             AND bps.fnd_has_access_any('{inventory.item-profile,inventory.manage,inventory.labels}', 'R');
  IF NOT v_staff THEN
    v_today := (now() AT TIME ZONE bps.fnd_tenant_time_zone(p_tenant_id))::date;
    IF p_customer_id IS NULL OR NOT bps.fnd_customer_in_scope(p_customer_id)
       OR NOT EXISTS (SELECT 1 FROM fnd_customers c WHERE c.tenant_id = p_tenant_id AND c.customer_id = p_customer_id)
       OR NOT i.is_active OR NOT i.spec_show_in_portal
       OR NOT (bps.fnd_item_prices_map(p_tenant_id, p_customer_id, v_today, ARRAY[p_item_id]) ? p_item_id::text) THEN
      RAISE EXCEPTION 'This spec sheet is not available';
    END IF;
  END IF;

  SELECT n.status INTO v_stat FROM inv_item_nutrition n WHERE n.tenant_id = p_tenant_id AND n.item_id = p_item_id;
  IF v_stat = 'APPROVED' OR (v_staff AND v_stat IS NOT NULL) THEN v_prof := bps.inv_item_nutrition_payload(p_tenant_id, p_item_id); END IF;

  RETURN jsonb_build_object(
    'company_name',       (SELECT t.tenant_name FROM fnd_tenants t WHERE t.tenant_id = p_tenant_id),
    'item_id',            i.item_id,
    'item_number',        i.item_number,
    'item_name',          initcap(i.item_name),
    'product_dimensions', CASE WHEN i.spec_product_length IS NOT NULL AND i.spec_product_width IS NOT NULL AND i.spec_product_height IS NOT NULL
                               THEN trim_scale(i.spec_product_length) || '" x ' || trim_scale(i.spec_product_width) || '" x ' || trim_scale(i.spec_product_height) || '"' END,
    -- Unit Weight and Case Pack are the sheet's own figures (one piece; the bulk case), not Weight or Qty / Box (owner, 2026-11-30)
    'unit_weight',        CASE WHEN i.spec_unit_weight IS NOT NULL THEN trim_scale(i.spec_unit_weight)
                               || COALESCE(' ' || (SELECT lower(w.uom_code) FROM fnd_uom w WHERE w.uom_id = i.spec_unit_weight_uom_id), '') END,
    'net_case_weight',    CASE WHEN i.spec_net_case_weight IS NOT NULL THEN trim_scale(i.spec_net_case_weight) || ' lb' END,
    'gross_case_weight',  CASE WHEN i.spec_gross_case_weight IS NOT NULL THEN trim_scale(i.spec_gross_case_weight) || ' lb' END,
    'case_pack',          CASE WHEN i.spec_case_pack IS NOT NULL THEN i.spec_case_pack || ' pcs' END,
    'case_dimensions',    CASE WHEN i.spec_case_length IS NOT NULL AND i.spec_case_width IS NOT NULL AND i.spec_case_height IS NOT NULL
                               THEN trim_scale(i.spec_case_length) || '" x ' || trim_scale(i.spec_case_width) || '" x ' || trim_scale(i.spec_case_height) || '"' END,
    'shelf_life',         CASE WHEN i.shelf_life_days IS NOT NULL THEN i.shelf_life_days || CASE WHEN i.shelf_life_days = 1 THEN ' day' ELSE ' days' END
                               || COALESCE(' (' || CASE i.shelf_life_storage WHEN 'FROZEN' THEN 'Frozen' WHEN 'REFRIGERATED' THEN 'Refrigerated'
                                                                            WHEN 'ROOM_TEMP' THEN 'Room temperature' END || ')', '') END,
    'image_path',         i.image_path,
    'image_updated_at',   i.image_updated_at,
    'nutrition_status',   v_stat,
    'label',              CASE WHEN v_prof IS NOT NULL THEN bps.inv_nutrition_label_build(p_tenant_id, v_prof) END);
END
$function$;

REVOKE EXECUTE ON FUNCTION bps.fnd_item_spec_sheet_get(bigint, bigint, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.fnd_item_spec_sheet_get(bigint, bigint, bigint) TO authenticated, service_role, bps_dev;
