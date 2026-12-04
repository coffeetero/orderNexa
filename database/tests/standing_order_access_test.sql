-- ============================================================
-- SQL tests for who may read, save, list and post standing orders (om_standing_orders_get / _save / _post,
-- om_post_standing_orders_list), the Call Up List flags and posting log, and saving customers (fnd_customers_save):
-- role area, data scope and customer users.
-- One transaction, ROLLED BACK; local DB only:
--   docker exec -i supabase_db_bps-local psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q -At < database/tests/standing_order_access_test.sql
-- Assumes the Alpine Bakery seed (tenant 200000000002). 2031-05-12 is a Monday.
-- ============================================================
BEGIN;
SET search_path = bps, public;
CREATE TEMP TABLE _t (name text, ok boolean);
CREATE TEMP TABLE _id (k text PRIMARY KEY, v bigint);
GRANT ALL ON _t, _id TO PUBLIC;

-- ── Setup (trusted): two customers with a Monday standing order, and one user per role ──
DO $$
DECLARE t bigint := 200000000002; a bigint; b bigint; i1 bigint; g bigint; allg bigint; u bigint; r bigint; x record;
BEGIN
  SELECT item_id INTO i1 FROM fnd_items WHERE tenant_id = t AND is_active ORDER BY item_id LIMIT 1;
  INSERT INTO fnd_customers (tenant_id, customer_name, customer_type, is_standing_order) VALUES (t, 'ZZ ACCESS A', 'ACCOUNT', TRUE) RETURNING customer_id INTO a;
  INSERT INTO fnd_customers (tenant_id, customer_name, customer_type, is_standing_order) VALUES (t, 'ZZ ACCESS B', 'ACCOUNT', TRUE) RETURNING customer_id INTO b;
  INSERT INTO om_standing_orders (tenant_id, customer_id, production_dow, production_code, item_id, quantity) VALUES
    (t, a, 'MON', 'MORNING', i1, 4), (t, b, 'MON', 'MORNING', i1, 6);
  INSERT INTO _id VALUES ('a', a), ('b', b), ('i1', i1);
  SELECT group_id INTO allg FROM fnd_customer_groups WHERE tenant_id = t AND is_all_customers;
  INSERT INTO fnd_customer_groups (tenant_id, group_name) VALUES (t, 'zz access G') RETURNING group_id INTO g;
  INSERT INTO fnd_customer_group_members (tenant_id, group_id, customer_id) VALUES (t, g, a);

  FOR x IN SELECT * FROM (VALUES
      ('other',  'financials.ar',          true,  allg),   -- no standing order area
      ('post',   'orders.standing-post',   true,  allg),
      ('ar',     'production.post-to-ar',  true,  allg),
      ('mgmt',   'orders.standing-mgmt',   true,  allg),   -- write, but no delete right
      ('view',   'orders.standing-mgmt',   false, allg),   -- read only
      ('scoped', 'orders.standing-mgmt',   true,  g),      -- customer A only
      ('callup', 'orders.callup',          true,  allg),
      ('cust',   'customers.profiles',     true,  allg),
      ('custg',  'customers.profiles',     true,  g)       -- customer A only
    ) v(k, area, w, grp) LOOP
    INSERT INTO fnd_roles (tenant_id, role_name, role_audience) VALUES (t, 'zz access ' || x.k, 'TENANT') RETURNING role_id INTO r;
    INSERT INTO fnd_role_area_access (tenant_id, role_id, area_key, can_read, can_write) VALUES (t, r, x.area, true, x.w);
    INSERT INTO fnd_users (tenant_id, auth_user_id, user_name, user_type) VALUES (t, gen_random_uuid(), 'zz access ' || x.k, 'TENANCY_USER') RETURNING user_id INTO u;
    INSERT INTO fnd_user_tenants (tenant_id, user_id) VALUES (t, u);
    INSERT INTO fnd_user_roles (tenant_id, user_id, role_id) VALUES (t, u, r);
    INSERT INTO fnd_user_customer_groups (tenant_id, user_id, group_id) VALUES (t, u, x.grp);
    IF x.k = 'scoped' THEN INSERT INTO fnd_customer_group_members (tenant_id, group_id, customer_id) VALUES (t, g, a) ON CONFLICT DO NOTHING; END IF;
    INSERT INTO _id VALUES (x.k, u);
  END LOOP;
