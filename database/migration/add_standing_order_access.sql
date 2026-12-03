-- ============================================================
-- Standing orders: saving replaces a day's lines (delete, then insert), so deleting them needs the same write right as
-- saving them, not the separate delete right. Without this a role with write only would keep the old lines.
-- Then load: functions/om_standing_orders_get.sql, om_standing_orders_save.sql, om_post_standing_orders_list.sql
-- Safe to run again.
-- ============================================================
ALTER POLICY pol_om_standing_orders_del ON bps.om_standing_orders USING (
  (SELECT bps.fnd_is_trusted()) OR (
    tenant_id = (SELECT bps.fnd_active_tenant_id())
    AND (SELECT bps.fnd_has_access_any(ARRAY['orders.standing-mgmt','portal.orders'], 'W'))
    AND ((SELECT bps.fnd_scope_is_all()) OR customer_id = ANY (COALESCE((SELECT bps.fnd_scope_customer_ids()), '{}'::bigint[])))));

-- ============================================================
-- Call Up List flags and standing-order posting log: replace the old rules (read = any tenant in the token, write = any
-- staff) with area rules in the active tenant, limited to the user's customer scope. Nobody deletes posting log rows.
-- Then load: functions/om_order_is_invoiced.sql, om_standing_orders_post.sql, om_production_run_get_or_create.sql,
-- fnd_customers_save.sql
-- ============================================================
DO $do$
DECLARE
  r record;
  act   text := '(tenant_id = (SELECT bps.fnd_active_tenant_id()))';
  scope text := '((SELECT bps.fnd_scope_is_all()) OR customer_id = ANY (COALESCE((SELECT bps.fnd_scope_customer_ids()), ''{}''::bigint[])))';
  t     record;
BEGIN
  FOR t IN SELECT * FROM (VALUES
      ('om_standing_order_calls',    ARRAY['orders.callup','orders.standing-mgmt'],
                                     ARRAY['orders.callup','orders.standing-mgmt'], true),
      ('om_standing_order_postings', ARRAY['orders.standing-post','orders.callup','orders.enter','orders.manage','production.process'],
                                     ARRAY['orders.standing-post','orders.enter','orders.manage','production.process'], false)
    ) v(tbl, rd, wr, can_delete)
  LOOP
    FOR r IN SELECT policyname FROM pg_policies WHERE schemaname = 'bps' AND tablename = t.tbl LOOP
      EXECUTE format('DROP POLICY %I ON bps.%I', r.policyname, t.tbl);
    END LOOP;
    EXECUTE format('CREATE POLICY pol_%s_read ON bps.%I FOR SELECT TO authenticated USING ((SELECT bps.fnd_is_trusted()) OR (%s AND (SELECT bps.fnd_has_access_any(%L::text[], ''R'')) AND %s))',
                   t.tbl, t.tbl, act, t.rd, scope);
    EXECUTE format('CREATE POLICY pol_%s_ins ON bps.%I FOR INSERT TO authenticated WITH CHECK ((SELECT bps.fnd_is_trusted()) OR (%s AND (SELECT bps.fnd_has_access_any(%L::text[], ''W'')) AND %s))',
                   t.tbl, t.tbl, act, t.wr, scope);
    EXECUTE format('CREATE POLICY pol_%s_upd ON bps.%I FOR UPDATE TO authenticated USING ((SELECT bps.fnd_is_trusted()) OR (%s AND (SELECT bps.fnd_has_access_any(%L::text[], ''W'')) AND %s)) WITH CHECK ((SELECT bps.fnd_is_trusted()) OR (%s AND (SELECT bps.fnd_has_access_any(%L::text[], ''W'')) AND %s))',
                   t.tbl, t.tbl, act, t.wr, scope, act, t.wr, scope);
    IF t.can_delete THEN
      EXECUTE format('CREATE POLICY pol_%s_del ON bps.%I FOR DELETE TO authenticated USING ((SELECT bps.fnd_is_trusted()) OR (%s AND (SELECT bps.fnd_has_access_any(%L::text[], ''W'')) AND %s))',
                     t.tbl, t.tbl, act, t.wr, scope);
    END IF;
  END LOOP;
END $do$;
