-- ============================================================
-- fnd_themes_list / fnd_themes_save / fnd_themes_delete (Admin › Themes, 2026-12-03)
-- list:   the company's themes and the caller's own (tenant staff only), protected first; seeds a company that has none yet.
--         Returns {themes: [{id, label, definition, protected, mine}], can_edit} where can_edit = write access to admin.appearance.
-- save:   adds or changes one theme by its code. Company themes need admin.appearance write; a user's own themes only their owner.
--         p_company moves a theme between Company and My themes. Protected themes cannot be changed (the website saves a copy).
-- delete: removes one theme. Protected themes cannot be deleted.
-- SECURITY DEFINER: fnd_themes is read-only for staff; the checks below are the gate.
-- Prerequisites: migration/add_fnd_themes.sql, functions/fnd_themes_seed.sql.
-- ============================================================
CREATE OR REPLACE FUNCTION bps.fnd_themes_list(p_tenant_id bigint)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = bps, public
AS $$
DECLARE v_user bigint := bps.fnd_current_user_id();
BEGIN
  IF NOT bps.fnd_is_tenant_staff(p_tenant_id) THEN RAISE EXCEPTION 'Not authorised for this company'; END IF;
  IF NOT EXISTS (SELECT 1 FROM fnd_themes t WHERE t.tenant_id = p_tenant_id AND t.owner_user_id IS NULL) THEN
    PERFORM bps.fnd_themes_seed(p_tenant_id);
  END IF;
  RETURN jsonb_build_object(
    'themes', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', t.theme_code, 'label', t.label, 'definition', t.definition,
                                          'protected', t.is_protected, 'mine', t.owner_user_id IS NOT NULL)
                       ORDER BY (t.owner_user_id IS NOT NULL), t.is_protected DESC, t.sort_order, lower(t.label))
      FROM fnd_themes t
      WHERE t.tenant_id = p_tenant_id AND (t.owner_user_id IS NULL OR t.owner_user_id = v_user)), '[]'::jsonb),
    'can_edit', bps.fnd_has_access('admin.appearance', 'W'));
END $$;