END $$;

-- Acts as one of the users above (or a seeded one).
CREATE FUNCTION pg_temp.act_as(p_user bigint, p_tenant bigint DEFAULT 200000000002) RETURNS void LANGUAGE sql SECURITY DEFINER AS $f$
  SELECT set_config('request.jwt.claims', format('{"role":"authenticated","sub":"%s","app_metadata":{"tenant_id":%s,"allowed_tenant_ids":[%s],"app_user_id":%s}}',
    (SELECT auth_user_id FROM bps.fnd_users WHERE user_id = p_user), p_tenant, p_tenant, p_user), true);
$f$;
-- Lines on a customer's Monday standing order as this caller sees them (-1 = refused).
CREATE FUNCTION pg_temp.seen(p_customer bigint) RETURNS int LANGUAGE plpgsql AS $f$
BEGIN
  RETURN jsonb_array_length(bps.om_standing_orders_get(200000000002, p_customer, 'MON', 'MORNING'));
EXCEPTION WHEN insufficient_privilege THEN RETURN -1;
END $f$;
-- Saves p_qty on the Monday standing order; true when it was accepted.
CREATE FUNCTION pg_temp.save(p_customer bigint, p_qty numeric) RETURNS boolean LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM bps.om_standing_orders_save(200000000002, p_customer, ARRAY['MON'], 'MORNING',
    CASE WHEN p_qty IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(jsonb_build_object('item_id', (SELECT v FROM _id WHERE k = 'i1'), 'quantity', p_qty)) END);
  RETURN true;
EXCEPTION WHEN insufficient_privilege THEN RETURN false;
END $f$;
-- Saves p_qty (NULL = no lines, the Delete button) on the PM standing order for the given days; true when accepted.
CREATE FUNCTION pg_temp.save_days(p_customer bigint, p_days text[], p_qty numeric) RETURNS boolean LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM bps.om_standing_orders_save(200000000002, p_customer, p_days, 'LUNCH',
    CASE WHEN p_qty IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(jsonb_build_object('item_id', (SELECT v FROM _id WHERE k = 'i1'), 'quantity', p_qty)) END);
  RETURN true;
EXCEPTION WHEN insufficient_privilege THEN RETURN false;
END $f$;
-- The days and times that still have lines, whoever asks.
CREATE FUNCTION pg_temp.days_with_lines(p_customer bigint) RETURNS text LANGUAGE sql SECURITY DEFINER AS $f$
  SELECT string_agg(DISTINCT production_dow || ' ' || production_code, ',' ORDER BY production_dow || ' ' || production_code)
    FROM bps.om_standing_orders WHERE customer_id = p_customer;
$f$;
-- Which of the two test customers the posting list shows ('refused' when not allowed).
CREATE FUNCTION pg_temp.listed() RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  RETURN (SELECT COALESCE(string_agg(k.k, '' ORDER BY k.k), '')
            FROM jsonb_array_elements(bps.om_post_standing_orders_list(200000000002, '2031-05-12', '2031-05-12', ARRAY['MORNING'])) x
            JOIN _id k ON k.k IN ('a', 'b') AND k.v = (x->>'customer_id')::bigint);
EXCEPTION WHEN insufficient_privilege THEN RETURN 'refused';
END $f$;
-- The true quantities on a customer's Monday standing order, whoever asks.
CREATE FUNCTION pg_temp.stored(p_customer bigint) RETURNS text LANGUAGE sql SECURITY DEFINER AS $f$
  SELECT COALESCE(string_agg(trim_scale(quantity)::text, ',' ORDER BY quantity), '') FROM bps.om_standing_orders WHERE customer_id = p_customer AND production_dow = 'MON';
