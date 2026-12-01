-- ============================================================
-- inv_unit_grams
-- Converts a weight to grams. p_unit: a WEIGHT unit code (g, kg, oz, lb). The grams per unit come from fnd_uom.base_qty
-- (2026-11-30; every tenant's fixed weight units hold the same sizes). NULL for an unknown unit. Used by Inventory › Recipes.
-- ============================================================
CREATE OR REPLACE FUNCTION bps.inv_unit_grams(p_qty numeric, p_unit text)
RETURNS numeric
LANGUAGE sql
STABLE
SET search_path TO 'bps', 'public'
AS $function$
  SELECT p_qty * (SELECT u.base_qty FROM bps.fnd_uom u
                   WHERE u.uom_category = 'WEIGHT' AND lower(replace(u.uom_code, ' ', '_')) = lower(btrim(p_unit)) LIMIT 1);
$function$;
REVOKE EXECUTE ON FUNCTION bps.inv_unit_grams(numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.inv_unit_grams(numeric, text) TO authenticated, service_role, bps_dev;
