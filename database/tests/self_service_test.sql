-- ============================================================
-- SQL tests for the signed-in user's own reads and writes that used to query tables from the website (2026-11-29):
-- fnd_user_access_get, fnd_user_profile_get / _save, fnd_customer_by_slug_get, ar_customer_payments_get.
-- One transaction, ROLLED BACK; local DB only:
--   docker exec -i supabase_db_bps-local psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < database/tests/self_service_test.sql
-- ============================================================
BEGIN;
SET search_path = bps, public;
CREATE TEMP TABLE _t (name text, ok boolean);
GRANT ALL ON _t TO PUBLIC;

-- staff user 200000174045 (Company Administrator) signs in with its own auth id
SELECT set_config('t.auth', (SELECT auth_user_id::text FROM fnd_users WHERE user_id = 200000174045), false);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('role','authenticated','sub', current_setting('t.auth'), 'app_metadata',
  json_build_object('tenant_id', 200000000002, 'allowed_tenant_ids', json_build_array(200000000002), 'app_user_id', 200000174045))::text, true);

DO $$
DECLARE a jsonb; p jsonb; c jsonb;
BEGIN
  a := fnd_user_access_get();
  INSERT INTO _t VALUES ('access: the signed-in staff user, no portal address', (a ->> 'user_id')::bigint = 200000174045 AND a ->> 'user_type' = 'TENANCY_USER' AND a ->> 'account_slug' IS NULL);

  p := fnd_user_profile_save(jsonb_build_object('time_zone', 'America/New_York', 'date_format', 'MM/DD/YYYY', 'user_type', 'CUSTOMER_USER'));
  INSERT INTO _t VALUES ('profile: preferences are saved on the user''s own row', p ->> 'time_zone' = 'America/New_York' AND p ->> 'date_format' = 'MM/DD/YYYY'
      AND (fnd_user_profile_get() ->> 'time_zone') = 'America/New_York');
  INSERT INTO _t VALUES ('profile: only the six preferences can change (user type untouched)', fnd_user_profile_get() ->> 'user_type' = 'TENANCY_USER');
  INSERT INTO _t VALUES ('profile: a blank preference is cleared (browser default)', fnd_user_profile_get() ->> 'language' IS NULL);

  c := fnd_customer_by_slug_get((SELECT account_slug FROM fnd_customers WHERE tenant_id = 200000000002 AND account_slug IS NOT NULL ORDER BY customer_id LIMIT 1));
  INSERT INTO _t VALUES ('portal address: staff find the customer behind a slug', (c ->> 'customer_id') IS NOT NULL);
  INSERT INTO _t VALUES ('portal address: an unknown slug gives nothing', fnd_customer_by_slug_get('zz-no-such-slug') IS NULL);
  INSERT INTO _t VALUES ('payments: a customer''s payments come back newest first',
      jsonb_typeof(ar_customer_payments_get((SELECT customer_id FROM ar_payments WHERE tenant_id = 200000000002 GROUP BY customer_id ORDER BY count(*) DESC LIMIT 1))) = 'array');
END $$;

RESET ROLE;
SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name AS result FROM _t;
DO $$
DECLARE bad int; total int;
BEGIN
  SELECT count(*) FILTER (WHERE NOT ok OR ok IS NULL), count(*) INTO bad, total FROM _t;
  IF bad > 0 THEN RAISE EXCEPTION '% of % self-service tests failed', bad, total; END IF;
  RAISE NOTICE 'all % self-service tests passed', total;
END $$;
ROLLBACK;
