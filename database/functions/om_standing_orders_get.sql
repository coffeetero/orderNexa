-- ============================================================
-- om_standing_orders_get
-- Returns standing order lines with item details for a given
-- (customer, production_dow, production_code).
-- Returns empty array when no standing order exists yet.
--
-- SECURITY INVOKER: row level security decides who sees which customer's lines (role area and data scope).
-- ============================================================

CREATE OR REPLACE FUNCTION bps.om_standing_orders_get(
  p_tenant_id       BIGINT,
  p_customer_id     BIGINT,
  p_production_dow  TEXT,
  p_production_code TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = bps, public
AS $$
BEGIN
  PERFORM bps.fnd_assert_active_tenant(p_tenant_id);

  RETURN COALESCE((
    SELECT jsonb_agg(
      jsonb_build_object(
        'standing_order_id', so.standing_order_id,
        'item_id',           so.item_id,
        'item_number',       COALESCE(i.item_number, ''),
        'item_name',         i.item_name,
        'quantity',          so.quantity,
        'prep_options',      bps.om_prep_options_current(so.prep_options)   -- current prep item numbers and names
      )
      ORDER BY i.item_number
    )
    FROM om_standing_orders so
    JOIN fnd_items i
      ON i.item_id   = so.item_id
     AND i.tenant_id = p_tenant_id
    WHERE so.tenant_id       = p_tenant_id
      AND so.customer_id     = p_customer_id
      AND so.production_dow  = p_production_dow
      AND so.production_code = p_production_code
      AND so.is_active       = TRUE
  ), '[]'::JSONB);
END;
$$;
REVOKE EXECUTE ON FUNCTION bps.om_standing_orders_get(bigint, bigint, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_standing_orders_get(bigint, bigint, text, text) TO authenticated, service_role, bps_dev;
