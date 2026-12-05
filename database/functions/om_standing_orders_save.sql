-- ============================================================
-- om_standing_orders_save
-- Saves standing order lines to one or more production days
-- atomically. For each DOW in p_production_dows: deletes all
-- existing lines for (customer, dow, code) then inserts fresh
-- from p_lines. Saving an empty array clears all lines for
-- those days.
--
-- p_production_dows: TEXT[]  e.g. '{MON,WED,FRI}'
-- p_lines:           JSONB   [{item_id, quantity, prep_options}]
-- The same item may be on it more than once with different prep options
-- (compared by prep item, bps.om_prep_key); the same item with the same prep
-- options twice is refused. prep_options are stored as [{item_id, value, label}]
-- (om_prep_options_normalize: item ids or typed codes). The item's Always options are added (2026-12-05).
--
-- SECURITY INVOKER: needs write on orders.standing-mgmt or portal.orders and a customer in the caller's data scope.
-- The check is explicit so a refused save raises (row level security alone would silently delete nothing).
-- Load after migration/add_standing_order_access.sql (write, not delete, replaces lines).
-- ============================================================

DROP FUNCTION IF EXISTS bps.om_standing_orders_save(BIGINT, BIGINT, TEXT, TEXT, JSONB);

CREATE OR REPLACE FUNCTION bps.om_standing_orders_save(
  p_tenant_id        BIGINT,
  p_customer_id      BIGINT,
  p_production_dows  TEXT[],
  p_production_code  TEXT,
  p_lines            JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = bps, public
AS $$
DECLARE
  v_user_id BIGINT;
  v_dow     TEXT;
  v_line    JSONB;
BEGIN
  PERFORM bps.fnd_assert_active_tenant(p_tenant_id);
  IF NOT bps.fnd_is_trusted() AND NOT bps.fnd_has_access_any(ARRAY['orders.standing-mgmt','portal.orders'], 'W') THEN
    RAISE EXCEPTION 'You cannot change standing orders' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM fnd_customers WHERE tenant_id = p_tenant_id AND customer_id = p_customer_id) THEN
    RAISE EXCEPTION 'You cannot change this customer''s standing order' USING ERRCODE = '42501';
  END IF;

  SELECT user_id INTO v_user_id
  FROM fnd_users
  WHERE auth_user_id = auth.uid() AND tenant_id = p_tenant_id
  LIMIT 1;

  IF EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(p_lines, '[]'::JSONB)) l
              GROUP BY (l->>'item_id')::BIGINT,
                       bps.om_prep_key(bps.om_prep_options_normalize(p_tenant_id, bps.om_prep_with_required(p_tenant_id, (l->>'item_id')::BIGINT, l->'prep_options')))
             HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'An item is on the standing order twice with the same prep options. Change or delete one of the lines.';
  END IF;

  FOREACH v_dow IN ARRAY p_production_dows LOOP
    DELETE FROM om_standing_orders
    WHERE tenant_id       = p_tenant_id
      AND customer_id     = p_customer_id
      AND production_dow  = v_dow
      AND production_code = p_production_code;

    FOR v_line IN SELECT * FROM jsonb_array_elements(COALESCE(p_lines, '[]'::JSONB)) LOOP
      INSERT INTO om_standing_orders (
        tenant_id, customer_id, production_dow, production_code,
        item_id, quantity, prep_options, is_active, created_by, updated_by
      ) VALUES (
        p_tenant_id, p_customer_id, v_dow, p_production_code,
        (v_line->>'item_id')::BIGINT,
        COALESCE((v_line->>'quantity')::NUMERIC, 0),
        bps.om_prep_options_normalize(p_tenant_id, bps.om_prep_with_required(p_tenant_id, (v_line->>'item_id')::BIGINT, v_line->'prep_options')),
        TRUE, v_user_id, v_user_id
      );
    END LOOP;
  END LOOP;

  RETURN jsonb_build_object(
    'days_saved',  array_length(p_production_dows, 1),
    'lines_saved', jsonb_array_length(COALESCE(p_lines, '[]'::JSONB))
  );
END;
$$;
REVOKE EXECUTE ON FUNCTION bps.om_standing_orders_save(bigint, bigint, text[], text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_standing_orders_save(bigint, bigint, text[], text, jsonb) TO authenticated, service_role, bps_dev;
