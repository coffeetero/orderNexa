-- ============================================================
-- Get Emails reads only what is new (owner request 2026-12-03): a local instance remembers up to when it has pulled the
-- emails the cloud received, so an email deleted here is not pulled again. Local first; cloud only after approval.
--   fnd_tenants.email_pulled_through  the cloud's time of the last successful pull (NULL = never: the first pull looks back
--                                     7 days). The next pull asks for emails received since then, less a 2-minute overlap.
-- Then apply: functions/om_inbound_emails_export.sql
-- ============================================================
ALTER TABLE bps.fnd_tenants ADD COLUMN IF NOT EXISTS email_pulled_through timestamptz;
COMMENT ON COLUMN bps.fnd_tenants.email_pulled_through IS 'Get Emails: the cloud time of the last successful pull of emailed orders (local instances).';
