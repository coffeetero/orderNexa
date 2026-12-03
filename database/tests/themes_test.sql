-- ============================================================
-- SQL tests for the themes table (Admin › Themes): fnd_themes_list / _save / _delete and the seed.
-- One transaction, ROLLED BACK; local DB only:
--   docker exec -i supabase_db_bps-local psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < database/tests/themes_test.sql
-- Assumes migration/add_fnd_themes.sql, functions/fnd_themes_seed.sql and functions/fnd_themes.sql applied; staff admin user 200000174045.
-- ============================================================
BEGIN;
SET search_path = bps, public;
CREATE TEMP TABLE _t (name text, ok boolean);
CREATE TEMP TABLE _id (k text PRIMARY KEY, v bigint);
GRANT ALL ON _t, _id TO PUBLIC;

-- a user who can read the area but not write it
DO $$
DECLARE r bigint; u bigint;
BEGIN
  INSERT INTO fnd_roles (tenant_id, role_name, role_audience) VALUES (200000000002, 'zz theme reader', 'TENANT') RETURNING role_id INTO r;
  INSERT INTO fnd_role_area_access (tenant_id, role_id, area_key, can_read, can_write) VALUES (200000000002, r, 'admin.appearance', true, false);
  INSERT INTO fnd_users (tenant_id, auth_user_id, user_name, user_type) VALUES (200000000002, gen_random_uuid(), 'zz theme reader', 'TENANCY_USER') RETURNING user_id INTO u;
  INSERT INTO fnd_user_tenants (tenant_id, user_id) VALUES (200000000002, u);
  INSERT INTO fnd_user_roles (tenant_id, user_id, role_id) VALUES (200000000002, u, r);
  INSERT INTO _id VALUES ('reader', u);
  -- reseeding adds nothing; a fresh company gets all 18
  INSERT INTO _t VALUES ('seed: running it again adds nothing', fnd_themes_seed(200000000002) = 0);
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('role','authenticated','app_metadata',
  json_build_object('tenant_id', 200000000002, 'allowed_tenant_ids', json_build_array(200000000002), 'app_user_id', 200000174045))::text, true);

DO $$
DECLARE g jsonb; s jsonb; d boolean;
BEGIN
  g := fnd_themes_list(200000000002);
  INSERT INTO _t VALUES ('list: an admin can edit; 3 protected themes come first',
    (g->>'can_edit')::boolean AND (SELECT count(*) FROM jsonb_array_elements(g->'themes') x WHERE (x->>'protected')::boolean) = 3
    AND (g->'themes'->0->>'protected')::boolean AND g->'themes' @> '[{"id":"hearth","protected":true}]');
  s := fnd_themes_save(200000000002, 'sepia', 'Sepia warm', '{"v":1,"inputs":{"light":{"surface-0":"#f4ecd8"}}}', true);
  INSERT INTO _t VALUES ('save: an admin changes a seeded company theme', s->'themes' @> '[{"id":"sepia","label":"Sepia warm"}]');
  s := fnd_themes_save(200000000002, 'user-zz', 'zz Mine', '{"v":1,"inputs":{"light":{"surface-0":"#ffffff"}}}', false);
  INSERT INTO _t VALUES ('save: a new own theme is marked mine', s->'themes' @> '[{"id":"user-zz","mine":true}]');
  BEGIN PERFORM fnd_themes_save(200000000002, 'hearth', 'Hearth', '{"v":1,"inputs":{}}', true); d := false;
  EXCEPTION WHEN OTHERS THEN d := SQLERRM LIKE '%protected%'; END;
  INSERT INTO _t VALUES ('save: a protected theme cannot be changed', d);
  BEGIN PERFORM fnd_themes_delete(200000000002, 'bakery'); d := false;
  EXCEPTION WHEN OTHERS THEN d := SQLERRM LIKE '%protected%'; END;
  INSERT INTO _t VALUES ('delete: a protected theme cannot be deleted', d);
  s := fnd_themes_delete(200000000002, 'dracula');
  INSERT INTO _t VALUES ('delete: a seeded theme is deleted', NOT (s->'themes' @> '[{"id":"dracula"}]'));
  BEGIN PERFORM fnd_themes_save(200000000002, 'bad code!', 'x', '{}', false); d := false;
  EXCEPTION WHEN OTHERS THEN d := SQLERRM LIKE '%code%'; END;
  INSERT INTO _t VALUES ('save: refuses a bad code', d);
  BEGIN PERFORM fnd_themes_list(200000000099); d := false;
  EXCEPTION WHEN OTHERS THEN d := SQLERRM LIKE 'Not authorised%'; END;
  INSERT INTO _t VALUES ('list: another company is refused', d);
END $$;

-- a reader sees company themes but not the admin's own; may keep own themes; cannot change company ones
SELECT set_config('request.jwt.claims', json_build_object('role','authenticated','app_metadata',
  json_build_object('tenant_id', 200000000002, 'allowed_tenant_ids', json_build_array(200000000002), 'app_user_id', (SELECT v FROM _id WHERE k='reader')))::text, true);
DO $$
DECLARE g jsonb; d boolean;
BEGIN
  g := fnd_themes_list(200000000002);
  INSERT INTO _t VALUES ('reader: sees company themes, not the admin''s own, cannot edit',
    g->'themes' @> '[{"id":"sepia"}]' AND NOT (g->'themes' @> '[{"id":"user-zz"}]') AND NOT (g->>'can_edit')::boolean);
  INSERT INTO _t VALUES ('reader: the table shows only company rows and own rows',
    NOT EXISTS (SELECT 1 FROM fnd_themes WHERE theme_code = 'user-zz'));
  BEGIN PERFORM fnd_themes_save(200000000002, 'sepia', 'Mine now', '{"v":1,"inputs":{}}', true); d := false;
  EXCEPTION WHEN OTHERS THEN d := SQLERRM LIKE 'Not authorised%'; END;
  INSERT INTO _t VALUES ('reader: cannot change a company theme', d);
  BEGIN PERFORM fnd_themes_delete(200000000002, 'user-zz'); d := false;
  EXCEPTION WHEN OTHERS THEN d := SQLERRM LIKE 'Not authorised%'; END;
  INSERT INTO _t VALUES ('reader: cannot delete someone else''s theme', d);
  BEGIN UPDATE fnd_themes SET label = 'x' WHERE theme_code = 'sepia'; d := false;
  EXCEPTION WHEN OTHERS THEN d := SQLERRM LIKE '%permission denied%'; END;
  INSERT INTO _t VALUES ('reader: cannot write the table directly', d);
END $$;

RESET ROLE;
SELECT CASE WHEN COALESCE(ok, false) THEN 'PASS ' ELSE 'FAIL ' END || name AS result FROM _t;
DO $$
DECLARE n int; f int;
BEGIN
  SELECT count(*), count(*) FILTER (WHERE NOT COALESCE(ok, false)) INTO n, f FROM _t;
  IF f > 0 THEN RAISE EXCEPTION '% of % theme tests failed', f, n; END IF;
  RAISE NOTICE 'all % theme tests passed', n;
END $$;
ROLLBACK;
