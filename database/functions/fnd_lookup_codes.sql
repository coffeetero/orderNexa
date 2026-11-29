-- ============================================================
-- Admin › Company Settings › Lookup Codes (mockup lookup-codes.html, approved 2026-11-29).
-- The code lists (fnd_valuesets / fnd_valueset_values) people pick from on items, customers and orders.
--   fnd_lookup_list_info(code)            what a list is for: kind (USED / FIXED / NOT_USED), multiple choice, where it shows up
--   fnd_lookup_code_usage(tenant, code)   per code, how many active records use it
--   fnd_lookup_lists_get(tenant)          the lists with their active code counts
--   fnd_lookup_codes_get(tenant, code)    one list's codes in order, with usage
--   fnd_lookup_codes_save(tenant, code, codes, deleted)  names, order, default, active; new codes; deletes of unused codes
-- Rules: a code is the stored key, so it is typed only when added and never changes; a code in use can't be deleted, only
-- made inactive; FIXED lists (they drive posting and billing) can't be changed here; production codes stay in
-- Application Settings. Reading needs any access (as the valueset tables); saving needs Application Settings write access.
-- ============================================================
CREATE OR REPLACE FUNCTION bps.fnd_lookup_list_info(p_code text)
RETURNS TABLE (kind text, multi boolean, used_on text, used_unit text)
LANGUAGE sql IMMUTABLE SET search_path = bps, public AS $$
  SELECT v.kind, v.multi, v.used_on, v.used_unit FROM (VALUES
    ('ITEMCATEGORY',    'USED',     false, 'Item Management (Category), item lists and filters, sales by category.', 'items'),
    ('ITEMUNIT',        'USED',     false, 'Item Management (Unit of sale), Order Entry, labels and invoices.', 'items'),
    ('ITEMDOUGH',       'USED',     false, 'Item Management (Dough). The Baker''s Report groups items by dough in this order.', 'items'),
    ('ITEMSHAPE',       'USED',     false, 'Item Management (Shape). The Baker''s Report lists shapes under each dough.', 'items'),
    ('ITEMPACKING',     'USED',     false, 'Item Management (Packing), packing lists.', 'items'),
    ('ITEMPREP',        'USED',     true,  'Item Management (Allowed and Default preparation), Order Entry and Manage Standing Orders lines, packing labels.', 'items allow it'),
    ('CUSTOMERSEGMENT', 'USED',     false, 'Customer Management (Segment), the Dashboard''s sales by segment.', 'customers'),
    ('ARTRNTYPE',       'FIXED',    false, 'Posting, statements and aging work from these.', NULL),
    ('BLNGTYPE',        'FIXED',    false, 'Customer Management (Billing type): Account and COD.', NULL),
    ('BLNGPRD',         'FIXED',    false, 'Customer Management (Billing period).', NULL),
    ('PRDCTNPD',        'FIXED',    false, 'The days of the week used by standing orders and production.', NULL),
    ('CUSPRICECD',      'NOT_USED', false, 'Old BPS price codes. Pricing books replace them; kept for reference.', NULL),
    ('ADDRTYPE',        'NOT_USED', false, 'Not used yet: contacts use Billing and Shipping ticks on each address.', NULL),
    ('PHONECTGRY',      'NOT_USED', false, 'Not used yet: contacts already store phone, email and website by type.', NULL),
    ('BOXTYPE',         'NOT_USED', false, 'Not used yet: for packing and boxes (items still hold the old box fields).', NULL),
    ('RPTCTGRY',        'NOT_USED', false, 'Not used yet: for the Reports hub categories.', NULL),
    ('TITLE',           'NOT_USED', false, 'Not used yet: for employees.', NULL),
    ('TRUCKID',         'NOT_USED', false, 'Not used yet: for Delivery (vehicles).', NULL)
  ) v(code, kind, multi, used_on, used_unit) WHERE v.code = upper(p_code)
  UNION ALL
  SELECT 'NOT_USED', false, 'Not used yet.', NULL::text
   WHERE upper(p_code) NOT IN ('ITEMCATEGORY','ITEMUNIT','ITEMDOUGH','ITEMSHAPE','ITEMPACKING','ITEMPREP','CUSTOMERSEGMENT','ARTRNTYPE',
                               'BLNGTYPE','BLNGPRD','PRDCTNPD','CUSPRICECD','ADDRTYPE','PHONECTGRY','BOXTYPE','RPTCTGRY','TITLE','TRUCKID')
$$;

