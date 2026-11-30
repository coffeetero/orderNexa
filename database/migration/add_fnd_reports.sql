-- ============================================================
-- Report catalog (owner decisions 2026-11-29): every report is a row in fnd_reports, not a lookup code and not hard-coded.
--   - Seeded (system) reports have no tenant (tenant_id NULL): every company gets them; they can't be changed, only copied
--     (copies are tenant reports, step 2 in docs/backlog.md section 17).
--   - Each report has its own access area (fnd_areas, module "Production Reports"), so Admin › Company Roles shows one
--     checkbox per report; a user sees and runs only the reports their roles allow. Everything is granted through roles.
--   - Groups (Baker's, Packing, Routing, Invoicing) are for display only: group_name and group_order on the report.
--   - run_kind / run_list: how the Production Reports screen runs a system report.
--   - fnd_report_parameters: each report's inputs (date range, production code, customer list…), drawn by the screen in
--     order; types come from a fixed list the screen knows how to draw (add a type there and here together).
-- Replaces the areas production.report, production.packaging and production.labels: roles that had them get the new
-- report areas (Baker's lists, packing reports, labels), then the old areas are removed.
-- Reading: seeded rows to everyone signed in, tenant rows to the tenant. Changing: tenant rows only (Application Settings).
-- Then load: database/functions/fnd_reports_get.sql and the report functions (they check the report's area).
-- ============================================================
SET search_path = bps, public;

CREATE TABLE IF NOT EXISTS bps.fnd_reports (
  report_id       bigint PRIMARY KEY DEFAULT nextval('bps.fnd_entity_id_seq'),
  tenant_id       bigint REFERENCES bps.fnd_tenants(tenant_id) ON DELETE CASCADE,
  report_code     text   NOT NULL CONSTRAINT chk_fnd_reports_code CHECK (report_code ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  report_name     text   NOT NULL CONSTRAINT chk_fnd_reports_name CHECK (btrim(report_name) <> '' AND length(report_name) <= 80),
  description     text,
  hub             text   NOT NULL DEFAULT 'PRODUCTION' CONSTRAINT chk_fnd_reports_hub CHECK (hub IN ('PRODUCTION')),
  group_name      text   NOT NULL,
  group_order     integer NOT NULL DEFAULT 0,
  sort_order      integer NOT NULL DEFAULT 0,
  kind            text   NOT NULL CONSTRAINT chk_fnd_reports_kind CHECK (kind IN ('SYSTEM', 'CUSTOM')),
  run_kind        text,
  run_list        integer,
  area_key        text   NOT NULL REFERENCES bps.fnd_areas(area_key),
  definition      jsonb,
  copied_from_report_id bigint REFERENCES bps.fnd_reports(report_id) ON DELETE SET NULL,
  is_active       boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      bigint,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  updated_by      bigint,
  CONSTRAINT chk_fnd_reports_system CHECK (kind <> 'SYSTEM' OR (tenant_id IS NULL AND run_kind IS NOT NULL)),
  CONSTRAINT chk_fnd_reports_custom CHECK (kind <> 'CUSTOM' OR tenant_id IS NOT NULL)
);
COMMENT ON TABLE bps.fnd_reports IS 'Report catalog: seeded system reports (tenant_id NULL, unchangeable) and tenant reports. Each report has its own access area.';
CREATE UNIQUE INDEX IF NOT EXISTS uq_fnd_reports_code ON bps.fnd_reports (COALESCE(tenant_id, 0), report_code);

DROP TRIGGER IF EXISTS trg_fnd_reports_set_updated ON bps.fnd_reports;
CREATE TRIGGER trg_fnd_reports_set_updated BEFORE UPDATE ON bps.fnd_reports FOR EACH ROW EXECUTE FUNCTION bps.fn_set_updated_at_ts_only();

ALTER TABLE bps.fnd_reports ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON bps.fnd_reports TO authenticated;
DROP POLICY IF EXISTS pol_fnd_reports_read ON bps.fnd_reports;
CREATE POLICY pol_fnd_reports_read ON bps.fnd_reports FOR SELECT TO authenticated USING (
  tenant_id IS NULL OR (SELECT bps.fnd_is_trusted()) OR (tenant_id = (SELECT bps.fnd_active_tenant_id()) AND (SELECT bps.fnd_has_any_access('R'))));
DROP POLICY IF EXISTS pol_fnd_reports_write ON bps.fnd_reports;
CREATE POLICY pol_fnd_reports_write ON bps.fnd_reports FOR ALL TO authenticated
  USING ((SELECT bps.fnd_is_trusted()) OR (tenant_id IS NOT NULL AND tenant_id = (SELECT bps.fnd_active_tenant_id())
         AND (SELECT bps.fnd_has_access('admin.production', 'W'))))
  WITH CHECK ((SELECT bps.fnd_is_trusted()) OR (tenant_id IS NOT NULL AND tenant_id = (SELECT bps.fnd_active_tenant_id())
         AND (SELECT bps.fnd_has_access('admin.production', 'W'))));

-- one access area per seeded report (Admin › Company Roles shows a checkbox for each)
INSERT INTO bps.fnd_areas (area_key, module, area_name, audience, display_order) VALUES
  ('reports.bakers-list-1',        'Production Reports', 'Baker''s Production List #1',        'TENANT', 210),
  ('reports.bakers-list-2',        'Production Reports', 'Baker''s Production List #2',        'TENANT', 211),
  ('reports.packing-list',         'Production Reports', 'Packing List',                       'TENANT', 212),
  ('reports.item-packing-summary', 'Production Reports', 'Item Packing Summary',               'TENANT', 213),
  ('reports.packing-manager',      'Production Reports', 'Packing Manager''s List',            'TENANT', 214),
  ('reports.category-packing',     'Production Reports', 'Item Category Packing by Customer',  'TENANT', 215),
  ('reports.packing-labels',       'Production Reports', 'Packing Labels',                     'TENANT', 216),
  ('reports.print-invoices',       'Production Reports', 'Print Invoices',                     'TENANT', 217),
  ('reports.bill-of-lading',       'Production Reports', 'Bill of Lading',                     'TENANT', 218),
  ('reports.delivery-report',      'Production Reports', 'Route Delivery Report',              'TENANT', 219)
ON CONFLICT (area_key) DO UPDATE SET module = EXCLUDED.module, area_name = EXCLUDED.area_name, display_order = EXCLUDED.display_order;

INSERT INTO bps.fnd_reports (tenant_id, report_code, report_name, description, group_name, group_order, sort_order, kind,
                             run_kind, run_list, area_key) VALUES
  (NULL, 'bakers-list-1', 'Baker''s Production List #1',
   'All production times together (or one), grouped by dough, then shape and weight, in two columns. Printing records the print time, so a later change to an order is flagged.',
   'Baker''s', 10, 10, 'SYSTEM', 'bakers', 1, 'reports.bakers-list-1'),
  (NULL, 'bakers-list-2', 'Baker''s Production List #2',
   'By dough, then production time (AM, PM…), then shape and weight, with each item''s machine setting. Printing records the print time, so a later change to an order is flagged.',
   'Baker''s', 10, 20, 'SYSTEM', 'bakers', 2, 'reports.bakers-list-2'),
  (NULL, 'packing-list', 'Packing List',
   'The invoice that goes in the bag, with orders grouped by department or event. Drafts from Post Orders to Production print without a number (Post Orders to AR numbers them); issued invoices, including the old system''s, print with theirs. Printing only records that the list was printed.',
   'Packing', 20, 10, 'SYSTEM', 'packaging', NULL, 'reports.packing-list'),
  (NULL, 'bill-of-lading', 'Bill of Lading',
   'The invoice layout without prices, from the approved orders (prints before Post Orders to AR): one per customer, production date and time, in route stop order, with the orders grouped by department or event, the route, stop and driver, the bag and box count (as on the Packing Labels) and lines for the receiver''s name, signature and time. Printing changes nothing.',
   'Packing', 20, 15, 'SYSTEM', 'bill_of_lading', NULL, 'reports.bill-of-lading'),
  (NULL, 'item-packing-summary', 'Item Packing Summary',
   'One card per item and production time: recipes (1 lb of dough each), full trays and items left, from the items sold, with Scooper and Mixer sign-off lines. Only items whose category requires baking.',
   'Packing', 20, 20, 'SYSTEM', 'item_packing', NULL, 'reports.item-packing-summary'),
  (NULL, 'packing-manager', 'Packing Manager''s List',
   'The bags and cake boxes to prepare, by box department, route and stop: per order, quantity ÷ the item''s box capacity, rounded up. Only boxes with a packing department (set on the box) are counted.',
   'Packing', 20, 30, 'SYSTEM', 'packing_manager', NULL, 'reports.packing-manager'),
  (NULL, 'category-packing', 'Item Category Packing by Customer',
   'One page per customer, in route stop order: each item and the total ordered, all the customer''s orders and departments together. Only items whose category requires packing.',
   'Packing', 20, 40, 'SYSTEM', 'category_packing', NULL, 'reports.category-packing'),
  (NULL, 'packing-labels', 'Packing Labels',
   'One label per bag or box (the old BPS labels): the department or event and customer, the items in it (more continue on a "…" label), the bag type, its number for the customer (3/26), the date and time, the route and the stop. Items are split into bags by each item''s capacity; what is left of several items going into the same bag type shares a bag while it fits. Pick the label stock, the customers, and which labels to print (First / Last, to reprint some). Print at actual size (100%).',
   'Packing', 20, 50, 'SYSTEM', 'box_labels', NULL, 'reports.packing-labels'),   -- Labels group folded into Packing (2026-11-30)
  (NULL, 'delivery-report', 'Route Delivery Report',
   'The driver''s sheet: stops by delivery date and route with their invoices and items. Own-fleet deliveries only; needs the orders posted to production. Printing records the print time.',
   'Routing', 30, 10, 'SYSTEM', 'delivery', NULL, 'reports.delivery-report'),
  (NULL, 'print-invoices', 'Print Invoices',
   'The customers'' invoices for these production dates, in the old BPS invoice layout, grouped by department or event. Issued invoices only (old and new); printing changes nothing.',
   'Invoicing', 40, 10, 'SYSTEM', 'invoices', NULL, 'reports.print-invoices')
ON CONFLICT (COALESCE(tenant_id, 0), report_code) DO UPDATE SET
  report_name = EXCLUDED.report_name, description = EXCLUDED.description, group_name = EXCLUDED.group_name,
  group_order = EXCLUDED.group_order, sort_order = EXCLUDED.sort_order, run_kind = EXCLUDED.run_kind, run_list = EXCLUDED.run_list,
  area_key = EXCLUDED.area_key;

-- ---------- report inputs ----------
CREATE TABLE IF NOT EXISTS bps.fnd_report_parameters (
  parameter_id    bigint PRIMARY KEY DEFAULT nextval('bps.fnd_entity_id_seq'),
  report_id       bigint NOT NULL REFERENCES bps.fnd_reports(report_id) ON DELETE CASCADE,
  sort_order      integer NOT NULL DEFAULT 0,
  param_key       text   NOT NULL CONSTRAINT chk_fnd_report_parameters_key CHECK (param_key ~ '^[a-z][a-z0-9_]{0,29}$'),
  param_type      text   NOT NULL CONSTRAINT chk_fnd_report_parameters_type CHECK (param_type IN ('DATE_RANGE', 'PRODUCTION_CODE', 'CUSTOMER_LIST', 'LABEL_STOCK')),
  label           text   NOT NULL CONSTRAINT chk_fnd_report_parameters_label CHECK (btrim(label) <> '' AND length(label) <= 60),
  is_required     boolean NOT NULL DEFAULT false,
  default_rule    text   CONSTRAINT chk_fnd_report_parameters_default CHECK (default_rule IN ('TOMORROW', 'TODAY', 'ALL')),
  customer_basis  text   CONSTRAINT chk_fnd_report_parameters_basis CHECK (customer_basis IN ('ORDER', 'INVOICE', 'PRINT', 'LABELS')),
  list_label      text,
  default_value   text,
  CONSTRAINT uq_fnd_report_parameters UNIQUE (report_id, param_key),
  CONSTRAINT chk_fnd_report_parameters_customers CHECK ((param_type = 'CUSTOMER_LIST') = (customer_basis IS NOT NULL))
);
ALTER TABLE bps.fnd_report_parameters DROP CONSTRAINT IF EXISTS chk_fnd_report_parameters_basis;
ALTER TABLE bps.fnd_report_parameters ADD CONSTRAINT chk_fnd_report_parameters_basis CHECK (customer_basis IN ('ORDER', 'INVOICE', 'PRINT', 'LABELS'));
COMMENT ON TABLE bps.fnd_report_parameters IS 'Each report''s inputs, in order. param_type is one of the input kinds the Production Reports screen draws.';
COMMENT ON COLUMN bps.fnd_report_parameters.default_rule IS 'TOMORROW / TODAY for dates, ALL for a production code (no code picked).';
COMMENT ON COLUMN bps.fnd_report_parameters.customer_basis IS 'CUSTOMER_LIST only: list customers by their orders (ORDER), invoices (INVOICE), or with their label counts, route and stop (LABELS).';
COMMENT ON COLUMN bps.fnd_report_parameters.default_value IS 'LABEL_STOCK: the stock picked by default (AVERY_5160, AVERY_5162, AVERY_5163, DOT_MATRIX_3_5).';

ALTER TABLE bps.fnd_report_parameters ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON bps.fnd_report_parameters TO authenticated;
DROP POLICY IF EXISTS pol_fnd_report_parameters_read ON bps.fnd_report_parameters;
CREATE POLICY pol_fnd_report_parameters_read ON bps.fnd_report_parameters FOR SELECT TO authenticated USING (
  EXISTS (SELECT 1 FROM bps.fnd_reports r WHERE r.report_id = fnd_report_parameters.report_id));   -- as its report (fnd_reports RLS)
DROP POLICY IF EXISTS pol_fnd_report_parameters_write ON bps.fnd_report_parameters;
CREATE POLICY pol_fnd_report_parameters_write ON bps.fnd_report_parameters FOR ALL TO authenticated
  USING ((SELECT bps.fnd_is_trusted()) OR EXISTS (SELECT 1 FROM bps.fnd_reports r WHERE r.report_id = fnd_report_parameters.report_id
         AND r.tenant_id IS NOT NULL AND r.tenant_id = (SELECT bps.fnd_active_tenant_id()) AND (SELECT bps.fnd_has_access('admin.production', 'W'))))
  WITH CHECK ((SELECT bps.fnd_is_trusted()) OR EXISTS (SELECT 1 FROM bps.fnd_reports r WHERE r.report_id = fnd_report_parameters.report_id
         AND r.tenant_id IS NOT NULL AND r.tenant_id = (SELECT bps.fnd_active_tenant_id()) AND (SELECT bps.fnd_has_access('admin.production', 'W'))));

-- the seeded reports' inputs: every one takes production dates and an optional production code; the Packing List and the
-- labels also take customers picked from a list (by invoices / by orders)
INSERT INTO bps.fnd_report_parameters (report_id, sort_order, param_key, param_type, label, is_required, default_rule, customer_basis, list_label, default_value)
SELECT r.report_id, p.ord, p.k, p.t, p.l, p.req, p.def, p.basis, p.lst, p.dv
  FROM bps.fnd_reports r
  JOIN (VALUES
    (NULL::text, 10, 'dates',           'DATE_RANGE',      'Production dates', true,  'TOMORROW', NULL::text, NULL::text, NULL::text),
    (NULL,       20, 'production_code', 'PRODUCTION_CODE', 'Production code',  false, 'ALL',      NULL,       NULL,       NULL),
    ('packing-list',   30, 'customers',   'CUSTOMER_LIST', 'Customers',        true,  NULL,       'INVOICE',  'Invoices', NULL),
    ('packing-labels', 25, 'label_stock', 'LABEL_STOCK',   'Label stock',      true,  NULL,       NULL,       NULL,       'AVERY_5160'),
    ('packing-labels', 30, 'customers',   'CUSTOMER_LIST', 'Customers',        true,  NULL,       'LABELS',   'Labels',   NULL),
    ('print-invoices', 30, 'customers',   'CUSTOMER_LIST', 'Customers',        true,  NULL,       'PRINT',    'Invoices', NULL),
    ('bill-of-lading', 30, 'customers',   'CUSTOMER_LIST', 'Customers',        true,  NULL,       'ORDER',    'Orders',   NULL)
  ) p(code, ord, k, t, l, req, def, basis, lst, dv) ON p.code IS NULL OR p.code = r.report_code
 WHERE r.tenant_id IS NULL
ON CONFLICT (report_id, param_key) DO UPDATE SET sort_order = EXCLUDED.sort_order, param_type = EXCLUDED.param_type, label = EXCLUDED.label,
  is_required = EXCLUDED.is_required, default_rule = EXCLUDED.default_rule, customer_basis = EXCLUDED.customer_basis, list_label = EXCLUDED.list_label,
  default_value = EXCLUDED.default_value;

-- Box Labels was folded into Packing Labels (owner decision 2026-11-29)
DELETE FROM bps.fnd_reports WHERE tenant_id IS NULL AND report_code = 'box-labels';
DELETE FROM bps.fnd_role_area_access WHERE area_key = 'reports.box-labels';
DELETE FROM bps.fnd_areas WHERE area_key = 'reports.box-labels';

-- roles that had the old report areas get the new ones with the same rights, then the old areas go
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM bps.fnd_areas WHERE area_key IN ('production.report', 'production.packaging', 'production.labels')) THEN
    INSERT INTO bps.fnd_role_area_access (tenant_id, role_id, area_key, can_read, can_write, can_approve, can_void, can_delete)
    SELECT a.tenant_id, a.role_id, m.new_key, a.can_read, a.can_write, a.can_approve, a.can_void, a.can_delete
      FROM bps.fnd_role_area_access a
      JOIN (VALUES ('production.report', 'reports.bakers-list-1'), ('production.report', 'reports.bakers-list-2'),
                   ('production.packaging', 'reports.packing-list'), ('production.packaging', 'reports.item-packing-summary'),
                   ('production.packaging', 'reports.packing-manager'), ('production.packaging', 'reports.category-packing'),
                   ('production.labels', 'reports.packing-labels')) m(old_key, new_key) ON m.old_key = a.area_key
    ON CONFLICT (role_id, area_key) DO NOTHING;
    DELETE FROM bps.fnd_role_area_access WHERE area_key IN ('production.report', 'production.packaging', 'production.labels');
    DELETE FROM bps.fnd_areas WHERE area_key IN ('production.report', 'production.packaging', 'production.labels');
  END IF;
END $$;

-- Bill of Lading (2026-11-29): roles that print the Packing List get it too, once (later changes in Company Roles stay)
INSERT INTO bps.fnd_role_area_access (tenant_id, role_id, area_key, can_read, can_write, can_approve, can_void, can_delete)
SELECT a.tenant_id, a.role_id, 'reports.bill-of-lading', a.can_read, a.can_write, a.can_approve, a.can_void, a.can_delete
  FROM bps.fnd_role_area_access a
 WHERE a.area_key = 'reports.packing-list'
   AND NOT EXISTS (SELECT 1 FROM bps.fnd_role_area_access x WHERE x.area_key = 'reports.bill-of-lading')
ON CONFLICT (role_id, area_key) DO NOTHING;

-- Route Delivery Report (moved into Production Reports 2026-11-30): every staff user could print it, so every company role
-- gets it, once (later changes in Company Roles stay)
INSERT INTO bps.fnd_role_area_access (tenant_id, role_id, area_key, can_read)
SELECT r.tenant_id, r.role_id, 'reports.delivery-report', true
  FROM bps.fnd_roles r
 WHERE r.tenant_id IS NOT NULL AND r.role_audience = 'TENANT'
   AND NOT EXISTS (SELECT 1 FROM bps.fnd_role_area_access x WHERE x.area_key = 'reports.delivery-report')
ON CONFLICT (role_id, area_key) DO NOTHING;

-- system roles (Company Administrator) get every area, the new ones included
DO $$ DECLARE t record; BEGIN
  FOR t IN SELECT tenant_id FROM bps.fnd_tenants LOOP PERFORM bps.fnd_tenant_access_seed(t.tenant_id); END LOOP;
END $$;
