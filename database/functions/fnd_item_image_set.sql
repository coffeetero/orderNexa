-- ============================================================
-- fnd_item_image_set
-- Records (or clears, p_path NULL) an item's picture in Storage bucket item-images. The website's server uploads the file with
-- the service role only after this function has accepted the call with p_check_only = true, then calls it again to record
-- the path, and deletes the previous file it returns. Paths are "<tenant_id>/<item_id>-<anything>".
-- Needs W on Item Profiles or Manage Items. Returns { old_path, image_updated_at }.
-- ============================================================
CREATE OR REPLACE FUNCTION bps.fnd_item_image_set(p_tenant_id bigint, p_item_id bigint, p_path text, p_check_only boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
  v_old text;
  v_at  timestamptz;
BEGIN
  PERFORM bps.fnd_assert_active_tenant(p_tenant_id);
  IF NOT bps.fnd_is_tenant_staff(p_tenant_id) OR NOT bps.fnd_has_access_any('{inventory.item-profile,inventory.manage}', 'W') THEN
    RAISE EXCEPTION 'You do not have access to change item pictures';
  END IF;
  SELECT i.image_path INTO v_old FROM fnd_items i WHERE i.tenant_id = p_tenant_id AND i.item_id = p_item_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Item not found'; END IF;
  IF p_path IS NOT NULL AND p_path NOT LIKE p_tenant_id::text || '/' || p_item_id::text || '-%' THEN
    RAISE EXCEPTION 'Invalid picture path';
  END IF;
  IF p_check_only THEN
    RETURN jsonb_build_object('old_path', v_old, 'image_updated_at', NULL);
  END IF;

  UPDATE fnd_items SET image_path = p_path, image_updated_at = CASE WHEN p_path IS NULL THEN NULL ELSE now() END
   WHERE tenant_id = p_tenant_id AND item_id = p_item_id
  RETURNING image_updated_at INTO v_at;
  RETURN jsonb_build_object('old_path', v_old, 'image_updated_at', v_at);
END
$function$;

REVOKE EXECUTE ON FUNCTION bps.fnd_item_image_set(bigint, bigint, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.fnd_item_image_set(bigint, bigint, text, boolean) TO authenticated, service_role, bps_dev;
