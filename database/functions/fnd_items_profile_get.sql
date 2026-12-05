-- ============================================================
-- fnd_items_profile_get
--
-- Two modes controlled by p_item_id:
--
--   p_item_id IS NULL  → slim list (id, number, name, is_active, item_type, is_compound, is_prep_option, category, is_priced)
--                         used to populate the search combobox on mount
--
--   p_item_id IS NOT NULL → full detail for one item (all fnd_items columns)
--                           used when a user selects an item in the UI
--
-- Prerequisites: fnd_items.sql
-- ============================================================

DROP FUNCTION IF EXISTS bps.fnd_items_profile_get(BIGINT, BOOLEAN, BIGINT);

CREATE OR REPLACE FUNCTION bps.fnd_items_profile_get(
    p_tenant_id     BIGINT,
    p_inactive_only BOOLEAN DEFAULT FALSE,
    p_item_id       BIGINT  DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = bps, public
AS $$
DECLARE
    v_result JSONB;
    v_cutoff DATE;
BEGIN
    IF p_tenant_id IS NULL THEN
        RAISE EXCEPTION 'p_tenant_id is required';
    END IF;

    -- --------------------------------------------------------
    -- Slim list mode: combobox population on page load
    -- --------------------------------------------------------
    IF p_item_id IS NULL THEN
        SELECT (now() AT TIME ZONE bps.fnd_tenant_time_zone(p_tenant_id))::date - (t.pricebook_unused_years * 365)
          INTO v_cutoff FROM fnd_tenants t WHERE t.tenant_id = p_tenant_id;
        SELECT COALESCE(jsonb_agg(row_data ORDER BY (row_data->>'item_number')), '[]'::JSONB)
          INTO v_result
          FROM (
            SELECT jsonb_build_object(
                'item_id',     i.item_id,
                'item_number', COALESCE(i.item_number, ''),
                'item_name',   i.item_name,
                'is_active',   i.is_active,
                'is_compound', i.item_type = 'COMPOUND',
                'item_type',   i.item_type,
                'category',    (SELECT c.category_code FROM inv_item_categories c WHERE c.category_id = i.category_id),
                -- a prep option (offered as Allowed / Default preparation on other items)
                'is_prep_option', i.item_type = 'PREP',
                'prep_group',  i.prep_group,           -- prep option items: ITEMPREPGROUP code (2026-12-05)
                -- priced = on at least one active pricing book line
                'is_priced',   i.item_id IN (SELECT pi.item_id FROM fnd_pricebook_items pi WHERE pi.tenant_id = p_tenant_id AND pi.is_active),
                -- stale = never ordered, or not ordered within the company's unused years (fnd_tenants.pricebook_unused_years)
                'is_stale',    (i.last_ordered_date IS NULL OR i.last_ordered_date < v_cutoff)
            ) AS row_data
              FROM fnd_items i
             WHERE i.tenant_id = p_tenant_id
               AND (
                    (p_inactive_only AND i.is_active = FALSE)
                 OR (NOT p_inactive_only)
               )
        ) sub;

        RETURN v_result;
    END IF;

    -- --------------------------------------------------------
    -- Detail mode: full profile for a single item
    -- --------------------------------------------------------
    SELECT jsonb_build_object(
        -- Identity
        'item_id',              i.item_id,
        'item_number',          COALESCE(i.item_number, ''),
        'item_name',            i.item_name,
        'item_description',     i.item_description,
        -- Classification
        'category',             (SELECT c.category_code FROM inv_item_categories c WHERE c.category_id = i.category_id),
        'unit_of_sale',         (SELECT u.uom_code FROM fnd_uom u WHERE u.uom_id = i.uom_id),
        -- Weight
        'item_weight',          i.item_weight,
        'weight_uom',           (SELECT w.uom_code FROM fnd_uom w WHERE w.uom_id = i.weight_uom_id),   -- a WEIGHT unit code (2026-11-30)
        -- Box / packaging
        'box_id',               i.box_id,
        'box_qty_per_box',      i.box_qty_per_box,
        'box_capacity_weight',  i.box_capacity_weight,
        'box_capacity_optimal', i.box_capacity_optimal,
        -- Sales
        'sales_terms_apply',    i.sales_terms_apply,
        'is_active',            i.is_active,
        'item_type',            i.item_type,           -- BAKED / COMPOUND / PREP (2026-12-05)
        'prep_group',           i.prep_group,          -- prep option items: ITEMPREPGROUP code
        -- Prep options: prep option item ids (fnd_item_prep_options), allowed in order, the pre-ticked ones and the Always ones
        'allowed_prep_options', COALESCE((SELECT jsonb_agg(ipo.prep_item_id::text ORDER BY ipo.sort_order, ipo.prep_item_id)
                                            FROM fnd_item_prep_options ipo WHERE ipo.item_id = i.item_id), '[]'::JSONB),
        'default_prep_options', COALESCE((SELECT jsonb_agg(ipo.prep_item_id::text ORDER BY ipo.sort_order, ipo.prep_item_id)
                                            FROM fnd_item_prep_options ipo WHERE ipo.item_id = i.item_id AND ipo.is_default), '[]'::JSONB),
        'required_prep_options', COALESCE((SELECT jsonb_agg(ipo.prep_item_id::text ORDER BY ipo.sort_order, ipo.prep_item_id)
                                            FROM fnd_item_prep_options ipo WHERE ipo.item_id = i.item_id AND ipo.is_required), '[]'::JSONB),
        -- Product characteristics
        'dough_type',           i.dough_type,
        'shape',                i.shape,
        'packing',              i.packing,
        -- Production settings
        'machine_setting',      i.machine_setting,
        'sheeter_setting',      i.sheeter_setting,
        'weight_adjuster',      COALESCE(i.weight_adjuster, 0),
        'scale_weight',         COALESCE(i.scale_weight, 0),
        'scale_qty',            COALESCE(i.scale_qty, 0),
        -- Specification sheet (2026-11-30): inches, pounds, shelf life; the image itself is read through /api/items/image
        'spec_product_length',    i.spec_product_length,
        'spec_product_width',     i.spec_product_width,
        'spec_product_height',    i.spec_product_height,
        'spec_case_length',       i.spec_case_length,
        'spec_case_width',        i.spec_case_width,
        'spec_case_height',       i.spec_case_height,
        'spec_net_case_weight',   i.spec_net_case_weight,
        'spec_gross_case_weight', i.spec_gross_case_weight,
        'shelf_life_days',        i.shelf_life_days,
        'shelf_life_storage',     i.shelf_life_storage,
        'spec_show_in_portal',    i.spec_show_in_portal,
        'spec_unit_weight',       i.spec_unit_weight,
        'spec_unit_weight_uom',   (SELECT w.uom_code FROM fnd_uom w WHERE w.uom_id = i.spec_unit_weight_uom_id),
        'spec_case_pack',         i.spec_case_pack,
        'has_image',              i.image_path IS NOT NULL,
        'image_updated_at',       i.image_updated_at,
        -- the item's Nutrition Label status (DRAFT / APPROVED), NULL when none or not visible to the caller
        'nutrition_status',       (SELECT n.status FROM inv_item_nutrition n WHERE n.tenant_id = p_tenant_id AND n.item_id = i.item_id)
    )
      INTO v_result
      FROM fnd_items i
     WHERE i.tenant_id = p_tenant_id
       AND i.item_id   = p_item_id
     LIMIT 1;

    RETURN COALESCE(v_result, 'null'::JSONB);
END;
$$;

REVOKE EXECUTE ON FUNCTION bps.fnd_items_profile_get(BIGINT, BOOLEAN, BIGINT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.fnd_items_profile_get(BIGINT, BOOLEAN, BIGINT) TO authenticated, service_role, bps_dev;
