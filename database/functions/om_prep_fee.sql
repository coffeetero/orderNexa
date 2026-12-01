-- ============================================================
-- Prep option fees (backlog 23; migration/add_prep_option_fees.sql). A prep option is an item in an is_prep_option category;
-- its price in the customer's pricing books is the fee per its own unit of sale.
--
-- om_prep_fee_factor(item unit, fee unit): how many fee units one unit of the item is.
--   Same unit -> 1. Units with the same base (PIECE, POUND, GRAM...) -> item base qty / fee base qty (PCS item, DOZ fee ->
--   1/12; 2DOZ item, DOZ fee -> 2). Otherwise NULL: the option does not apply (a per-BAG fee only on items sold by the bag).
-- om_prep_options_normalize(tenant, prep_options): the stored form [{item_id, value: item number, label: item name}],
--   one entry per prep item, in item number order. Entries may give item_id, or value = the prep item's number (typed
--   codes, any case). Anything that is not a prep option of the tenant is refused.
-- om_line_prep_fee(tenant, item, prep_options, quantity, prices): round(sum of price x factor x quantity, 2) over the
--   options; prices = fnd_item_prices_map for the customer and delivery date. An option with no price, or whose unit does
--   not apply, adds 0.
-- om_prep_prices(tenant, customer, delivery date): the customer's prices of the tenant's prep option items
--   (fnd_item_prices_map), the prices argument of om_line_prep_fee.
-- ============================================================
-- om_prep_options_current(prep_options): the stored [{item_id, value, label}] with each prep item's current number and
--   name (2026-12-01: a bakery may renumber its prep options, e.g. SLCD -> 12; lines keep the item_id). Entries whose
--   item is gone keep what was stored. Order and standing order reads return this, so the screens match the item lists.
CREATE OR REPLACE FUNCTION bps.om_prep_options_current(p_prep jsonb)
RETURNS jsonb
LANGUAGE sql STABLE SET search_path = bps, public AS $$
  SELECT COALESCE(jsonb_agg(CASE WHEN i.item_id IS NULL THEN e
                                 ELSE jsonb_build_object('item_id', i.item_id, 'value', i.item_number, 'label', i.item_name) END
                            ORDER BY CASE WHEN i.item_id IS NULL THEN e->>'value' ELSE i.item_number END), '[]'::jsonb)
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_prep) = 'array' THEN p_prep ELSE '[]'::jsonb END) e
    LEFT JOIN fnd_items i ON i.item_id = NULLIF(e->>'item_id', '')::bigint
$$;

CREATE OR REPLACE FUNCTION bps.om_prep_fee_factor(p_item_uom_id bigint, p_fee_uom_id bigint)
RETURNS numeric
LANGUAGE sql STABLE SET search_path = bps, public AS $$
  SELECT CASE WHEN p_item_uom_id = p_fee_uom_id THEN 1::numeric
              ELSE (SELECT iu.base_qty / fu.base_qty
                      FROM fnd_uom iu, fnd_uom fu
                     WHERE iu.uom_id = p_item_uom_id AND fu.uom_id = p_fee_uom_id
                       AND iu.base_unit IS NOT NULL AND iu.base_unit = fu.base_unit AND fu.base_qty > 0 AND iu.base_qty > 0) END
$$;

CREATE OR REPLACE FUNCTION bps.om_prep_options_normalize(p_tenant_id bigint, p_prep jsonb)
RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = bps, public AS $$
DECLARE
  v_out jsonb; v_bad text;
