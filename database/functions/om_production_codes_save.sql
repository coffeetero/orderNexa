-- ============================================================
-- om_production_codes_save
-- Saves one production code's name, order, cutoff and delivery settings.
-- p_payload: { production_code, label?, display_order?, cutoff_time 'HH:MI', cutoff_days_before, delivery_days_after, is_active }
-- label and display_order keep their current values when left out. Staff with Application Settings write access (RLS);
-- the code must already exist.
-- ============================================================
CREATE OR REPLACE FUNCTION bps.om_production_codes_save(p_tenant_id bigint, p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_code  text := NULLIF(UPPER(TRIM(p_payload ->> 'production_code')), '');
    v_label text := NULLIF(btrim(p_payload ->> 'label'), '');
BEGIN
    IF p_tenant_id IS NULL OR v_code IS NULL THEN
        RAISE EXCEPTION 'p_tenant_id and production_code are required';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM om_production_codes WHERE tenant_id = p_tenant_id AND production_code = v_code) THEN
        RAISE EXCEPTION 'Production code % does not exist', v_code;
    END IF;

    UPDATE om_production_codes SET
        label               = COALESCE(v_label, label),
        display_order       = COALESCE((p_payload ->> 'display_order')::integer, display_order),
        cutoff_time         = (p_payload ->> 'cutoff_time')::time,
        cutoff_days_before  = COALESCE((p_payload ->> 'cutoff_days_before')::integer, 1),
        delivery_days_after = COALESCE((p_payload ->> 'delivery_days_after')::integer, 1),
        is_active           = COALESCE((p_payload ->> 'is_active')::boolean, TRUE)
     WHERE tenant_id = p_tenant_id AND production_code = v_code;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Not allowed to change production code settings';
    END IF;
    RETURN jsonb_build_object('success', TRUE, 'production_code', v_code);
END;
$function$;
