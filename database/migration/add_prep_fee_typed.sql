-- ============================================================
-- Prep fee typed by staff (owner approved 2026-12-01, mockup docs/design/mockups/order-entry-prep-fee-override.html).
-- A prep option is offered to a customer only when the customer's pricing books price it on the delivery date ($0.00 =
-- free). Staff may still add an option the books don't price and type its fee, and may type over the prep fee on any
-- line. A typed fee is for the whole line and stays when the quantity changes; clearing it (back to calculated) is a save
-- with prep_fee_typed false.
--   om_order_lines.prep_fee_typed   true: prep_fee is what staff typed; om_orders_save keeps it instead of computing it.
-- Load after this file: functions om_orders_save, om_orders_get_v2, fnd_hc_prep_not_priced (health check).
-- ============================================================
SET search_path = bps, public;

ALTER TABLE bps.om_order_lines ADD COLUMN IF NOT EXISTS prep_fee_typed boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN bps.om_order_lines.prep_fee_typed IS
  'True when staff typed prep_fee for this line (om_orders_save keeps it); false when it is computed from the pricing books.';
