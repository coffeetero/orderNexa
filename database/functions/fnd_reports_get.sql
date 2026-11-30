-- ============================================================
-- fnd_reports_get: the reports of one hub (PRODUCTION) the current user may run, from the report catalog (fnd_reports):
-- seeded reports and the company's own, active only, filtered by each report's access area (the user's roles).
-- Returns [{ report_code, report_name, description, group_name, kind, run_kind, run_list,
--   parameters: [{ key, type, label, required, default_rule, default_from, default_to, customer_basis, list_label, default_value }] }]
-- in group order, then report order. Default dates (TOMORROW / TODAY) are worked out here, in the company's time zone.
-- Staff only.
-- ============================================================
CREATE OR REPLACE FUNCTION bps.fnd_reports_get(p_tenant_id bigint, p_hub text DEFAULT 'PRODUCTION')
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_today date;
BEGIN
    PERFORM bps.fnd_assert_active_tenant(p_tenant_id);
    v_today := (now() AT TIME ZONE COALESCE(bps.fnd_tenant_time_zone(p_tenant_id), 'UTC'))::date;
    IF NOT bps.fnd_is_tenant_staff(p_tenant_id) THEN
        RAISE EXCEPTION 'Only company staff can run reports';
    END IF;
    RETURN COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
                   'report_code', r.report_code, 'report_name', r.report_name, 'description', r.description,
                   'group_name', r.group_name, 'kind', r.kind, 'run_kind', r.run_kind, 'run_list', r.run_list,
                   'parameters', COALESCE((
                       SELECT jsonb_agg(jsonb_build_object(
                                'key', p.param_key, 'type', p.param_type, 'label', p.label, 'required', p.is_required,
                                'default_rule', p.default_rule,
                                'default_from', CASE p.default_rule WHEN 'TOMORROW' THEN v_today + 1 WHEN 'TODAY' THEN v_today END,
                                'default_to',   CASE p.default_rule WHEN 'TOMORROW' THEN v_today + 1 WHEN 'TODAY' THEN v_today END,
                                'customer_basis', p.customer_basis, 'list_label', p.list_label, 'default_value', p.default_value)
                              ORDER BY p.sort_order, p.param_key)
                         FROM fnd_report_parameters p WHERE p.report_id = r.report_id), '[]'::jsonb))
                 ORDER BY r.group_order, r.group_name, r.sort_order, r.report_name)
          FROM fnd_reports r
         WHERE (r.tenant_id IS NULL OR r.tenant_id = p_tenant_id) AND r.hub = upper(p_hub) AND r.is_active
           AND bps.fnd_has_access(r.area_key, 'R')), '[]'::jsonb);
END;
$function$;

REVOKE EXECUTE ON FUNCTION bps.fnd_reports_get(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.fnd_reports_get(bigint, text) TO authenticated, service_role, bps_dev;
