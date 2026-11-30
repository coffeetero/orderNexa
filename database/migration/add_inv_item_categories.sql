-- ============================================================
-- Item categories (owner decision 2026-11-29): categories become their own records, replacing the ITEMCATEGORY lookup list.
-- Lookup codes are only for simple labels; categories carry rules that reports read, so they get a table:
--   inv_item_categories   one row per category: code, name, order, requires_baking, requires_packing, active.
--     requires_baking  : its items are on the Baker's lists and the Item Packing Summary.
--     requires_packing : its items are on the packing reports.
--   fnd_items.category_id  required: every item has a category (replaces the free-text fnd_items.category).
-- Filled from each tenant's ITEMCATEGORY list (codes matched without regard to case). Two categories are added:
--   NONBAKED "Non Baked Goods" (packing only) and FEES "Fees & Charges" (neither), for the items that had no category
--   (names containing FEE go to Fees & Charges, the rest to Non Baked Goods).
-- Reading needs any access; changing needs item write access (Item Management / Item Setup). A category in use can't be
-- deleted (foreign key), only made inactive.
-- Load the functions that read categories after this file (see docs/Architecture/cutover-plan.md, "Item setup tables").
-- Safe to re-run until the old column is dropped; after that it only re-applies the table, policies and triggers.
-- ============================================================
SET search_path = bps, public;

CREATE TABLE IF NOT EXISTS bps.inv_item_categories (
  category_id       bigint PRIMARY KEY DEFAULT nextval('bps.fnd_entity_id_seq'),
  tenant_id         bigint NOT NULL REFERENCES bps.fnd_tenants(tenant_id) ON DELETE CASCADE,
  category_code     text   NOT NULL CONSTRAINT chk_inv_item_categories_code CHECK (category_code ~ '^[A-Z0-9][A-Z0-9 &._/#-]{0,19}$'),
  category_name     text   NOT NULL CONSTRAINT chk_inv_item_categories_name CHECK (btrim(category_name) <> '' AND length(category_name) <= 60),
  sort_order        integer NOT NULL DEFAULT 0,
  requires_baking   boolean NOT NULL DEFAULT true,
  requires_packing  boolean NOT NULL DEFAULT true,
  is_active         boolean NOT NULL DEFAULT true,
  created_at        timestamptz NOT NULL DEFAULT now(),
  created_by        bigint,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  updated_by        bigint,
  CONSTRAINT uq_inv_item_categories_code UNIQUE (tenant_id, category_code)
);
COMMENT ON TABLE bps.inv_item_categories IS 'Item categories (replaces the ITEMCATEGORY lookup list). Every item points here through fnd_items.category_id.';
COMMENT ON COLUMN bps.inv_item_categories.requires_baking IS 'Items in this category are on the Baker''s lists and the Item Packing Summary.';
COMMENT ON COLUMN bps.inv_item_categories.requires_packing IS 'Items in this category are on the packing reports (Item Category Packing by Customer, Packing Manager''s List).';

DROP TRIGGER IF EXISTS trg_inv_item_categories_set_updated ON bps.inv_item_categories;
CREATE TRIGGER trg_inv_item_categories_set_updated BEFORE UPDATE ON bps.inv_item_categories FOR EACH ROW EXECUTE FUNCTION bps.fn_set_updated_at_ts_only();
DROP TRIGGER IF EXISTS trg_inv_item_categories_audit ON bps.inv_item_categories;
CREATE TRIGGER trg_inv_item_categories_audit AFTER INSERT OR DELETE OR UPDATE ON bps.inv_item_categories FOR EACH ROW EXECUTE FUNCTION bps.fn_audit_log('category_id');

ALTER TABLE bps.inv_item_categories ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON bps.inv_item_categories TO authenticated;
DROP POLICY IF EXISTS pol_inv_item_categories_read ON bps.inv_item_categories;
CREATE POLICY pol_inv_item_categories_read ON bps.inv_item_categories FOR SELECT TO authenticated USING (
  (SELECT bps.fnd_is_trusted()) OR (tenant_id = (SELECT bps.fnd_active_tenant_id()) AND (SELECT bps.fnd_has_any_access('R'))));
