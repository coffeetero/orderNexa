-- ============================================================
-- SQL tests for the baker's Post Orders to Production (functions/om_production_postings.sql): the dough checklist, postings of
-- the doughs picked, pieces and weight, Est. Dough (computed or typed), Completed / To Make in lb, production times as a list,
-- the estimate basis, preparing shipments, and who may use it. One transaction, ROLLED BACK; local DB only:
--   docker exec -i supabase_db_bps-local psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < database/tests/production_postings_test.sql
-- Assumes the Alpine Bakery tenant with its old-system orders (2018-06-15 and 2018-06-22 MORNING), the Light Rye recipe
-- (dough LIGHTRYE), the open run 2026-12-02 MORNING with an order, and the seeded administrator 200000174045.
-- ============================================================
BEGIN;
SET search_path = bps, public;
CREATE TEMP TABLE _t (name text, ok boolean);
CREATE TEMP TABLE _ids (k text PRIMARY KEY, v bigint);
GRANT ALL ON _t, _ids TO PUBLIC;

CREATE FUNCTION pg_temp.refused(p_sql text, p_msg text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN false;
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM NOT LIKE p_msg THEN RAISE NOTICE 'refused with: %', SQLERRM; END IF;
  RETURN SQLERRM LIKE p_msg;
END $$;
CREATE FUNCTION pg_temp.as_user(p_user bigint) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'app_metadata',
    jsonb_build_object('tenant_id', 200000000002, 'allowed_tenant_ids', jsonb_build_array(200000000002), 'app_user_id', p_user))::text, true);
$$;
CREATE FUNCTION pg_temp.plan(p_from date, p_codes text[] DEFAULT NULL, p_doughs text[] DEFAULT NULL, p_basis text DEFAULT 'ORDERS',
                             p_pct numeric DEFAULT 100) RETURNS jsonb LANGUAGE sql AS $$
  SELECT bps.om_production_plan_get(200000000002, p_from, p_from, p_codes, p_doughs, p_basis, p_pct) $$;
CREATE FUNCTION pg_temp.sum_now(j jsonb, p_key text) RETURNS numeric LANGUAGE sql AS $$
  SELECT COALESCE(SUM((e->'now'->>p_key)::numeric), 0) FROM jsonb_array_elements(j->'groups') e $$;
