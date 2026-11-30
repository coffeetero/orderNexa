-- ============================================================
-- Units of measure (owner decision 2026-11-29): units become their own records, replacing the ITEMUNIT lookup list (whose
-- pieces per unit sat in its metadata). Shared by sales items now and purchasing later, hence fnd_.
--   fnd_uom   one row per unit: code, name, order, active, and how it counts:
--     base_unit  PIECE (counted in pieces), POUND (a weight) or NONE (not counted); NULL = not set yet ("Needs setting")
--     base_qty   how many base units one unit holds (5 Doz = 60 pieces, 5 Lb = 5 pounds); required for PIECE and POUND
--   fnd_items.uom_id  required: the item's unit of sale (replaces the free-text fnd_items.unit_of_sale).
-- Filled from each tenant's ITEMUNIT list: dozen and piece units are PIECE with their pieces, Lb units are POUND with their
-- amount; the rest (Tray, Box, Case, Bag, Set, Sample, Sleeve) are left to set. Conversions between different bases
-- (case -> lb) are not stored; add a conversion table when purchasing needs one.
-- Reading needs any access (Order Entry, labels and invoices show unit names); changing needs item write access. A unit in
-- use can't be deleted (foreign key), only made inactive.
-- Load the functions that read units after this file. Safe to re-run until the old column is dropped.
-- ============================================================
SET search_path = bps, public;

CREATE TABLE IF NOT EXISTS bps.fnd_uom (
  uom_id      bigint PRIMARY KEY DEFAULT nextval('bps.fnd_entity_id_seq'),
  tenant_id   bigint NOT NULL REFERENCES bps.fnd_tenants(tenant_id) ON DELETE CASCADE,
  uom_code    text   NOT NULL CONSTRAINT chk_fnd_uom_code CHECK (uom_code ~ '^[A-Z0-9][A-Z0-9 ./#-]{0,19}$'),
  uom_name    text   NOT NULL CONSTRAINT chk_fnd_uom_name CHECK (btrim(uom_name) <> '' AND length(uom_name) <= 40),
  sort_order  integer NOT NULL DEFAULT 0,
  base_unit   text   CONSTRAINT chk_fnd_uom_base CHECK (base_unit IN ('PIECE', 'POUND', 'NONE')),
  base_qty    numeric(12,4) CONSTRAINT chk_fnd_uom_qty CHECK (base_qty > 0),
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  bigint,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  bigint,
  CONSTRAINT uq_fnd_uom_code UNIQUE (tenant_id, uom_code),
  CONSTRAINT chk_fnd_uom_base_qty CHECK ((base_unit IN ('PIECE', 'POUND')) = (base_qty IS NOT NULL))
);
COMMENT ON TABLE bps.fnd_uom IS 'Units of measure (replaces the ITEMUNIT lookup list). Items point here through fnd_items.uom_id.';
COMMENT ON COLUMN bps.fnd_uom.base_unit IS 'PIECE, POUND or NONE (not counted); NULL = not set yet.';
COMMENT ON COLUMN bps.fnd_uom.base_qty IS 'How many base units one unit holds (5 Doz = 60 pieces, 5 Lb = 5 pounds). Required for PIECE and POUND.';

DROP TRIGGER IF EXISTS trg_fnd_uom_set_updated ON bps.fnd_uom;
CREATE TRIGGER trg_fnd_uom_set_updated BEFORE UPDATE ON bps.fnd_uom FOR EACH ROW EXECUTE FUNCTION bps.fn_set_updated_at_ts_only();
DROP TRIGGER IF EXISTS trg_fnd_uom_audit ON bps.fnd_uom;
CREATE TRIGGER trg_fnd_uom_audit AFTER INSERT OR DELETE OR UPDATE ON bps.fnd_uom FOR EACH ROW EXECUTE FUNCTION bps.fn_audit_log('uom_id');

ALTER TABLE bps.fnd_uom ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON bps.fnd_uom TO authenticated;
DROP POLICY IF EXISTS pol_fnd_uom_read ON bps.fnd_uom;
CREATE POLICY pol_fnd_uom_read ON bps.fnd_uom FOR SELECT TO authenticated USING (
  (SELECT bps.fnd_is_trusted()) OR (tenant_id = (SELECT bps.fnd_active_tenant_id()) AND (SELECT bps.fnd_has_any_access('R'))));
