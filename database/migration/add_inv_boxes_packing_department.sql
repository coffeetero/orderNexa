-- ============================================================
-- Boxes: packing department (owner request 2026-11-29, for the Packing Manager's List). The old BPS box table had a
-- department code (box_dept_cd): the paper bags and cake boxes the packing manager prepares had one ("NONE"); the cartons
-- (AB6, AB12, Pizza 6 / 9) had none. The Packing Manager's List counts only boxes with a department, grouped by it.
-- Filled from the old box table here and by inv_boxes_from_legacy (every data refresh, new boxes only).
-- Load database/functions/inv_boxes_from_legacy.sql after this file. Safe to re-run.
-- ============================================================
SET search_path = bps, public;

ALTER TABLE bps.inv_boxes ADD COLUMN IF NOT EXISTS packing_department text
  CONSTRAINT chk_inv_boxes_packing_department CHECK (length(packing_department) <= 40);
COMMENT ON COLUMN bps.inv_boxes.packing_department IS
  'Department that prepares this box (old BPS box_dept_cd). Boxes with one are counted on the Packing Manager''s List, grouped by it; cartons have none.';

DO $$
BEGIN
  IF to_regclass('bps.box') IS NOT NULL THEN
    UPDATE bps.inv_boxes x SET packing_department = initcap(btrim(b.box_dept_cd))
      FROM bps.box b
     WHERE b.box_id::int = x.legacy_box_id AND NULLIF(btrim(b.box_dept_cd), '') IS NOT NULL AND x.packing_department IS NULL;
  END IF;
END $$;
