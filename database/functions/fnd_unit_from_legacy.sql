-- ============================================================
-- Units of sale from the old BPS (owner decision 2026-11-29): the conversion used to fold pack units into plain ones
-- (5Doz -> DOZ), which turned a 60-roll pack into what reads as one dozen. These keep the pack size and only tidy spelling.
--   fnd_unit_from_legacy(text)  old item_unit -> unit code: '5doz', '5Dz', '5 Doz' -> 5DOZ; 'Dz.', 'Doz' -> DOZ; '1 Lb' -> LB;
--                               '8 Tray' -> 8TRAY; 'TRAY/24' -> 24TRAY; 'Pc.', 'Unit', '1', blank -> PCS; '6 Units' -> 6PCS
--   fnd_unit_label(code)        5DOZ -> '5 Doz', DOZ -> 'Doz', 1/2DOZ -> '1/2 Doz'
--   fnd_unit_pieces(code)       pieces in one unit: PCS 1, DOZ 12, 5DOZ 60, 1/2DOZ 6, 6PCS 6; NULL for weights, trays, cases…
-- Used by migration/seed_fnd_items.sql and migration/fix_item_units.sql.
-- ============================================================
CREATE OR REPLACE FUNCTION bps.fnd_unit_from_legacy(p_unit text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = bps, public AS $$
DECLARE
  u    text := upper(btrim(regexp_replace(COALESCE(p_unit, ''), '[.\s]+', ' ', 'g')));
  n    text;
  w    text;
  m    text[];
BEGIN
  IF u IN ('', '1') THEN RETURN 'PCS'; END IF;
  m := regexp_match(u, '^([0-9]+(?:/[0-9]+)?)\s*(.*)$');          -- leading number: '5 DOZ', '1/2 LB'
  IF m IS NOT NULL THEN n := m[1]; w := btrim(m[2]);
  ELSE
    m := regexp_match(u, '^([A-Z]+)\s*/?\s*([0-9]+)$');            -- trailing number: 'TRAY/24', 'SLEEVE 8'
    IF m IS NOT NULL THEN w := m[1]; n := m[2]; ELSE w := u; END IF;
  END IF;
  w := CASE
         WHEN w IN ('DOZ', 'DZ', 'DOZEN')            THEN 'DOZ'
         WHEN w IN ('PCS', 'PC', 'UNIT', 'UNITS', '') THEN 'PCS'
         WHEN w IN ('LB', 'LBS')                     THEN 'LB'
         WHEN w IN ('TRAY', 'TRAYS')                 THEN 'TRAY'
         WHEN w IN ('CS', 'CASE')                    THEN 'CS'
         WHEN w IN ('BAG', 'BAGS')                   THEN 'BAG'
         WHEN w IN ('SAMPLE', 'SAMPLES')             THEN 'SAMPLE'
         ELSE regexp_replace(w, '[^A-Z0-9]', '', 'g')
       END;
  RETURN CASE WHEN n IS NULL OR n = '1' THEN w ELSE n || w END;
END $$;

CREATE OR REPLACE FUNCTION bps.fnd_unit_base_label(p_base text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = bps, public AS $$
  SELECT CASE upper(p_base)
           WHEN 'DOZ' THEN 'Doz' WHEN 'PCS' THEN 'Pcs' WHEN 'LB' THEN 'Lb' WHEN 'TRAY' THEN 'Tray' WHEN 'CS' THEN 'Case'
           WHEN 'BAG' THEN 'Bag' WHEN 'BOX' THEN 'Box' WHEN 'SET' THEN 'Set' WHEN 'SAMPLE' THEN 'Sample'
           ELSE initcap(p_base) END
$$;

CREATE OR REPLACE FUNCTION bps.fnd_unit_label(p_code text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = bps, public AS $$
DECLARE m text[] := regexp_match(upper(COALESCE(p_code, '')), '^([0-9]+(?:/[0-9]+)?)([A-Z]+)$');
BEGIN
  IF m IS NULL THEN RETURN bps.fnd_unit_base_label(p_code); END IF;
  RETURN m[1] || ' ' || bps.fnd_unit_base_label(m[2]);
END $$;

CREATE OR REPLACE FUNCTION bps.fnd_unit_pieces(p_code text) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path = bps, public AS $$
DECLARE m text[] := regexp_match(upper(COALESCE(p_code, '')), '^(?:([0-9]+)(?:/([0-9]+))?)?([A-Z]+)$'); per numeric; n numeric;
BEGIN
  IF m IS NULL THEN RETURN NULL; END IF;
  per := CASE m[3] WHEN 'PCS' THEN 1 WHEN 'DOZ' THEN 12 END;
  IF per IS NULL THEN RETURN NULL; END IF;
  n := CASE WHEN m[1] IS NULL THEN 1 WHEN m[2] IS NULL THEN m[1]::numeric ELSE m[1]::numeric / m[2]::numeric END;
  RETURN trim_scale(round(n * per, 4));
END $$;

-- how many base units a unit holds (5DOZ 5, 1/2LB 0.5, LB 1), for sorting
CREATE OR REPLACE FUNCTION bps.fnd_unit_amount(p_code text) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path = bps, public AS $$
DECLARE m text[] := regexp_match(upper(COALESCE(p_code, '')), '^([0-9]+)(?:/([0-9]+))?');
BEGIN
  IF m IS NULL THEN RETURN 1; END IF;
  RETURN CASE WHEN m[2] IS NULL THEN m[1]::numeric ELSE m[1]::numeric / m[2]::numeric END;
END $$;

GRANT EXECUTE ON FUNCTION bps.fnd_unit_from_legacy(text), bps.fnd_unit_base_label(text), bps.fnd_unit_label(text), bps.fnd_unit_pieces(text), bps.fnd_unit_amount(text)
  TO authenticated, service_role, bps_dev;