$f$;

-- Changes a customer's name through fnd_customers_save; true when it was accepted.
CREATE FUNCTION pg_temp.rename(p_customer bigint, p_name text) RETURNS boolean LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM bps.fnd_customers_save(200000000002, p_customer, 'update', jsonb_build_object('customer_name', p_name));
  RETURN true;
EXCEPTION WHEN insufficient_privilege THEN RETURN false;
          WHEN raise_exception THEN RETURN false;   -- not found: the row is outside the caller's policies
END $f$;
-- Posts Monday 2031-05-12 MORNING for one customer; returns its status ('refused' when not allowed).
CREATE FUNCTION pg_temp.post(p_customer bigint) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  RETURN (SELECT COALESCE(string_agg(r->>'status', ','), 'none')
            FROM jsonb_array_elements(bps.om_standing_orders_post(200000000002, '2031-05-12', '2031-05-12', ARRAY['MORNING'], ARRAY[p_customer])->'results') r);
EXCEPTION WHEN insufficient_privilege THEN RETURN 'refused';
END $f$;
-- Puts the customer's posted order on a numbered invoice, and adds a second standing order line (trusted).
CREATE FUNCTION pg_temp.invoice_and_add_line(p_customer bigint) RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $f$
DECLARE v_order bigint; v_tx bigint;
BEGIN
  PERFORM set_config('request.jwt.claims', '', true);
  SELECT order_id INTO v_order FROM bps.om_standing_order_postings WHERE customer_id = p_customer AND production_date = '2031-05-12';
  INSERT INTO bps.ar_transactions (tenant_id, customer_id, transaction_date, amount, transaction_type, status, document_number)
  VALUES (200000000002, p_customer, '2031-05-12', 0, 'INV', 'OPEN', 'ZZ-ACCESS') RETURNING ar_transaction_id INTO v_tx;
  INSERT INTO bps.ar_transaction_lines (tenant_id, ar_transaction_id, line_number, amount, order_id) VALUES (200000000002, v_tx, 1, 0, v_order);
  INSERT INTO bps.om_standing_orders (tenant_id, customer_id, production_dow, production_code, item_id, quantity)
  SELECT 200000000002, p_customer, 'MON', 'MORNING', item_id, 1 FROM bps.fnd_items
   WHERE tenant_id = 200000000002 AND is_active AND item_id <> (SELECT v FROM _id WHERE k = 'i1') ORDER BY item_id LIMIT 1;
END $f$;
-- Lines on the customer's posted order, whoever asks.
CREATE FUNCTION pg_temp.order_lines(p_customer bigint) RETURNS int LANGUAGE sql SECURITY DEFINER AS $f$
  SELECT count(*)::int FROM bps.om_order_lines l JOIN bps.om_standing_order_postings p ON p.order_id = l.order_id
   WHERE p.customer_id = p_customer AND p.production_date = '2031-05-12';
$f$;
-- Flags a customer for the Call Up List directly in the table; true when allowed.
CREATE FUNCTION pg_temp.flag_call(p_customer bigint) RETURNS boolean LANGUAGE plpgsql AS $f$
BEGIN
  INSERT INTO bps.om_standing_order_calls (tenant_id, customer_id, production_dow, production_code, is_call)
  VALUES (200000000002, p_customer, 'MON', 'MORNING', true)
  ON CONFLICT (tenant_id, customer_id, production_dow, production_code) DO UPDATE SET is_call = true;
  RETURN true;
EXCEPTION WHEN insufficient_privilege THEN RETURN false;
END $f$;
CREATE FUNCTION pg_temp.calls_seen() RETURNS int LANGUAGE sql AS $f$
  SELECT count(*)::int FROM bps.om_standing_order_calls WHERE customer_id IN (SELECT v FROM _id WHERE k IN ('a','b'));
$f$;
CREATE FUNCTION pg_temp.postings_seen() RETURNS int LANGUAGE sql AS $f$
  SELECT count(*)::int FROM bps.om_standing_order_postings WHERE customer_id IN (SELECT v FROM _id WHERE k IN ('a','b'));
