-- ============================================================
-- add_item_type (2026-12-05, owner decision)
--
-- fnd_items.item_type: BAKED, COMPOUND or PREP (a prep option). It is the one source of truth for what an item is and
-- decides which Item Management tabs show. It replaces fnd_items.is_compound and inv_item_categories.is_prep_option,
-- which are dropped. A prep option needs no category (preps have no Details tab), so category_id may be empty for PREP.
-- Safe to rerun (e.g. after a data conversion): the backfill only runs while the old columns exist.
-- Then load: fnd_items_profile_get, fnd_items_profile_save, om_items_get_v2, om_prep_fee, om_production_item_quantities,
-- om_production_postings.
-- ============================================================
SET search_path = bps, public;

ALTER TABLE bps.fnd_items ADD COLUMN IF NOT EXISTS item_type TEXT NOT NULL DEFAULT 'BAKED';
DO $$ BEGIN
  ALTER TABLE bps.fnd_items ADD CONSTRAINT chk_fnd_items_item_type CHECK (item_type IN ('BAKED', 'COMPOUND', 'PREP'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'bps' AND table_name = 'fnd_items' AND column_name = 'is_compound') THEN
    UPDATE bps.fnd_items SET item_type = 'COMPOUND' WHERE is_compound AND item_type <> 'COMPOUND';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'bps' AND table_name = 'inv_item_categories' AND column_name = 'is_prep_option') THEN
    UPDATE bps.fnd_items i SET item_type = 'PREP'
      FROM bps.inv_item_categories c WHERE c.category_id = i.category_id AND c.is_prep_option AND i.item_type <> 'PREP';
  END IF;
END $$;

-- a prep option needs no category; every other item still does
ALTER TABLE bps.fnd_items ALTER COLUMN category_id DROP NOT NULL;
DO $$ BEGIN
  ALTER TABLE bps.fnd_items ADD CONSTRAINT chk_fnd_items_category CHECK (item_type = 'PREP' OR category_id IS NOT NULL);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- A component row needs a compound parent and a baked component, in the same company.
CREATE OR REPLACE FUNCTION bps.fnd_item_bom_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = bps, public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM bps.fnd_items WHERE item_id = NEW.parent_item_id AND tenant_id = NEW.tenant_id AND item_type = 'COMPOUND') THEN
    RAISE EXCEPTION 'Only a compound item can have components';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM bps.fnd_items WHERE item_id = NEW.item_id AND tenant_id = NEW.tenant_id AND item_type = 'BAKED') THEN
    RAISE EXCEPTION 'A component must be a baked item, not a compound item or a prep option';
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION bps.fnd_item_bom_guard() FROM PUBLIC, anon;

-- Keeps the two levels intact when the type changes. Other data of a type the item leaves (assigned prep options,
-- nutrition label) is kept and simply not shown (owner 2026-12-05).
CREATE OR REPLACE FUNCTION bps.fnd_items_compound_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = bps, public AS $$
BEGIN
  IF OLD.item_type = 'COMPOUND' AND EXISTS (SELECT 1 FROM bps.fnd_item_bom WHERE parent_item_id = NEW.item_id) THEN
    RAISE EXCEPTION 'Remove this item''s components before changing its Item Type';
  END IF;
  IF NEW.item_type <> 'BAKED' AND EXISTS (SELECT 1 FROM bps.fnd_item_bom WHERE item_id = NEW.item_id) THEN
    RAISE EXCEPTION 'This item is a component of a compound item, so it must stay a baked item';
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION bps.fnd_items_compound_guard() FROM PUBLIC, anon;
DROP TRIGGER IF EXISTS trg_fnd_items_compound_guard ON bps.fnd_items;
CREATE TRIGGER trg_fnd_items_compound_guard BEFORE UPDATE OF item_type ON bps.fnd_items
  FOR EACH ROW WHEN (OLD.item_type IS DISTINCT FROM NEW.item_type) EXECUTE FUNCTION bps.fnd_items_compound_guard();

CREATE OR REPLACE FUNCTION bps.fnd_hc_compound_without_components(p_tenant_id bigint)
RETURNS TABLE (type text, findings text, remediation text, record_type text, record_id bigint, customer_id bigint, link_path text)
LANGUAGE sql STABLE SET search_path = bps, public AS $$
  SELECT 'Warning', 'Compound item ' || COALESCE(i.item_number, '') || ' ' || i.item_name || ' has no components.',
         'Add its components on the item''s Compound Items tab, or change its Item Type.', 'ITEM', i.item_id, NULL::bigint, '/inventory/item-profile?item=' || i.item_id
    FROM bps.fnd_items i
   WHERE i.tenant_id = p_tenant_id AND i.item_type = 'COMPOUND' AND i.is_active
     AND NOT EXISTS (SELECT 1 FROM bps.fnd_item_bom b WHERE b.parent_item_id = i.item_id)
$$;

CREATE OR REPLACE FUNCTION bps.fnd_hc_compound_inactive_component(p_tenant_id bigint)
RETURNS TABLE (type text, findings text, remediation text, record_type text, record_id bigint, customer_id bigint, link_path text)
LANGUAGE sql STABLE SET search_path = bps, public AS $$
  SELECT 'Warning', 'Compound item ' || COALESCE(i.item_number, '') || ' ' || i.item_name || ' includes inactive item(s): ' || string_agg(COALESCE(c.item_number, '') || ' ' || c.item_name, ', ' ORDER BY c.item_number) || '.',
         'Replace or remove the inactive components on the compound item''s Compound Items tab.', 'ITEM', i.item_id, NULL::bigint, '/inventory/item-profile?item=' || i.item_id
    FROM bps.fnd_items i
    JOIN bps.fnd_item_bom b ON b.parent_item_id = i.item_id
    JOIN bps.fnd_items c ON c.item_id = b.item_id AND NOT c.is_active
   WHERE i.tenant_id = p_tenant_id AND i.item_type = 'COMPOUND' AND i.is_active
   GROUP BY i.item_id, i.item_number, i.item_name
$$;

ALTER TABLE bps.fnd_items DROP COLUMN IF EXISTS is_compound;
ALTER TABLE bps.inv_item_categories DROP COLUMN IF EXISTS is_prep_option;
