-- ============================================================
-- om_accounts_with_orders_get
-- "Orders For <date>" (sidebar of Customer Management and Enter Orders, owner request 2026-12-04): the accounts with orders
-- for production on p_date (Enter Orders: its Production Date), or the company's own "today" (its time zone) when p_date is
-- null, all production times. An order counts toward its customer's
-- account: the customer itself when it is the account, else its top_customer_id (sites and departments roll up).
-- Returns { date, accounts: [{ customer_id, customer_number, customer_name, order_count, amount, orders }] }, sorted by
-- customer number. orders (Enter Orders expands an account, owner request 2026-12-05): [{ order_id, order_number, label,
-- amount }] by order number; label is the department / event, after the site's name when the order is not the account's own. Staff only. SECURITY INVOKER: row security limits it to what the caller may see.
-- ============================================================
DROP FUNCTION IF EXISTS bps.om_accounts_with_orders_get(bigint);
CREATE OR REPLACE FUNCTION bps.om_accounts_with_orders_get(p_tenant_id bigint, p_date date DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_date date := CASE WHEN p_date IS NULL THEN (now() AT TIME ZONE bps.fnd_tenant_time_zone(p_tenant_id))::date ELSE p_date END;
BEGIN
    IF NOT bps.fnd_is_tenant_staff(p_tenant_id) THEN
        RAISE EXCEPTION 'Only tenant staff can see accounts with orders';
    END IF;

    RETURN jsonb_build_object('date', v_date, 'accounts', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
                   'customer_id', a.customer_id,
                   'customer_number', a.customer_number,
                   'customer_name', a.customer_name,
                   'order_count', t.order_count,
                   'amount', t.amount,
                   'orders', t.orders)
               ORDER BY a.customer_number, a.customer_id)
          FROM (SELECT x.account_id, count(*) AS order_count, sum(x.amount) AS amount,
                       jsonb_agg(jsonb_build_object(
                           'order_id', x.order_id,
                           'order_number', x.order_number,
                           'label', CASE WHEN x.customer_id = x.account_id THEN x.department_event
                                         WHEN x.department_event = x.customer_name THEN x.customer_name
                                         ELSE x.customer_name || ' · ' || x.department_event END,
                           'amount', x.amount)
                         ORDER BY x.order_number, x.order_id) AS orders
                  FROM (SELECT CASE WHEN c.top_customer_id IS NULL THEN c.customer_id ELSE c.top_customer_id END AS account_id,
                               o.order_id, o.order_number, o.customer_id, c.customer_name, o.department_event, o.amount
                          FROM om_orders o
                          JOIN fnd_customers c ON c.customer_id = o.customer_id AND c.tenant_id = o.tenant_id
                         WHERE o.tenant_id = p_tenant_id AND o.production_date = v_date) x
                 GROUP BY x.account_id) t
          JOIN fnd_customers a ON a.customer_id = t.account_id AND a.tenant_id = p_tenant_id
    ), '[]'::jsonb));
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.om_accounts_with_orders_get(bigint, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_accounts_with_orders_get(bigint, date) TO authenticated, service_role, bps_dev;
