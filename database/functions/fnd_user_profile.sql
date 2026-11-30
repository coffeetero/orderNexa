-- ============================================================
-- Profile › Preferences: the signed-in user's own display preferences (time zone, language, number / currency / date /
-- time formats). Replaces the Profile page reading and writing fnd_users from the browser.
--   fnd_user_profile_get()        { user_type, time_zone, language, number_format, currency_format, date_format, time_format }
--   fnd_user_profile_save(prefs)  saves only those six fields, on the caller's own user row; returns the profile
-- A preference left out (or blank) is cleared to NULL, which means "use the browser's".
-- ============================================================
CREATE OR REPLACE FUNCTION bps.fnd_user_profile_get()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
    SELECT (SELECT jsonb_build_object('user_type', u.user_type, 'time_zone', u.time_zone, 'language', u.language,
                     'number_format', u.number_format, 'currency_format', u.currency_format, 'date_format', u.date_format,
                     'time_format', u.time_format)
              FROM fnd_users u WHERE u.auth_user_id = auth.uid() ORDER BY u.user_id LIMIT 1);
$function$;

CREATE OR REPLACE FUNCTION bps.fnd_user_profile_save(p_prefs jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v text;
BEGIN
    IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
    FOREACH v IN ARRAY ARRAY['time_zone', 'language', 'number_format', 'currency_format', 'date_format', 'time_format'] LOOP
        IF length(COALESCE(p_prefs ->> v, '')) > 60 THEN RAISE EXCEPTION 'The % setting is too long', v; END IF;
    END LOOP;
    UPDATE fnd_users SET
        time_zone       = NULLIF(btrim(p_prefs ->> 'time_zone'), ''),
        language        = NULLIF(btrim(p_prefs ->> 'language'), ''),
        number_format   = NULLIF(btrim(p_prefs ->> 'number_format'), ''),
        currency_format = NULLIF(btrim(p_prefs ->> 'currency_format'), ''),
        date_format     = NULLIF(btrim(p_prefs ->> 'date_format'), ''),
        time_format     = NULLIF(btrim(p_prefs ->> 'time_format'), '')
     WHERE auth_user_id = auth.uid();
    IF NOT FOUND THEN RAISE EXCEPTION 'User profile not found'; END IF;
    RETURN bps.fnd_user_profile_get();
END;
$function$;

REVOKE EXECUTE ON FUNCTION bps.fnd_user_profile_get(), bps.fnd_user_profile_save(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.fnd_user_profile_get(), bps.fnd_user_profile_save(jsonb) TO authenticated, service_role, bps_dev;