CREATE OR REPLACE FUNCTION bps.fnd_themes_save(p_tenant_id bigint, p_code text, p_label text, p_definition jsonb, p_company boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = bps, public
AS $$
DECLARE
  v_user  bigint := bps.fnd_current_user_id();
  v_admin boolean := bps.fnd_has_access('admin.appearance', 'W');
  v_row   fnd_themes%ROWTYPE;
  v_owner bigint := CASE WHEN p_company THEN NULL ELSE bps.fnd_current_user_id() END;
BEGIN
  IF NOT bps.fnd_is_tenant_staff(p_tenant_id) THEN RAISE EXCEPTION 'Not authorised for this company'; END IF;
  IF p_code IS NULL OR p_code !~ '^[A-Za-z0-9_.:-]{1,80}$' THEN RAISE EXCEPTION 'The theme code is not valid'; END IF;
  IF p_label IS NULL OR btrim(p_label) = '' OR length(p_label) > 60 THEN RAISE EXCEPTION 'Give the theme a name (up to 60 characters)'; END IF;
  IF p_definition IS NULL OR jsonb_typeof(p_definition) <> 'object' THEN RAISE EXCEPTION 'p_definition must be a JSON object'; END IF;
  IF length(p_definition::text) > 8192 THEN RAISE EXCEPTION 'The theme is too large'; END IF;
  IF p_company AND NOT v_admin THEN RAISE EXCEPTION 'Not authorised: company themes need Themes write access'; END IF;

  SELECT * INTO v_row FROM fnd_themes t WHERE t.tenant_id = p_tenant_id AND t.theme_code = p_code FOR UPDATE;
  IF FOUND THEN
    IF v_row.is_protected THEN RAISE EXCEPTION '% is protected and cannot be changed; save a copy instead', v_row.label; END IF;
    IF v_row.owner_user_id IS NULL AND NOT v_admin THEN RAISE EXCEPTION 'Not authorised: company themes need Themes write access'; END IF;
    IF v_row.owner_user_id IS NOT NULL AND v_row.owner_user_id IS DISTINCT FROM v_user THEN RAISE EXCEPTION 'Not authorised: this theme belongs to someone else'; END IF;
    UPDATE fnd_themes SET label = btrim(p_label), definition = p_definition, owner_user_id = v_owner, updated_at = now(), updated_by = v_user
    WHERE theme_id = v_row.theme_id;
  ELSE
    IF (SELECT count(*) FROM fnd_themes t WHERE t.tenant_id = p_tenant_id AND t.owner_user_id IS NOT DISTINCT FROM v_owner) >= (CASE WHEN p_company THEN 60 ELSE 20 END) THEN
      RAISE EXCEPTION 'You can keep up to % %', CASE WHEN p_company THEN 60 ELSE 20 END, CASE WHEN p_company THEN 'company themes' ELSE 'themes of your own' END;
    END IF;
    INSERT INTO fnd_themes (tenant_id, owner_user_id, theme_code, label, definition, sort_order, created_by, updated_by)
    VALUES (p_tenant_id, v_owner, p_code, btrim(p_label), p_definition,
            COALESCE((SELECT max(t.sort_order) FROM fnd_themes t WHERE t.tenant_id = p_tenant_id), 0) + 10, v_user, v_user);
  END IF;
  RETURN bps.fnd_themes_list(p_tenant_id);
END $$;

CREATE OR REPLACE FUNCTION bps.fnd_themes_delete(p_tenant_id bigint, p_code text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = bps, public
AS $$
DECLARE v_row fnd_themes%ROWTYPE;
BEGIN
  IF NOT bps.fnd_is_tenant_staff(p_tenant_id) THEN RAISE EXCEPTION 'Not authorised for this company'; END IF;
  SELECT * INTO v_row FROM fnd_themes t WHERE t.tenant_id = p_tenant_id AND t.theme_code = p_code FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'That theme no longer exists'; END IF;
  IF v_row.is_protected THEN RAISE EXCEPTION '% is protected and cannot be deleted', v_row.label; END IF;
  IF v_row.owner_user_id IS NULL AND NOT bps.fnd_has_access('admin.appearance', 'W') THEN RAISE EXCEPTION 'Not authorised: company themes need Themes write access'; END IF;
  IF v_row.owner_user_id IS NOT NULL AND v_row.owner_user_id IS DISTINCT FROM bps.fnd_current_user_id() THEN RAISE EXCEPTION 'Not authorised: this theme belongs to someone else'; END IF;
  DELETE FROM fnd_themes WHERE theme_id = v_row.theme_id;
  RETURN bps.fnd_themes_list(p_tenant_id);
END $$;

REVOKE ALL ON FUNCTION bps.fnd_themes_list(bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION bps.fnd_themes_save(bigint, text, text, jsonb, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION bps.fnd_themes_delete(bigint, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION bps.fnd_themes_list(bigint) TO authenticated, bps_dev, service_role;
GRANT EXECUTE ON FUNCTION bps.fnd_themes_save(bigint, text, text, jsonb, boolean) TO authenticated, bps_dev, service_role;
GRANT EXECUTE ON FUNCTION bps.fnd_themes_delete(bigint, text) TO authenticated, bps_dev, service_role;

-- One-time backfill (safe to re-run): seed every company, then copy users' own themes from their preferences into each company they belong to.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tenant_id FROM bps.fnd_tenants LOOP PERFORM bps.fnd_themes_seed(t.tenant_id); END LOOP;
  INSERT INTO bps.fnd_themes (tenant_id, owner_user_id, theme_code, label, definition, sort_order, created_by, updated_by)
  SELECT ut.tenant_id, p.user_id, c->>'id', left(btrim(c->>'label'), 60), c - 'id' - 'label', 1000 + ord::int, p.user_id, p.user_id
  FROM bps.fnd_user_preferences p
  CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(p.appearance->'custom') = 'array' THEN p.appearance->'custom' ELSE '[]'::jsonb END) WITH ORDINALITY AS x(c, ord)
  JOIN bps.fnd_user_tenants ut ON ut.user_id = p.user_id AND ut.is_active
  WHERE c->>'id' ~ '^[A-Za-z0-9_.:-]{1,80}$' AND btrim(COALESCE(c->>'label', '')) <> '' AND jsonb_typeof(c->'inputs') = 'object'
  ON CONFLICT (tenant_id, theme_code) DO NOTHING;
END $$;
