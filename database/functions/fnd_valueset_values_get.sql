-- ============================================================
-- fnd_valueset_values_get: the active codes of one or more lookup lists (Admin › Lookup Codes), for pickers.
-- Returns { "<LIST>": [{ value, label, is_default }] } in display order; a list the company doesn't have comes back empty.
-- Reading follows the lookup tables' row security (any access in the active company).
-- ============================================================
CREATE OR REPLACE FUNCTION bps.fnd_valueset_values_get(p_tenant_id bigint, p_codes text[])
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
    SELECT COALESCE(jsonb_object_agg(c.code, COALESCE((
               SELECT jsonb_agg(jsonb_build_object('value', v.value, 'label', v.label, 'is_default', v.is_default) ORDER BY v.display_order, v.label)
                 FROM fnd_valuesets s JOIN fnd_valueset_values v ON v.valueset_id = s.valueset_id
                WHERE s.tenant_id = p_tenant_id AND s.valueset_code = c.code AND s.is_active AND NOT v.is_disabled), '[]'::jsonb)), '{}'::jsonb)
      FROM (SELECT DISTINCT upper(btrim(x)) AS code FROM unnest(p_codes) x WHERE btrim(x) <> '') c;
$function$;

REVOKE EXECUTE ON FUNCTION bps.fnd_valueset_values_get(bigint, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.fnd_valueset_values_get(bigint, text[]) TO authenticated, service_role, bps_dev;
