-- ============================================================
-- inv_boxes_from_legacy: copies the old BPS box table (bps.box, legacy, migration-only) into inv_boxes and links items.
--   - Each old box is matched by its number (legacy_box_id): a new one is added with the old description as its name, the
--     old order and the old department (packing_department); an existing one is left as it is, so names, codes and order changed in the app survive a data refresh.
--   - Items get box_id from their legacy_box_id; an item whose old box number has no box keeps box_id empty.
-- Does nothing when the old box table is not there (after go-live, when the legacy tables are dropped).
-- Run by migration/add_inv_boxes.sql and by after_seed.sql (every data refresh). Returns { boxes_added, items_linked, items_without_box }.
-- ============================================================
CREATE OR REPLACE FUNCTION bps.inv_boxes_from_legacy(p_tenant_id bigint) RETURNS jsonb
LANGUAGE plpgsql SET search_path = bps, public AS $$
DECLARE v_added int := 0; v_linked int := 0; v_missing int := 0;
BEGIN
  IF to_regclass('bps.box') IS NOT NULL THEN
    EXECUTE $q$
      INSERT INTO bps.inv_boxes (tenant_id, box_name, sort_order, legacy_box_id, packing_department)
      SELECT $1, COALESCE(NULLIF(btrim(b.box_desc), ''), 'Box ' || b.box_id::int), COALESCE(b.box_order, 0)::int, b.box_id::int,
             initcap(NULLIF(btrim(b.box_dept_cd), ''))
        FROM bps.box b
       WHERE b.box_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM bps.inv_boxes x WHERE x.tenant_id = $1 AND x.legacy_box_id = b.box_id::int)$q$
      USING p_tenant_id;
    GET DIAGNOSTICS v_added = ROW_COUNT;
  END IF;

  UPDATE bps.fnd_items i SET box_id = x.box_id
    FROM bps.inv_boxes x
   WHERE i.tenant_id = p_tenant_id AND x.tenant_id = p_tenant_id AND x.legacy_box_id = i.legacy_box_id
     AND i.box_id IS DISTINCT FROM x.box_id;
  GET DIAGNOSTICS v_linked = ROW_COUNT;
  SELECT count(*) INTO v_missing FROM bps.fnd_items i
   WHERE i.tenant_id = p_tenant_id AND i.legacy_box_id IS NOT NULL AND i.box_id IS NULL;

  RETURN jsonb_build_object('boxes_added', v_added, 'items_linked', v_linked, 'items_without_box', v_missing);
END $$;

REVOKE EXECUTE ON FUNCTION bps.inv_boxes_from_legacy(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION bps.inv_boxes_from_legacy(bigint) TO service_role, bps_dev;