DROP POLICY IF EXISTS pol_fnd_uom_insert ON bps.fnd_uom;
CREATE POLICY pol_fnd_uom_insert ON bps.fnd_uom FOR INSERT TO authenticated WITH CHECK (
  (SELECT bps.fnd_is_trusted()) OR (tenant_id = (SELECT bps.fnd_active_tenant_id())
    AND (SELECT bps.fnd_has_access_any(ARRAY['inventory.item-profile', 'inventory.manage'], 'W'))));
DROP POLICY IF EXISTS pol_fnd_uom_update ON bps.fnd_uom;
CREATE POLICY pol_fnd_uom_update ON bps.fnd_uom FOR UPDATE TO authenticated USING (
  (SELECT bps.fnd_is_trusted()) OR (tenant_id = (SELECT bps.fnd_active_tenant_id())
    AND (SELECT bps.fnd_has_access_any(ARRAY['inventory.item-profile', 'inventory.manage'], 'W'))))
  WITH CHECK ((SELECT bps.fnd_is_trusted()) OR tenant_id = (SELECT bps.fnd_active_tenant_id()));
DROP POLICY IF EXISTS pol_fnd_uom_delete ON bps.fnd_uom;
CREATE POLICY pol_fnd_uom_delete ON bps.fnd_uom FOR DELETE TO authenticated USING (
  (SELECT bps.fnd_is_trusted()) OR (tenant_id = (SELECT bps.fnd_active_tenant_id())
    AND (SELECT bps.fnd_has_access_any(ARRAY['inventory.item-profile', 'inventory.manage'], 'D'))));

ALTER TABLE bps.fnd_items ADD COLUMN IF NOT EXISTS uom_id bigint REFERENCES bps.fnd_uom(uom_id) ON DELETE RESTRICT;
COMMENT ON COLUMN bps.fnd_items.uom_id IS 'The item''s unit of sale (fnd_uom); required.';
CREATE INDEX IF NOT EXISTS ix_fnd_items_uom ON bps.fnd_items (uom_id);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'bps' AND table_name = 'fnd_items' AND column_name = 'unit_of_sale') THEN
    INSERT INTO bps.fnd_uom (tenant_id, uom_code, uom_name, sort_order, is_active, base_unit, base_qty)
    SELECT s.tenant_id, upper(btrim(v.value)), v.label, v.display_order, NOT v.is_disabled,
           CASE WHEN v.metadata ? 'pieces' THEN 'PIECE' WHEN upper(v.value) ~ '^[0-9/]*LB$' THEN 'POUND' END,
           CASE WHEN v.metadata ? 'pieces' THEN (v.metadata->>'pieces')::numeric WHEN upper(v.value) ~ '^[0-9/]*LB$' THEN bps.fnd_unit_amount(v.value) END
      FROM bps.fnd_valuesets s JOIN bps.fnd_valueset_values v ON v.valueset_id = s.valueset_id
     WHERE s.valueset_code = 'ITEMUNIT'
    ON CONFLICT (tenant_id, uom_code) DO NOTHING;
    -- codes items use that the list doesn't have (not set yet)
    INSERT INTO bps.fnd_uom (tenant_id, uom_code, uom_name, sort_order)
    SELECT DISTINCT i.tenant_id, upper(btrim(i.unit_of_sale)), bps.fnd_unit_label(i.unit_of_sale), 900
      FROM bps.fnd_items i WHERE NULLIF(btrim(i.unit_of_sale), '') IS NOT NULL
    ON CONFLICT (tenant_id, uom_code) DO NOTHING;
    -- every tenant has Pcs (items with no unit get it)
    INSERT INTO bps.fnd_uom (tenant_id, uom_code, uom_name, sort_order, base_unit, base_qty)
    SELECT DISTINCT tenant_id, 'PCS', 'Pcs', 10, 'PIECE', 1 FROM bps.fnd_items
    ON CONFLICT (tenant_id, uom_code) DO NOTHING;

    UPDATE bps.fnd_items i SET uom_id = u.uom_id
      FROM bps.fnd_uom u
     WHERE u.tenant_id = i.tenant_id AND i.uom_id IS NULL AND u.uom_code = COALESCE(upper(NULLIF(btrim(i.unit_of_sale), '')), 'PCS');

    ALTER TABLE bps.fnd_items ALTER COLUMN uom_id SET NOT NULL;
    ALTER TABLE bps.fnd_items DROP COLUMN unit_of_sale;

    DELETE FROM bps.fnd_valuesets WHERE valueset_code = 'ITEMUNIT';
  END IF;
END $$;
