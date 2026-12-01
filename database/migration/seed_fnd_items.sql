-- ============================================================
-- SEED FND_ITEMS FROM LEGACY ITEM TABLE
--
-- Source:  public.item  (uploaded from SQL Anywhere)
-- Target:  public.fnd_items
--
-- Strategy:
--   1. TRUNCATE fnd_items CASCADE (also clears fnd_item_bom, rows in
--      om_order_lines / fnd_pricebook_items that reference items — re-run those seeds if needed)
--   2. Stage normalised source rows into a temp table
--   3. Insert fnd_items (item_id from global fnd_entity_id_seq default)
--
-- unit_of_sale: bps.fnd_unit_from_legacy tidies spelling but keeps pack sizes (owner decision 2026-11-29):
--   Doz, Doz., Dz -> DOZ; 5Doz, 5doz, 5Dz -> 5DOZ; Pcs., Pc, Unit, blank -> PCS; 1 Lb -> LB; 5Lb -> 5LB; 8 Tray -> 8TRAY.
--   Units of measure (fnd_uom) and item categories (inv_item_categories) are setup kept in Admin › Item Setup, not reseeded
--   here (2026-11-29). Each item gets category_id and uom_id by code: an old code the tables don't have yet is added (a unit
--   added this way has no count yet; a category gets baking and packing); an item with no category goes to Fees & Charges
--   when its name has FEE, otherwise Non Baked Goods.
--   Old items with neither a number nor a description (blank rows) are skipped.
-- ============================================================

DO $$
DECLARE
    v_tenant_id BIGINT;
    v_staged     INT;
    v_inserted   INT;
