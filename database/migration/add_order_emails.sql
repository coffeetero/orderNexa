-- ============================================================
-- Email orders phase 2: intake (backlog 20; owner go-ahead 2026-12-01). LOCAL ONLY until the owner approves it for the cloud.
--   om_order_inbox_addresses   the addresses a tenant receives order emails at: the given <slug>@orders.ordernexa.com and
--                              the tenant's own mailboxes that forward to it. The address an email was sent to decides the tenant.
--   om_inbound_emails          one row per email Postmark posts to /api/email/inbound (message_id unique: retries never
--                              import twice). HOLD = sender not approved for any customer (no reply; deleted after 30 days).
--   om_inbound_email_attachments  each attachment, its file in the private Storage bucket order-emails, and an order file
--                              read by the website (order_file: { layout, file_total, rows }) or why it could not be read.
--   om_order_imports.inbound_email_id  the email an import came from.
--   fnd_contact_points.can_send_orders  an EMAIL address approved to send orders for its customer.
-- Then apply: functions/fnd_contacts_save.sql, fnd_contacts_get.sql, om_inbound_emails.sql, om_order_inbox_addresses.sql,
--   om_order_import_get.sql, om_order_imports_get.sql
-- ============================================================
CREATE TABLE IF NOT EXISTS bps.om_order_inbox_addresses (
  inbox_address_id bigint PRIMARY KEY DEFAULT nextval('bps.fnd_entity_id_seq'),
  tenant_id        bigint NOT NULL REFERENCES bps.fnd_tenants(tenant_id) ON DELETE CASCADE,
  email_address    text   NOT NULL CONSTRAINT chk_om_order_inbox_addresses_lower CHECK (email_address = lower(btrim(email_address)) AND email_address LIKE '%_@_%'),
  is_given         boolean NOT NULL DEFAULT false,
  last_email_at    timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  created_by       bigint,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  updated_by       bigint,
  CONSTRAINT uq_om_order_inbox_addresses UNIQUE (email_address)
);
CREATE INDEX IF NOT EXISTS idx_om_order_inbox_addresses_tenant ON bps.om_order_inbox_addresses (tenant_id);

CREATE TABLE IF NOT EXISTS bps.om_inbound_emails (
  inbound_email_id bigint PRIMARY KEY DEFAULT nextval('bps.fnd_entity_id_seq'),
  tenant_id        bigint NOT NULL REFERENCES bps.fnd_tenants(tenant_id) ON DELETE CASCADE,
  message_id       text   NOT NULL,
  from_address     text   NOT NULL,
  from_name        text,
  to_address       text,
  recipients       text[] NOT NULL DEFAULT '{}',
  subject          text,
  subject_date     date,
  received_at      timestamptz NOT NULL DEFAULT now(),
  text_body        text,
  customer_id      bigint REFERENCES bps.fnd_customers(customer_id),
  email_status     text   NOT NULL CONSTRAINT chk_om_inbound_emails_status CHECK (email_status IN ('HOLD', 'IMPORTED', 'REFUSED', 'NO_FILE')),
  issue            text,
  after_cutoff     boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  updated_by       bigint,
  CONSTRAINT uq_om_inbound_emails_message UNIQUE (message_id)
);
CREATE INDEX IF NOT EXISTS idx_om_inbound_emails_tenant ON bps.om_inbound_emails (tenant_id, received_at DESC);