CREATE FUNCTION pg_temp.grp(j jsonb, p_dough text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT e FROM jsonb_array_elements(j->'groups') e WHERE e->>'dough_code' = p_dough $$;

-- ── setup: a user whose role has no Post Orders to Production access ──
DO $$
DECLARE t bigint := 200000000002; r_out bigint; u_out bigint;
BEGIN
  INSERT INTO fnd_roles (tenant_id, role_name, role_audience) VALUES (t, 'zz No posting', 'TENANT') RETURNING role_id INTO r_out;
  INSERT INTO fnd_role_area_access (tenant_id, role_id, area_key, can_read, can_write) VALUES (t, r_out, 'orders.enter', true, true);
  INSERT INTO fnd_users (tenant_id, auth_user_id, user_name, user_type) VALUES (t, gen_random_uuid(), 'zz no posting', 'TENANCY_USER') RETURNING user_id INTO u_out;
  INSERT INTO fnd_user_tenants (tenant_id, user_id) VALUES (t, u_out);
  INSERT INTO fnd_user_roles (tenant_id, user_id, role_id) VALUES (t, u_out, r_out);
  INSERT INTO _ids VALUES ('u_out', u_out);
  DELETE FROM om_production_postings WHERE tenant_id = t;
  DELETE FROM om_production_estimates WHERE tenant_id = t;
  DELETE FROM om_production_made WHERE tenant_id = t;
END $$;

-- ── before any posting ──
SELECT FROM pg_temp.as_user(200000174045);
SET LOCAL ROLE authenticated;
DO $$
DECLARE j jsonb; g jsonb; two jsonb; lw numeric; r numeric;
BEGIN
  j := pg_temp.plan('2018-06-22');
  g := pg_temp.grp(j, 'LIGHTRYE');
  INSERT INTO _t VALUES ('no postings yet: Delta Wt = Ttl Wt; Est. Dough = Ttl Wt; To Make = Est. Dough', (g->'now'->>'orders')::int > 0
    AND (g->'now'->>'waiting')::numeric = 0 AND (g->'now'->>'pieces')::numeric > 0
    AND (g->'now'->>'delta_lb')::numeric = (g->'now'->>'actual_lb')::numeric
    AND (g->'now'->>'estimated_lb')::numeric = (g->'now'->>'actual_lb')::numeric AND NOT (g->'now'->>'typed')::boolean
    AND (g->'now'->>'make')::numeric = (g->'now'->>'estimated_lb')::numeric AND (g->'now'->>'completed')::numeric = 0
    AND jsonb_array_length(g->'postings') = 0);
  INSERT INTO _t VALUES ('pieces: a dozen counts 12', (SELECT (e->'now'->>'pieces')::numeric FROM jsonb_array_elements(j->'groups') e WHERE e->>'dough_code' = 'CNTRYKSR')
    >= 12 * (SELECT count(*) FROM jsonb_array_elements(j->'groups') e WHERE e->>'dough_code' = 'CNTRYKSR'));
  two := pg_temp.plan('2018-06-22', NULL, ARRAY['LIGHTRYE', 'ciapata']);
  INSERT INTO _t VALUES ('doughs picked: only their groups', jsonb_array_length(two->'groups') = 2);
  INSERT INTO _t VALUES ('the dough checklist is never filtered', jsonb_array_length(two->'doughs') = jsonb_array_length(j->'doughs')
    AND (SELECT (e->>'make')::numeric FROM jsonb_array_elements(two->'doughs') e WHERE e->>'dough_code' = 'LIGHTRYE') = (g->'now'->>'make')::numeric);
  INSERT INTO _t VALUES ('no doughs picked: nothing', jsonb_array_length(pg_temp.plan('2018-06-22', NULL, '{}')->'groups') = 0);
  INSERT INTO _t VALUES ('times as a list', pg_temp.sum_now(pg_temp.plan('2018-06-22', '{morning}'), 'pieces') = pg_temp.sum_now(j, 'pieces')
    AND jsonb_array_length(pg_temp.plan('2018-06-22', '{ZZNONE}')->'groups') = 0);
  lw := pg_temp.sum_now(pg_temp.plan('2018-06-15', '{MORNING}'), 'actual_lb');
  two := pg_temp.plan('2018-06-22', '{MORNING}', NULL, 'LAST_WEEK', 70);
  r := pg_temp.sum_now(two, 'estimated_lb');
  INSERT INTO _t VALUES ('last week basis: Est. Dough = 70% of the same weekday a week earlier; Ttl Pcs and Ttl Wt stay actual',
    abs(r - lw * 0.7) < 0.5 AND pg_temp.sum_now(two, 'pieces') = pg_temp.sum_now(j, 'pieces') AND pg_temp.sum_now(two, 'actual_lb') = pg_temp.sum_now(j, 'actual_lb'));
END $$;

-- ── the baker posts two doughs, records what was made, posts again ──
DO $$
DECLARE s jsonb; j jsonb; g jsonb; p1 bigint; p2 bigint; e1 numeric;
BEGIN
  s := om_production_posting_save(200000000002, '2018-06-22', '2018-06-22', '{MORNING}', '{LIGHTRYE,CIAPATA}', 'LAST_WEEK', 70, 'start at 1pm');
  p1 := (s->>'posting_id')::bigint;
  INSERT INTO _t VALUES ('posting 1 saved with only the doughs picked', (s->>'posting_no')::int = 1
    AND (SELECT bool_and(dough_code IN ('LIGHTRYE', 'CIAPATA')) FROM om_production_posting_lines WHERE posting_id = p1)
    AND (SELECT bool_and(dough_code IN ('LIGHTRYE', 'CIAPATA')) FROM om_production_posting_orders WHERE posting_id = p1)
    AND EXISTS (SELECT 1 FROM om_production_postings WHERE posting_id = p1 AND dough_codes = '{CIAPATA,LIGHTRYE}' AND basis = 'LAST_WEEK' AND pct = 70));
  e1 := (SELECT SUM(weight_lb) FROM om_production_posting_lines WHERE posting_id = p1 AND dough_code = 'LIGHTRYE');
  RESET ROLE;   -- one transaction: now() never moves, so posting 1 is dated 10 minutes earlier than what follows
  UPDATE om_production_postings SET posted_at = now() - interval '10 minutes' WHERE posting_id = p1;
  SET LOCAL ROLE authenticated;
  PERFORM om_production_made_record(200000000002, '2018-06-22', 'lightrye', 5);
  s := om_production_posting_save(200000000002, '2018-06-22', '2018-06-22', '{MORNING}', '{LIGHTRYE,CIAPATA}');
  p2 := (s->>'posting_id')::bigint;
  j := pg_temp.plan('2018-06-22');
  g := pg_temp.grp(j, 'LIGHTRYE');
  INSERT INTO _t VALUES ('the dough''s postings, oldest first', jsonb_array_length(g->'postings') = 2
    AND (g->'postings'->0->>'posting_id')::bigint = p1 AND (g->'postings'->1->>'posting_no')::int = 2);
  INSERT INTO _t VALUES ('posting 1: Est. Dough as posted (last week x 70%), nothing completed by then; To Make = Est. Dough',
    (g->'postings'->0->>'estimated_lb')::numeric = e1 AND e1 <> (g->'postings'->0->>'actual_lb')::numeric
    AND g->'postings'->0->'completed' = 'null'::jsonb AND (g->'postings'->0->>'make')::numeric = e1);
  INSERT INTO _t VALUES ('posting 2: Completed by then; To Make = Est. Dough - Completed', (g->'postings'->1->>'completed')::numeric = 5
    AND (g->'postings'->1->>'make')::numeric = greatest((g->'postings'->1->>'estimated_lb')::numeric - 5, 0));
  INSERT INTO _t VALUES ('Now: Completed = what the baker typed; To Make = Est. Dough - Completed', (g->'now'->>'completed')::numeric = 5
    AND (g->'now'->>'make')::numeric = greatest((g->'now'->>'estimated_lb')::numeric - 5, 0));
  INSERT INTO _t VALUES ('postings as recorded: Ttl Pcs and Ttl Wt actual then; Delta Wt since the previous',
    (g->'postings'->0->>'pieces')::numeric = (g->'now'->>'pieces')::numeric AND (g->'postings'->0->>'actual_lb')::numeric = (g->'now'->>'actual_lb')::numeric
    AND (g->'postings'->0->>'delta_lb')::numeric = (g->'postings'->0->>'actual_lb')::numeric AND (g->'postings'->1->>'delta_lb')::numeric = 0
    AND (g->'now'->>'delta_lb')::numeric = 0);
  INSERT INTO _t VALUES ('Total Curr Orders: postings count the current orders (also on a last week basis)',
    (g->'postings'->0->>'orders')::int = (g->'now'->>'orders')::int AND (g->'postings'->1->>'orders')::int = (g->'now'->>'orders')::int);
  INSERT INTO _t VALUES ('a dough not posted has no postings; Delta = all of it',
    jsonb_array_length(pg_temp.grp(j, '5GRNBRD')->'postings') = 0
    AND (pg_temp.grp(j, '5GRNBRD')->'now'->>'delta_lb')::numeric = (pg_temp.grp(j, '5GRNBRD')->'now'->>'actual_lb')::numeric);
  PERFORM om_production_made_record(200000000002, '2018-06-22', 'LIGHTRYE', 2.5);
  INSERT INTO _t VALUES ('the latest entry counts; earlier ones are kept', (pg_temp.grp(pg_temp.plan('2018-06-22'), 'LIGHTRYE')->'now'->>'completed')::numeric = 2.5
    AND (SELECT count(*) FROM om_production_made WHERE production_date = '2018-06-22' AND dough_code = 'LIGHTRYE') = 2);
  PERFORM om_production_made_record(200000000002, '2018-06-15', 'CIAPATA', 3);
  g := pg_temp.grp(pg_temp.plan('2018-06-15'), 'CIAPATA');
  INSERT INTO _t VALUES ('Completed works before any posting', (g->'now'->>'completed')::numeric = 3
    AND COALESCE(jsonb_array_length(g->'postings'), 0) = 0
    AND (g->'now'->>'make')::numeric = greatest((g->'now'->>'estimated_lb')::numeric - 3, 0));
  INSERT INTO _t VALUES ('a posting for other times is not listed', COALESCE(jsonb_array_length(pg_temp.grp(pg_temp.plan('2018-06-22', '{ZZNONE}', '{LIGHTRYE}'), 'LIGHTRYE')->'postings'), 0) = 0);
END $$;

-- ── the baker types over the estimate ──
DO $$
DECLARE g0 jsonb; g jsonb; w numeric; s jsonb;
BEGIN
  g0 := pg_temp.grp(pg_temp.plan('2018-06-22'), 'LIGHTRYE');
  w := (g0->'now'->>'actual_lb')::numeric;
  PERFORM om_production_estimate_record(200000000002, '2018-06-22', 'lightrye', 'ORDERS', 100, 40);
  g := pg_temp.grp(pg_temp.plan('2018-06-22'), 'LIGHTRYE');
  INSERT INTO _t VALUES ('typed Est. Dough: To Make and batches follow it; Ttl Pcs and Ttl Wt stay actual',
    (g->'now'->>'estimated_lb')::numeric = 40 AND (g->'now'->>'typed')::boolean AND (g->'now'->>'actual_lb')::numeric = w
    AND (g->'now'->>'make')::numeric = greatest(40 - (g->'now'->>'completed')::numeric, 0)
    AND abs((g->'now'->>'batches')::numeric - (g0->'now'->>'batches')::numeric * 40 / w) < 0.05);
  INSERT INTO _t VALUES ('typed Est. Dough is for the whole day: the same with the times listed',
    (pg_temp.grp(pg_temp.plan('2018-06-22', '{MORNING}'), 'LIGHTRYE')->'now'->>'estimated_lb')::numeric = 40);
  g := pg_temp.grp(pg_temp.plan('2018-06-22', NULL, NULL, 'ORDERS', 90), 'LIGHTRYE');
  INSERT INTO _t VALUES ('another % shows the computed estimate again', NOT (g->'now'->>'typed')::boolean
    AND abs((g->'now'->>'estimated_lb')::numeric - w * 0.9) < 0.05);
  s := om_production_posting_save(200000000002, '2018-06-22', '2018-06-22', NULL, '{LIGHTRYE}');
  INSERT INTO _t VALUES ('a posting records the typed Est. Dough and the actual weight',
    (SELECT SUM(weight_lb) FROM om_production_posting_lines WHERE posting_id = (s->>'posting_id')::bigint) = 40
    AND (SELECT SUM(actual_weight_lb) FROM om_production_posting_lines WHERE posting_id = (s->>'posting_id')::bigint) = w);
  PERFORM om_production_estimate_record(200000000002, '2018-06-22', 'LIGHTRYE', 'ORDERS', 100, NULL);
  g := pg_temp.grp(pg_temp.plan('2018-06-22'), 'LIGHTRYE');
  INSERT INTO _t VALUES ('cleared: back to the computed estimate; entries kept', NOT (g->'now'->>'typed')::boolean
    AND (g->'now'->>'estimated_lb')::numeric = w AND (SELECT count(*) FROM om_production_estimates) = 2);
END $$;

-- ── shipments and draft invoices: a separate step, all doughs ──
DO $$
DECLARE r jsonb;
BEGIN
  r := om_production_prepare_shipments(200000000002, '2026-12-02', '2026-12-02', '{MORNING,ZZNONE}');
  INSERT INTO _t VALUES ('prepare shipments processes the runs (a time with no runs is skipped)', jsonb_array_length(r) >= 1);
  INSERT INTO _t VALUES ('and records no posting', NOT EXISTS (SELECT 1 FROM om_production_postings WHERE from_date = '2026-12-02'));
END $$;

-- ── refusals ──
INSERT INTO _t VALUES ('percentage must be above 0', pg_temp.refused($$SELECT pg_temp.plan('2018-06-22', NULL, NULL, 'ORDERS', 0)$$, '%percentage%'));
INSERT INTO _t VALUES ('at most 14 production days', pg_temp.refused($$SELECT om_production_plan_get(200000000002, '2018-06-01', '2018-06-22')$$, '%14 production days%'));
INSERT INTO _t VALUES ('unknown basis', pg_temp.refused($$SELECT om_production_posting_save(200000000002, '2018-06-22', '2018-06-22', NULL, NULL, 'GUESS')$$, '%basis%'));
INSERT INTO _t VALUES ('posting with no time or no dough refused',
  pg_temp.refused($$SELECT om_production_posting_save(200000000002, '2018-06-22', '2018-06-22', '{}')$$, '%at least one production time%')
  AND pg_temp.refused($$SELECT om_production_posting_save(200000000002, '2018-06-22', '2018-06-22', NULL, '{}')$$, '%at least one dough%'));
INSERT INTO _t VALUES ('estimate out of range refused', pg_temp.refused($$SELECT om_production_estimate_record(200000000002, '2018-06-22', 'LIGHTRYE', 'ORDERS', 100, -1)$$, '%between 0 and 99,999 lb%'));
INSERT INTO _t VALUES ('completed out of range refused', pg_temp.refused($$SELECT om_production_made_record(200000000002, '2018-06-22', 'LIGHTRYE', -1)$$, '%between 0 and 99,999 lb%'));
INSERT INTO _t VALUES ('another tenant refused', pg_temp.refused($$SELECT om_production_plan_get(200000000001, '2018-06-22', '2018-06-22')$$, '%'));
INSERT INTO _t VALUES ('the internal functions are not callable', pg_temp.refused($$SELECT * FROM om_production_plan_rows(200000000002, '2018-06-22', '2018-06-22', NULL, 'ORDERS', 100)$$, '%permission denied%')
  AND pg_temp.refused($$SELECT * FROM om_production_order_doughs(200000000002, '2018-06-22', '2018-06-22', NULL)$$, '%permission denied%')
  AND pg_temp.refused($$SELECT * FROM om_production_estimate_rows(200000000002, '2018-06-22', '2018-06-22', NULL, 'ORDERS', 100)$$, '%permission denied%'));
INSERT INTO _t VALUES ('tables are read-only directly', pg_temp.refused($$UPDATE om_production_postings SET pct = 1$$, '%permission denied%')
  AND pg_temp.refused($$INSERT INTO om_production_made (tenant_id, production_date, dough_code, weight_lb) VALUES (200000000002, '2018-06-22', 'X', 1)$$, '%permission denied%')
  AND pg_temp.refused($$DELETE FROM om_production_estimates$$, '%permission denied%'));
RESET ROLE;

DO $$ BEGIN PERFORM pg_temp.as_user((SELECT v FROM _ids WHERE k = 'u_out')); END $$;
SET LOCAL ROLE authenticated;
INSERT INTO _t VALUES ('a role without Post Orders to Production cannot read the plan', pg_temp.refused($$SELECT om_production_plan_get(200000000002, '2018-06-22', '2018-06-22')$$, '%does not allow%'));
INSERT INTO _t VALUES ('nor post, record made or estimates, or prepare shipments',
  pg_temp.refused($$SELECT om_production_posting_save(200000000002, '2018-06-22', '2018-06-22')$$, '%does not allow%')
  AND pg_temp.refused($$SELECT om_production_made_record(200000000002, '2018-06-22', 'X', 1)$$, '%does not allow%')
  AND pg_temp.refused($$SELECT om_production_estimate_record(200000000002, '2018-06-22', 'X', 'ORDERS', 100, 1)$$, '%does not allow%')
  AND pg_temp.refused($$SELECT om_production_prepare_shipments(200000000002, '2026-12-02', '2026-12-02')$$, '%does not allow%'));
INSERT INTO _t VALUES ('nor see postings directly', (SELECT count(*) FROM om_production_postings) = 0 AND (SELECT count(*) FROM om_production_made) = 0);
RESET ROLE;

INSERT INTO _t VALUES ('anon cannot run the functions', NOT has_function_privilege('anon', 'bps.om_production_plan_get(bigint,date,date,text[],text[],text,numeric)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'bps.om_production_posting_save(bigint,date,date,text[],text[],text,numeric,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'bps.om_production_prepare_shipments(bigint,date,date,text[])', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'bps.om_production_estimate_record(bigint,date,text,text,numeric,numeric)', 'EXECUTE'));

SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name AS result FROM _t;
DO $$
DECLARE bad int; total int;
BEGIN
  SELECT count(*) FILTER (WHERE ok IS NOT TRUE), count(*) INTO bad, total FROM _t;
  IF bad > 0 THEN RAISE EXCEPTION '% of % production postings tests failed', bad, total; END IF;
  RAISE NOTICE 'all % production postings tests passed', total;
END $$;
ROLLBACK;
