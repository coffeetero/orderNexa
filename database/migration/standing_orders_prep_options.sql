-- ============================================================
-- Standing orders: the same item may be on a standing order more than once with different prep options
-- (25 rolls Sliced and 25 Wrapped; owner decision 2026-11-29). The unique line becomes customer + day + time + item +
-- prep options, compared by their codes in any order (om_prep_key), so a renamed prep option label never matters.
-- Load these function files after this one:
--   database/functions/om_standing_orders_save.sql   (refuses two lines with the same item and prep options)
--   database/functions/om_standing_orders_post.sql   (adds a line only when the order has no line with that item and prep options)
-- Safe to re-run.
-- ============================================================
SET search_path = bps, public;

-- The prep option codes of a prep_options value, sorted and joined ('' for none). Accepts the stored form
-- [{"value": "SLICED", "label": "Sliced"}] and plain codes ["SLICED"].
CREATE OR REPLACE FUNCTION bps.om_prep_key(p_prep jsonb) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = bps, public AS $$
  SELECT COALESCE(string_agg(DISTINCT code, ',' ORDER BY code), '')
    FROM (SELECT upper(trim(CASE jsonb_typeof(e) WHEN 'object' THEN e->>'value' ELSE e #>> '{}' END)) AS code
            FROM jsonb_array_elements(CASE jsonb_typeof(p_prep) WHEN 'array' THEN p_prep ELSE '[]'::jsonb END) e) x
   WHERE code <> ''
$$;
GRANT EXECUTE ON FUNCTION bps.om_prep_key(jsonb) TO authenticated, service_role, bps_dev;

ALTER TABLE bps.om_standing_orders DROP CONSTRAINT IF EXISTS uq_om_standing_orders_line;
DROP INDEX IF EXISTS bps.uq_om_standing_orders_line;
CREATE UNIQUE INDEX uq_om_standing_orders_line
    ON bps.om_standing_orders (tenant_id, customer_id, production_dow, production_code, item_id, bps.om_prep_key(prep_options));