BEGIN

    -- --------------------------------------------------------
    -- 1. Resolve tenant
    -- --------------------------------------------------------
    SELECT tenant_id INTO v_tenant_id
    FROM fnd_tenants
    WHERE tenant_name = 'Alpine Bakery'
    LIMIT 1;

    IF v_tenant_id IS NULL THEN
        RAISE EXCEPTION 'Tenant "Alpine Bakery" not found in fnd_tenants';
    END IF;

    RAISE NOTICE 'Using tenant_id: %', v_tenant_id;

    TRUNCATE TABLE fnd_items CASCADE;

    -- --------------------------------------------------------
    -- 2. Stage normalised rows from legacy item
    -- --------------------------------------------------------
    CREATE TEMP TABLE tmp_items AS
    SELECT
        item_id::INT                                                        AS legacy_id,
        -- Bakery-specific fields (formerly bps_items)
        NULLIF(TRIM(item_dough),           '')  AS dough_type,
        NULLIF(TRIM(item_shape),           '')  AS shape,
        NULLIF(TRIM(item_packing),         '')  AS packing,
        NULLIF(TRIM(item_machine_setting), '')  AS machine_setting,
        NULLIF(TRIM(item_sheeter),         '')  AS sheeter_setting,
        COALESCE(item_weight_adjuster, 0)       AS weight_adjuster,
        COALESCE(item_scale_wt,        0)       AS scale_weight,
        COALESCE(item_scale_qty,       0)       AS scale_qty,
        -- allowed_prep_options: build JSONB array from legacy capability flags
        -- (auto-promote: capability = TRUE if the default was set)
        (CASE WHEN (item_sliceable = 'Y' OR item_sliced  = 'Y') THEN '["SLICED"]' ::JSONB ELSE '[]'::JSONB END) ||
        (CASE WHEN (item_wrappable = 'Y' OR item_wrapped = 'Y') THEN '["WRAPPED"]'::JSONB ELSE '[]'::JSONB END) ||
        (CASE WHEN (item_coverable = 'Y' OR item_covered = 'Y') THEN '["COVERED"]'::JSONB ELSE '[]'::JSONB END)
            AS allowed_prep_options,
        -- default_prep_options: what the item ships as unless overridden on the order
        (CASE WHEN item_sliced  = 'Y' THEN '["SLICED"]' ::JSONB ELSE '[]'::JSONB END) ||
        (CASE WHEN item_wrapped = 'Y' THEN '["WRAPPED"]'::JSONB ELSE '[]'::JSONB END) ||
        (CASE WHEN item_covered = 'Y' THEN '["COVERED"]'::JSONB ELSE '[]'::JSONB END)
            AS default_prep_options,
        -- Deduplicate item_no: append -item_id suffix for duplicates, generate
        -- NOID-{item_id} for nulls so the unique constraint is never violated.
        CASE
            WHEN item_no IS NULL OR TRIM(item_no) = ''
                THEN 'NOID-' || item_id::TEXT
            WHEN COUNT(*) OVER (PARTITION BY item_no) > 1
                THEN item_no || '-' || item_id::TEXT
            ELSE item_no
        END                                                                 AS item_number,
        COALESCE(NULLIF(TRIM(item_desc), ''), 'Item #' || item_no)         AS item_name,
        upper(NULLIF(TRIM(item_ctgry), ''))                                 AS category_code,
        item_weight                                                         AS item_weight,
        'LB'::TEXT                                                          AS weight_uom,
        box_id::INT                                                         AS legacy_box_id,
        qty_per_box                                                         AS box_qty_per_box,
        item_bxsz_volume                                                    AS box_capacity_volume,
        item_bxsz_weight                                                    AS box_capacity_weight,
        item_bxsz_optimal                                                   AS box_capacity_optimal,
        COALESCE(item_preorder_days::INT, 0)                                AS preorder_days,
        (item_sales_terms  = 'Y')                                           AS sales_terms_apply,
        (item_active       = 'Y')                                           AS is_active,
        -- spelling tidied, pack sizes kept (5Doz -> 5DOZ, Dz. -> DOZ): database/functions/fnd_unit_from_legacy.sql
        bps.fnd_unit_from_legacy(item_unit)                                 AS unit_of_sale
    FROM item
    WHERE NULLIF(TRIM(item_no), '') IS NOT NULL OR NULLIF(TRIM(item_desc), '') IS NOT NULL;

    GET DIAGNOSTICS v_staged = ROW_COUNT;
    RAISE NOTICE 'Staging: % rows from legacy item', v_staged;

    IF v_staged = 0 THEN
        RAISE NOTICE 'Nothing to insert — legacy item table is empty.';
        DROP TABLE tmp_items;
        RETURN;
    END IF;

    -- --------------------------------------------------------
    -- 3. Categories and units the setup tables don't have yet
    -- --------------------------------------------------------
    UPDATE tmp_items SET category_code = CASE WHEN item_name ~* 'FEE' THEN 'FEES' ELSE 'NONBAKED' END WHERE category_code IS NULL;
    INSERT INTO inv_item_categories (tenant_id, category_code, category_name, sort_order, requires_baking, requires_packing)
    SELECT DISTINCT v_tenant_id, t.category_code,
           CASE t.category_code WHEN 'FEES' THEN 'Fees & Charges' WHEN 'NONBAKED' THEN 'Non Baked Goods' ELSE initcap(t.category_code) END,
           900, t.category_code NOT IN ('FEES', 'NONBAKED'), t.category_code <> 'FEES'
      FROM tmp_items t
    ON CONFLICT (tenant_id, category_code) DO NOTHING;
    INSERT INTO fnd_uom (tenant_id, uom_code, uom_name, sort_order)
    SELECT DISTINCT v_tenant_id, t.unit_of_sale, bps.fnd_unit_label(t.unit_of_sale), 900
      FROM tmp_items t
    ON CONFLICT (tenant_id, uom_code) DO NOTHING;
    PERFORM bps.fnd_uom_weight_seed(v_tenant_id);   -- G, KG, OZ, LB weight units (legacy weights are in LB)

    -- --------------------------------------------------------
    -- 4. Insert fnd_items
    -- --------------------------------------------------------
    INSERT INTO fnd_items (
        tenant_id, legacy_id, item_number, item_name, category_id, uom_id,
        item_weight, weight_uom_id, legacy_box_id, box_qty_per_box,
        box_capacity_volume, box_capacity_weight, box_capacity_optimal,
        preorder_days, sales_terms_apply, is_active,
        dough_type, shape, packing, machine_setting, sheeter_setting,
        weight_adjuster, scale_weight, scale_qty,
        allowed_prep_options, default_prep_options
    )
    SELECT
        v_tenant_id, t.legacy_id, t.item_number, t.item_name, c.category_id, u.uom_id,
        t.item_weight, w.uom_id, t.legacy_box_id, t.box_qty_per_box,
        t.box_capacity_volume, t.box_capacity_weight, t.box_capacity_optimal,
        t.preorder_days, t.sales_terms_apply, t.is_active,
        t.dough_type, t.shape, t.packing, t.machine_setting, t.sheeter_setting,
        t.weight_adjuster, t.scale_weight, t.scale_qty,
        t.allowed_prep_options, t.default_prep_options
    FROM tmp_items t
    JOIN inv_item_categories c ON c.tenant_id = v_tenant_id AND c.category_code = t.category_code
    JOIN fnd_uom u ON u.tenant_id = v_tenant_id AND u.uom_code = t.unit_of_sale
    JOIN fnd_uom w ON w.tenant_id = v_tenant_id AND w.uom_code = t.weight_uom AND w.uom_category = 'WEIGHT';

    GET DIAGNOSTICS v_inserted = ROW_COUNT;

    RAISE NOTICE 'fnd_items : % rows inserted', v_inserted;
    RAISE NOTICE 'Summary   : % inserted  |  % rows in legacy item',
        v_inserted,
        (SELECT COUNT(*) FROM item);

    DROP TABLE tmp_items;

END $$;


-- ============================================================
-- QA: unit normalisation summary
-- ============================================================
SELECT
    u.uom_code          AS normalised_unit,
    COUNT(*)            AS item_count
FROM fnd_items i JOIN fnd_uom u ON u.uom_id = i.uom_id
GROUP BY u.uom_code
ORDER BY item_count DESC;