-- SECURITY DEFINER: counts items and customers for any user who may read the lists (tenant checked).
CREATE OR REPLACE FUNCTION bps.fnd_lookup_code_usage(p_tenant_id bigint, p_code text)
RETURNS TABLE (value text, used integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = bps, public AS $$
BEGIN
  PERFORM bps.fnd_assert_active_tenant(p_tenant_id);
  RETURN QUERY
  SELECT v.value, (CASE upper(p_code)
      WHEN 'ITEMCATEGORY' THEN (SELECT count(*) FROM fnd_items i WHERE i.tenant_id = p_tenant_id AND i.is_active AND upper(i.category) = upper(v.value))
      WHEN 'ITEMUNIT'     THEN (SELECT count(*) FROM fnd_items i WHERE i.tenant_id = p_tenant_id AND i.is_active AND upper(i.unit_of_sale) = upper(v.value))
      WHEN 'ITEMDOUGH'    THEN (SELECT count(*) FROM fnd_items i WHERE i.tenant_id = p_tenant_id AND i.is_active AND upper(i.dough_type) = upper(v.value))
      WHEN 'ITEMSHAPE'    THEN (SELECT count(*) FROM fnd_items i WHERE i.tenant_id = p_tenant_id AND i.is_active AND upper(i.shape) = upper(v.value))
      WHEN 'ITEMPACKING'  THEN (SELECT count(*) FROM fnd_items i WHERE i.tenant_id = p_tenant_id AND i.is_active AND upper(i.packing) = upper(v.value))
      WHEN 'ITEMPREP'     THEN (SELECT count(*) FROM fnd_items i WHERE i.tenant_id = p_tenant_id AND i.is_active
                                   AND (i.allowed_prep_options ? v.value OR i.default_prep_options ? v.value))
      WHEN 'CUSTOMERSEGMENT' THEN (SELECT count(*) FROM fnd_customers c WHERE c.tenant_id = p_tenant_id AND c.is_active AND c.segment_code = v.value)
      ELSE 0 END)::int
    FROM fnd_valueset_values v JOIN fnd_valuesets s ON s.valueset_id = v.valueset_id
   WHERE s.tenant_id = p_tenant_id AND s.valueset_code = upper(p_code);
END $$;

CREATE OR REPLACE FUNCTION bps.fnd_lookup_lists_get(p_tenant_id bigint) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = bps, public AS $$
BEGIN
  PERFORM bps.fnd_assert_active_tenant(p_tenant_id);
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object('code', s.valueset_code, 'name', s.valueset_name, 'kind', li.kind, 'multi', li.multi,
             'active_codes', (SELECT count(*) FROM fnd_valueset_values v WHERE v.valueset_id = s.valueset_id AND NOT v.is_disabled))
             ORDER BY s.valueset_name)
      FROM fnd_valuesets s CROSS JOIN LATERAL bps.fnd_lookup_list_info(s.valueset_code) li
     WHERE s.tenant_id = p_tenant_id AND s.is_active AND s.valueset_code <> 'PRODUCTIONCODE'), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION bps.fnd_lookup_codes_get(p_tenant_id bigint, p_code text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = bps, public AS $$
DECLARE v_set fnd_valuesets%ROWTYPE; v_info record;
BEGIN
  PERFORM bps.fnd_assert_active_tenant(p_tenant_id);
  SELECT * INTO v_set FROM fnd_valuesets WHERE tenant_id = p_tenant_id AND valueset_code = upper(p_code);
  IF NOT FOUND THEN RAISE EXCEPTION 'Lookup code list % not found', p_code; END IF;
  SELECT * INTO v_info FROM bps.fnd_lookup_list_info(v_set.valueset_code);
  RETURN jsonb_build_object(
    'code', v_set.valueset_code, 'name', v_set.valueset_name, 'kind', v_info.kind, 'multi', v_info.multi,
    'used_on', v_info.used_on, 'used_unit', v_info.used_unit,
    'can_edit', v_info.kind <> 'FIXED' AND bps.fnd_has_access('admin.production', 'W'),
    'codes', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('value', v.value, 'label', v.label, 'is_default', v.is_default,
               'is_active', NOT v.is_disabled, 'used', COALESCE(u.used, 0)) ORDER BY v.display_order, v.value)
        FROM fnd_valueset_values v LEFT JOIN bps.fnd_lookup_code_usage(p_tenant_id, v_set.valueset_code) u ON u.value = v.value
       WHERE v.valueset_id = v_set.valueset_id), '[]'::jsonb));
END $$;

