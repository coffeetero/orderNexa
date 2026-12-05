-- ============================================================
-- Enter Orders › Move (owner 2026-12-05, mockup docs/design/mockups/order-entry-move.html): move orders to another
-- production date and time.
--
-- om_order_move_reason(tenant, order_id, date, code): NULL when the order can move there, else why not:
--   the same date and time; a date before today; its own run, or the target run, is closed or has shipped deliveries;
--   the target run is already posted to production (owner 2026-12-05: forward or back, but only to a run not yet processed);
--   its customer and Dept/Event already have an order on the target date and time. Invoiced orders can move (owner).
-- om_orders_move_list(tenant, order_id, date, code): the account's orders on that order's production date and time (the
--   account and all its departments / events: departments' orders are stored under the account), current order first,
--   each with its reason for the target; plus the target's delivery date.
--   { from: {production_date, production_code}, delivery_date, orders: [{order_id, order_number, department_event,
--     total, invoice_number, is_current, reason}] }
-- om_orders_move(tenant, order_ids, date, code): moves the orders that can move, in one transaction; the others are
--   left where they are. A moved order gets the new date, time and production run, and its lines are priced again from
--   the pricing books for the new delivery date: a line whose price is the book price of the old delivery date takes the
--   new one; a price typed by staff (differs from the old book price) and samples stay. Prep fees are worked out again
--   unless typed. A standing order posting that pointed to a moved order lets it go, so Post Standing Orders neither
--   adds items to the moved order nor makes a new order in the old slot.
--   { moved: [{order_id, order_number, department_event}], skipped: [{order_id, order_number, department_event, reason}] }
-- Staff with Enter Orders or Manage Orders (write) only.
-- ============================================================
CREATE OR REPLACE FUNCTION bps.om_order_move_reason(p_tenant_id bigint, p_order_id bigint, p_date date, p_code text)
RETURNS text
LANGUAGE sql STABLE SET search_path = bps, public AS $$
  WITH o AS (SELECT * FROM om_orders WHERE tenant_id = p_tenant_id AND order_id = p_order_id),
       closed AS (
         SELECT r.production_date, r.production_code FROM om_production_runs r
          WHERE r.tenant_id = p_tenant_id
            AND (r.run_status = 'CLOSED' OR EXISTS (SELECT 1 FROM om_shipments s WHERE s.production_run_id = r.production_run_id
                                                      AND s.shipment_status IN ('SHIPPED', 'DELIVERED'))))
  SELECT CASE
           WHEN o.production_date = p_date AND o.production_code = p_code THEN 'Already on this date and time'
           WHEN p_date < CURRENT_DATE THEN 'Pick today or a later date'
           WHEN EXISTS (SELECT 1 FROM closed c WHERE c.production_date = o.production_date AND c.production_code = o.production_code)
             THEN 'Its production run is closed or has shipped deliveries'
           WHEN EXISTS (SELECT 1 FROM closed c WHERE c.production_date = p_date AND c.production_code = p_code)
             THEN 'The run it would move to is closed or has shipped deliveries'
           WHEN EXISTS (SELECT 1 FROM om_production_runs r WHERE r.tenant_id = p_tenant_id AND r.production_date = p_date
                           AND r.production_code = p_code AND r.run_status <> 'OPEN')
             THEN 'That date and time is already posted to production'
           WHEN EXISTS (SELECT 1 FROM om_orders x
                         WHERE x.tenant_id = p_tenant_id AND x.customer_id = o.customer_id AND x.order_id <> o.order_id
                           AND x.department_event IS NOT DISTINCT FROM o.department_event
                           AND x.production_date = p_date AND x.production_code = p_code)
             THEN 'Already has an order on ' || to_char(p_date, 'Dy MM/DD/YYYY') || ' '
                  || COALESCE((SELECT pc.label FROM om_production_codes pc WHERE pc.tenant_id = p_tenant_id AND pc.production_code = p_code), p_code)
         END
    FROM o
$$;

CREATE OR REPLACE FUNCTION bps.om_orders_move_list(p_tenant_id bigint, p_order_id bigint, p_production_date date, p_production_code text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = bps, public AS $$
DECLARE
  v_code text := NULLIF(upper(btrim(p_production_code)), '');
  v_o    om_orders%ROWTYPE;
BEGIN
  IF NOT bps.fnd_is_trusted() AND NOT (bps.fnd_is_tenant_staff(p_tenant_id)
         AND bps.fnd_has_access_any(ARRAY['orders.enter', 'orders.manage'], 'W')) THEN
    RAISE EXCEPTION 'You cannot move orders' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_o FROM om_orders WHERE tenant_id = p_tenant_id AND order_id = p_order_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % not found', p_order_id;
  END IF;
  RETURN jsonb_build_object(
    'from', jsonb_build_object('production_date', v_o.production_date, 'production_code', v_o.production_code),
    'delivery_date', CASE WHEN p_production_date IS NOT NULL AND v_code IS NOT NULL
                          THEN bps.om_delivery_date_calc(p_tenant_id, p_production_date, v_code) END,
    'orders', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'order_id', o.order_id, 'order_number', o.order_number, 'department_event', o.department_event,
               'total', COALESCE(o.amount, 0) + COALESCE(o.prep_fee_amount, 0) + COALESCE(o.delivery_charge, 0),
               'invoice_number', bps.om_order_invoice_get(p_tenant_id, o.order_id) ->> 'invoice_number',
               'is_current', o.order_id = p_order_id,
               'reason', CASE WHEN p_production_date IS NOT NULL AND v_code IS NOT NULL
                              THEN bps.om_order_move_reason(p_tenant_id, o.order_id, p_production_date, v_code) END)
             ORDER BY o.order_id <> p_order_id, o.department_event NULLS FIRST, o.order_number)
        FROM om_orders o
       WHERE o.tenant_id = p_tenant_id AND o.customer_id = v_o.customer_id
         AND o.production_date = v_o.production_date AND o.production_code = v_o.production_code), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION bps.om_orders_move(p_tenant_id bigint, p_order_ids bigint[], p_production_date date, p_production_code text)
