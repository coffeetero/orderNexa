-- ============================================================
-- Email orders phase 1 (backlog 20, owner decisions 2026-12-01): the standard order file layout
--   Cus no | Customer | Dept/Event | Production date | Production time | PO Number | Item no | Item description | Qty | Prep Options | Notes
-- plus an optional last row "Total, <qty>".
-- om_order_import_rows keeps each row's raw text for the new columns, and the prep options it matched.
-- om_order_lines.notes holds a line's note (from the file; Order Entry does not show it yet).
-- LOCAL ONLY until the owner approves these columns for the cloud.
-- Then apply: functions/om_import_date.sql, om_orders_save.sql, om_order_import_upload.sql, om_order_import_get.sql
-- ============================================================
ALTER TABLE bps.om_order_import_rows
  ADD COLUMN IF NOT EXISTS production_date_text text,
  ADD COLUMN IF NOT EXISTS production_time      text,
  ADD COLUMN IF NOT EXISTS po_number            text,
  ADD COLUMN IF NOT EXISTS prep_options_text    text,
  ADD COLUMN IF NOT EXISTS prep_options         jsonb,
  ADD COLUMN IF NOT EXISTS notes                text;

ALTER TABLE bps.om_order_lines ADD COLUMN IF NOT EXISTS notes text;
