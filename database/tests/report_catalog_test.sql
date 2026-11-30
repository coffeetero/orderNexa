-- ============================================================
-- SQL tests for the report catalog (fnd_reports, 2026-11-29): seeded reports, one access area per report, the Production
-- Reports list follows the user's roles, and each report function checks its own area.
-- One transaction, ROLLED BACK; local DB only:
--   docker exec -i supabase_db_bps-local psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < database/tests/report_catalog_test.sql
-- ============================================================
BEGIN;
SET search_path = bps, public;
CREATE TEMP TABLE _t (name text, ok boolean);
GRANT ALL ON _t TO PUBLIC;

-- a packer: staff user whose only role allows Packing Labels
DO $$
DECLARE u bigint; r bigint;
BEGIN
  INSERT INTO _t VALUES ('ten seeded production reports, each with its own area',
      (SELECT count(*) FROM fnd_reports WHERE tenant_id IS NULL AND hub = 'PRODUCTION' AND kind = 'SYSTEM') = 10
      AND (SELECT count(DISTINCT area_key) FROM fnd_reports WHERE tenant_id IS NULL) = 10);
  INSERT INTO _t VALUES ('the old report areas are gone', NOT EXISTS (SELECT 1 FROM fnd_areas WHERE area_key IN ('production.report', 'production.packaging', 'production.labels')));
  INSERT INTO fnd_users (tenant_id, auth_user_id, user_name, user_type) VALUES (200000000002, gen_random_uuid(), 'zz packer', 'TENANCY_USER') RETURNING user_id INTO u;
  INSERT INTO fnd_user_tenants (tenant_id, user_id) VALUES (200000000002, u);
  INSERT INTO fnd_roles (tenant_id, role_name, role_audience) VALUES (200000000002, 'zz Packing', 'TENANT') RETURNING role_id INTO r;
  INSERT INTO fnd_role_area_access (tenant_id, role_id, area_key, can_read) VALUES (200000000002, r, 'reports.packing-labels', true);
  INSERT INTO fnd_user_roles (tenant_id, user_id, role_id) VALUES (200000000002, u, r);
  PERFORM set_config('t.packer', u::text, false);
  PERFORM set_config('t.cust', (SELECT customer_id FROM om_orders WHERE tenant_id = 200000000002 ORDER BY production_date DESC LIMIT 1)::text, false);
END $$;

-- the company administrator sees every report
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('role','authenticated','app_metadata',
  json_build_object('tenant_id', 200000000002, 'allowed_tenant_ids', json_build_array(200000000002), 'app_user_id', 200000174045))::text, true);
