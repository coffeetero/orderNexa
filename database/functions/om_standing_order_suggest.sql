-- ============================================================
-- om_standing_order_suggest (owner decisions 2026-11-29)
-- A suggested standing order for one customer, weekday and production time, from that customer's orders for the same
-- weekday and time over the 12 weeks before p_as_of (weeks with no order don't count).
--   - The orders read are the ones standing order posting fills: a DEPARTMENT's orders are under its parent with the
--     department's name as Department/Event; any other customer's own orders have a blank Department/Event, ORDER or its
--     own name (other events, e.g. SAMPLES, are left out). Approved orders only; lines with a quantity.
--   - Per item, the prep options used on most orders (on a tie, the most recent), then the quantity ordered most often
--     with those prep options (the mode, never an average; on a tie, the most recent).
--   - An item on at least half of the orders is suggested with that quantity; an item ordered less often is suggested
--     at 0, as a call reminder (to push sales).
--   - Active items only.
-- Staff, or a customer user whose scope includes the customer (fnd_customer_in_scope), so it can be offered on the
-- customer side later. Returns { orders, from, to, lines: [{ item_id, item_number, item_name, quantity, prep_options,
--   orders_with_item, regular }] } ordered by item number.
-- ============================================================
CREATE OR REPLACE FUNCTION bps.om_standing_order_suggest(
    p_tenant_id       bigint,
    p_customer_id     bigint,
    p_production_dow  text,
    p_production_code text,
    p_as_of           date DEFAULT CURRENT_DATE
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_cust   fnd_customers%ROWTYPE;
    v_dow    int := array_position(ARRAY['SUN','MON','TUE','WED','THU','FRI','SAT'], UPPER(TRIM(p_production_dow))) - 1;
    v_code   text := UPPER(TRIM(p_production_code));
    v_from   date := p_as_of - 84;
    v_owner  bigint;
    v_event  text;
    v_dept   boolean;
    v_orders int;
    v_lines  jsonb;
BEGIN
    PERFORM bps.fnd_assert_active_tenant(p_tenant_id);
    IF v_dow IS NULL OR NULLIF(v_code, '') IS NULL THEN
        RAISE EXCEPTION 'A production day and time are required';
    END IF;
    IF NOT bps.fnd_is_tenant_staff(p_tenant_id) AND NOT bps.fnd_customer_in_scope(p_customer_id) THEN
        RAISE EXCEPTION 'Not authorised for this customer';
    END IF;
    SELECT * INTO v_cust FROM fnd_customers WHERE tenant_id = p_tenant_id AND customer_id = p_customer_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Customer not found'; END IF;

    v_dept  := UPPER(TRIM(v_cust.customer_type)) IN ('DEPARTMENT', 'LOCATION') AND v_cust.customer_parent_id IS NOT NULL;
    v_owner := CASE WHEN v_dept THEN v_cust.customer_parent_id ELSE v_cust.customer_id END;
    v_event := UPPER(TRIM(v_cust.customer_name));

    WITH ord AS (
        SELECT o.order_id, o.production_date
          FROM om_orders o
         WHERE o.tenant_id = p_tenant_id AND o.customer_id = v_owner
           AND o.production_date >= v_from AND o.production_date < p_as_of
           AND EXTRACT(DOW FROM o.production_date) = v_dow AND o.production_code = v_code
           AND COALESCE(o.import_status, 'APPROVED') = 'APPROVED'
           AND CASE WHEN v_dept THEN UPPER(TRIM(COALESCE(o.department_event, ''))) LIKE v_event || '%'
                    ELSE UPPER(TRIM(COALESCE(o.department_event, ''))) IN ('', 'ORDER', v_event) END
           AND EXISTS (SELECT 1 FROM om_order_lines l WHERE l.order_id = o.order_id AND l.quantity <> 0)
    ),
    ln AS (   -- one row per order, item and prep options (lines of the same kind added up)
        SELECT ord.order_id, ord.production_date, l.item_id, bps.om_prep_key(l.prep_options) AS pk,
               (array_agg(l.prep_options ORDER BY l.order_line_id))[1] AS prep, SUM(l.quantity) AS qty
          FROM ord JOIN om_order_lines l ON l.order_id = ord.order_id AND l.quantity <> 0
          JOIN fnd_items i ON i.item_id = l.item_id AND i.tenant_id = p_tenant_id AND i.is_active
         GROUP BY ord.order_id, ord.production_date, l.item_id, pk
    ),
    item_orders AS (
        SELECT item_id, COUNT(DISTINCT order_id) AS n FROM ln GROUP BY item_id
    ),
    best_prep AS (   -- prep options used on most orders, then the most recent
        SELECT DISTINCT ON (item_id) item_id, pk, prep
          FROM (SELECT item_id, pk, (array_agg(prep ORDER BY production_date DESC))[1] AS prep,
                       COUNT(*) AS n, MAX(production_date) AS last_date
                  FROM ln GROUP BY item_id, pk) x
         ORDER BY item_id, n DESC, last_date DESC
    ),
    best_qty AS (    -- quantity ordered most often with those prep options, then the most recent
        SELECT DISTINCT ON (ln.item_id) ln.item_id, ln.qty
          FROM (SELECT ln.item_id, ln.qty, COUNT(*) AS n, MAX(ln.production_date) AS last_date
                  FROM ln JOIN best_prep bp ON bp.item_id = ln.item_id AND bp.pk = ln.pk
                 GROUP BY ln.item_id, ln.qty) ln
         ORDER BY ln.item_id, ln.n DESC, ln.last_date DESC
    )
    SELECT (SELECT COUNT(*) FROM ord),
           COALESCE(jsonb_agg(jsonb_build_object(
               'item_id', i.item_id, 'item_number', i.item_number, 'item_name', i.item_name,
               'quantity', CASE WHEN io.n * 2 >= (SELECT COUNT(*) FROM ord) THEN bq.qty ELSE 0 END,
               'prep_options', bps.om_prep_options_current(bp.prep),   -- current prep item numbers and names
               'orders_with_item', io.n,
               'regular', io.n * 2 >= (SELECT COUNT(*) FROM ord))
             ORDER BY i.item_number), '[]'::jsonb)
      INTO v_orders, v_lines
      FROM item_orders io
      JOIN fnd_items i ON i.item_id = io.item_id
      JOIN best_prep bp ON bp.item_id = io.item_id
      JOIN best_qty bq ON bq.item_id = io.item_id;

    RETURN jsonb_build_object('orders', COALESCE(v_orders, 0), 'from', v_from, 'to', p_as_of - 1, 'lines', v_lines);
END;
$function$;

REVOKE EXECUTE ON FUNCTION bps.om_standing_order_suggest(bigint, bigint, text, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_standing_order_suggest(bigint, bigint, text, text, date) TO authenticated, service_role, bps_dev;
