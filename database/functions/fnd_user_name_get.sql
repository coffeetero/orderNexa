-- ============================================================
-- fnd_user_name_get: a user's display name by their sign-in account (auth user id), for the email-change messages.
-- Server use only (the email routes call it with the service key); not granted to signed-in users.
-- ============================================================
CREATE OR REPLACE FUNCTION bps.fnd_user_name_get(p_auth_user_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
    SELECT u.user_name FROM fnd_users u WHERE u.auth_user_id = p_auth_user_id AND u.deleted_at IS NULL ORDER BY u.user_id LIMIT 1;
$function$;

REVOKE EXECUTE ON FUNCTION bps.fnd_user_name_get(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION bps.fnd_user_name_get(uuid) TO service_role, bps_dev;
