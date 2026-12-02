-- ============================================================
-- om_order_inbox_addresses_get / om_order_inbox_addresses_save
-- Company Settings › Email Orders: the addresses order emails arrive at (backlog 20). The given address
-- (<slug>@orders.ordernexa.com) is fixed; the company adds its own mailboxes that forward to it.
-- get  → [{ inbox_address_id, email_address, is_given, last_email_at }], the given address first.
-- save → p_addresses: [{ inbox_address_id (blank for new), email_address }] = the full list of the company's own addresses;
--        ones left out are removed. An address another company uses is refused. Returns get.
-- ============================================================
CREATE OR REPLACE FUNCTION bps.om_order_inbox_addresses_get(p_tenant_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
BEGIN
    PERFORM bps.fnd_assert_active_tenant(p_tenant_id);
    RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('inbox_address_id', inbox_address_id, 'email_address', email_address,
                       'is_given', is_given, 'last_email_at', last_email_at) ORDER BY is_given DESC, email_address)
                       FROM om_order_inbox_addresses WHERE tenant_id = p_tenant_id), '[]'::jsonb);
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.om_order_inbox_addresses_get(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_order_inbox_addresses_get(bigint) TO authenticated, service_role, bps_dev;

CREATE OR REPLACE FUNCTION bps.om_order_inbox_addresses_save(p_tenant_id bigint, p_addresses jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_actor bigint := bps.fnd_nav_app_user_id();
    v_bad   text;
BEGIN
    PERFORM bps.fnd_assert_active_tenant(p_tenant_id);
    IF NOT bps.fnd_has_access_any('{admin.channels}'::text[], 'W') AND NOT bps.fnd_is_trusted() THEN
        RAISE EXCEPTION 'You may not change the email order settings';
    END IF;
    CREATE TEMP TABLE _addr ON COMMIT DROP AS
    SELECT NULLIF(a ->> 'inbox_address_id', '')::bigint AS id, lower(btrim(a ->> 'email_address')) AS email
      FROM jsonb_array_elements(CASE jsonb_typeof(p_addresses) WHEN 'array' THEN p_addresses ELSE '[]'::jsonb END) a;
    SELECT string_agg(email, ', ') INTO v_bad FROM _addr WHERE email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$';
    IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'Not an email address: %', v_bad; END IF;
    SELECT string_agg(email, ', ') INTO v_bad FROM (SELECT email FROM _addr GROUP BY email HAVING count(*) > 1) d;
    IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'Listed twice: %', v_bad; END IF;
    SELECT string_agg(a.email, ', ') INTO v_bad FROM _addr a
     WHERE EXISTS (SELECT 1 FROM bps.om_order_inbox_addresses x WHERE x.email_address = a.email AND x.tenant_id <> p_tenant_id)
        OR a.email LIKE '%@orders.ordernexa.com';
    IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'This address can''t be used: %', v_bad; END IF;

    DELETE FROM om_order_inbox_addresses o WHERE o.tenant_id = p_tenant_id AND NOT o.is_given
       AND o.inbox_address_id NOT IN (SELECT id FROM _addr WHERE id IS NOT NULL);
    UPDATE om_order_inbox_addresses o SET email_address = a.email, updated_at = now(), updated_by = v_actor
      FROM _addr a WHERE o.inbox_address_id = a.id AND o.tenant_id = p_tenant_id AND NOT o.is_given AND o.email_address <> a.email;
    INSERT INTO om_order_inbox_addresses (tenant_id, email_address, created_by, updated_by)
    SELECT p_tenant_id, a.email, v_actor, v_actor FROM _addr a
     WHERE a.id IS NULL AND NOT EXISTS (SELECT 1 FROM om_order_inbox_addresses x WHERE x.email_address = a.email);
    DROP TABLE _addr;
    RETURN bps.om_order_inbox_addresses_get(p_tenant_id);
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.om_order_inbox_addresses_save(bigint, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_order_inbox_addresses_save(bigint, jsonb) TO authenticated, service_role, bps_dev;
