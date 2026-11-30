-- ============================================================
-- om_production_codes_get
-- The tenant's production codes (om_production_codes, the one place they are defined since 2026-11-29): name, order,
-- cutoff and delivery settings, in display order.
-- ============================================================
CREATE OR REPLACE FUNCTION bps.om_production_codes_get(p_tenant_id bigint)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'production_code',     pc.production_code,
               'label',               pc.label,
               'display_order',       pc.display_order,
               'cutoff_time',         to_char(pc.cutoff_time, 'HH24:MI'),
               'cutoff_days_before',  pc.cutoff_days_before,
               'delivery_days_after', pc.delivery_days_after,
               'is_active',           pc.is_active
           ) ORDER BY pc.display_order, pc.production_code), '[]'::jsonb)
      FROM om_production_codes pc
     WHERE pc.tenant_id = p_tenant_id;
$function$;
