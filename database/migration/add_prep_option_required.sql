-- ============================================================
-- add_prep_option_required (2026-12-05)
--
-- fnd_item_prep_options.is_required: the prep option is always on for this baked item (e.g. Bagged on Pullman).
-- Set on the item's Prep Options tab as Choice = Always; an Always row is also is_default.
-- Enforcement on order lines comes later.
-- ============================================================

ALTER TABLE bps.fnd_item_prep_options
  ADD COLUMN IF NOT EXISTS is_required BOOLEAN NOT NULL DEFAULT FALSE;
