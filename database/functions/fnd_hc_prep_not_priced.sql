-- ============================================================
-- Health check prep_not_priced, "Prep options not in the pricing book" (owner decision 2026-12-01, migration/add_prep_fee_typed.sql).
-- A prep option is offered only when the customer's pricing books price it; lines saved before, or by staff, may still
-- carry one the books don't price (fee 0). One finding per:
--   upcoming order (production date today or later) with such an option on a line that is not a sample and has no
--   typed fee (books in effect on the order's delivery date);
--   customer + day + production time of the active standing order with such an option (books in effect today).
-- The account's books count (a department or site orders under its account's books, as in fnd_item_prices_map).
-- Also re-creates fnd_health_catalog with this check added.
-- ============================================================
CREATE OR REPLACE FUNCTION bps.fnd_hc_prep_priced(p_tenant_id bigint, p_customer_id bigint, p_date date, p_item_id bigint)
RETURNS boolean
LANGUAGE sql STABLE SET search_path = bps, public AS $$
  SELECT EXISTS (
    SELECT 1
      FROM bps.fnd_customers c
      JOIN bps.fnd_customer_pricebooks cp ON cp.tenant_id = p_tenant_id AND cp.customer_id = CASE WHEN c.top_customer_id IS NOT NULL THEN c.top_customer_id ELSE c.customer_id END
       AND cp.is_active AND cp.status = 'Approved' AND cp.effective_start_date <= p_date
       AND (cp.effective_end_date IS NULL OR cp.effective_end_date >= p_date)
      JOIN bps.fnd_pricebooks pb ON pb.pricebook_id = cp.pricebook_id AND pb.is_active
      JOIN bps.fnd_pricebook_items i ON i.pricebook_id = cp.pricebook_id AND i.tenant_id = p_tenant_id AND i.is_active
       AND i.item_price IS NOT NULL AND i.item_id = p_item_id
     WHERE c.tenant_id = p_tenant_id AND c.customer_id = p_customer_id)
$$;

CREATE OR REPLACE FUNCTION bps.fnd_hc_prep_not_priced(p_tenant_id bigint)
RETURNS TABLE (type text, findings text, remediation text, record_type text, record_id bigint, customer_id bigint, link_path text)
LANGUAGE sql STABLE SET search_path = bps, public AS $$
  WITH today AS (SELECT (now() AT TIME ZONE bps.fnd_tenant_time_zone(p_tenant_id))::date AS d),
  ord AS (
    SELECT o.order_id, o.order_number, o.customer_id, o.customer_name,
           string_agg(DISTINCT e->>'label', ', ') AS options, count(DISTINCT l.order_line_id) AS lines
      FROM bps.om_orders o
      JOIN bps.om_order_lines l ON l.order_id = o.order_id AND l.tenant_id = o.tenant_id AND NOT l.prep_fee_typed AND NOT l.is_sample
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(l.prep_options) = 'array' THEN l.prep_options ELSE '[]'::jsonb END) e
     WHERE o.tenant_id = p_tenant_id AND o.production_date >= (SELECT d FROM today)
       AND NOT bps.fnd_hc_prep_priced(p_tenant_id, o.customer_id,
                 bps.om_delivery_date_calc(p_tenant_id, o.production_date, o.production_code), NULLIF(e->>'item_id', '')::bigint)
     GROUP BY o.order_id, o.order_number, o.customer_id, o.customer_name
  ),
  so AS (
    SELECT s.customer_id, c.customer_name, s.production_dow, s.production_code,
           string_agg(DISTINCT e->>'label', ', ') AS options, min(s.standing_order_id) AS standing_order_id
      FROM bps.om_standing_orders s
      JOIN bps.fnd_customers c ON c.customer_id = s.customer_id
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.prep_options) = 'array' THEN s.prep_options ELSE '[]'::jsonb END) e
     WHERE s.tenant_id = p_tenant_id AND s.is_active AND (s.effective_to IS NULL OR s.effective_to >= (SELECT d FROM today))
       AND NOT bps.fnd_hc_prep_priced(p_tenant_id, s.customer_id, (SELECT d FROM today), NULLIF(e->>'item_id', '')::bigint)
     GROUP BY s.customer_id, c.customer_name, s.production_dow, s.production_code
  )
  SELECT 'Warning',
         'Order ' || ord.order_number || ' for ' || COALESCE(ord.customer_name, '') || ': ' || ord.options
           || CASE WHEN ord.lines = 1 THEN ' on 1 line' ELSE ' on ' || ord.lines || ' lines' END || ' is not in the pricing book (no fee).',
         'Add the prep option to one of the account''s pricing books, type the fee on the order, or remove the option.',
         'ORDER', ord.order_id, ord.customer_id, '/orders/' || ord.order_id || '/edit'
    FROM ord
  UNION ALL
  SELECT 'Warning',
         'Standing order for ' || so.customer_name || ' (' || initcap(so.production_dow) || ' ' || so.production_code || '): '
           || so.options || ' is not in the pricing book (no fee).',
         'Add the prep option to one of the account''s pricing books, or remove it from the standing order.',
         'STANDING_ORDER', so.standing_order_id, so.customer_id, '/orders/standing-mgmt'
    FROM so
