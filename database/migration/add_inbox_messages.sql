-- ============================================================
-- Inbox (owner approved 2026-12-02, cloud included): one place for messages people read and answer.
--   fnd_inbox_topics    each company's "What is this about?" list. A topic says who gets its messages (send_to: one or
--                       more emails, comma separated; empty = the company's "Replies go to" address) and, optionally,
--                       the staff member it is assigned to. for_website / for_portal: which form lists it.
--                       asks_order_number: the form asks for the existing order number (every topic but New Account Inquiry).
--                       requires_company: Company is required (every topic but New Account Inquiry and Other / not sure).
--                       The form opens on the first topic (display_order).
--   fnd_inbox_messages  one row per message: website Contact us now (source WEBSITE), customer portal later (PORTAL,
--                       with customer_id / user_id). parent_message_id is for reply threads later. client_ip_hash limits
--                       how often one address may send (spam); the raw IP is never stored. The sender may say they are a
--                       current customer (customer_id: the customer whose registered email matches the sender's, so "Known
--                       contact"), give an existing order number (order_reference; an order number, not a PO or invoice
--                       number, which can cover many orders), and choose how to be answered (reply_preference EMAIL or
--                       CALL, with best_time_to_call).
--   fnd_inbox_topic_roles  the roles who see a topic's messages in Organizer › Inbox (with the staff member a message is
--                       assigned to and company administrators; a topic with no roles: administrators only).
-- Messages that code processes (order emails, vendor invoices) keep their own tables.
-- New access area organizer.inbox (Organizer › Inbox; granted to the Company Administrator role by fnd_tenant_access_seed).
-- The topics are set up in Admin › Company Settings › Inbox Topics (admin.channels).
-- Then apply: functions/fnd_inbox_messages.sql, functions/fnd_inbox.sql
-- ============================================================
INSERT INTO bps.fnd_areas (area_key, module, area_name, audience, display_order)
VALUES ('organizer.inbox', 'Organizer', 'Inbox', 'TENANT', 725)
ON CONFLICT (area_key) DO NOTHING;
DO $$ DECLARE t record; BEGIN
  FOR t IN SELECT tenant_id FROM bps.fnd_tenants LOOP PERFORM bps.fnd_tenant_access_seed(t.tenant_id); END LOOP;
END $$;

