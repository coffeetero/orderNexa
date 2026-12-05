-- ============================================================
-- add_prep_groups (2026-12-05, owner decision)
--
-- Prep option groups: prep options in the same group exclude each other (Sliced 1/4", 1/2", 3/4" are all SLICING;
-- Poppy, Sesame are SEEDS). The groups are lookup codes (owner choice): list ITEMPREPGROUP "Prep Options Group" in
-- Admin › Lookup Codes, seeded with SLICING and SEEDS. A prep option item stores its group code in fnd_items.prep_group.
-- On a baked item at most one option per group may be Default or Always (fnd_items_profile_save).
-- Safe to rerun. Then load functions fnd_lookup_codes, fnd_items_profile_get, fnd_items_profile_save.
-- ============================================================
SET search_path = bps, public;

ALTER TABLE bps.fnd_items ADD COLUMN IF NOT EXISTS prep_group TEXT;
COMMENT ON COLUMN bps.fnd_items.prep_group IS 'Prep option items only: the ITEMPREPGROUP lookup code; options in the same group exclude each other.';

INSERT INTO bps.fnd_valuesets (tenant_id, valueset_code, valueset_name)
SELECT t.tenant_id, 'ITEMPREPGROUP', 'Prep Options Group'
  FROM bps.fnd_tenants t
 WHERE NOT EXISTS (SELECT 1 FROM bps.fnd_valuesets s WHERE s.tenant_id = t.tenant_id AND s.valueset_code = 'ITEMPREPGROUP');

INSERT INTO bps.fnd_valueset_values (tenant_id, valueset_id, value, label, display_order)
SELECT s.tenant_id, s.valueset_id, v.value, v.label, v.ord
  FROM bps.fnd_valuesets s
 CROSS JOIN (VALUES ('SLICING', 'Slicing', 10), ('SEEDS', 'Seeds', 20)) v(value, label, ord)
 WHERE s.valueset_code = 'ITEMPREPGROUP'
   AND NOT EXISTS (SELECT 1 FROM bps.fnd_valueset_values x WHERE x.valueset_id = s.valueset_id AND x.value = v.value);
