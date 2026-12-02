-- ============================================================
-- om_import_date
-- A date typed in an order file: YYYY-MM-DD, M/D/YYYY or M/D/YY (US order). NULL when blank or not a real date.
-- ============================================================
CREATE OR REPLACE FUNCTION bps.om_import_date(p_text text)
RETURNS date
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'bps', 'public'
AS $function$
DECLARE v text := btrim(p_text);
BEGIN
    RETURN CASE
        WHEN v ~ '^\d{4}-\d{1,2}-\d{1,2}$' THEN to_date(v, 'YYYY-MM-DD')
        WHEN v ~ '^\d{1,2}/\d{1,2}/\d{4}$' THEN to_date(v, 'MM/DD/YYYY')
        WHEN v ~ '^\d{1,2}/\d{1,2}/\d{2}$' THEN to_date(v, 'MM/DD/YY')
    END;
EXCEPTION WHEN others THEN
    RETURN NULL;  -- e.g. 2/30/2027
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.om_import_date(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_import_date(text) TO authenticated, service_role, bps_dev;
