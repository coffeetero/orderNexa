-- ============================================================
-- om_items_get_v2 — RLS-respecting item catalogue for Order Entry (no SECURITY DEFINER).
-- Returns the tenant's items with prep options and the effective unit price for a customer (pricing books, by production
-- date and code when given; NULL when the item has no price).
-- This file holds the live definition (5 arguments, from migration/add_pricing_books.sql). It replaced an older 3-argument
-- version on 2026-11-29, when category and unit_of_sale started coming from inv_item_categories and fnd_uom (still the codes).
-- ============================================================
DROP FUNCTION IF EXISTS bps.om_items_get_v2(BIGINT, BIGINT, BOOLEAN);

CREATE OR REPLACE FUNCTION bps.om_items_get_v2(p_tenant_id bigint, p_customer_id bigint DEFAULT NULL::bigint, p_return_actives_only boolean DEFAULT true, p_production_date date DEFAULT NULL::date, p_production_code text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_prices       JSONB := '{}'::JSONB;
    v_result       JSONB;
BEGIN
    IF p_tenant_id IS NULL THEN
        RAISE EXCEPTION 'p_tenant_id is required';
    END IF;

    -- Prices come from the customer's pricing books for the delivery date (see fnd_item_prices_map).
    IF p_customer_id IS NOT NULL THEN
        v_prices := bps.fnd_item_prices_map(
            p_tenant_id, p_customer_id,
            bps.om_delivery_date_calc(p_tenant_id, COALESCE(p_production_date, CURRENT_DATE), p_production_code));
    END IF;

    SELECT jsonb_agg(row_data ORDER BY (row_data->>'item_number'))
      INTO v_result
      FROM (
        SELECT jsonb_build_object(
            'item_id',        i.item_id,
            'item_number',    COALESCE(i.item_number, ''),
            'item_name',      i.item_name,
            'category',       (SELECT c.category_code FROM inv_item_categories c WHERE c.category_id = i.category_id),
            'unit_of_sale',   (SELECT u.uom_code FROM fnd_uom u WHERE u.uom_id = i.uom_id),
            'allowed_prep_options', COALESCE(prep_allowed.allowed_prep_options, '[]'::JSONB),
            'default_prep_options', COALESCE(prep_default.default_prep_options, '[]'::JSONB),
            'is_scoreable',   FALSE,
            'default_scored', FALSE,
            'unit_price',     (v_prices ->> i.item_id::TEXT)::NUMERIC,
            'in_pricebook',   (v_prices ? i.item_id::TEXT)
        ) AS row_data
          FROM fnd_items i
          LEFT JOIN LATERAL (
                SELECT COALESCE(
                    jsonb_agg(
                        jsonb_build_object(
                            'value', vv.value,
                            'label', vv.label
                        )
                        ORDER BY vv.display_order, vv.label
                    ),
                    '[]'::JSONB
                ) AS allowed_prep_options
                  FROM jsonb_array_elements_text(COALESCE(i.allowed_prep_options, '[]'::JSONB)) opt(value)
                  JOIN fnd_valuesets vs
                    ON vs.tenant_id = i.tenant_id
                   AND vs.valueset_code = 'ITEMPREP'
                   AND vs.is_active = TRUE
                  JOIN fnd_valueset_values vv
                    ON vv.tenant_id = vs.tenant_id
                   AND vv.valueset_id = vs.valueset_id
                   AND vv.value = opt.value
                   AND vv.is_disabled = FALSE
              ) prep_allowed ON TRUE
          LEFT JOIN LATERAL (
                SELECT COALESCE(
                    jsonb_agg(
                        jsonb_build_object(
                            'value', vv.value,
                            'label', vv.label
                        )
                        ORDER BY vv.display_order, vv.label
                    ),
                    '[]'::JSONB
                ) AS default_prep_options
                  FROM jsonb_array_elements_text(COALESCE(i.default_prep_options, '[]'::JSONB)) opt(value)
                  JOIN fnd_valuesets vs
                    ON vs.tenant_id = i.tenant_id
                   AND vs.valueset_code = 'ITEMPREP'
                   AND vs.is_active = TRUE
                  JOIN fnd_valueset_values vv
                    ON vv.tenant_id = vs.tenant_id
                   AND vv.valueset_id = vs.valueset_id
                   AND vv.value = opt.value
                   AND vv.is_disabled = FALSE
              ) prep_default ON TRUE
         WHERE i.tenant_id  = p_tenant_id
           AND (NOT p_return_actives_only OR i.is_active = TRUE)
         LIMIT 2000
    ) sub;

    RETURN COALESCE(v_result, '[]'::JSONB);
END;
$function$;

REVOKE EXECUTE ON FUNCTION bps.om_items_get_v2(bigint, bigint, boolean, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_items_get_v2(bigint, bigint, boolean, date, text) TO authenticated, service_role, bps_dev;