CREATE TABLE IF NOT EXISTS bps.fnd_inbox_topics (
  inbox_topic_id   bigint PRIMARY KEY DEFAULT nextval('bps.fnd_entity_id_seq'),
  tenant_id        bigint NOT NULL REFERENCES bps.fnd_tenants(tenant_id) ON DELETE CASCADE,
  topic_name       text   NOT NULL CONSTRAINT chk_fnd_inbox_topics_name CHECK (btrim(topic_name) <> ''),
  for_website      boolean NOT NULL DEFAULT true,
  for_portal       boolean NOT NULL DEFAULT true,
  asks_order_number boolean NOT NULL DEFAULT false,
  requires_company boolean NOT NULL DEFAULT false,
  send_to          text,
  assigned_user_id bigint REFERENCES bps.fnd_users(user_id) ON DELETE SET NULL,
  display_order    integer NOT NULL DEFAULT 0,
  is_active        boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now(),
  created_by       bigint,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  updated_by       bigint
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_fnd_inbox_topics_name ON bps.fnd_inbox_topics (tenant_id, lower(topic_name));

CREATE TABLE IF NOT EXISTS bps.fnd_inbox_topic_roles (
  tenant_id        bigint NOT NULL REFERENCES bps.fnd_tenants(tenant_id) ON DELETE CASCADE,
  inbox_topic_id   bigint NOT NULL REFERENCES bps.fnd_inbox_topics(inbox_topic_id) ON DELETE CASCADE,
  role_id          bigint NOT NULL REFERENCES bps.fnd_roles(role_id) ON DELETE CASCADE,
  created_at       timestamptz NOT NULL DEFAULT now(),
  created_by       bigint,
  PRIMARY KEY (inbox_topic_id, role_id)
);
CREATE INDEX IF NOT EXISTS idx_fnd_inbox_topic_roles_role ON bps.fnd_inbox_topic_roles (role_id);

CREATE TABLE IF NOT EXISTS bps.fnd_inbox_messages (
  inbox_message_id  bigint PRIMARY KEY DEFAULT nextval('bps.fnd_entity_id_seq'),
  tenant_id         bigint NOT NULL REFERENCES bps.fnd_tenants(tenant_id) ON DELETE CASCADE,
  inbox_topic_id    bigint REFERENCES bps.fnd_inbox_topics(inbox_topic_id) ON DELETE SET NULL,
  source            text   NOT NULL CONSTRAINT chk_fnd_inbox_messages_source CHECK (source IN ('WEBSITE', 'PORTAL')),
  sender_name       text   NOT NULL,
  company_name      text,
  email             text   NOT NULL,
  phone             text,
  message_text      text   NOT NULL,
  is_current_customer boolean NOT NULL DEFAULT false,
  order_reference   text,
  reply_preference  text   NOT NULL DEFAULT 'EMAIL' CONSTRAINT chk_fnd_inbox_messages_reply CHECK (reply_preference IN ('EMAIL', 'CALL')),
  best_time_to_call text,
  customer_id       bigint REFERENCES bps.fnd_customers(customer_id) ON DELETE SET NULL,
  user_id           bigint REFERENCES bps.fnd_users(user_id) ON DELETE SET NULL,
  parent_message_id bigint REFERENCES bps.fnd_inbox_messages(inbox_message_id) ON DELETE CASCADE,
  message_status    text   NOT NULL DEFAULT 'NEW' CONSTRAINT chk_fnd_inbox_messages_status CHECK (message_status IN ('NEW', 'READ', 'ARCHIVED')),
  assigned_user_id  bigint REFERENCES bps.fnd_users(user_id) ON DELETE SET NULL,
  client_ip_hash    text,
  emailed_to        text,
  email_error       text,
  received_at       timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  updated_by        bigint
);
CREATE INDEX IF NOT EXISTS idx_fnd_inbox_messages_tenant ON bps.fnd_inbox_messages (tenant_id, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_fnd_inbox_messages_ip ON bps.fnd_inbox_messages (client_ip_hash, received_at) WHERE client_ip_hash IS NOT NULL;

-- starting topics for every company (owner 2026-12-02; New Account Inquiry first, the form's default); Alpine's go to info@alpinebakerynj.com
INSERT INTO bps.fnd_inbox_topics (tenant_id, topic_name, for_website, for_portal, display_order)
SELECT t.tenant_id, v.topic_name, v.for_website, v.for_portal, v.display_order
  FROM bps.fnd_tenants t
 CROSS JOIN (VALUES ('New Account Inquiry', true, false, 1), ('Orders', true, true, 2), ('Billing / invoices', true, true, 3),
                    ('Samples', true, true, 4), ('Delivery', true, true, 5), ('Other / not sure', true, true, 6))
       AS v(topic_name, for_website, for_portal, display_order)
ON CONFLICT DO NOTHING;
UPDATE bps.fnd_inbox_topics SET asks_order_number = true WHERE topic_name <> 'New Account Inquiry';
UPDATE bps.fnd_inbox_topics SET requires_company = true WHERE topic_name NOT IN ('New Account Inquiry', 'Other / not sure');
UPDATE bps.fnd_inbox_topics SET send_to = 'info@alpinebakerynj.com'
 WHERE send_to IS NULL AND tenant_id = (SELECT tenant_id FROM bps.fnd_tenants WHERE tenant_slug = 'alpinebakerynj');

-- ── row security: the screens read and change these only through the fnd_inbox_* functions (which check who sees what);
-- direct access: settings writers (admin.channels) for topics and their roles, trusted roles for everything ──
ALTER TABLE bps.fnd_inbox_topics ENABLE ROW LEVEL SECURITY;
ALTER TABLE bps.fnd_inbox_topic_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE bps.fnd_inbox_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bps.fnd_inbox_topics, bps.fnd_inbox_topic_roles, bps.fnd_inbox_messages FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON bps.fnd_inbox_topics, bps.fnd_inbox_topic_roles, bps.fnd_inbox_messages TO authenticated;
GRANT ALL ON bps.fnd_inbox_topics, bps.fnd_inbox_topic_roles, bps.fnd_inbox_messages TO bps_dev;

DROP POLICY IF EXISTS pol_fnd_inbox_topic_roles_all ON bps.fnd_inbox_topic_roles;
CREATE POLICY pol_fnd_inbox_topic_roles_all ON bps.fnd_inbox_topic_roles FOR ALL TO authenticated USING (
  (SELECT bps.fnd_is_trusted()) OR (tenant_id = (SELECT bps.fnd_active_tenant_id())
    AND (SELECT bps.fnd_has_access_any('{admin.channels}'::text[], 'W'))))
  WITH CHECK ((SELECT bps.fnd_is_trusted()) OR (tenant_id = (SELECT bps.fnd_active_tenant_id())
    AND (SELECT bps.fnd_has_access_any('{admin.channels}'::text[], 'W'))));

DROP POLICY IF EXISTS pol_fnd_inbox_topics_read ON bps.fnd_inbox_topics;
CREATE POLICY pol_fnd_inbox_topics_read ON bps.fnd_inbox_topics FOR SELECT TO authenticated USING (
  (SELECT bps.fnd_is_trusted()) OR (tenant_id = (SELECT bps.fnd_active_tenant_id())
    AND (SELECT bps.fnd_has_access_any('{admin.channels}'::text[], 'R'))));
DROP POLICY IF EXISTS pol_fnd_inbox_topics_write ON bps.fnd_inbox_topics;
CREATE POLICY pol_fnd_inbox_topics_write ON bps.fnd_inbox_topics FOR ALL TO authenticated USING (
  (SELECT bps.fnd_is_trusted()) OR (tenant_id = (SELECT bps.fnd_active_tenant_id())
    AND (SELECT bps.fnd_has_access_any('{admin.channels}'::text[], 'W'))))
  WITH CHECK ((SELECT bps.fnd_is_trusted()) OR (tenant_id = (SELECT bps.fnd_active_tenant_id())
    AND (SELECT bps.fnd_has_access_any('{admin.channels}'::text[], 'W'))));

DROP POLICY IF EXISTS pol_fnd_inbox_messages_read ON bps.fnd_inbox_messages;
DROP POLICY IF EXISTS pol_fnd_inbox_messages_write ON bps.fnd_inbox_messages;
DROP POLICY IF EXISTS pol_fnd_inbox_messages_trusted ON bps.fnd_inbox_messages;
CREATE POLICY pol_fnd_inbox_messages_trusted ON bps.fnd_inbox_messages FOR ALL TO authenticated
  USING ((SELECT bps.fnd_is_trusted())) WITH CHECK ((SELECT bps.fnd_is_trusted()));
