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
-- (p_box_id added 2026-11-29: the box the item is packed in, inv_boxes)
-- p_category and p_unit_of_sale are codes (2026-11-29): looked up in inv_item_categories / fnd_uom and saved as
-- category_id / uom_id. A category is required; an unknown or inactive code is refused (an item may keep an inactive one).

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
  p_is_compound           BOOLEAN   DEFAULT FALSE,
  p_box_id                BIGINT    DEFAULT NULL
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
BEGIN
  IF p_tenant_id IS NULL THEN
    RAISE EXCEPTION 'p_tenant_id is required';
  END IF;

  IF p_box_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM inv_boxes b WHERE b.box_id = p_box_id AND b.tenant_id = p_tenant_id) THEN
    RAISE EXCEPTION 'Box not found';
  END IF;

  IF NULLIF(btrim(p_category), '') IS NULL THEN
    RAISE EXCEPTION 'Every item needs a category';
  END IF;
  SELECT c.category_id INTO v_category_id FROM inv_item_categories c
   WHERE c.tenant_id = p_tenant_id AND c.category_code = upper(btrim(p_category))
     AND (c.is_active OR c.category_id = (SELECT i.category_id FROM fnd_items i WHERE i.item_id = p_item_id AND i.tenant_id = p_tenant_id));
  IF v_category_id IS NULL THEN
    RAISE EXCEPTION 'Category % not found', p_category;
  END IF;
  SELECT u.uom_id INTO v_uom_id FROM fnd_uom u
   WHERE u.tenant_id = p_tenant_id AND u.uom_code = upper(btrim(COALESCE(NULLIF(btrim(p_unit_of_sale), ''), 'PCS')))
     AND (u.is_active OR u.uom_id = (SELECT i.uom_id FROM fnd_items i WHERE i.item_id = p_item_id AND i.tenant_id = p_tenant_id));
  IF v_uom_id IS NULL THEN
    RAISE EXCEPTION 'Unit of measure % not found', p_unit_of_sale;
  END IF;

  IF p_item_id IS NULL THEN
    -- ── INSERT ───────────────────────────────────────────────
    INSERT INTO fnd_items (
      tenant_id, item_number, item_name, item_description,
      category_id, uom_id,
      item_weight, weight_uom,
      box_qty_per_box, box_capacity_weight, box_capacity_optimal,
      sales_terms_apply, is_active,
      allowed_prep_options, default_prep_options,
      dough_type, shape, packing,
      machine_setting, sheeter_setting,
      weight_adjuster, scale_weight, scale_qty, is_compound, box_id
    ) VALUES (
      p_tenant_id, p_item_number, p_item_name, p_item_description,
      v_category_id, v_uom_id,
      p_item_weight, p_weight_uom,
      p_box_qty_per_box, p_box_capacity_weight, p_box_capacity_optimal,
      COALESCE(p_sales_terms_apply, TRUE), COALESCE(p_is_active, TRUE),
      COALESCE(p_allowed_prep_options, '[]'::JSONB),
      COALESCE(p_default_prep_options, '[]'::JSONB),
      p_dough_type, p_shape, p_packing,
      p_machine_setting, p_sheeter_setting,
      COALESCE(p_weight_adjuster, 0),
      COALESCE(p_scale_weight, 0),
      COALESCE(p_scale_qty, 0),
      COALESCE(p_is_compound, FALSE),
      p_box_id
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
      weight_uom           = p_weight_uom,
      box_qty_per_box      = p_box_qty_per_box,
      box_capacity_weight  = p_box_capacity_weight,
      box_capacity_optimal = p_box_capacity_optimal,
      sales_terms_apply    = COALESCE(p_sales_terms_apply, TRUE),
      is_active            = COALESCE(p_is_active, TRUE),
      allowed_prep_options = COALESCE(p_allowed_prep_options, '[]'::JSONB),
      default_prep_options = COALESCE(p_default_prep_options, '[]'::JSONB),
      dough_type           = p_dough_type,
      shape                = p_shape,
      packing              = p_packing,
      machine_setting      = p_machine_setting,
      sheeter_setting      = p_sheeter_setting,
      weight_adjuster      = COALESCE(p_weight_adjuster, 0),
      scale_weight         = COALESCE(p_scale_weight, 0),
      scale_qty            = COALESCE(p_scale_qty, 0),
      is_compound          = COALESCE(p_is_compound, FALSE),
      box_id               = p_box_id
    WHERE tenant_id = p_tenant_id
      AND item_id   = p_item_id;

    GET DIAGNOSTICS v_row_count = ROW_COUNT;
    IF v_row_count = 0 THEN
      RAISE EXCEPTION 'Item not found (item_id=%, tenant_id=%)', p_item_id, p_tenant_id;
    END IF;

    v_item_id := p_item_id;
  END IF;

  RETURN jsonb_build_object('item_id', v_item_id);
END;
$$;

REVOKE EXECUTE ON FUNCTION bps.fnd_items_profile_save(BIGINT, BIGINT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, NUMERIC, NUMERIC, NUMERIC, BOOLEAN, BOOLEAN, JSONB, JSONB, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, BOOLEAN, BIGINT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.fnd_items_profile_save(BIGINT, BIGINT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, NUMERIC, NUMERIC, NUMERIC, BOOLEAN, BOOLEAN, JSONB, JSONB, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, BOOLEAN, BIGINT) TO authenticated, service_role, bps_dev;
