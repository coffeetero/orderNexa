-- ============================================================
-- fnd_user_access_get: who the signed-in user is inside BPS (replaces three direct table reads in lib/supabase/access.ts).
-- Returns { user_id, user_type, user_name, account_slug } for auth.uid(); account_slug only for a customer user linked to a
-- customer (their first active link, by customer id). NULL fields when the sign-in has no BPS user. Row security applies.
-- ============================================================
CREATE OR REPLACE FUNCTION bps.fnd_user_access_get()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
    SELECT COALESCE((
        SELECT jsonb_build_object('user_id', u.user_id, 'user_type', u.user_type, 'user_name', u.user_name,
                 'account_slug', CASE WHEN u.user_type = 'CUSTOMER_USER' THEN (
                     SELECT c.account_slug FROM fnd_user_customers uc JOIN fnd_customers c ON c.customer_id = uc.customer_id
                      WHERE uc.user_id = u.user_id AND uc.is_active ORDER BY uc.customer_id LIMIT 1) END)
          FROM fnd_users u WHERE u.auth_user_id = auth.uid() ORDER BY u.user_id LIMIT 1),
      jsonb_build_object('user_id', NULL, 'user_type', NULL, 'user_name', NULL, 'account_slug', NULL));
$function$;

REVOKE EXECUTE ON FUNCTION bps.fnd_user_access_get() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.fnd_user_access_get() TO authenticated, service_role, bps_dev;
