-- ============================================================
-- Production codes: one source (owner decision 2026-11-29). om_production_codes already held each code's cutoff and delivery
-- days, but its name ("AM", "PM") and order came from the PRODUCTIONCODE lookup list, so a code was defined in two places.
-- The name and order move into om_production_codes (label, display_order) and the lookup list is removed.
-- Codes in the list with no settings row get one (cutoff 16:00, 1 day before, delivered 1 day after).
-- Load the functions that read production codes after this file. Safe to re-run.
-- ============================================================
SET search_path = bps, public;

ALTER TABLE bps.om_production_codes ADD COLUMN IF NOT EXISTS label text;
ALTER TABLE bps.om_production_codes ADD COLUMN IF NOT EXISTS display_order integer NOT NULL DEFAULT 0;
COMMENT ON COLUMN bps.om_production_codes.label IS 'The name shown for the code (AM, PM, PM2…).';
COMMENT ON COLUMN bps.om_production_codes.display_order IS 'Order in lists and reports.';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM bps.fnd_valuesets WHERE valueset_code = 'PRODUCTIONCODE') THEN
    INSERT INTO bps.om_production_codes (tenant_id, production_code, cutoff_time, cutoff_days_before, delivery_days_after, is_active)
    SELECT s.tenant_id, upper(btrim(v.value)), time '16:00', 1, 1, NOT v.is_disabled
      FROM bps.fnd_valuesets s JOIN bps.fnd_valueset_values v ON v.valueset_id = s.valueset_id
     WHERE s.valueset_code = 'PRODUCTIONCODE'
    ON CONFLICT (tenant_id, production_code) DO NOTHING;

    UPDATE bps.om_production_codes pc SET label = v.label, display_order = v.display_order
      FROM bps.fnd_valuesets s JOIN bps.fnd_valueset_values v ON v.valueset_id = s.valueset_id
     WHERE s.valueset_code = 'PRODUCTIONCODE' AND s.tenant_id = pc.tenant_id AND upper(btrim(v.value)) = pc.production_code;

    DELETE FROM bps.fnd_valuesets WHERE valueset_code = 'PRODUCTIONCODE';
  END IF;
END $$;

UPDATE bps.om_production_codes SET label = initcap(production_code) WHERE label IS NULL;
ALTER TABLE bps.om_production_codes ALTER COLUMN label SET NOT NULL;
DO $$ BEGIN
  ALTER TABLE bps.om_production_codes ADD CONSTRAINT chk_om_production_codes_label CHECK (btrim(label) <> '' AND length(label) <= 30);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