RETURNS jsonb
LANGUAGE plpgsql SET search_path = bps, public AS $$
DECLARE
  v_code     text := NULLIF(upper(btrim(p_production_code)), '');
  v_run_id   bigint;
  v_delivery date;
  v_o        om_orders%ROWTYPE;
  v_reason   text;
  v_cust     bigint;
  v_old      jsonb;
  v_new      jsonb;
  v_items    bigint[];
  v_moved    jsonb := '[]'::jsonb;
  v_skipped  jsonb := '[]'::jsonb;
BEGIN
  PERFORM bps.fnd_assert_active_tenant(p_tenant_id);
  IF NOT bps.fnd_is_trusted() AND NOT (bps.fnd_is_tenant_staff(p_tenant_id)
         AND bps.fnd_has_access_any(ARRAY['orders.enter', 'orders.manage'], 'W')) THEN
    RAISE EXCEPTION 'You cannot move orders' USING ERRCODE = '42501';
  END IF;
  IF p_production_date IS NULL OR v_code IS NULL THEN
    RAISE EXCEPTION 'Pick the production date and time to move to';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM om_production_codes WHERE tenant_id = p_tenant_id AND production_code = v_code AND is_active) THEN
    RAISE EXCEPTION 'Production time % does not exist', v_code;
  END IF;
  IF COALESCE(cardinality(p_order_ids), 0) = 0 THEN
    RAISE EXCEPTION 'Tick at least one order to move';
  END IF;

  v_delivery := bps.om_delivery_date_calc(p_tenant_id, p_production_date, v_code);
  FOR v_o IN SELECT * FROM om_orders WHERE tenant_id = p_tenant_id AND order_id = ANY (p_order_ids) ORDER BY order_id FOR UPDATE LOOP
    v_reason := bps.om_order_move_reason(p_tenant_id, v_o.order_id, p_production_date, v_code);
    IF v_reason IS NOT NULL THEN
      v_skipped := v_skipped || jsonb_build_object('order_id', v_o.order_id, 'order_number', v_o.order_number,
                                                   'department_event', v_o.department_event, 'reason', v_reason);
      CONTINUE;
    END IF;
    v_run_id := COALESCE(v_run_id, bps.om_production_run_get_or_create(p_tenant_id, p_production_date, v_code));

    -- prices for the customer the order was priced for: its department when the Dept/Event names one, else the account
    SELECT COALESCE((SELECT d.customer_id FROM fnd_customers d
                      WHERE d.tenant_id = p_tenant_id AND d.customer_parent_id = v_o.customer_id
                        AND upper(btrim(d.customer_type)) = 'DEPARTMENT' AND upper(btrim(d.customer_name)) = v_o.department_event
                      LIMIT 1), v_o.customer_id) INTO v_cust;
    SELECT array_agg(DISTINCT item_id) INTO v_items FROM om_order_lines WHERE order_id = v_o.order_id;
    v_old := bps.fnd_item_prices_map(p_tenant_id, v_cust,
               bps.om_delivery_date_calc(p_tenant_id, v_o.production_date, v_o.production_code), COALESCE(v_items, '{}'));
    v_new := bps.fnd_item_prices_map(p_tenant_id, v_cust, v_delivery, COALESCE(v_items, '{}'));

    UPDATE om_order_lines l SET
           unit_price = CASE WHEN NOT l.is_sample AND v_new ? l.item_id::text AND v_old ? l.item_id::text
                              AND l.unit_price = (v_old ->> l.item_id::text)::numeric
                             THEN (v_new ->> l.item_id::text)::numeric ELSE l.unit_price END,
           is_unpriced = CASE WHEN l.is_sample THEN l.is_unpriced ELSE NOT v_new ? l.item_id::text END
     WHERE l.order_id = v_o.order_id;
    UPDATE om_order_lines l SET
           extended_amount = l.quantity * (l.unit_price - COALESCE(l.unit_discount, 0)),
           prep_fee = CASE WHEN l.is_sample THEN 0 WHEN l.prep_fee_typed THEN l.prep_fee
                           ELSE bps.om_line_prep_fee(p_tenant_id, l.item_id, l.prep_options, l.quantity,
                                                     bps.om_prep_prices(p_tenant_id, v_cust, v_delivery)) END
     WHERE l.order_id = v_o.order_id;

    UPDATE om_orders o SET
           production_date   = p_production_date,
           production_code   = v_code,
           production_run_id = v_run_id,
           quantity          = x.qty,
           amount            = x.amt,
           discount_amount   = x.disc,
           prep_fee_amount   = x.prep
      FROM (SELECT COALESCE(sum(quantity), 0) AS qty, COALESCE(sum(extended_amount), 0) AS amt,
                   COALESCE(sum(quantity * COALESCE(unit_discount, 0)), 0) AS disc, COALESCE(sum(prep_fee), 0) AS prep
              FROM om_order_lines WHERE order_id = v_o.order_id) x
     WHERE o.order_id = v_o.order_id;

    UPDATE om_standing_order_postings SET order_id = NULL WHERE tenant_id = p_tenant_id AND order_id = v_o.order_id;

    v_moved := v_moved || jsonb_build_object('order_id', v_o.order_id, 'order_number', v_o.order_number,
                                             'department_event', v_o.department_event);
  END LOOP;

  RETURN jsonb_build_object('moved', v_moved, 'skipped', v_skipped, 'delivery_date', v_delivery);
END $$;

REVOKE EXECUTE ON FUNCTION bps.om_order_move_reason(bigint, bigint, date, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION bps.om_orders_move_list(bigint, bigint, date, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION bps.om_orders_move(bigint, bigint[], date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_order_move_reason(bigint, bigint, date, text) TO authenticated, service_role, bps_dev;
GRANT EXECUTE ON FUNCTION bps.om_orders_move_list(bigint, bigint, date, text) TO authenticated, service_role, bps_dev;
GRANT EXECUTE ON FUNCTION bps.om_orders_move(bigint, bigint[], date, text) TO authenticated, service_role, bps_dev;
