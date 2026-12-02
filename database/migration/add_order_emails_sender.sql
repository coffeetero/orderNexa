-- ============================================================
-- Email orders follow-up after the first UAT test (owner, 2026-12-01). LOCAL ONLY until the owner approves it for the cloud.
--   om_inbound_emails.sent_at       the email's sent time (its Date header); received_at is when it arrived.
--   om_inbound_emails.subject_date  dropped: the subject is not used for dates.
--   No hold list: an email from a sender not registered for any customer is REFUSED ("Sender not registered") with no
--   customer; staff register the sender from the Email tab.
--   fnd_customers.dept_event_own_codes  see the end of this file.
--   fnd_tenants.email_orders_retain_days  see the end of this file.
--   om_inbound_emails.archived_at          see the end of this file.
-- Apply first: functions/om_rows_note.sql, om_order_import_upload.sql, om_inbound_emails.sql, fnd_customers_save.sql
-- (they no longer use subject_date or HOLD; plpgsql reads dept_event_own_codes and archived_at only when run), then this file, then
-- functions/om_inbound_emails_retention.sql (its SQL function reads fnd_tenants.email_orders_retain_days when created).
-- ============================================================
ALTER TABLE bps.om_inbound_emails ADD COLUMN IF NOT EXISTS sent_at timestamptz;

-- until now received_at held the Date header
UPDATE bps.om_inbound_emails SET sent_at = received_at WHERE sent_at IS NULL;

UPDATE bps.om_inbound_emails SET email_status = 'REFUSED', issue = 'Sender not registered', updated_at = now()
 WHERE email_status = 'HOLD';

ALTER TABLE bps.om_inbound_emails DROP CONSTRAINT IF EXISTS chk_om_inbound_emails_status;
ALTER TABLE bps.om_inbound_emails ADD CONSTRAINT chk_om_inbound_emails_status CHECK (email_status IN ('IMPORTED', 'REFUSED', 'NO_FILE'));

ALTER TABLE bps.om_inbound_emails DROP COLUMN IF EXISTS subject_date;

-- Dept/Event rule (owner 2026-12-01): an account whose files put its own codes in Dept/Event (e.g. Featherstone's C-2003)
-- gets no warning when the code is not one of its departments. Applies to om_order_import_upload.
ALTER TABLE bps.fnd_customers ADD COLUMN IF NOT EXISTS dept_event_own_codes boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN bps.fnd_customers.dept_event_own_codes IS 'ACCOUNT: Dept/Event in its order files holds the customer''s own codes; a code that is not one of its departments is kept as the event with no warning.';

-- Retention (owner 2026-12-01): emailed orders are deleted after the tenant's number of days (default 22, 7 to 60, think
-- free-tier storage; disputes come within a week). Senders not registered: fixed 7 days. An email is kept while one of its
-- imports waits for approval. Approved imports and orders stay. Used by om_inbound_emails_due (om_inbound_emails.sql).
ALTER TABLE bps.fnd_tenants ADD COLUMN IF NOT EXISTS email_orders_retain_days integer NOT NULL DEFAULT 22;
ALTER TABLE bps.fnd_tenants DROP CONSTRAINT IF EXISTS chk_fnd_tenants_email_orders_retain_days;
ALTER TABLE bps.fnd_tenants ADD CONSTRAINT chk_fnd_tenants_email_orders_retain_days CHECK (email_orders_retain_days BETWEEN 7 AND 60);
COMMENT ON COLUMN bps.fnd_tenants.email_orders_retain_days IS 'Email Orders: days an emailed order (the email and its attached files) is kept; 7 to 60. Imports and orders stay.';

-- Archive (owner 2026-12-01): staff hide an email from the Email tab's default list; retention still deletes it.
ALTER TABLE bps.om_inbound_emails ADD COLUMN IF NOT EXISTS archived_at timestamptz;
COMMENT ON COLUMN bps.om_inbound_emails.archived_at IS 'When staff archived the email (hidden from the Email tab unless Show archived); NULL = in the inbox.';