-- p_codes: the whole list in display order, [{ value, label, is_default, is_active }]; a value not in the list yet is added
-- (upper-cased). p_deleted: values to delete (refused when in use). Returns the list as fnd_lookup_codes_get does.
CREATE OR REPLACE FUNCTION bps.fnd_lookup_codes_save(p_tenant_id bigint, p_code text, p_codes jsonb, p_deleted text[] DEFAULT '{}')
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = bps, public AS $$
DECLARE v_set fnd_valuesets%ROWTYPE; v_info record; v_used text; v_user bigint := bps.fnd_current_user_id();
BEGIN
  PERFORM bps.fnd_assert_active_tenant(p_tenant_id);
  IF NOT bps.fnd_has_access('admin.production', 'W') THEN RAISE EXCEPTION 'Not authorised to change lookup codes'; END IF;
  SELECT * INTO v_set FROM fnd_valuesets WHERE tenant_id = p_tenant_id AND valueset_code = upper(p_code) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lookup code list % not found', p_code; END IF;
  SELECT * INTO v_info FROM bps.fnd_lookup_list_info(v_set.valueset_code);
  IF v_info.kind = 'FIXED' THEN RAISE EXCEPTION '% is fixed by the system and can''t be changed here', v_set.valueset_name; END IF;

  DROP TABLE IF EXISTS tmp_lc;
  CREATE TEMP TABLE tmp_lc ON COMMIT DROP AS
  SELECT upper(trim(e->>'value')) AS value_u, trim(COALESCE(e->>'label', '')) AS label,
         COALESCE((e->>'is_default')::boolean, false) AS is_default, COALESCE((e->>'is_active')::boolean, true) AS is_active,
         ord::int AS ord
    FROM jsonb_array_elements(COALESCE(p_codes, '[]'::jsonb)) WITH ORDINALITY x(e, ord);
  IF EXISTS (SELECT 1 FROM tmp_lc WHERE value_u = '' OR label = '') THEN RAISE EXCEPTION 'Each code needs a code and a name'; END IF;
  IF EXISTS (SELECT 1 FROM tmp_lc GROUP BY value_u HAVING count(*) > 1) THEN RAISE EXCEPTION 'A code is in the list twice'; END IF;
  IF NOT v_info.multi AND (SELECT count(*) FROM tmp_lc WHERE is_default) > 1 THEN RAISE EXCEPTION 'Only one code can be the default'; END IF;

  SELECT string_agg(u.value, ', ') INTO v_used
    FROM bps.fnd_lookup_code_usage(p_tenant_id, v_set.valueset_code) u
   WHERE u.used > 0 AND upper(u.value) = ANY (SELECT upper(d) FROM unnest(p_deleted) d);
  IF v_used IS NOT NULL THEN RAISE EXCEPTION 'In use, so they can''t be deleted (make them inactive instead): %', v_used; END IF;
  DELETE FROM fnd_valueset_values v WHERE v.valueset_id = v_set.valueset_id AND upper(v.value) = ANY (SELECT upper(d) FROM unnest(p_deleted) d);

  UPDATE fnd_valueset_values v SET label = t.label, display_order = t.ord * 10, is_default = t.is_default,
         is_disabled = NOT t.is_active, updated_at = now(), updated_by = v_user
    FROM tmp_lc t WHERE v.valueset_id = v_set.valueset_id AND upper(v.value) = t.value_u
     AND (v.label, v.display_order, v.is_default, v.is_disabled) IS DISTINCT FROM (t.label, t.ord * 10, t.is_default, NOT t.is_active);
  INSERT INTO fnd_valueset_values (tenant_id, valueset_id, value, label, display_order, is_default, is_disabled, created_by, updated_by)
  SELECT p_tenant_id, v_set.valueset_id, t.value_u, t.label, t.ord * 10, t.is_default, NOT t.is_active, v_user, v_user
    FROM tmp_lc t WHERE NOT EXISTS (SELECT 1 FROM fnd_valueset_values v WHERE v.valueset_id = v_set.valueset_id AND upper(v.value) = t.value_u);
  -- codes the screen didn't send (none normally) keep their place at the end
  UPDATE fnd_valueset_values v SET display_order = 100000 + v.display_order
   WHERE v.valueset_id = v_set.valueset_id AND NOT EXISTS (SELECT 1 FROM tmp_lc t WHERE t.value_u = upper(v.value)) AND v.display_order < 100000;

  RETURN bps.fnd_lookup_codes_get(p_tenant_id, v_set.valueset_code);
END $$;

REVOKE EXECUTE ON FUNCTION bps.fnd_lookup_code_usage(bigint, text), bps.fnd_lookup_lists_get(bigint), bps.fnd_lookup_codes_get(bigint, text),
  bps.fnd_lookup_codes_save(bigint, text, jsonb, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.fnd_lookup_list_info(text), bps.fnd_lookup_code_usage(bigint, text), bps.fnd_lookup_lists_get(bigint),
  bps.fnd_lookup_codes_get(bigint, text), bps.fnd_lookup_codes_save(bigint, text, jsonb, text[]) TO authenticated, service_role, bps_dev;
