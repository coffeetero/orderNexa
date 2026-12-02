SET search_path TO bps, public;

DROP FUNCTION IF EXISTS set_customer(bigint, bigint, text, jsonb);

CREATE OR REPLACE FUNCTION fnd_customers_save(
  p_tenant_id bigint,
  p_customer_id bigint default null,
  p_action text default 'update',
  p_payload jsonb default '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = bps, public
AS $$
DECLARE
  v_jwt_raw text;
  v_claims jsonb;
  v_app_user_id bigint;
  v_user_id_from_auth bigint;
  v_is_authorized boolean;
  v_action text;
  v_customer_id bigint;
  v_customer_type text;
BEGIN
  -- Same pattern as fnd_tenants_get: read JWT from GUC so we never call auth.* (no USAGE on schema auth).
  v_jwt_raw := current_setting('request.jwt.claims', true);
  v_claims := COALESCE(NULLIF(v_jwt_raw, ''), '{}')::jsonb;

  v_app_user_id := nullif(v_claims -> 'app_metadata' ->> 'app_user_id', '')::bigint;

  IF nullif(trim(v_claims ->> 'sub'), '') IS NOT NULL THEN
    SELECT usr.user_id
      INTO v_user_id_from_auth
    FROM fnd_users usr
    WHERE usr.auth_user_id = (v_claims ->> 'sub')::uuid
      AND usr.is_active = true
    LIMIT 1;
  END IF;

  IF v_user_id_from_auth IS NOT NULL THEN
    v_app_user_id := v_user_id_from_auth;
  END IF;

  IF v_app_user_id IS NULL THEN
    RAISE EXCEPTION 'Missing app_user_id in JWT claims';
  END IF;

  SELECT EXISTS(
    SELECT 1
    FROM fnd_user_tenants usr_tnt
    WHERE usr_tnt.user_id = v_app_user_id
      AND usr_tnt.tenant_id = p_tenant_id
      AND usr_tnt.is_active = true
  )
    INTO v_is_authorized;

  IF NOT COALESCE(v_is_authorized, false) THEN
    RAISE EXCEPTION 'Tenant access denied for tenant_id %', p_tenant_id;
  END IF;

  v_action := lower(coalesce(trim(p_action), ''));
  v_customer_type := NULLIF(UPPER(TRIM(p_payload ->> 'customer_type')), '');
  IF v_customer_type = 'LOCATION' THEN
    v_customer_type := 'DEPARTMENT';
  END IF;

  -- segment: a value of the company's CUSTOMERSEGMENT list, or empty (Unassigned)
  IF NULLIF(p_payload ->> 'segment_code', '') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM fnd_valueset_values vv JOIN fnd_valuesets vs ON vs.valueset_id = vv.valueset_id
        WHERE vs.tenant_id = p_tenant_id AND vs.valueset_code = 'CUSTOMERSEGMENT' AND vv.value = p_payload ->> 'segment_code' AND NOT vv.is_disabled) THEN
    RAISE EXCEPTION 'Unknown segment %', p_payload ->> 'segment_code';
  END IF;

  IF v_action = 'create' THEN
    INSERT INTO fnd_customers (
      tenant_id,
      customer_parent_id,
      customer_name,
      customer_number,
      customer_type,
      legacy_id,
      billing_type,
      billing_period,
      credit_limit,
      invoice_copy_count,
      is_standing_order,
      is_signature_required,
      is_active,
      is_label_required,
      is_invoice_required,
      is_cost_on_invoice,
      is_cost_on_bill_of_lading,
      is_returns_allowed,
      dept_event_own_codes,
      segment_code,
      created_by,
      updated_by
    )
    VALUES (
      p_tenant_id,
      CASE WHEN p_payload ? 'customer_parent_id' AND p_payload ->> 'customer_parent_id' <> '' THEN (p_payload ->> 'customer_parent_id')::bigint ELSE NULL END,
      coalesce(nullif(p_payload ->> 'customer_name', ''), 'New Customer'),
      nullif(p_payload ->> 'customer_number', ''),
      coalesce(v_customer_type, 'ACCOUNT'),
      CASE WHEN p_payload ? 'legacy_id' AND p_payload ->> 'legacy_id' <> '' THEN (p_payload ->> 'legacy_id')::int ELSE NULL END,
      nullif(p_payload ->> 'billing_type',   ''),
      nullif(p_payload ->> 'billing_period',  ''),
      CASE WHEN p_payload ? 'credit_limit' AND p_payload ->> 'credit_limit' <> '' THEN (p_payload ->> 'credit_limit')::numeric ELSE NULL END,
      greatest(coalesce((p_payload ->> 'invoice_copy_count')::int, 1), 1),
      coalesce((p_payload ->> 'is_standing_order')::boolean, false),
      coalesce((p_payload ->> 'is_signature_required')::boolean, false),
      coalesce((p_payload ->> 'is_active')::boolean, true),
      coalesce((p_payload ->> 'is_label_required')::boolean, false),
      coalesce((p_payload ->> 'is_invoice_required')::boolean, false),
      coalesce((p_payload ->> 'is_cost_on_invoice')::boolean, false),
      coalesce((p_payload ->> 'is_cost_on_bill_of_lading')::boolean, false),
      coalesce((p_payload ->> 'is_returns_allowed')::boolean, true),
      coalesce((p_payload ->> 'dept_event_own_codes')::boolean, false),
      nullif(p_payload ->> 'segment_code', ''),
      v_app_user_id,
      v_app_user_id
    )
    RETURNING customer_id INTO v_customer_id;

    -- Auto-create ADDRESSES system contact
    INSERT INTO fnd_contacts (tenant_id, entity_id, source_table, card_name, contact_type, is_primary, is_active, created_by, updated_by)
    VALUES (p_tenant_id, v_customer_id, 'fnd_customers', 'Billing & Shipping', 'ADDRESSES', FALSE, TRUE, v_app_user_id, v_app_user_id)
    ON CONFLICT DO NOTHING;

    WITH RECURSIVE customer_tree AS (
      SELECT
        cus.tenant_id,
        cus.customer_id,
        cus.customer_id AS resolved_top_customer_id,
        ARRAY[cus.customer_id]::bigint[] AS path_ids
      FROM fnd_customers cus
      WHERE cus.tenant_id = p_tenant_id
        AND cus.customer_parent_id IS NULL

      UNION ALL

      SELECT
        child.tenant_id,
        child.customer_id,
        parent.resolved_top_customer_id,
        parent.path_ids || child.customer_id
      FROM fnd_customers child
      JOIN customer_tree parent
        ON parent.tenant_id = child.tenant_id
       AND parent.customer_id = child.customer_parent_id
      WHERE child.tenant_id = p_tenant_id
        AND NOT child.customer_id = ANY(parent.path_ids)
    )
    UPDATE fnd_customers cus
       SET top_customer_id = tree.resolved_top_customer_id
      FROM customer_tree tree
     WHERE tree.tenant_id = cus.tenant_id
       AND tree.customer_id = cus.customer_id
       AND cus.top_customer_id IS DISTINCT FROM tree.resolved_top_customer_id;

    RETURN jsonb_build_object(
      'success', true,
      'action', 'create',
      'customer_id', v_customer_id,
      'message', 'Customer created'
    );
  ELSIF v_action = 'update' THEN
    IF p_customer_id IS NULL THEN
      RAISE EXCEPTION 'p_customer_id is required for update';
    END IF;

    UPDATE fnd_customers cus
    SET
      customer_parent_id = CASE WHEN p_payload ? 'customer_parent_id' THEN CASE WHEN p_payload ->> 'customer_parent_id' = '' THEN NULL ELSE (p_payload ->> 'customer_parent_id')::bigint END ELSE cus.customer_parent_id END,
      customer_name = CASE WHEN p_payload ? 'customer_name' THEN coalesce(nullif(p_payload ->> 'customer_name', ''), cus.customer_name) ELSE cus.customer_name END,
      customer_number = CASE WHEN p_payload ? 'customer_number' THEN nullif(p_payload ->> 'customer_number', '') ELSE cus.customer_number END,
      customer_type = CASE WHEN p_payload ? 'customer_type' THEN coalesce(v_customer_type, cus.customer_type) ELSE cus.customer_type END,
      legacy_id      = CASE WHEN p_payload ? 'legacy_id'      THEN CASE WHEN p_payload ->> 'legacy_id' = '' THEN NULL ELSE (p_payload ->> 'legacy_id')::int END ELSE cus.legacy_id END,
      billing_type   = CASE WHEN p_payload ? 'billing_type'   THEN nullif(p_payload ->> 'billing_type',  '') ELSE cus.billing_type   END,
      billing_period = CASE WHEN p_payload ? 'billing_period' THEN nullif(p_payload ->> 'billing_period', '') ELSE cus.billing_period END,
      credit_limit   = CASE WHEN p_payload ? 'credit_limit'   THEN CASE WHEN p_payload ->> 'credit_limit' = '' THEN NULL ELSE (p_payload ->> 'credit_limit')::numeric END ELSE cus.credit_limit END,
      invoice_copy_count = CASE WHEN p_payload ? 'invoice_copy_count' THEN greatest(coalesce((p_payload ->> 'invoice_copy_count')::int, cus.invoice_copy_count), 1) ELSE cus.invoice_copy_count END,
      is_standing_order = CASE WHEN p_payload ? 'is_standing_order' THEN (p_payload ->> 'is_standing_order')::boolean ELSE cus.is_standing_order END,
      is_signature_required = CASE WHEN p_payload ? 'is_signature_required' THEN (p_payload ->> 'is_signature_required')::boolean ELSE cus.is_signature_required END,
      is_active = CASE WHEN p_payload ? 'is_active' THEN (p_payload ->> 'is_active')::boolean ELSE cus.is_active END,
      is_label_required = CASE WHEN p_payload ? 'is_label_required' THEN (p_payload ->> 'is_label_required')::boolean ELSE cus.is_label_required END,
      is_invoice_required = CASE WHEN p_payload ? 'is_invoice_required' THEN (p_payload ->> 'is_invoice_required')::boolean ELSE cus.is_invoice_required END,
      is_cost_on_invoice = CASE WHEN p_payload ? 'is_cost_on_invoice' THEN (p_payload ->> 'is_cost_on_invoice')::boolean ELSE cus.is_cost_on_invoice END,
      is_cost_on_bill_of_lading = CASE WHEN p_payload ? 'is_cost_on_bill_of_lading' THEN (p_payload ->> 'is_cost_on_bill_of_lading')::boolean ELSE cus.is_cost_on_bill_of_lading END,
      is_returns_allowed = CASE WHEN p_payload ? 'is_returns_allowed' THEN (p_payload ->> 'is_returns_allowed')::boolean ELSE cus.is_returns_allowed END,
      dept_event_own_codes = CASE WHEN p_payload ? 'dept_event_own_codes' THEN (p_payload ->> 'dept_event_own_codes')::boolean ELSE cus.dept_event_own_codes END,
      segment_code = CASE WHEN p_payload ? 'segment_code' THEN nullif(p_payload ->> 'segment_code', '') ELSE cus.segment_code END,
      updated_by = v_app_user_id
    WHERE cus.tenant_id = p_tenant_id
      AND cus.customer_id = p_customer_id
    RETURNING cus.customer_id INTO v_customer_id;

    IF v_customer_id IS NULL THEN
      RAISE EXCEPTION 'Customer % not found for tenant %', p_customer_id, p_tenant_id;
    END IF;

    WITH RECURSIVE customer_tree AS (
      SELECT
        cus.tenant_id,
        cus.customer_id,
        cus.customer_id AS resolved_top_customer_id,
        ARRAY[cus.customer_id]::bigint[] AS path_ids
      FROM fnd_customers cus
      WHERE cus.tenant_id = p_tenant_id
        AND cus.customer_parent_id IS NULL

      UNION ALL

      SELECT
        child.tenant_id,
        child.customer_id,
        parent.resolved_top_customer_id,
        parent.path_ids || child.customer_id
      FROM fnd_customers child
      JOIN customer_tree parent
        ON parent.tenant_id = child.tenant_id
       AND parent.customer_id = child.customer_parent_id
      WHERE child.tenant_id = p_tenant_id
        AND NOT child.customer_id = ANY(parent.path_ids)
    )
    UPDATE fnd_customers cus
       SET top_customer_id = tree.resolved_top_customer_id
      FROM customer_tree tree
     WHERE tree.tenant_id = cus.tenant_id
       AND tree.customer_id = cus.customer_id
       AND cus.top_customer_id IS DISTINCT FROM tree.resolved_top_customer_id;

    RETURN jsonb_build_object(
      'success', true,
      'action', 'update',
      'customer_id', v_customer_id,
      'message', 'Customer updated'
    );
  ELSIF v_action = 'delete' THEN
    IF p_customer_id IS NULL THEN
      RAISE EXCEPTION 'p_customer_id is required for delete';
    END IF;

    DELETE FROM fnd_customers cus
    WHERE cus.tenant_id = p_tenant_id
      AND cus.customer_id = p_customer_id
    RETURNING cus.customer_id INTO v_customer_id;

    IF v_customer_id IS NULL THEN
      RAISE EXCEPTION 'Customer % not found for tenant %', p_customer_id, p_tenant_id;
    END IF;

    RETURN jsonb_build_object(
      'success', true,
      'action', 'delete',
      'customer_id', v_customer_id,
      'message', 'Customer deleted'
    );
  END IF;

  RAISE EXCEPTION 'Invalid action: %. Expected create, update, or delete.', p_action;
END;
$$;