$$;

REVOKE EXECUTE ON FUNCTION bps.fnd_hc_prep_priced(bigint, bigint, date, bigint), bps.fnd_hc_prep_not_priced(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.fnd_hc_prep_priced(bigint, bigint, date, bigint), bps.fnd_hc_prep_not_priced(bigint) TO authenticated, service_role, bps_dev;

CREATE OR REPLACE FUNCTION bps.fnd_health_catalog()
 RETURNS TABLE(check_code text, name text, category text, description text, runs_before_production boolean, sort_order integer)
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'bps', 'public'
AS $function$
  SELECT * FROM (VALUES
    ('users_without_role',          'Users without a role',                     'Setup', 'Active users who have no role and so can open nothing.', false, 10),
    ('accounts_without_pricebook',  'Accounts without a pricing book',          'Setup', 'Active accounts with no active, Approved pricing book assigned.', false, 20),
    ('accounts_without_contact',    'Accounts without a contact',               'Setup', 'Active accounts with no contact person.', false, 30),
    ('accounts_without_address',    'Accounts without an address',              'Setup', 'Active accounts with no address.', false, 40),
    ('compound_without_components', 'Compound items without components',        'Setup', 'Active compound items that have no components, so nothing is produced for them.', false, 50),
    ('compound_inactive_component', 'Compound items with inactive components',  'Setup', 'Active compound items that include an inactive item.', false, 60),
    ('pricebook_unused',            'Pricing books not used',                    'Setup', 'Active pricing books none of whose customers has ordered within the Stale years (Application Settings > Pricing). Also refreshes each book''s last-used date.', false, 70),
    ('orders_without_pricebook',    'Orders without a pricing book',             'Data',  'Upcoming orders whose account has no active, Approved pricing book in effect for the delivery date.', true, 110),
    ('orders_unpriced_lines',       'Orders with unpriced lines',                'Data',  'Upcoming orders with a line that no pricing book priced.', true, 120),
    ('payments_over_applied',       'Payments applied for more than received',   'Data',  'Payments whose applications to invoices add up to more than the payment amount.', false, 130),
    ('items_stale',                 'Items not ordered',                         'Data',  'Active items not ordered within the Stale years (Application Settings > Pricing). Also refreshes each item''s last-ordered date.', false, 140),
    ('ar_open_items_drift',         'Open balances out of step',                 'Data',  'Invoices and payments whose stored open balance (used by the dashboard, aging and statements for today) differs from a full recalculation.', false, 150),
    ('single_user_admin',           'Only one user administrator',              'Setup', 'The company has only one active person who can manage users, so nobody can check their access or clear security To-Dos about them.', false, 80),
    ('invoices_need_reprint',       'Invoices changed after printing',          'Data',  'Invoices posted to AR that got a debit or credit memo (order changes) after they were last printed.', true, 160),
    ('address_suggested',           'Addresses Google corrects',                'Data',  'Customer addresses with a Google suggestion waiting to be accepted or rejected.', false, 170),
    ('address_not_found',           'Addresses Google can''t confirm',          'Data',  'Customer addresses Google could not place exactly and nobody has marked Validated. Statements are mailed to the Billing address.', false, 180),
    ('address_no_bill',             'Accounts with no Billing address',         'Data',  'Active accounts with addresses but none ticked as the Billing address used on invoices and statements (departments and sites bill to their account).', false, 190),
    ('address_no_ship',             'Delivered customers with no Shipping address', 'Data', 'Active accounts and sites that are not pickup customers and have no address of their own ticked as the Shipping address (departments are delivered to their account''s or site''s address).', false, 200),
    ('prep_not_priced',             'Prep options not in the pricing book',     'Data',  'Upcoming orders and active standing orders with a prep option the customer''s pricing books don''t price (fee 0 unless staff typed one).', true, 210)
  ) v(check_code, name, category, description, runs_before_production, sort_order)
$function$;

DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT tenant_id FROM bps.fnd_tenants LOOP PERFORM bps.fnd_health_checks_ensure(r.tenant_id); END LOOP;
END $$;
