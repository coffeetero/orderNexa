-- ============================================================
-- SQL tests for Admin › Lookup Codes (fnd_lookup_codes.sql): lists, codes with usage, save rules, billing lists, access.
-- One transaction, ROLLED BACK; local DB only. Assumes the local lookup codes hold the old BPS codes table (loaded 2026-11-29):
--   docker exec -i supabase_db_bps-local psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q < database/tests/lookup_codes_test.sql
-- ============================================================
BEGIN;
SET search_path = bps, public;
CREATE TEMP TABLE _t (name text, ok boolean);
CREATE TEMP TABLE _id (k text PRIMARY KEY, v bigint);
GRANT ALL ON _t, _id TO PUBLIC;

-- a clerk who can read items but not change Application Settings
DO $$
DECLARE r bigint; u bigint;
BEGIN
  INSERT INTO fnd_roles (tenant_id, role_name, role_audience) VALUES (200000000002, 'zz lookup reader', 'TENANT') RETURNING role_id INTO r;
  INSERT INTO fnd_role_area_access (tenant_id, role_id, area_key, can_read, can_write) VALUES (200000000002, r, 'inventory.item-profile', true, false);
  INSERT INTO fnd_users (tenant_id, auth_user_id, user_name, user_type) VALUES (200000000002, gen_random_uuid(), 'zz lookup reader', 'TENANCY_USER') RETURNING user_id INTO u;
  INSERT INTO fnd_user_tenants (tenant_id, user_id) VALUES (200000000002, u);
  INSERT INTO fnd_user_roles (tenant_id, user_id, role_id) VALUES (200000000002, u, r);
  INSERT INTO _id VALUES ('reader', u);
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('role','authenticated','app_metadata',
  json_build_object('tenant_id', 200000000002, 'allowed_tenant_ids', json_build_array(200000000002), 'app_user_id', 200000174045))::text, true);

