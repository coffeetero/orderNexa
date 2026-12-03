-- ============================================================
-- Baker's postings and dough made (owner requests 2026-12-02; backlog 21). Local first; cloud only after approval.
-- Operations › Post Orders to Production is the baker's screen: the baker posts the doughs he is about to make (e.g. Brioche and
-- NJ Ciabatta together, their recipes being similar), then records the dough made (lb). Shipments and draft invoices (Packing,
-- Print Invoices, Post Orders to AR) are a separate step once all orders are in (om_production_prepare_shipments).
--   om_production_postings       one row per posting: its number (posting_no, per company), the production dates, the times
--                                (NULL = all) and the doughs (NULL = all) it covered, the basis (ORDERS = current actual,
--                                LAST_WEEK = the same weekday last week) and percentage, totals, who and when.
--   om_production_posting_lines  per posting, production date, time and dough: actual pieces and weight (orders then), the
--                                estimated dough (lb; basis x % or typed), the dough's batch weight then (lb) and batches.
--   om_production_posting_orders the orders (approved, current) that posting counted, per dough.
--   om_production_made           dough made in all (lb) per production day and dough, typed by the baker on the Now row; every
--                                entry kept, the latest counts; a posting shows the latest at its time. (Batches made, once
--                                doughs have recipes, = lb / the batch weight.)
--   om_production_estimates      Est. Dough (lb) the baker typed over the estimate, per production day and dough, for the basis
--                                and % it was typed under (another basis or % shows the computed estimate again). Every entry
--                                kept; the latest counts; NULL goes back to the computed estimate.
-- Local only so far: the tables were redefined while holding only test postings (DROP below; remove before the cloud).
-- Then apply: functions/om_production_postings.sql
-- ============================================================
DROP TABLE IF EXISTS bps.om_production_posting_orders, bps.om_production_posting_lines, bps.om_production_postings,
                     bps.om_production_batches, bps.om_production_made, bps.om_production_estimates;

