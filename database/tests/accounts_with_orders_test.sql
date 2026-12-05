-- ============================================================
-- SQL tests for Orders For <date> (om_accounts_with_orders_get): the day's orders (today when no date), all times, rolled up to the account
-- (its sites and departments count toward it), another day left out, staff only.
-- One transaction, ROLLED BACK; local DB only:
--   docker exec -i supabase_db_bps-local psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < database/tests/accounts_with_orders_test.sql
-- Assumes the Alpine Bakery seed (tenant 200000000002, staff user 200000174045).
-- ============================================================
BEGIN;
SET search_path = bps, public;
CREATE TEMP TABLE _t (name text, ok boolean);
CREATE TEMP TABLE _id (k text PRIMARY KEY, v bigint);
GRANT ALL ON _t TO PUBLIC;
GRANT ALL ON _id TO PUBLIC;

DO $$
DECLARE a bigint; s bigint; d bigint; v_today date := (now() AT TIME ZONE fnd_tenant_time_zone(200000000002))::date;
BEGIN
  INSERT INTO fnd_customers (tenant_id, customer_name, customer_type, customer_number) VALUES (200000000002, 'ZZ AWO ACCOUNT', 'ACCOUNT', 'ZZ8000') RETURNING customer_id INTO a;
  INSERT INTO fnd_customers (tenant_id, customer_name, customer_type, customer_parent_id, top_customer_id) VALUES (200000000002, 'ZZ AWO SITE', 'SITE', a, a) RETURNING customer_id INTO s;
  INSERT INTO fnd_customers (tenant_id, customer_name, customer_type, customer_parent_id, top_customer_id) VALUES (200000000002, 'ZZ AWO DEPT', 'DEPARTMENT', a, a) RETURNING customer_id INTO d;
  INSERT INTO om_orders (tenant_id, customer_id, customer_name, order_number, department_event, quantity, amount, discount_amount, production_date, production_code) VALUES
    (200000000002, a, 'ZZ AWO ACCOUNT', 'ZZA-1', 'ORDER', 1, 10, 0, v_today, 'MORNING'),
    (200000000002, a, 'ZZ AWO ACCOUNT', 'ZZA-2', 'ZZ AWO DEPT', 1, 5.5, 0, v_today, 'LUNCH'),
    (200000000002, s, 'ZZ AWO SITE', 'ZZA-3', 'ORDER', 1, 4.5, 0, v_today, 'MORNING'),
    (200000000002, a, 'ZZ AWO ACCOUNT', 'ZZA-4', 'ORDER', 1, 99, 0, v_today + 1, 'MORNING');
  INSERT INTO _id VALUES ('a', a), ('s', s), ('d', d);
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('role','authenticated','app_metadata',
  json_build_object('tenant_id', 200000000002, 'allowed_tenant_ids', json_build_array(200000000002), 'app_user_id', 200000174045))::text, true);

DO $$
DECLARE r jsonb; row jsonb; a bigint := (SELECT v FROM _id WHERE k = 'a'); s bigint := (SELECT v FROM _id WHERE k = 's');
BEGIN
  r := om_accounts_with_orders_get(200000000002);
  SELECT e INTO row FROM jsonb_array_elements(r->'accounts') e WHERE (e->>'customer_id')::bigint = a;
  INSERT INTO _t VALUES ('no date: the company''s today', r->>'date' = (now() AT TIME ZONE fnd_tenant_time_zone(200000000002))::date::text);
  INSERT INTO _t VALUES ('the account is listed with its number and name', row->>'customer_number' = 'ZZ8000' AND row->>'customer_name' = 'ZZ AWO ACCOUNT');
  INSERT INTO _t VALUES ('all times and the site roll up; tomorrow left out', (row->>'order_count')::int = 3 AND (row->>'amount')::numeric = 20);
  INSERT INTO _t VALUES ('the account lists its 3 orders by number', jsonb_array_length(row->'orders') = 3
    AND row->'orders'->0->>'order_number' = 'ZZA-1' AND row->'orders'->2->>'order_number' = 'ZZA-3' AND (row->'orders'->0->>'order_id') IS NOT NULL);
  INSERT INTO _t VALUES ('order label: own department / event; a site''s name before its event',
    row->'orders'->0->>'label' = 'ORDER' AND row->'orders'->1->>'label' = 'ZZ AWO DEPT' AND row->'orders'->2->>'label' = 'ZZ AWO SITE · ORDER'
    AND (row->'orders'->1->>'amount')::numeric = 5.5);
  INSERT INTO _t VALUES ('the site has no row of its own', NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'accounts') e WHERE (e->>'customer_id')::bigint = s));
  r := om_accounts_with_orders_get(200000000002, (now() AT TIME ZONE fnd_tenant_time_zone(200000000002))::date + 1);
  SELECT e INTO row FROM jsonb_array_elements(r->'accounts') e WHERE (e->>'customer_id')::bigint = a;
  INSERT INTO _t VALUES ('a given date: that day''s orders only', (row->>'order_count')::int = 1 AND (row->>'amount')::numeric = 99);
END $$;

SELECT set_config('request.jwt.claims', json_build_object('role','authenticated','app_metadata',
  json_build_object('tenant_id', 200000000002, 'allowed_tenant_ids', json_build_array(200000000002),
                    'restricted_tenant_ids', json_build_array(200000000002)))::text, true);
DO $$
BEGIN
  PERFORM om_accounts_with_orders_get(200000000002);
  INSERT INTO _t VALUES ('customer users cannot see accounts with orders', FALSE);
EXCEPTION WHEN OTHERS THEN
  INSERT INTO _t VALUES ('customer users cannot see accounts with orders', SQLERRM LIKE 'Only tenant staff%');
END $$;

RESET ROLE;
SELECT CASE WHEN COALESCE(ok, false) THEN 'PASS ' ELSE 'FAIL ' END || name AS result FROM _t;
DO $$
DECLARE bad int; total int;
BEGIN
  SELECT count(*) FILTER (WHERE NOT COALESCE(ok, false)), count(*) INTO bad, total FROM _t;
  IF bad > 0 THEN RAISE EXCEPTION '% of % accounts-with-orders tests failed', bad, total; END IF;
  RAISE NOTICE 'all % accounts-with-orders tests passed', total;
END $$;
ROLLBACK;