DO $$
DECLARE l jsonb; c jsonb; s jsonb; codes jsonb; d boolean;
BEGIN
  l := fnd_lookup_lists_get(200000000002);
  INSERT INTO _t VALUES ('lists: Dough is a used list',
    EXISTS (SELECT 1 FROM jsonb_array_elements(l) x WHERE x->>'code' = 'ITEMDOUGH' AND x->>'kind' = 'USED'));
  INSERT INTO _t VALUES ('lists: production codes are not listed (Application Settings)',
    NOT EXISTS (SELECT 1 FROM jsonb_array_elements(l) x WHERE x->>'code' = 'PRODUCTIONCODE'));
  INSERT INTO _t VALUES ('lists: preparation options are multiple choice', EXISTS (SELECT 1 FROM jsonb_array_elements(l) x WHERE x->>'code' = 'ITEMPREP' AND (x->>'multi')::boolean));

  c := fnd_lookup_codes_get(200000000002, 'ITEMDOUGH');
  INSERT INTO _t VALUES ('codes: dough in the old BPS order with names (Swt5GrainBread first)', c->'codes'->0->>'label' = 'Swt5GrainBread' AND (c->>'can_edit')::boolean);
  INSERT INTO _t VALUES ('codes: usage counts active items (Light Rye in use)',
    (SELECT (x->>'used')::int FROM jsonb_array_elements(c->'codes') x WHERE x->>'value' = 'LIGHTRYE') > 0);

  -- rename Light Rye, move it first, add a new code (typed lower case)
  codes := jsonb_build_array(jsonb_build_object('value', 'LIGHTRYE', 'label', 'Light Rye (renamed)', 'is_default', false, 'is_active', true))
        || (SELECT jsonb_agg(x ORDER BY o) FROM jsonb_array_elements(c->'codes') WITH ORDINALITY e(x, o) WHERE x->>'value' <> 'LIGHTRYE')
        || jsonb_build_array(jsonb_build_object('value', 'zz new dough', 'label', 'ZZ New Dough', 'is_default', false, 'is_active', true));
  s := fnd_lookup_codes_save(200000000002, 'ITEMDOUGH', codes, '{}');
  INSERT INTO _t VALUES ('save: renamed code moved first', s->'codes'->0->>'value' = 'LIGHTRYE' AND s->'codes'->0->>'label' = 'Light Rye (renamed)');
  INSERT INTO _t VALUES ('save: a new code is added in upper case at the end',
    s->'codes'->(jsonb_array_length(s->'codes') - 1)->>'value' = 'ZZ NEW DOUGH');

  -- delete the unused new code; a used one is refused
  codes := (SELECT jsonb_agg(x ORDER BY o) FROM jsonb_array_elements(s->'codes') WITH ORDINALITY e(x, o) WHERE x->>'value' <> 'ZZ NEW DOUGH');
  s := fnd_lookup_codes_save(200000000002, 'ITEMDOUGH', codes, ARRAY['ZZ NEW DOUGH']);
  INSERT INTO _t VALUES ('save: an unused code can be deleted', NOT EXISTS (SELECT 1 FROM jsonb_array_elements(s->'codes') x WHERE x->>'value' = 'ZZ NEW DOUGH'));
  BEGIN
    PERFORM fnd_lookup_codes_save(200000000002, 'ITEMDOUGH', codes, ARRAY['LIGHTRYE']); d := false;
  EXCEPTION WHEN OTHERS THEN d := SQLERRM LIKE 'In use%';
  END;
  INSERT INTO _t VALUES ('save: a code in use can''t be deleted', d);

  BEGIN
    PERFORM fnd_lookup_codes_save(200000000002, 'ITEMDOUGH', codes || jsonb_build_array(jsonb_build_object('value', 'lightrye', 'label', 'dup')), '{}'); d := false;
  EXCEPTION WHEN OTHERS THEN d := SQLERRM LIKE 'A code is in the list twice%';
  END;
  INSERT INTO _t VALUES ('save: the same code twice is refused (any case)', d);

  BEGIN
    PERFORM fnd_lookup_codes_save(200000000002, 'ITEMDOUGH',
      (SELECT jsonb_agg(jsonb_set(x, '{is_default}', 'true'::jsonb)) FROM jsonb_array_elements(codes) x), '{}'); d := false;
  EXCEPTION WHEN OTHERS THEN d := SQLERRM LIKE 'Only one code can be the default%';
  END;
  INSERT INTO _t VALUES ('save: a single-choice list has at most one default', d);

  c := fnd_lookup_codes_get(200000000002, 'BLNGTYPE');
  INSERT INTO _t VALUES ('billing: Billing Types is editable and counts the customers using each code',
    (c->>'can_edit')::boolean AND c->>'kind' = 'USED'
    AND (SELECT (x->>'used')::int FROM jsonb_array_elements(c->'codes') x WHERE x->>'value' = 'ACCOUNT') > 0);
END $$;

-- the reader can see the codes but not change them
SELECT set_config('request.jwt.claims', json_build_object('role','authenticated','app_metadata',
  json_build_object('tenant_id', 200000000002, 'allowed_tenant_ids', json_build_array(200000000002), 'app_user_id', (SELECT v FROM _id WHERE k='reader')))::text, true);
DO $$
DECLARE c jsonb; d boolean;
BEGIN
  c := fnd_lookup_codes_get(200000000002, 'ITEMSHAPE');
  INSERT INTO _t VALUES ('access: a reader sees the codes but can''t edit', jsonb_array_length(c->'codes') > 0 AND NOT (c->>'can_edit')::boolean);
  BEGIN
    PERFORM fnd_lookup_codes_save(200000000002, 'ITEMSHAPE', c->'codes', '{}'); d := false;
  EXCEPTION WHEN OTHERS THEN d := SQLERRM LIKE 'Not authorised%';
  END;
  INSERT INTO _t VALUES ('access: a reader can''t save', d);
END $$;

RESET ROLE;
SELECT CASE WHEN COALESCE(ok, false) THEN 'PASS ' ELSE 'FAIL ' END || name AS result FROM _t;
DO $$
DECLARE n int; f int;
BEGIN
  SELECT count(*), count(*) FILTER (WHERE NOT COALESCE(ok, false)) INTO n, f FROM _t;
  IF f > 0 THEN RAISE EXCEPTION '% of % lookup-code tests failed', f, n; END IF;
  RAISE NOTICE 'all % lookup-code tests passed', n;
END $$;
ROLLBACK;