$f$;

SET LOCAL ROLE authenticated;
DO $$
DECLARE a bigint := (SELECT v FROM _id WHERE k='a'); b bigint := (SELECT v FROM _id WHERE k='b');
BEGIN
  PERFORM pg_temp.act_as((SELECT v FROM _id WHERE k='other'));
  INSERT INTO _t VALUES ('no standing order area: reads nothing', pg_temp.seen(a) <= 0);
  INSERT INTO _t VALUES ('...cannot save', NOT pg_temp.save(a, 99));
  INSERT INTO _t VALUES ('...cannot clear it with an empty save', NOT pg_temp.save(a, NULL));
  INSERT INTO _t VALUES ('...the lines are unchanged', pg_temp.stored(a) = '4');
  INSERT INTO _t VALUES ('...cannot list for posting', pg_temp.listed() = 'refused');

  PERFORM pg_temp.act_as((SELECT v FROM _id WHERE k='post'));
  INSERT INTO _t VALUES ('posting role: reads', pg_temp.seen(a) = 1);
  INSERT INTO _t VALUES ('...cannot save', NOT pg_temp.save(a, 99));
  INSERT INTO _t VALUES ('...lists both customers', pg_temp.listed() = 'ab');

  PERFORM pg_temp.act_as((SELECT v FROM _id WHERE k='ar'));
  INSERT INTO _t VALUES ('post-to-AR role: lists both (its unposted check needs this)', pg_temp.listed() = 'ab');

  PERFORM pg_temp.act_as((SELECT v FROM _id WHERE k='view'));
  INSERT INTO _t VALUES ('manage read only: reads', pg_temp.seen(a) = 1);
  INSERT INTO _t VALUES ('...cannot save', NOT pg_temp.save(a, 99) AND pg_temp.stored(a) = '4');

  PERFORM pg_temp.act_as((SELECT v FROM _id WHERE k='mgmt'));
  INSERT INTO _t VALUES ('manage write: saves', pg_temp.save(a, 8));
  INSERT INTO _t VALUES ('...replacing the line, not adding a second one (no delete right needed)', pg_temp.stored(a) = '8');
  INSERT INTO _t VALUES ('...cannot list for posting', pg_temp.listed() = 'refused');

  -- Delete (an empty save) for Mon and Tue leaves the other days alone
  INSERT INTO _t VALUES ('manage write: deleting Mon and Tue PM', pg_temp.save_days(a, ARRAY['MON','TUE','WED'], 5) AND pg_temp.save_days(a, ARRAY['MON','TUE'], NULL));
  INSERT INTO _t VALUES ('...leaves Wednesday PM and Monday AM', pg_temp.days_with_lines(a) = 'MON MORNING,WED LUNCH');

  PERFORM pg_temp.act_as((SELECT v FROM _id WHERE k='scoped'));
  INSERT INTO _t VALUES ('group user: reads and saves their customer', pg_temp.seen(a) = 1 AND pg_temp.save(a, 4));
  INSERT INTO _t VALUES ('...reads nothing of another customer', pg_temp.seen(b) <= 0);
  INSERT INTO _t VALUES ('...cannot save or clear another customer', NOT pg_temp.save(b, 99) AND NOT pg_temp.save(b, NULL) AND pg_temp.stored(b) = '6');

  PERFORM pg_temp.act_as(200000174046);   -- the seeded customer-side user (account 91)
  INSERT INTO _t VALUES ('customer user: reads nothing of another customer', pg_temp.seen(a) <= 0);
  INSERT INTO _t VALUES ('...cannot save another customer', NOT pg_temp.save(a, 99) AND NOT pg_temp.save(a, NULL) AND pg_temp.stored(a) = '4');
  INSERT INTO _t VALUES ('...cannot list for posting', pg_temp.listed() = 'refused');

  -- Posting standing orders
  PERFORM pg_temp.act_as((SELECT v FROM _id WHERE k='mgmt'));
  INSERT INTO _t VALUES ('manage role: cannot post', pg_temp.post(a) = 'refused');
  PERFORM pg_temp.act_as((SELECT v FROM _id WHERE k='post'));
  INSERT INTO _t VALUES ('posting role: posts a new order', pg_temp.post(a) = 'POSTED');
  INSERT INTO _t VALUES ('...and sees its posting log', pg_temp.postings_seen() = 1);
  PERFORM pg_temp.invoice_and_add_line(a);
  PERFORM pg_temp.act_as((SELECT v FROM _id WHERE k='post'));
  INSERT INTO _t VALUES ('...leaves an invoiced order alone though it cannot read invoices', pg_temp.post(a) = 'POSTED_TO_AR' AND pg_temp.order_lines(a) = 1);
  PERFORM pg_temp.act_as((SELECT v FROM _id WHERE k='other'));
  INSERT INTO _t VALUES ('no order area: cannot post or see the posting log', pg_temp.post(b) = 'refused' AND pg_temp.postings_seen() = 0);

  -- Call Up List flags
  PERFORM pg_temp.act_as((SELECT v FROM _id WHERE k='callup'));
  INSERT INTO _t VALUES ('call up role: flags a customer and sees it', pg_temp.flag_call(a) AND pg_temp.calls_seen() = 1);
  PERFORM pg_temp.act_as((SELECT v FROM _id WHERE k='other'));
  INSERT INTO _t VALUES ('no call up area: cannot flag or see flags', NOT pg_temp.flag_call(b) AND pg_temp.calls_seen() = 0);
  PERFORM pg_temp.act_as((SELECT v FROM _id WHERE k='scoped'));
  INSERT INTO _t VALUES ('group user: cannot flag another customer', NOT pg_temp.flag_call(b));

  -- Saving customers
  PERFORM pg_temp.act_as((SELECT v FROM _id WHERE k='mgmt'));
  INSERT INTO _t VALUES ('no customer profiles area: cannot change a customer', NOT pg_temp.rename(a, 'ZZ HACKED'));
  PERFORM pg_temp.act_as((SELECT v FROM _id WHERE k='cust'));
  INSERT INTO _t VALUES ('customer profiles write: changes a customer', pg_temp.rename(a, 'ZZ ACCESS A2'));
  PERFORM pg_temp.act_as((SELECT v FROM _id WHERE k='custg'));
  INSERT INTO _t VALUES ('...group user: changes their customer, not another', pg_temp.rename(a, 'ZZ ACCESS A3') AND NOT pg_temp.rename(b, 'ZZ HACKED'));
  PERFORM pg_temp.act_as(200000174046);
  INSERT INTO _t VALUES ('customer user: cannot change another customer', NOT pg_temp.rename(b, 'ZZ HACKED'));
END $$;
RESET ROLE;
INSERT INTO _t SELECT 'no customer was renamed to ZZ HACKED', NOT EXISTS (SELECT 1 FROM fnd_customers WHERE customer_name = 'ZZ HACKED');

INSERT INTO _t SELECT 'anon cannot call get, save, list, post, invoiced check or customer save', NOT bool_or(has_function_privilege('anon', oid, 'EXECUTE'))
  FROM pg_proc WHERE pronamespace = 'bps'::regnamespace AND proname IN ('om_standing_orders_get','om_standing_orders_save','om_post_standing_orders_list','om_standing_orders_post','om_order_is_invoiced','fnd_customers_save');

SELECT CASE WHEN COALESCE(ok, false) THEN 'PASS ' ELSE 'FAIL ' END || name AS result FROM _t;
DO $$
DECLARE bad int; total int;
BEGIN
  SELECT count(*) FILTER (WHERE NOT COALESCE(ok, false)), count(*) INTO bad, total FROM _t;
  IF bad > 0 THEN RAISE EXCEPTION '% of % standing-order access tests failed', bad, total; END IF;
  RAISE NOTICE 'all % standing-order access tests passed', total;
END $$;
ROLLBACK;