DO $$
DECLARE r jsonb; d boolean;
BEGIN
  r := fnd_reports_get(200000000002, 'PRODUCTION');
  INSERT INTO _t VALUES ('the administrator sees all ten: Baker''s, Packing (Bill of Lading after the Packing List, Packing Labels last), Routing, Invoicing',
      jsonb_array_length(r) = 10 AND r -> 0 ->> 'report_code' = 'bakers-list-1' AND r -> 0 ->> 'group_name' = 'Baker''s'
      AND r -> 2 ->> 'report_code' = 'packing-list' AND r -> 3 ->> 'report_code' = 'bill-of-lading' AND r -> 3 ->> 'group_name' = 'Packing'
      AND r -> 7 ->> 'report_code' = 'packing-labels' AND r -> 7 ->> 'group_name' = 'Packing'
      AND r -> 8 ->> 'report_code' = 'delivery-report' AND r -> 8 ->> 'group_name' = 'Routing'
      AND r -> 9 ->> 'report_code' = 'print-invoices' AND r -> 9 ->> 'group_name' = 'Invoicing'
      AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r) x WHERE x ->> 'group_name' = 'Labels'));
  BEGIN UPDATE fnd_reports SET report_name = 'zz' WHERE report_code = 'bakers-list-1' AND tenant_id IS NULL; d := NOT FOUND; EXCEPTION WHEN OTHERS THEN d := true; END;
  INSERT INTO _t VALUES ('a seeded report can''t be changed', d);
  INSERT INTO _t VALUES ('every report takes production dates (required, tomorrow by default) and an optional production code',
      (SELECT bool_and(EXISTS (SELECT 1 FROM jsonb_array_elements(x -> 'parameters') p WHERE p ->> 'type' = 'DATE_RANGE' AND (p ->> 'required')::boolean
                                 AND (p ->> 'default_from')::date = (now() AT TIME ZONE COALESCE(fnd_tenant_time_zone(200000000002), 'UTC'))::date + 1)
                    AND EXISTS (SELECT 1 FROM jsonb_array_elements(x -> 'parameters') p WHERE p ->> 'type' = 'PRODUCTION_CODE' AND NOT (p ->> 'required')::boolean))
         FROM jsonb_array_elements(r) x));
  INSERT INTO _t VALUES ('the Packing List picks customers by invoices, Packing Labels by labels with a label stock (5160 by default), Print Invoices by issued invoices, Bill of Lading by orders, the others pick none',
      (SELECT p ->> 'customer_basis' FROM jsonb_array_elements(r) x, jsonb_array_elements(x -> 'parameters') p WHERE x ->> 'report_code' = 'packing-list' AND p ->> 'type' = 'CUSTOMER_LIST') = 'INVOICE'
      AND (SELECT p ->> 'customer_basis' FROM jsonb_array_elements(r) x, jsonb_array_elements(x -> 'parameters') p WHERE x ->> 'report_code' = 'packing-labels' AND p ->> 'type' = 'CUSTOMER_LIST') = 'LABELS'
      AND (SELECT p ->> 'default_value' FROM jsonb_array_elements(r) x, jsonb_array_elements(x -> 'parameters') p WHERE x ->> 'report_code' = 'packing-labels' AND p ->> 'type' = 'LABEL_STOCK') = 'AVERY_5160'
      AND (SELECT p ->> 'customer_basis' FROM jsonb_array_elements(r) x, jsonb_array_elements(x -> 'parameters') p WHERE x ->> 'report_code' = 'bill-of-lading' AND p ->> 'type' = 'CUSTOMER_LIST') = 'ORDER'
      AND (SELECT count(*) FROM jsonb_array_elements(r) x, jsonb_array_elements(x -> 'parameters') p WHERE p ->> 'type' = 'CUSTOMER_LIST') = 4);
  BEGIN UPDATE fnd_report_parameters SET is_required = false WHERE param_key = 'dates'; d := NOT FOUND; EXCEPTION WHEN OTHERS THEN d := true; END;
  INSERT INTO _t VALUES ('a seeded report''s inputs can''t be changed', d);
  -- Packing Labels (bag labels) on the loaded Nov 23 orders (old BPS labels: Fifth Ave 26 boxes, York Street 8)
  r := om_report_box_labels_get(200000000002, DATE '2026-11-23', DATE '2026-11-23', 'MORNING',
         (SELECT array_agg(customer_id) FROM fnd_customers WHERE tenant_id = 200000000002 AND customer_name IN ('FIFTH AVE FOODS', 'YORK STREET CATERERS')));
  IF jsonb_array_length(r -> 'labels') > 0 THEN
    INSERT INTO _t VALUES ('box labels: Fifth Ave 26 boxes and York Street 8, numbered per customer',
        (SELECT count(*) FROM jsonb_array_elements(r -> 'labels') x WHERE x ->> 'customer_name' = 'FIFTH AVE FOODS' AND (x ->> 'box_count')::int = 26) = 26
        AND (SELECT count(*) FROM jsonb_array_elements(r -> 'labels') x WHERE x ->> 'customer_name' = 'YORK STREET CATERERS' AND (x ->> 'box_count')::int = 8) = 8);
    INSERT INTO _t VALUES ('box labels: 10 doz at 6 per bag make a bag of 6 and a bag of 4',
        (SELECT array_agg((x -> 'lines' -> 0 ->> 'quantity')::numeric ORDER BY (x ->> 'box_no')::int) FROM jsonb_array_elements(r -> 'labels') x
          WHERE x ->> 'department' = 'CT F-0802' AND x ->> 'box_name' = 'Small Paper Bag') = ARRAY[6, 4]::numeric[]);
    INSERT INTO _t VALUES ('box labels: what is left of several items shares one box while it fits (6 items in one AB6)',
        (SELECT jsonb_array_length(x -> 'lines') FROM jsonb_array_elements(r -> 'labels') x
          WHERE x ->> 'department' = 'BK F-3859 SAMPLES' AND x ->> 'box_name' = 'AB6') = 6);
    INSERT INTO _t VALUES ('packing labels: First / Last reprints only those label numbers (5 to 12 of Fifth Ave = 8 labels, still out of 26)',
        (SELECT count(*) = 8 AND bool_and((x ->> 'box_count')::int = 26 AND (x ->> 'box_no')::int BETWEEN 5 AND 12)
           FROM jsonb_array_elements(om_report_box_labels_get(200000000002, DATE '2026-11-23', DATE '2026-11-23', 'MORNING',
                  (SELECT array_agg(customer_id) FROM fnd_customers WHERE tenant_id = 200000000002 AND customer_name = 'FIFTH AVE FOODS'),
                  (SELECT jsonb_build_object(customer_id::text, jsonb_build_array(5, 12)) FROM fnd_customers WHERE tenant_id = 200000000002 AND customer_name = 'FIFTH AVE FOODS')) -> 'labels') x));
    INSERT INTO _t VALUES ('packing list: old dates list the issued invoices (Nov 23 AM: 8 customers)',
        jsonb_array_length(om_report_customers_get(200000000002, DATE '2026-11-23', DATE '2026-11-23', 'MORNING', 'INVOICE')) = 8);
    INSERT INTO _t VALUES ('packing labels: the customer list has route, stop and label counts (Fifth Ave 26, York 8)',
        (SELECT (c ->> 'label_count')::int FROM jsonb_array_elements(om_report_label_customers_get(200000000002, DATE '2026-11-23', DATE '2026-11-23', 'MORNING')) c WHERE c ->> 'customer_name' = 'FIFTH AVE FOODS') = 26
        AND (SELECT (c ->> 'label_count')::int FROM jsonb_array_elements(om_report_label_customers_get(200000000002, DATE '2026-11-23', DATE '2026-11-23', 'MORNING')) c WHERE c ->> 'customer_name' = 'YORK STREET CATERERS') = 8
        AND (SELECT c ->> 'route_name' IS NOT NULL AND c ->> 'stop_no' IS NOT NULL FROM jsonb_array_elements(om_report_label_customers_get(200000000002, DATE '2026-11-23', DATE '2026-11-23', 'MORNING')) c WHERE c ->> 'customer_name' = 'FIFTH AVE FOODS'));
    -- Bill of Lading on the same orders
    r := om_report_bill_of_lading_get(200000000002, DATE '2026-11-23', DATE '2026-11-23', 'MORNING',
           (SELECT array_agg(customer_id) FROM fnd_customers WHERE tenant_id = 200000000002 AND customer_name IN ('FIFTH AVE FOODS', 'YORK STREET CATERERS')));
    INSERT INTO _t VALUES ('bill of lading: one per customer with the Packing Labels bag count (Fifth Ave 26, York 8), route and stop',
        jsonb_array_length(r -> 'documents') = 2
        AND (SELECT (x ->> 'bag_count')::int FROM jsonb_array_elements(r -> 'documents') x WHERE x ->> 'customer_name' = 'FIFTH AVE FOODS') = 26
        AND (SELECT (x ->> 'bag_count')::int FROM jsonb_array_elements(r -> 'documents') x WHERE x ->> 'customer_name' = 'YORK STREET CATERERS') = 8
        AND (SELECT bool_and(x ->> 'route_name' IS NOT NULL AND x ->> 'stop_no' IS NOT NULL) FROM jsonb_array_elements(r -> 'documents') x));
    INSERT INTO _t VALUES ('bill of lading: no money anywhere, every line has a quantity, groups carry the order number',
        r::text !~ '"(unit_price|amount|subtotal|price)"'
        AND (SELECT bool_and(g ->> 'order_number' IS NOT NULL AND (ln ->> 'quantity')::numeric > 0)
               FROM jsonb_array_elements(r -> 'documents') x, jsonb_array_elements(x -> 'groups') g, jsonb_array_elements(g -> 'lines') ln));
  END IF;
  BEGIN PERFORM om_pack_boxes_build(200000000002, DATE '2026-11-23', DATE '2026-11-23', NULL, ARRAY[1::bigint]); d := false; EXCEPTION WHEN insufficient_privilege THEN d := true; END;
  INSERT INTO _t VALUES ('the bag split can''t be called directly by a signed-in user', d);
