-- ============================================================
-- fnd_items_profile_save
--
-- Saves all item data to fnd_items in a single operation.
-- INSERT when p_item_id IS NULL, UPDATE otherwise.
-- Raises an exception if the UPDATE matches 0 rows.
--
-- Prerequisites: fnd_items.sql
-- ============================================================

DROP FUNCTION IF EXISTS bps.fnd_items_profile_save(BIGINT, BIGINT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, NUMERIC, NUMERIC, NUMERIC, BOOLEAN, BOOLEAN, JSONB, JSONB, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC);
DROP FUNCTION IF EXISTS bps.fnd_items_profile_save(BIGINT, BIGINT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, NUMERIC, NUMERIC, NUMERIC, BOOLEAN, BOOLEAN, JSONB, JSONB, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, BOOLEAN);
DROP FUNCTION IF EXISTS bps.fnd_items_profile_save(BIGINT, BIGINT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, NUMERIC, NUMERIC, NUMERIC, BOOLEAN, BOOLEAN, JSONB, JSONB, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, BOOLEAN, BIGINT);
DROP FUNCTION IF EXISTS bps.fnd_items_profile_save(BIGINT, BIGINT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, NUMERIC, NUMERIC, NUMERIC, BOOLEAN, BOOLEAN, JSONB, JSONB, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, BOOLEAN, BIGINT, JSONB);
DROP FUNCTION IF EXISTS bps.fnd_items_profile_save(BIGINT, BIGINT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, NUMERIC, NUMERIC, NUMERIC, BOOLEAN, BOOLEAN, JSONB, JSONB, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, BOOLEAN, BIGINT, JSONB, JSONB);
DROP FUNCTION IF EXISTS bps.fnd_items_profile_save(BIGINT, BIGINT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, NUMERIC, NUMERIC, NUMERIC, BOOLEAN, BOOLEAN, JSONB, JSONB, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, TEXT, BIGINT, JSONB, JSONB);
-- p_prep_group added 2026-12-05 (migration/add_prep_groups.sql): an ITEMPREPGROUP code, kept only on PREP items. A baked item may
-- have at most one Default or Always option per group.
-- p_item_type (BAKED / COMPOUND / PREP) replaced p_is_compound 2026-12-05 (migration/add_item_type.sql); a PREP item needs no category.
-- p_required_prep_options added 2026-12-05 (Prep Options tab, Choice = Always): prep option item ids always on for this item;
-- each must also be in p_allowed_prep_options, and is saved as is_required and is_default.
-- (p_box_id added 2026-11-29: the box the item is packed in, inv_boxes)
-- p_category and p_unit_of_sale are codes (2026-11-29): looked up in inv_item_categories / fnd_uom and saved as
-- category_id / uom_id. A category is required; an unknown or inactive code is refused (an item may keep an inactive one).
-- p_weight_uom (2026-11-30): a WEIGHT unit code in fnd_uom (G, KG, OZ, LB), saved as weight_uom_id; blank = none.
-- p_spec added 2026-11-30 (Specification Sheet): { spec_product_length, _width, _height, spec_case_length, _width, _height,
-- spec_net_case_weight, spec_gross_case_weight (inches / pounds), shelf_life_days, shelf_life_storage, spec_show_in_portal,
-- spec_unit_weight with spec_unit_weight_uom (a WEIGHT unit code), spec_case_pack (pieces in the bulk case) }.
-- NULL leaves the spec fields as they are; blank values clear them. The image is set by fnd_item_image_set.