CREATE TABLE IF NOT EXISTS bps.om_inbound_email_attachments (
  attachment_id    bigint PRIMARY KEY DEFAULT nextval('bps.fnd_entity_id_seq'),
  tenant_id        bigint NOT NULL REFERENCES bps.fnd_tenants(tenant_id) ON DELETE CASCADE,
  inbound_email_id bigint NOT NULL REFERENCES bps.om_inbound_emails(inbound_email_id) ON DELETE CASCADE,
  file_name        text   NOT NULL,
  content_type     text,
  size_bytes       integer,
  storage_path     text,
  order_file       jsonb,
  read_error       text,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_om_inbound_email_attachments_email ON bps.om_inbound_email_attachments (inbound_email_id);

ALTER TABLE bps.om_order_imports
  ADD COLUMN IF NOT EXISTS inbound_email_id bigint REFERENCES bps.om_inbound_emails(inbound_email_id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_om_order_imports_email ON bps.om_order_imports (inbound_email_id) WHERE inbound_email_id IS NOT NULL;

ALTER TABLE bps.fnd_contact_points ADD COLUMN IF NOT EXISTS can_send_orders boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN bps.fnd_contact_points.can_send_orders IS 'EMAIL only: orders emailed from this address are imported for the contact''s customer (backlog 20).';

-- every tenant gets its given address (<slug>@orders.ordernexa.com)
INSERT INTO bps.om_order_inbox_addresses (tenant_id, email_address, is_given)
SELECT tenant_id, lower(tenant_slug) || '@orders.ordernexa.com', true FROM bps.fnd_tenants WHERE tenant_slug IS NOT NULL
ON CONFLICT (email_address) DO NOTHING;

-- ── row security: staff with order entry access read and work the emails; settings writers change the addresses ──
ALTER TABLE bps.om_order_inbox_addresses ENABLE ROW LEVEL SECURITY;
ALTER TABLE bps.om_inbound_emails ENABLE ROW LEVEL SECURITY;
ALTER TABLE bps.om_inbound_email_attachments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bps.om_order_inbox_addresses, bps.om_inbound_emails, bps.om_inbound_email_attachments FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON bps.om_order_inbox_addresses, bps.om_inbound_emails, bps.om_inbound_email_attachments TO authenticated;
GRANT ALL ON bps.om_order_inbox_addresses, bps.om_inbound_emails, bps.om_inbound_email_attachments TO bps_dev;

DROP POLICY IF EXISTS pol_om_order_inbox_addresses_read ON bps.om_order_inbox_addresses;
CREATE POLICY pol_om_order_inbox_addresses_read ON bps.om_order_inbox_addresses FOR SELECT TO authenticated USING (
  (SELECT bps.fnd_is_trusted()) OR (tenant_id = (SELECT bps.fnd_active_tenant_id())
    AND (SELECT bps.fnd_has_access_any('{orders.enter,orders.manage,admin.channels}'::text[], 'R'))));
DROP POLICY IF EXISTS pol_om_order_inbox_addresses_write ON bps.om_order_inbox_addresses;
CREATE POLICY pol_om_order_inbox_addresses_write ON bps.om_order_inbox_addresses FOR ALL TO authenticated USING (
  (SELECT bps.fnd_is_trusted()) OR (tenant_id = (SELECT bps.fnd_active_tenant_id())
    AND (SELECT bps.fnd_has_access_any('{admin.channels}'::text[], 'W'))))
  WITH CHECK ((SELECT bps.fnd_is_trusted()) OR (tenant_id = (SELECT bps.fnd_active_tenant_id())
    AND (SELECT bps.fnd_has_access_any('{admin.channels}'::text[], 'W'))));

DROP POLICY IF EXISTS pol_om_inbound_emails_read ON bps.om_inbound_emails;
CREATE POLICY pol_om_inbound_emails_read ON bps.om_inbound_emails FOR SELECT TO authenticated USING (
  (SELECT bps.fnd_is_trusted()) OR (tenant_id = (SELECT bps.fnd_active_tenant_id())
    AND (SELECT bps.fnd_has_access_any('{orders.enter,orders.manage}'::text[], 'R'))));
DROP POLICY IF EXISTS pol_om_inbound_emails_write ON bps.om_inbound_emails;
CREATE POLICY pol_om_inbound_emails_write ON bps.om_inbound_emails FOR ALL TO authenticated USING (
  (SELECT bps.fnd_is_trusted()) OR (tenant_id = (SELECT bps.fnd_active_tenant_id())
    AND (SELECT bps.fnd_has_access_any('{orders.enter,orders.manage}'::text[], 'W'))))
  WITH CHECK ((SELECT bps.fnd_is_trusted()) OR (tenant_id = (SELECT bps.fnd_active_tenant_id())
    AND (SELECT bps.fnd_has_access_any('{orders.enter,orders.manage}'::text[], 'W'))));

DROP POLICY IF EXISTS pol_om_inbound_email_attachments_read ON bps.om_inbound_email_attachments;
CREATE POLICY pol_om_inbound_email_attachments_read ON bps.om_inbound_email_attachments FOR SELECT TO authenticated USING (
  (SELECT bps.fnd_is_trusted()) OR (tenant_id = (SELECT bps.fnd_active_tenant_id())
    AND (SELECT bps.fnd_has_access_any('{orders.enter,orders.manage}'::text[], 'R'))));
DROP POLICY IF EXISTS pol_om_inbound_email_attachments_write ON bps.om_inbound_email_attachments;
CREATE POLICY pol_om_inbound_email_attachments_write ON bps.om_inbound_email_attachments FOR ALL TO authenticated USING (
  (SELECT bps.fnd_is_trusted()) OR (tenant_id = (SELECT bps.fnd_active_tenant_id())
    AND (SELECT bps.fnd_has_access_any('{orders.enter,orders.manage}'::text[], 'W'))))
  WITH CHECK ((SELECT bps.fnd_is_trusted()) OR (tenant_id = (SELECT bps.fnd_active_tenant_id())
    AND (SELECT bps.fnd_has_access_any('{orders.enter,orders.manage}'::text[], 'W'))));

-- private bucket, no storage policies: only the server (service role) reads and writes it
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('order-emails', 'order-emails', false, 10485760)
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit;
