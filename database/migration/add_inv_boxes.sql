-- ============================================================
-- Boxes (owner decision 2026-11-29): the boxes and bags items are packed in, as their own records, replacing the old BPS
-- box table (legacy, migration-only) and the unused Box Types code list. Later they can carry dimensions, weight, cost and
-- stock (purchasing / inventory).
--   inv_boxes        one row per box: name, optional short code, order, active, and the old BPS box number (legacy_box_id).
--   fnd_items.box_id the box an item is packed in (set from fnd_items.legacy_box_id by inv_boxes_from_legacy).
-- Reading needs any access (item screens use the list); changing needs item write access (Item Management).
-- Then load: database/functions/inv_boxes_from_legacy.sql, then run (Alpine's old box table):
--   SELECT bps.inv_boxes_from_legacy(tenant_id) FROM bps.fnd_tenants WHERE tenant_name = 'Alpine Bakery';
-- (after_seed.sql runs it after every data refresh). Safe to re-run.
-- ============================================================
SET search_path = bps, public;

CREATE TABLE IF NOT EXISTS bps.inv_boxes (
  box_id         bigint PRIMARY KEY DEFAULT nextval('bps.fnd_entity_id_seq'),
  tenant_id      bigint NOT NULL REFERENCES bps.fnd_tenants(tenant_id) ON DELETE CASCADE,
  box_code       text   CONSTRAINT chk_inv_boxes_code CHECK (box_code ~ '^[A-Z0-9][A-Z0-9 ._#-]{0,19}$'),
  box_name       text   NOT NULL CONSTRAINT chk_inv_boxes_name CHECK (btrim(box_name) <> '' AND length(box_name) <= 60),
  sort_order     integer NOT NULL DEFAULT 0,
  legacy_box_id  integer,
  is_active      boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now(),
  created_by     bigint,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  updated_by     bigint
);
COMMENT ON TABLE bps.inv_boxes IS 'Boxes and bags items are packed in (replaces the old BPS box table). Items point here through fnd_items.box_id.';
COMMENT ON COLUMN bps.inv_boxes.box_code IS 'Optional short code, upper case (AB6, PIZZA9); unique per tenant when set.';
COMMENT ON COLUMN bps.inv_boxes.legacy_box_id IS 'The old BPS box number (box.box_id), used to link items on every data refresh.';
CREATE UNIQUE INDEX IF NOT EXISTS uq_inv_boxes_code ON bps.inv_boxes (tenant_id, box_code) WHERE box_code IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_inv_boxes_legacy ON bps.inv_boxes (tenant_id, legacy_box_id) WHERE legacy_box_id IS NOT NULL;

ALTER TABLE bps.fnd_items ADD COLUMN IF NOT EXISTS box_id bigint REFERENCES bps.inv_boxes(box_id) ON DELETE SET NULL;
COMMENT ON COLUMN bps.fnd_items.box_id IS 'The box the item is packed in (inv_boxes).';
CREATE INDEX IF NOT EXISTS ix_fnd_items_box ON bps.fnd_items (box_id) WHERE box_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_inv_boxes_set_updated ON bps.inv_boxes;
CREATE TRIGGER trg_inv_boxes_set_updated BEFORE UPDATE ON bps.inv_boxes FOR EACH ROW EXECUTE FUNCTION bps.fn_set_updated_at_ts_only();
DROP TRIGGER IF EXISTS trg_inv_boxes_audit ON bps.inv_boxes;
CREATE TRIGGER trg_inv_boxes_audit AFTER INSERT OR DELETE OR UPDATE ON bps.inv_boxes FOR EACH ROW EXECUTE FUNCTION bps.fn_audit_log('box_id');

ALTER TABLE bps.inv_boxes ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON bps.inv_boxes TO authenticated;
DROP POLICY IF EXISTS pol_inv_boxes_read ON bps.inv_boxes;
CREATE POLICY pol_inv_boxes_read ON bps.inv_boxes FOR SELECT TO authenticated USING (
  (SELECT bps.fnd_is_trusted()) OR (tenant_id = (SELECT bps.fnd_active_tenant_id()) AND (SELECT bps.fnd_has_any_access('R'))));
DROP POLICY IF EXISTS pol_inv_boxes_insert ON bps.inv_boxes;
CREATE POLICY pol_inv_boxes_insert ON bps.inv_boxes FOR INSERT TO authenticated WITH CHECK (
  (SELECT bps.fnd_is_trusted()) OR (tenant_id = (SELECT bps.fnd_active_tenant_id())
    AND (SELECT bps.fnd_has_access_any(ARRAY['inventory.item-profile', 'inventory.manage'], 'W'))));
DROP POLICY IF EXISTS pol_inv_boxes_update ON bps.inv_boxes;
CREATE POLICY pol_inv_boxes_update ON bps.inv_boxes FOR UPDATE TO authenticated USING (
  (SELECT bps.fnd_is_trusted()) OR (tenant_id = (SELECT bps.fnd_active_tenant_id())
    AND (SELECT bps.fnd_has_access_any(ARRAY['inventory.item-profile', 'inventory.manage'], 'W'))))
  WITH CHECK ((SELECT bps.fnd_is_trusted()) OR tenant_id = (SELECT bps.fnd_active_tenant_id()));
DROP POLICY IF EXISTS pol_inv_boxes_delete ON bps.inv_boxes;
CREATE POLICY pol_inv_boxes_delete ON bps.inv_boxes FOR DELETE TO authenticated USING (
  (SELECT bps.fnd_is_trusted()) OR (tenant_id = (SELECT bps.fnd_active_tenant_id())
    AND (SELECT bps.fnd_has_access_any(ARRAY['inventory.item-profile', 'inventory.manage'], 'D'))));