CREATE OR REPLACE FUNCTION bps.fnd_items_profile_save(
  p_tenant_id             BIGINT,
  p_item_id               BIGINT    DEFAULT NULL,
  p_item_number           TEXT      DEFAULT NULL,
  p_item_name             TEXT      DEFAULT NULL,
  p_item_description      TEXT      DEFAULT NULL,
  p_category              TEXT      DEFAULT NULL,
  p_unit_of_sale          TEXT      DEFAULT 'PCS',
  p_item_weight           NUMERIC   DEFAULT NULL,
  p_weight_uom            TEXT      DEFAULT NULL,
  p_box_qty_per_box       NUMERIC   DEFAULT NULL,
  p_box_capacity_weight   NUMERIC   DEFAULT NULL,
  p_box_capacity_optimal  NUMERIC   DEFAULT NULL,
  p_sales_terms_apply     BOOLEAN   DEFAULT TRUE,
  p_is_active             BOOLEAN   DEFAULT TRUE,
  p_allowed_prep_options  JSONB     DEFAULT '[]'::JSONB,
  p_default_prep_options  JSONB     DEFAULT '[]'::JSONB,
  p_dough_type            TEXT      DEFAULT NULL,
  p_shape                 TEXT      DEFAULT NULL,
  p_packing               TEXT      DEFAULT NULL,
  p_machine_setting       TEXT      DEFAULT NULL,
  p_sheeter_setting       TEXT      DEFAULT NULL,
  p_weight_adjuster       NUMERIC   DEFAULT 0,
  p_scale_weight          NUMERIC   DEFAULT 0,
  p_scale_qty             NUMERIC   DEFAULT 0,
  p_item_type             TEXT      DEFAULT 'BAKED',
  p_box_id                BIGINT    DEFAULT NULL,
  p_spec                  JSONB     DEFAULT NULL,
  p_required_prep_options JSONB     DEFAULT '[]'::JSONB,
  p_prep_group            TEXT      DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = bps, public
AS $$
DECLARE
  v_item_id     BIGINT;
  v_row_count   INT;
  v_category_id BIGINT;
  v_uom_id      BIGINT;
  v_weight_uom_id BIGINT;
  v_spec_uom_id   BIGINT;
  v_item_type     TEXT;
  v_prep_group    TEXT;
  v_clash         TEXT;
BEGIN
  IF p_tenant_id IS NULL THEN
    RAISE EXCEPTION 'p_tenant_id is required';
  END IF;

  IF p_box_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM inv_boxes b WHERE b.box_id = p_box_id AND b.tenant_id = p_tenant_id) THEN
    RAISE EXCEPTION 'Box not found';
  END IF;

  v_item_type := upper(btrim(COALESCE(NULLIF(btrim(p_item_type), ''), 'BAKED')));
  IF v_item_type NOT IN ('BAKED', 'COMPOUND', 'PREP') THEN
    RAISE EXCEPTION 'Item Type must be Baked item, Compound or Prep Option';
  END IF;

  v_prep_group := CASE WHEN v_item_type = 'PREP' THEN upper(NULLIF(btrim(p_prep_group), '')) END;
  IF v_prep_group IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM fnd_valueset_values v JOIN fnd_valuesets s ON s.valueset_id = v.valueset_id
        WHERE s.tenant_id = p_tenant_id AND s.valueset_code = 'ITEMPREPGROUP' AND v.value = v_prep_group) THEN
    RAISE EXCEPTION 'Prep group % not found', p_prep_group;
  END IF;

  IF NULLIF(btrim(p_category), '') IS NULL THEN
    IF v_item_type <> 'PREP' THEN
      RAISE EXCEPTION 'Every item needs a category';
    END IF;
  ELSE
    SELECT c.category_id INTO v_category_id FROM inv_item_categories c
     WHERE c.tenant_id = p_tenant_id AND c.category_code = upper(btrim(p_category))
       AND (c.is_active OR c.category_id = (SELECT i.category_id FROM fnd_items i WHERE i.item_id = p_item_id AND i.tenant_id = p_tenant_id));
    IF v_category_id IS NULL THEN
      RAISE EXCEPTION 'Category % not found', p_category;
    END IF;
  END IF;
  SELECT u.uom_id INTO v_uom_id FROM fnd_uom u
   WHERE u.tenant_id = p_tenant_id AND u.uom_code = upper(btrim(COALESCE(NULLIF(btrim(p_unit_of_sale), ''), 'PCS')))
     AND (u.is_active OR u.uom_id = (SELECT i.uom_id FROM fnd_items i WHERE i.item_id = p_item_id AND i.tenant_id = p_tenant_id));
  IF v_uom_id IS NULL THEN
    RAISE EXCEPTION 'Unit of measure % not found', p_unit_of_sale;
  END IF;

  IF NULLIF(btrim(p_weight_uom), '') IS NOT NULL THEN
    SELECT u.uom_id INTO v_weight_uom_id FROM fnd_uom u
     WHERE u.tenant_id = p_tenant_id AND u.uom_category = 'WEIGHT' AND u.uom_code = upper(btrim(p_weight_uom));
    IF v_weight_uom_id IS NULL THEN
      RAISE EXCEPTION 'Weight unit % not found', p_weight_uom;
    END IF;
  END IF;

  IF p_item_id IS NULL THEN
    -- ── INSERT ───────────────────────────────────────────────
    INSERT INTO fnd_items (
      tenant_id, item_number, item_name, item_description,
      category_id, uom_id,
      item_weight, weight_uom_id,
      box_qty_per_box, box_capacity_weight, box_capacity_optimal,
      sales_terms_apply, is_active,
      dough_type, shape, packing,
      machine_setting, sheeter_setting,
      weight_adjuster, scale_weight, scale_qty, item_type, box_id, prep_group
    ) VALUES (
      p_tenant_id, p_item_number, p_item_name, p_item_description,
      v_category_id, v_uom_id,
      p_item_weight, v_weight_uom_id,
      p_box_qty_per_box, p_box_capacity_weight, p_box_capacity_optimal,
      COALESCE(p_sales_terms_apply, TRUE), COALESCE(p_is_active, TRUE),
      p_dough_type, p_shape, p_packing,
      p_machine_setting, p_sheeter_setting,
      COALESCE(p_weight_adjuster, 0),
      COALESCE(p_scale_weight, 0),
      COALESCE(p_scale_qty, 0),
      v_item_type,
      p_box_id,
      v_prep_group
    )
    RETURNING item_id INTO v_item_id;

  ELSE
    -- ── UPDATE ───────────────────────────────────────────────
    UPDATE fnd_items SET
      item_number          = p_item_number,
      item_name            = p_item_name,
      item_description     = p_item_description,
      category_id          = v_category_id,
      uom_id               = v_uom_id,
      item_weight          = p_item_weight,
      weight_uom_id        = v_weight_uom_id,
      box_qty_per_box      = p_box_qty_per_box,
      box_capacity_weight  = p_box_capacity_weight,
      box_capacity_optimal = p_box_capacity_optimal,
      sales_terms_apply    = COALESCE(p_sales_terms_apply, TRUE),
      is_active            = COALESCE(p_is_active, TRUE),
      dough_type           = p_dough_type,
      shape                = p_shape,
      packing              = p_packing,
      machine_setting      = p_machine_setting,
      sheeter_setting      = p_sheeter_setting,
      weight_adjuster      = COALESCE(p_weight_adjuster, 0),
      scale_weight         = COALESCE(p_scale_weight, 0),
      scale_qty            = COALESCE(p_scale_qty, 0),
      item_type            = v_item_type,
      box_id               = p_box_id,
      prep_group           = v_prep_group
    WHERE tenant_id = p_tenant_id
      AND item_id   = p_item_id;

    GET DIAGNOSTICS v_row_count = ROW_COUNT;
    IF v_row_count = 0 THEN
      RAISE EXCEPTION 'Item not found (item_id=%, tenant_id=%)', p_item_id, p_tenant_id;
    END IF;

    v_item_id := p_item_id;
  END IF;

  -- Prep options (fnd_item_prep_options): p_allowed_prep_options / p_default_prep_options hold prep option item ids, in order.
  -- p_required_prep_options (Always) are saved as is_required and is_default.
  -- at most one Default or Always option per prep group
  SELECT string_agg(g.label, ', ') INTO v_clash FROM (
    SELECT COALESCE(gv.label, pi.prep_group) AS label
      FROM jsonb_array_elements_text(COALESCE(p_default_prep_options, '[]'::JSONB) || COALESCE(p_required_prep_options, '[]'::JSONB)) d(id)
      JOIN fnd_items pi ON pi.tenant_id = p_tenant_id AND pi.item_id::text = d.id AND pi.prep_group IS NOT NULL
      LEFT JOIN fnd_valuesets gs ON gs.tenant_id = p_tenant_id AND gs.valueset_code = 'ITEMPREPGROUP'
      LEFT JOIN fnd_valueset_values gv ON gv.valueset_id = gs.valueset_id AND gv.value = pi.prep_group
     WHERE d.id IN (SELECT jsonb_array_elements_text(COALESCE(p_allowed_prep_options, '[]'::JSONB)))
     GROUP BY COALESCE(gv.label, pi.prep_group)
    HAVING count(DISTINCT pi.item_id) > 1) g;
  IF v_clash IS NOT NULL THEN
    RAISE EXCEPTION 'Only one prep option per group can be Default or Always (%)', v_clash;
  END IF;

  DELETE FROM fnd_item_prep_options ipo
   WHERE ipo.item_id = v_item_id
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(COALESCE(p_allowed_prep_options, '[]'::JSONB)) a(id) WHERE a.id = ipo.prep_item_id::text);
  INSERT INTO fnd_item_prep_options (tenant_id, item_id, prep_item_id, is_default, is_required, sort_order)
  SELECT p_tenant_id, v_item_id, pi.item_id,
         COALESCE(p_default_prep_options, '[]'::JSONB) ? pi.item_id::text OR COALESCE(p_required_prep_options, '[]'::JSONB) ? pi.item_id::text,
         COALESCE(p_required_prep_options, '[]'::JSONB) ? pi.item_id::text, a.ord
    FROM jsonb_array_elements_text(COALESCE(p_allowed_prep_options, '[]'::JSONB)) WITH ORDINALITY a(id, ord)
    JOIN fnd_items pi ON pi.tenant_id = p_tenant_id AND pi.item_id::text = a.id AND pi.item_id <> v_item_id
     AND pi.item_type = 'PREP'
  ON CONFLICT (item_id, prep_item_id) DO UPDATE SET is_default = EXCLUDED.is_default, is_required = EXCLUDED.is_required, sort_order = EXCLUDED.sort_order
   WHERE (fnd_item_prep_options.is_default, fnd_item_prep_options.is_required, fnd_item_prep_options.sort_order)
         IS DISTINCT FROM (EXCLUDED.is_default, EXCLUDED.is_required, EXCLUDED.sort_order);

  IF p_spec IS NOT NULL THEN
    IF NULLIF(btrim(p_spec ->> 'shelf_life_storage'), '') IS NOT NULL
       AND upper(btrim(p_spec ->> 'shelf_life_storage')) NOT IN ('FROZEN', 'REFRIGERATED', 'ROOM_TEMP') THEN
      RAISE EXCEPTION 'Storage must be Frozen, Refrigerated or Room temperature';
    END IF;
    v_spec_uom_id := NULL;
    IF NULLIF(btrim(p_spec ->> 'spec_unit_weight_uom'), '') IS NOT NULL THEN
      SELECT u.uom_id INTO v_spec_uom_id FROM fnd_uom u
       WHERE u.tenant_id = p_tenant_id AND u.uom_category = 'WEIGHT' AND u.uom_code = upper(btrim(p_spec ->> 'spec_unit_weight_uom'));
      IF v_spec_uom_id IS NULL THEN RAISE EXCEPTION 'Weight unit % not found', p_spec ->> 'spec_unit_weight_uom'; END IF;
    END IF;
    BEGIN
      UPDATE fnd_items SET
        spec_product_length    = NULLIF(btrim(p_spec ->> 'spec_product_length'), '')::numeric,
        spec_product_width     = NULLIF(btrim(p_spec ->> 'spec_product_width'), '')::numeric,
        spec_product_height    = NULLIF(btrim(p_spec ->> 'spec_product_height'), '')::numeric,
        spec_case_length       = NULLIF(btrim(p_spec ->> 'spec_case_length'), '')::numeric,
        spec_case_width        = NULLIF(btrim(p_spec ->> 'spec_case_width'), '')::numeric,
        spec_case_height       = NULLIF(btrim(p_spec ->> 'spec_case_height'), '')::numeric,
        spec_net_case_weight   = NULLIF(btrim(p_spec ->> 'spec_net_case_weight'), '')::numeric,
        spec_gross_case_weight = NULLIF(btrim(p_spec ->> 'spec_gross_case_weight'), '')::numeric,
        shelf_life_days        = NULLIF(btrim(p_spec ->> 'shelf_life_days'), '')::integer,
        shelf_life_storage     = upper(NULLIF(btrim(p_spec ->> 'shelf_life_storage'), '')),
        spec_show_in_portal    = COALESCE((p_spec ->> 'spec_show_in_portal')::boolean, false),
        spec_unit_weight       = NULLIF(btrim(p_spec ->> 'spec_unit_weight'), '')::numeric,
        spec_unit_weight_uom_id = v_spec_uom_id,
        spec_case_pack         = NULLIF(btrim(p_spec ->> 'spec_case_pack'), '')::integer
      WHERE tenant_id = p_tenant_id AND item_id = v_item_id;
    EXCEPTION
      WHEN invalid_text_representation THEN RAISE EXCEPTION 'Spec sheet sizes, weights, case pack and shelf life must be numbers (case pack and shelf life whole numbers)';
      WHEN check_violation THEN RAISE EXCEPTION 'Spec sheet sizes, weights and shelf life cannot be negative';
    END;
  END IF;

  RETURN jsonb_build_object('item_id', v_item_id);
END;
$$;

REVOKE EXECUTE ON FUNCTION bps.fnd_items_profile_save(BIGINT, BIGINT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, NUMERIC, NUMERIC, NUMERIC, BOOLEAN, BOOLEAN, JSONB, JSONB, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, TEXT, BIGINT, JSONB, JSONB, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.fnd_items_profile_save(BIGINT, BIGINT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, NUMERIC, NUMERIC, NUMERIC, BOOLEAN, BOOLEAN, JSONB, JSONB, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, TEXT, BIGINT, JSONB, JSONB, TEXT) TO authenticated, service_role, bps_dev;