END $$;

-- the packer sees only Packing Labels and can't run the Baker's list
SELECT set_config('request.jwt.claims', json_build_object('role','authenticated','app_metadata',
  json_build_object('tenant_id', 200000000002, 'allowed_tenant_ids', json_build_array(200000000002), 'app_user_id', current_setting('t.packer')::bigint))::text, true);
DO $$
DECLARE r jsonb; d boolean;
BEGIN
  r := fnd_reports_get(200000000002, 'PRODUCTION');
  INSERT INTO _t VALUES ('a packer''s list holds only the reports their role allows', jsonb_array_length(r) = 1 AND r -> 0 ->> 'report_code' = 'packing-labels');
  BEGIN PERFORM om_report_bakers_get(200000000002, DATE '2026-10-30', DATE '2026-10-30', NULL, 1); d := false; EXCEPTION WHEN OTHERS THEN d := SQLERRM LIKE '%role does not allow%'; END;
  INSERT INTO _t VALUES ('the Baker''s list refuses a role without its area', d);
  BEGIN PERFORM om_report_category_packing_get(200000000002, DATE '2026-10-30', DATE '2026-10-30', NULL); d := false; EXCEPTION WHEN OTHERS THEN d := SQLERRM LIKE '%role does not allow%'; END;
  INSERT INTO _t VALUES ('so does Item Category Packing', d);
  BEGIN PERFORM om_report_labels_get(200000000002, DATE '2026-10-30', DATE '2026-10-30', NULL, ARRAY[current_setting('t.cust')::bigint]); d := true; EXCEPTION WHEN OTHERS THEN d := false; END;
  INSERT INTO _t VALUES ('Packing Labels runs for the packer', d);
  BEGIN PERFORM om_report_bill_of_lading_get(200000000002, DATE '2026-10-30', DATE '2026-10-30', NULL, ARRAY[current_setting('t.cust')::bigint]); d := false; EXCEPTION WHEN OTHERS THEN d := SQLERRM LIKE '%role does not allow%'; END;
  INSERT INTO _t VALUES ('the Bill of Lading refuses a role without its area', d);
  BEGIN PERFORM om_report_delivery_get(200000000002, DATE '2026-10-30', DATE '2026-10-30', NULL); d := false; EXCEPTION WHEN OTHERS THEN d := SQLERRM LIKE '%role does not allow%'; END;
  INSERT INTO _t VALUES ('so does the Route Delivery Report', d);
END $$;

RESET ROLE;
SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name AS result FROM _t;
DO $$
DECLARE bad int; total int;
BEGIN
  SELECT count(*) FILTER (WHERE NOT ok OR ok IS NULL), count(*) INTO bad, total FROM _t;
  IF bad > 0 THEN RAISE EXCEPTION '% of % report-catalog tests failed', bad, total; END IF;
  RAISE NOTICE 'all % report-catalog tests passed', total;
END $$;
ROLLBACK;
