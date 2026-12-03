-- ============================================================
-- Themes table (Admin › Themes, owner request 2026-12-03): every theme a company can pick is a row, so it can be edited and deleted.
--   fnd_themes   one row per theme per company. owner_user_id empty = a company theme (everyone can pick it; admins with
--                admin.appearance write change it); filled = that user's own theme (My themes). theme_code is the id the website
--                and saved preferences use (hearth, sepia, company-…, user-…), unique per company. definition holds the colours
--                and strengths ({v, inputs, strength, source}; validated by the website). is_protected rows (Hearth, Bakery,
--                High contrast) cannot be deleted or changed: Save makes a copy.
-- Each company is seeded with the 18 built-in and curated themes (functions/fnd_themes_seed.sql), on first use or below.
-- Users' own themes in fnd_user_preferences.appearance.custom are copied in as their own rows (for each company they belong to).
-- Replaces the unshipped fnd_tenants.company_themes column (never applied to the cloud).
-- Then apply: functions/fnd_themes_seed.sql, functions/fnd_themes.sql, and run the DO block at the end of fnd_themes.sql.
-- ============================================================
SET search_path TO bps, public;

CREATE TABLE IF NOT EXISTS bps.fnd_themes (
  theme_id       bigint PRIMARY KEY DEFAULT nextval('bps.fnd_entity_id_seq'),
  tenant_id      bigint NOT NULL REFERENCES bps.fnd_tenants(tenant_id) ON DELETE CASCADE,
  owner_user_id  bigint REFERENCES bps.fnd_users(user_id) ON DELETE CASCADE,
  theme_code     text   NOT NULL CONSTRAINT chk_fnd_themes_code CHECK (theme_code ~ '^[A-Za-z0-9_.:-]{1,80}$'),
  label          text   NOT NULL CONSTRAINT chk_fnd_themes_label CHECK (btrim(label) <> '' AND length(label) <= 60),
  definition     jsonb  NOT NULL CONSTRAINT chk_fnd_themes_definition CHECK (jsonb_typeof(definition) = 'object' AND length(definition::text) <= 8192),
  is_protected   boolean NOT NULL DEFAULT false,
  sort_order     integer NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now(),
  created_by     bigint,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  updated_by     bigint,
  CONSTRAINT chk_fnd_themes_protected_company CHECK (NOT is_protected OR owner_user_id IS NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_fnd_themes_code ON bps.fnd_themes (tenant_id, theme_code);
CREATE INDEX IF NOT EXISTS idx_fnd_themes_owner ON bps.fnd_themes (owner_user_id) WHERE owner_user_id IS NOT NULL;
COMMENT ON TABLE bps.fnd_themes IS 'Themes a company can pick (Admin › Themes): company themes (owner_user_id null) and users'' own themes.';

ALTER TABLE bps.fnd_themes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bps.fnd_themes FROM anon, authenticated;
GRANT SELECT ON bps.fnd_themes TO authenticated;   -- changes go through fnd_themes_save / fnd_themes_delete
GRANT ALL ON bps.fnd_themes TO bps_dev;
DROP POLICY IF EXISTS pol_fnd_themes_read ON bps.fnd_themes;
CREATE POLICY pol_fnd_themes_read ON bps.fnd_themes FOR SELECT TO authenticated USING (
  bps.fnd_is_tenant_staff(tenant_id) AND (owner_user_id IS NULL OR owner_user_id = bps.fnd_current_user_id()));