CREATE TABLE IF NOT EXISTS bps.om_production_postings (
  posting_id       bigint PRIMARY KEY DEFAULT nextval('bps.fnd_entity_id_seq'),
  tenant_id        bigint NOT NULL REFERENCES bps.fnd_tenants(tenant_id) ON DELETE CASCADE,
  posting_no       integer NOT NULL,          -- 1, 2, 3… per company (om_production_posting_save)
  from_date        date   NOT NULL,
  to_date          date   NOT NULL,
  production_codes text[],                    -- NULL = all production times
  dough_codes      text[],                    -- NULL = all doughs ('' = items with no dough)
  basis            text   NOT NULL DEFAULT 'ORDERS' CONSTRAINT chk_om_production_postings_basis CHECK (basis IN ('ORDERS', 'LAST_WEEK')),
  pct              numeric(6,2) NOT NULL DEFAULT 100 CONSTRAINT chk_om_production_postings_pct CHECK (pct > 0 AND pct <= 500),
  order_count      integer NOT NULL DEFAULT 0,
  customer_count   integer NOT NULL DEFAULT 0,
  pieces           numeric(14,1) NOT NULL DEFAULT 0,   -- actual pieces then
  actual_weight_lb numeric(14,2) NOT NULL DEFAULT 0,   -- actual weight then
  weight_lb        numeric(14,2) NOT NULL DEFAULT 0,   -- estimated dough
  batches          numeric(12,2),             -- NULL when no dough in it has a recipe
  note             text,
  posted_at        timestamptz NOT NULL DEFAULT now(),
  posted_by        bigint,
  CONSTRAINT chk_om_production_postings_dates CHECK (to_date >= from_date)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_om_production_postings_no ON bps.om_production_postings (tenant_id, posting_no);
CREATE INDEX IF NOT EXISTS idx_om_production_postings_tenant_dates ON bps.om_production_postings (tenant_id, from_date, to_date);

CREATE TABLE IF NOT EXISTS bps.om_production_posting_lines (
  posting_id       bigint NOT NULL REFERENCES bps.om_production_postings(posting_id) ON DELETE CASCADE,
  tenant_id        bigint NOT NULL REFERENCES bps.fnd_tenants(tenant_id) ON DELETE CASCADE,
  production_date  date   NOT NULL,
  production_code  text   NOT NULL DEFAULT '',  -- '' = orders with no production code
  dough_code       text   NOT NULL DEFAULT '',  -- '' = items with no dough
  actual_pieces    numeric(14,1) NOT NULL DEFAULT 0,  -- pieces ordered then (approved orders; items sold by piece or dozen)
  actual_weight_lb numeric(14,2) NOT NULL DEFAULT 0,  -- their weight
  weight_lb        numeric(14,2) NOT NULL,            -- estimated dough (basis x %, or what the baker typed)
  batch_lb         numeric(12,3),             -- the dough recipe's base batch after loss, NULL when there is no recipe
  batches          numeric(12,2),
  PRIMARY KEY (posting_id, production_date, production_code, dough_code)
);

CREATE TABLE IF NOT EXISTS bps.om_production_posting_orders (
  posting_id       bigint NOT NULL REFERENCES bps.om_production_postings(posting_id) ON DELETE CASCADE,
  tenant_id        bigint NOT NULL REFERENCES bps.fnd_tenants(tenant_id) ON DELETE CASCADE,
  order_id         bigint NOT NULL,
  customer_id      bigint,
  dough_code       text   NOT NULL DEFAULT '',
  PRIMARY KEY (posting_id, order_id, dough_code)
);

CREATE TABLE IF NOT EXISTS bps.om_production_made (
  made_entry_id    bigint PRIMARY KEY DEFAULT nextval('bps.fnd_entity_id_seq'),
  tenant_id        bigint NOT NULL REFERENCES bps.fnd_tenants(tenant_id) ON DELETE CASCADE,
  production_date  date   NOT NULL,
  dough_code       text   NOT NULL,
  weight_lb        numeric(10,2) NOT NULL CONSTRAINT chk_om_production_made_lb CHECK (weight_lb >= 0 AND weight_lb <= 99999),
  recorded_at      timestamptz NOT NULL DEFAULT now(),
  recorded_by      bigint
);
CREATE TABLE IF NOT EXISTS bps.om_production_estimates (
  estimate_entry_id bigint PRIMARY KEY DEFAULT nextval('bps.fnd_entity_id_seq'),
  tenant_id        bigint NOT NULL REFERENCES bps.fnd_tenants(tenant_id) ON DELETE CASCADE,
  production_date  date   NOT NULL,
  dough_code       text   NOT NULL,
  basis            text   NOT NULL CONSTRAINT chk_om_production_estimates_basis CHECK (basis IN ('ORDERS', 'LAST_WEEK')),
  pct              numeric(6,2) NOT NULL,
  weight_lb        numeric(10,2) CONSTRAINT chk_om_production_estimates_lb CHECK (weight_lb >= 0 AND weight_lb <= 99999),  -- NULL = back to the computed estimate
  recorded_at      timestamptz NOT NULL DEFAULT now(),
  recorded_by      bigint
);
CREATE INDEX IF NOT EXISTS idx_om_production_estimates_slot ON bps.om_production_estimates (tenant_id, production_date, dough_code, recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_om_production_made_slot ON bps.om_production_made (tenant_id, production_date, dough_code, recorded_at DESC);

COMMENT ON TABLE bps.om_production_postings IS 'Each baker posting: dates, times, doughs, basis, percentage, totals, who and when.';
COMMENT ON TABLE bps.om_production_posting_lines IS 'Per posting: actual pieces and weight, estimated dough and batches per production date, time and dough.';
COMMENT ON TABLE bps.om_production_posting_orders IS 'Per posting: the orders it counted, per dough.';
COMMENT ON TABLE bps.om_production_made IS 'Dough made in all (lb) per production day and dough; every entry kept, the latest counts.';
COMMENT ON TABLE bps.om_production_estimates IS 'Est. Dough (lb) typed by the baker per production day, dough, basis and %; every entry kept, the latest counts.';

-- ── row security: the screen goes through the om_production_* functions; direct reads for Post Orders to Production users ──
ALTER TABLE bps.om_production_postings ENABLE ROW LEVEL SECURITY;
ALTER TABLE bps.om_production_posting_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE bps.om_production_posting_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE bps.om_production_made ENABLE ROW LEVEL SECURITY;
ALTER TABLE bps.om_production_estimates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bps.om_production_postings, bps.om_production_posting_lines, bps.om_production_posting_orders, bps.om_production_made, bps.om_production_estimates FROM anon, authenticated;
GRANT SELECT ON bps.om_production_postings, bps.om_production_posting_lines, bps.om_production_posting_orders, bps.om_production_made, bps.om_production_estimates TO authenticated;
GRANT ALL ON bps.om_production_postings, bps.om_production_posting_lines, bps.om_production_posting_orders, bps.om_production_made, bps.om_production_estimates TO bps_dev;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['om_production_postings', 'om_production_posting_lines', 'om_production_posting_orders', 'om_production_made', 'om_production_estimates'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON bps.%I', 'pol_' || t || '_read', t);
    EXECUTE format('CREATE POLICY %I ON bps.%I FOR SELECT TO authenticated USING ((SELECT bps.fnd_is_trusted()) OR (tenant_id = (SELECT bps.fnd_active_tenant_id()) AND (SELECT bps.fnd_has_access_any(''{production.process}''::text[], ''R''))))',
                   'pol_' || t || '_read', t);
  END LOOP;
END $$;
