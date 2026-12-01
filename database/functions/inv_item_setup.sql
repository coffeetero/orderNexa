-- ============================================================
-- Admin › Company Settings › Item Setup (mockup item-setup.html, approved 2026-11-29): the item reference tables code
-- depends on, each its own table: categories (inv_item_categories), units of measure (fnd_uom), boxes (inv_boxes).
--   inv_item_setup_get(tenant)             the three lists in order, each row with how many items use it (active / all)
--   inv_item_setup_save(tenant, payload)   saves the lists sent, in the order sent (sort_order = position x 10)
-- Rules: a code is typed only when added and never changes; a row in use can't be deleted, only made inactive; a unit
-- counted in pieces or pounds needs how many it holds. Saving needs Application Settings or item write access.
-- payload: { categories?: [{ category_id?, category_code, category_name, requires_baking, requires_packing, is_active }],
--            uoms?: [{ uom_id?, uom_code, uom_name, base_unit (PIECE | POUND | NONE | null), base_qty, is_active }],
--            boxes?: [{ box_id?, box_name, packing_department, is_active }],
--            deleted?: { categories?: [id], uoms?: [id], boxes?: [id] } }
-- A list left out of the payload is not touched. Rows without an id are added.
-- ============================================================
CREATE OR REPLACE FUNCTION bps.inv_item_setup_get(p_tenant_id bigint) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = bps, public AS $$
BEGIN
  PERFORM bps.fnd_assert_active_tenant(p_tenant_id);
  IF NOT bps.fnd_is_tenant_staff(p_tenant_id) THEN RAISE EXCEPTION 'Only company staff can view item setup'; END IF;
  RETURN jsonb_build_object(
    'can_edit', bps.fnd_has_access_any(ARRAY['admin.production', 'inventory.item-profile', 'inventory.manage'], 'W'),
    'categories', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('category_id', c.category_id, 'category_code', c.category_code, 'category_name', c.category_name,
               'requires_baking', c.requires_baking, 'requires_packing', c.requires_packing, 'is_active', c.is_active,
               'active_items', (SELECT count(*) FROM fnd_items i WHERE i.category_id = c.category_id AND i.is_active),
               'all_items', (SELECT count(*) FROM fnd_items i WHERE i.category_id = c.category_id))
             ORDER BY c.sort_order, c.category_name)
        FROM inv_item_categories c WHERE c.tenant_id = p_tenant_id), '[]'::jsonb),
    'uoms', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('uom_id', u.uom_id, 'uom_code', u.uom_code, 'uom_name', u.uom_name,
               'base_unit', u.base_unit, 'base_qty', trim_scale(u.base_qty), 'is_active', u.is_active, 'uom_category', u.uom_category,
               'active_items', (SELECT count(*) FROM fnd_items i WHERE i.uom_id = u.uom_id AND i.is_active),
               'all_items', (SELECT count(*) FROM fnd_items i WHERE i.uom_id = u.uom_id))
             ORDER BY u.sort_order, u.uom_name)
        FROM fnd_uom u WHERE u.tenant_id = p_tenant_id), '[]'::jsonb),
    'boxes', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('box_id', b.box_id, 'box_name', b.box_name, 'box_code', b.box_code, 'packing_department', b.packing_department,
               'is_active', b.is_active,
               'active_items', (SELECT count(*) FROM fnd_items i WHERE i.box_id = b.box_id AND i.is_active),
               'all_items', (SELECT count(*) FROM fnd_items i WHERE i.box_id = b.box_id))
             ORDER BY b.sort_order, b.box_name)
        FROM inv_boxes b WHERE b.tenant_id = p_tenant_id), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION bps.inv_item_setup_save(p_tenant_id bigint, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = bps, public AS $$
DECLARE
  v_user bigint := bps.fnd_current_user_id();
  v_del  jsonb  := COALESCE(p_payload -> 'deleted', '{}'::jsonb);
  v_used text;
BEGIN
  PERFORM bps.fnd_assert_active_tenant(p_tenant_id);
  IF NOT bps.fnd_has_access_any(ARRAY['admin.production', 'inventory.item-profile', 'inventory.manage'], 'W') THEN
    RAISE EXCEPTION 'Not authorised to change item setup';
  END IF;

  -- ---------- categories ----------
  IF p_payload ? 'categories' OR v_del ? 'categories' THEN
    SELECT string_agg(c.category_name, ', ') INTO v_used FROM inv_item_categories c
     WHERE c.tenant_id = p_tenant_id AND c.category_id IN (SELECT jsonb_array_elements_text(COALESCE(v_del -> 'categories', '[]'))::bigint)
       AND EXISTS (SELECT 1 FROM fnd_items i WHERE i.category_id = c.category_id);
    IF v_used IS NOT NULL THEN RAISE EXCEPTION 'Categories in use can''t be deleted (make them inactive instead): %', v_used; END IF;
    DELETE FROM inv_item_categories c WHERE c.tenant_id = p_tenant_id
       AND c.category_id IN (SELECT jsonb_array_elements_text(COALESCE(v_del -> 'categories', '[]'))::bigint);

    DROP TABLE IF EXISTS tmp_cat;
    CREATE TEMP TABLE tmp_cat ON COMMIT DROP AS
    SELECT NULLIF(e ->> 'category_id', '')::bigint AS id, upper(btrim(COALESCE(e ->> 'category_code', ''))) AS code,
           btrim(COALESCE(e ->> 'category_name', '')) AS name, COALESCE((e ->> 'requires_baking')::boolean, true) AS baking,
           COALESCE((e ->> 'requires_packing')::boolean, true) AS packing, COALESCE((e ->> 'is_active')::boolean, true) AS active, ord::int AS ord
      FROM jsonb_array_elements(COALESCE(p_payload -> 'categories', '[]')) WITH ORDINALITY x(e, ord);
    IF EXISTS (SELECT 1 FROM tmp_cat WHERE name = '' OR (id IS NULL AND code = '')) THEN RAISE EXCEPTION 'Each category needs a code and a name'; END IF;
    IF EXISTS (SELECT 1 FROM tmp_cat t WHERE t.id IS NULL AND EXISTS (SELECT 1 FROM inv_item_categories c WHERE c.tenant_id = p_tenant_id AND c.category_code = t.code))
       OR EXISTS (SELECT 1 FROM tmp_cat WHERE id IS NULL GROUP BY code HAVING count(*) > 1) THEN
      RAISE EXCEPTION 'That category code is already used';
    END IF;
    UPDATE inv_item_categories c SET category_name = t.name, requires_baking = t.baking, requires_packing = t.packing, is_active = t.active,
           sort_order = t.ord * 10, updated_by = v_user
      FROM tmp_cat t WHERE t.id = c.category_id AND c.tenant_id = p_tenant_id
       AND (c.category_name, c.requires_baking, c.requires_packing, c.is_active, c.sort_order) IS DISTINCT FROM (t.name, t.baking, t.packing, t.active, t.ord * 10);
    INSERT INTO inv_item_categories (tenant_id, category_code, category_name, sort_order, requires_baking, requires_packing, is_active, created_by, updated_by)
    SELECT p_tenant_id, t.code, t.name, t.ord * 10, t.baking, t.packing, t.active, v_user, v_user FROM tmp_cat t WHERE t.id IS NULL;
  END IF;

  -- ---------- units of measure ----------
  IF p_payload ? 'uoms' OR v_del ? 'uoms' THEN
    SELECT string_agg(u.uom_name, ', ') INTO v_used FROM fnd_uom u
     WHERE u.tenant_id = p_tenant_id AND u.uom_id IN (SELECT jsonb_array_elements_text(COALESCE(v_del -> 'uoms', '[]'))::bigint)
       AND EXISTS (SELECT 1 FROM fnd_items i WHERE i.uom_id = u.uom_id);
    IF v_used IS NOT NULL THEN RAISE EXCEPTION 'Units in use can''t be deleted (make them inactive instead): %', v_used; END IF;
    DELETE FROM fnd_uom u WHERE u.tenant_id = p_tenant_id
       AND u.uom_id IN (SELECT jsonb_array_elements_text(COALESCE(v_del -> 'uoms', '[]'))::bigint);

    DROP TABLE IF EXISTS tmp_uom;
    CREATE TEMP TABLE tmp_uom ON COMMIT DROP AS
    SELECT NULLIF(e ->> 'uom_id', '')::bigint AS id, upper(btrim(COALESCE(e ->> 'uom_code', ''))) AS code,
           btrim(COALESCE(e ->> 'uom_name', '')) AS name, NULLIF(upper(btrim(COALESCE(e ->> 'base_unit', ''))), '') AS base,
           NULLIF(e ->> 'base_qty', '')::numeric AS qty, COALESCE((e ->> 'is_active')::boolean, true) AS active, ord::int AS ord
      FROM jsonb_array_elements(COALESCE(p_payload -> 'uoms', '[]')) WITH ORDINALITY x(e, ord);
    UPDATE tmp_uom SET qty = NULL WHERE base IS NULL OR base = 'NONE';
    IF EXISTS (SELECT 1 FROM tmp_uom WHERE name = '' OR (id IS NULL AND code = '')) THEN RAISE EXCEPTION 'Each unit needs a code and a name'; END IF;
    IF EXISTS (SELECT 1 FROM tmp_uom WHERE base IN ('PIECE', 'POUND', 'GRAM', 'MILLILITER') AND (qty IS NULL OR qty <= 0)) THEN
      RAISE EXCEPTION 'A unit counted in pieces, pounds, grams or millilitres needs how many it holds';
    END IF;
    IF EXISTS (SELECT 1 FROM tmp_uom t WHERE t.id IS NULL AND EXISTS (SELECT 1 FROM fnd_uom u WHERE u.tenant_id = p_tenant_id AND u.uom_code = t.code))
       OR EXISTS (SELECT 1 FROM tmp_uom WHERE id IS NULL GROUP BY code HAVING count(*) > 1) THEN
      RAISE EXCEPTION 'That unit code is already used';
    END IF;
    UPDATE fnd_uom u SET uom_name = t.name, base_unit = t.base, base_qty = t.qty, is_active = t.active, sort_order = t.ord * 10, updated_by = v_user
      FROM tmp_uom t WHERE t.id = u.uom_id AND u.tenant_id = p_tenant_id
       AND (u.uom_name, u.base_unit, u.base_qty, u.is_active, u.sort_order) IS DISTINCT FROM (t.name, t.base, t.qty, t.active, t.ord * 10);
    INSERT INTO fnd_uom (tenant_id, uom_code, uom_name, sort_order, base_unit, base_qty, is_active, created_by, updated_by)
    SELECT p_tenant_id, t.code, t.name, t.ord * 10, t.base, t.qty, t.active, v_user, v_user FROM tmp_uom t WHERE t.id IS NULL;
  END IF;

  -- ---------- boxes ----------
  IF p_payload ? 'boxes' OR v_del ? 'boxes' THEN
    SELECT string_agg(b.box_name, ', ') INTO v_used FROM inv_boxes b
     WHERE b.tenant_id = p_tenant_id AND b.box_id IN (SELECT jsonb_array_elements_text(COALESCE(v_del -> 'boxes', '[]'))::bigint)
       AND EXISTS (SELECT 1 FROM fnd_items i WHERE i.box_id = b.box_id);
    IF v_used IS NOT NULL THEN RAISE EXCEPTION 'Boxes in use can''t be deleted (make them inactive instead): %', v_used; END IF;
    DELETE FROM inv_boxes b WHERE b.tenant_id = p_tenant_id
       AND b.box_id IN (SELECT jsonb_array_elements_text(COALESCE(v_del -> 'boxes', '[]'))::bigint);

    DROP TABLE IF EXISTS tmp_box;
    CREATE TEMP TABLE tmp_box ON COMMIT DROP AS
    SELECT NULLIF(e ->> 'box_id', '')::bigint AS id, btrim(COALESCE(e ->> 'box_name', '')) AS name,
           NULLIF(btrim(COALESCE(e ->> 'packing_department', '')), '') AS dept, COALESCE((e ->> 'is_active')::boolean, true) AS active, ord::int AS ord
      FROM jsonb_array_elements(COALESCE(p_payload -> 'boxes', '[]')) WITH ORDINALITY x(e, ord);
    IF EXISTS (SELECT 1 FROM tmp_box WHERE name = '') THEN RAISE EXCEPTION 'Each box needs a name'; END IF;
    UPDATE inv_boxes b SET box_name = t.name, packing_department = t.dept, is_active = t.active, sort_order = t.ord * 10, updated_by = v_user
      FROM tmp_box t WHERE t.id = b.box_id AND b.tenant_id = p_tenant_id
       AND (b.box_name, b.packing_department, b.is_active, b.sort_order) IS DISTINCT FROM (t.name, t.dept, t.active, t.ord * 10);
    INSERT INTO inv_boxes (tenant_id, box_name, packing_department, sort_order, is_active, created_by, updated_by)
    SELECT p_tenant_id, t.name, t.dept, t.ord * 10, t.active, v_user, v_user FROM tmp_box t WHERE t.id IS NULL;
  END IF;

  RETURN bps.inv_item_setup_get(p_tenant_id);
END $$;

REVOKE EXECUTE ON FUNCTION bps.inv_item_setup_get(bigint), bps.inv_item_setup_save(bigint, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.inv_item_setup_get(bigint), bps.inv_item_setup_save(bigint, jsonb) TO authenticated, service_role, bps_dev;
