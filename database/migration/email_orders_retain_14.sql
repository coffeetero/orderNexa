-- ============================================================
-- Emailed orders are kept 14 days (owner 2026-12-03, was 22): emails are archived, not deleted, and the retention clean-up
-- removes them. Companies still on the old default of 22 move to 14; a company that chose another number keeps it.
-- Local first; cloud only after approval.
-- ============================================================
SET search_path TO bps, public;
ALTER TABLE bps.fnd_tenants ALTER COLUMN email_orders_retain_days SET DEFAULT 14;
UPDATE bps.fnd_tenants SET email_orders_retain_days = 14 WHERE email_orders_retain_days = 22;