DROP POLICY IF EXISTS pol_inv_item_categories_insert ON bps.inv_item_categories;
CREATE POLICY pol_inv_item_categories_insert ON bps.inv_item_categories FOR INSERT TO authenticated WITH CHECK (
  (SELECT bps.fnd_is_trusted()) OR (tenant_id = (SELECT bps.fnd_active_tenant_id())
    AND (SELECT bps.fnd_has_access_any(ARRAY['inventory.item-profile', 'inventory.manage'], 'W'))));
DROP POLICY IF EXISTS pol_inv_item_categories_update ON bps.inv_item_categories;
CREATE POLICY pol_inv_item_categories_update ON bps.inv_item_categories FOR UPDATE TO authenticated USING (
  (SELECT bps.fnd_is_trusted()) OR (tenant_id = (SELECT bps.fnd_active_tenant_id())
    AND (SELECT bps.fnd_has_access_any(ARRAY['inventory.item-profile', 'inventory.manage'], 'W'))))
  WITH CHECK ((SELECT bps.fnd_is_trusted()) OR tenant_id = (SELECT bps.fnd_active_tenant_id()));
DROP POLICY IF EXISTS pol_inv_item_categories_delete ON bps.inv_item_categories;
CREATE POLICY pol_inv_item_categories_delete ON bps.inv_item_categories FOR DELETE TO authenticated USING (
  (SELECT bps.fnd_is_trusted()) OR (tenant_id = (SELECT bps.fnd_active_tenant_id())
    AND (SELECT bps.fnd_has_access_any(ARRAY['inventory.item-profile', 'inventory.manage'], 'D'))));

ALTER TABLE bps.fnd_items ADD COLUMN IF NOT EXISTS category_id bigint REFERENCES bps.inv_item_categories(category_id) ON DELETE RESTRICT;
COMMENT ON COLUMN bps.fnd_items.category_id IS 'The item''s category (inv_item_categories); required.';
CREATE INDEX IF NOT EXISTS ix_fnd_items_category ON bps.fnd_items (category_id);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'bps' AND table_name = 'fnd_items' AND column_name = 'category') THEN
    -- categories from each tenant's ITEMCATEGORY list
    INSERT INTO bps.inv_item_categories (tenant_id, category_code, category_name, sort_order, is_active)
    SELECT s.tenant_id, upper(btrim(v.value)), v.label, v.display_order, NOT v.is_disabled
      FROM bps.fnd_valuesets s JOIN bps.fnd_valueset_values v ON v.valueset_id = s.valueset_id
     WHERE s.valueset_code = 'ITEMCATEGORY'
    ON CONFLICT (tenant_id, category_code) DO NOTHING;
    -- codes items use that the list doesn't have
    INSERT INTO bps.inv_item_categories (tenant_id, category_code, category_name, sort_order)
    SELECT DISTINCT i.tenant_id, upper(btrim(i.category)), initcap(btrim(i.category)), 900
      FROM bps.fnd_items i
     WHERE NULLIF(btrim(i.category), '') IS NOT NULL
    ON CONFLICT (tenant_id, category_code) DO NOTHING;
    -- the two new categories, for every tenant with items or categories
    INSERT INTO bps.inv_item_categories (tenant_id, category_code, category_name, sort_order, requires_baking, requires_packing)
    SELECT t.tenant_id, c.code, c.name, (SELECT COALESCE(max(sort_order), 0) FROM bps.inv_item_categories x WHERE x.tenant_id = t.tenant_id) + c.k * 10, false, c.packing
      FROM (SELECT DISTINCT tenant_id FROM bps.inv_item_categories) t
      CROSS JOIN (VALUES (1, 'NONBAKED', 'Non Baked Goods', true), (2, 'FEES', 'Fees & Charges', false)) c(k, code, name, packing)
    ON CONFLICT (tenant_id, category_code) DO NOTHING;

    UPDATE bps.fnd_items i SET category_id = c.category_id
      FROM bps.inv_item_categories c
     WHERE c.tenant_id = i.tenant_id AND i.category_id IS NULL
       AND c.category_code = CASE WHEN NULLIF(btrim(i.category), '') IS NOT NULL THEN upper(btrim(i.category))
                                  WHEN i.item_name ~* 'FEE' THEN 'FEES' ELSE 'NONBAKED' END;

    ALTER TABLE bps.fnd_items ALTER COLUMN category_id SET NOT NULL;
    ALTER TABLE bps.fnd_items DROP COLUMN category;

    DELETE FROM bps.fnd_valuesets WHERE valueset_code = 'ITEMCATEGORY';
  END IF;
END $$;