BEGIN
  WITH e AS (
    SELECT x AS el,
           CASE WHEN jsonb_typeof(x) = 'object' THEN NULLIF(x ->> 'item_id', '')::bigint END AS id,
           upper(btrim(CASE jsonb_typeof(x) WHEN 'object' THEN x ->> 'value' ELSE x #>> '{}' END)) AS code
      FROM jsonb_array_elements(CASE jsonb_typeof(p_prep) WHEN 'array' THEN p_prep ELSE '[]'::jsonb END) x
  ), m AS (
    SELECT e.*, i.item_id AS prep_item_id, i.item_number, i.item_name
      FROM e
      LEFT JOIN fnd_items i
        ON i.tenant_id = p_tenant_id
       AND (CASE WHEN e.id IS NOT NULL THEN i.item_id = e.id ELSE upper(i.item_number) = e.code END)
       AND EXISTS (SELECT 1 FROM inv_item_categories c WHERE c.category_id = i.category_id AND c.is_prep_option)
     WHERE e.id IS NOT NULL OR COALESCE(e.code, '') <> ''
  )
  SELECT (SELECT string_agg(COALESCE(code, id::text), ', ') FROM m WHERE prep_item_id IS NULL),
         (SELECT COALESCE(jsonb_agg(jsonb_build_object('item_id', prep_item_id, 'value', item_number, 'label', item_name)
                                    ORDER BY item_number), '[]'::jsonb)
            FROM (SELECT DISTINCT prep_item_id, item_number, item_name FROM m WHERE prep_item_id IS NOT NULL) d)
    INTO v_bad, v_out;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'Not a prep option: %', v_bad;
  END IF;
  RETURN v_out;
END $$;

CREATE OR REPLACE FUNCTION bps.om_line_prep_fee(p_tenant_id bigint, p_item_id bigint, p_prep jsonb, p_quantity numeric, p_prices jsonb)
RETURNS numeric
LANGUAGE sql STABLE SET search_path = bps, public AS $$
  SELECT round(COALESCE(sum((p_prices ->> pi.item_id::text)::numeric * bps.om_prep_fee_factor(i.uom_id, pi.uom_id)), 0)
               * COALESCE(p_quantity, 0), 2)
    FROM jsonb_array_elements(CASE jsonb_typeof(p_prep) WHEN 'array' THEN p_prep ELSE '[]'::jsonb END) e
    JOIN fnd_items pi ON pi.tenant_id = p_tenant_id AND pi.item_id = NULLIF(e ->> 'item_id', '')::bigint
    JOIN fnd_items i ON i.tenant_id = p_tenant_id AND i.item_id = p_item_id
$$;

CREATE OR REPLACE FUNCTION bps.om_prep_prices(p_tenant_id bigint, p_customer_id bigint, p_delivery_date date)
RETURNS jsonb
LANGUAGE sql STABLE SET search_path = bps, public AS $$
  SELECT CASE WHEN p_customer_id IS NULL THEN '{}'::jsonb
              ELSE bps.fnd_item_prices_map(p_tenant_id, p_customer_id, p_delivery_date,
                     COALESCE((SELECT array_agg(i.item_id) FROM fnd_items i
                                 JOIN inv_item_categories c ON c.category_id = i.category_id AND c.is_prep_option
                                WHERE i.tenant_id = p_tenant_id), '{}'::bigint[])) END
$$;

REVOKE EXECUTE ON FUNCTION bps.om_prep_prices(bigint, bigint, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_prep_prices(bigint, bigint, date) TO authenticated, service_role, bps_dev;
REVOKE EXECUTE ON FUNCTION bps.om_prep_fee_factor(bigint, bigint) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION bps.om_prep_options_current(jsonb) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION bps.om_prep_options_normalize(bigint, jsonb) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION bps.om_line_prep_fee(bigint, bigint, jsonb, numeric, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_prep_fee_factor(bigint, bigint) TO authenticated, service_role, bps_dev;
GRANT EXECUTE ON FUNCTION bps.om_prep_options_current(jsonb) TO authenticated, service_role, bps_dev;
GRANT EXECUTE ON FUNCTION bps.om_prep_options_normalize(bigint, jsonb) TO authenticated, service_role, bps_dev;
GRANT EXECUTE ON FUNCTION bps.om_line_prep_fee(bigint, bigint, jsonb, numeric, jsonb) TO authenticated, service_role, bps_dev;
