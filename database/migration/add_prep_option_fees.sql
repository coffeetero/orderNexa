-- ============================================================
-- Prep option fees (backlog 23, owner approved 2026-12-01; docs/design/prep-option-fees-plan.md).
-- Prep options (finishing only: sliced, bagged, covered) become items in a "Prep Options" category, so each customer's fee
-- per unit comes from pricing books like any price:
--   inv_item_categories.is_prep_option   its items are prep options: never in item search, never on Baker's or packing
--                                         reports (the PREP category also has requires_baking / requires_packing off).
--   fnd_item_prep_options                which prep options an item allows, and which are pre-ticked (is_default);
--                                         replaces fnd_items.allowed_prep_options / default_prep_options (dropped here).
--   om_order_lines.prep_fee              the line's fee: sum of the chosen options' prices x quantity in the fee's unit
--                                         (computed by om_orders_save / om_standing_orders_post; not taxable).
--   om_orders.prep_fee_amount            the order's prep fees. Order total = amount + prep_fee_amount + delivery_charge.
--   ar_transaction_lines source PREP     an invoice line per order line with a prep fee (line key 'P' || order_line_id).
-- Order and standing order lines keep prep_options JSONB, each entry now [{item_id, value: item number, label: item name}];
-- om_prep_key keys on item_id, and an order may hold the same item only once per set of prep options.
-- ITEMPREP codes move to items: SLICED -> SLCD Sliced (per DOZ), WRAPPED -> BG Bagged (per BAG; owner: wrapped = bagged),
-- COVERED -> CVRD Covered (per PCS); any other code keeps its value and label (per PCS). No prices are created: fees start
-- when pricing books price these items. The ITEMPREP lookup list is retired; the old BAGGED FEE item is made inactive.
-- Orders get fees when next saved (owner: no recompute of open orders).
-- Load after this file: functions om_prep_key (in this file), om_prep_fee_factor, om_prep_options_normalize,
-- om_line_prep_fee, om_items_get_v2, om_orders_get_v2, om_orders_save, om_standing_orders_save, om_standing_orders_post,
-- om_standing_orders_get, om_production_run_process, ar_invoices_print_get, fnd_items_profile_get, fnd_items_profile_save,
-- fnd_lookup_codes, inv_item_setup.
-- ============================================================
SET search_path = bps, public;

-- ── Category flag and the Prep Options category ─────────────────────────
ALTER TABLE bps.inv_item_categories ADD COLUMN IF NOT EXISTS is_prep_option boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN bps.inv_item_categories.is_prep_option IS
  'Items in this category are prep options (finishing, priced per unit in pricing books): never offered in item search.';

INSERT INTO bps.inv_item_categories (tenant_id, category_code, category_name, sort_order, requires_baking, requires_packing, is_prep_option)
SELECT t.tenant_id, 'PREP', 'Prep Options',
       COALESCE((SELECT max(c.sort_order) FROM bps.inv_item_categories c WHERE c.tenant_id = t.tenant_id), 0) + 1, false, false, true
  FROM bps.fnd_tenants t
ON CONFLICT (tenant_id, category_code) DO UPDATE SET is_prep_option = true, requires_baking = false, requires_packing = false;

-- ── Which prep options an item allows ────────────────────────────────────
CREATE TABLE IF NOT EXISTS bps.fnd_item_prep_options (
  item_prep_option_id bigint PRIMARY KEY DEFAULT nextval('bps.fnd_entity_id_seq'),
  tenant_id     bigint  NOT NULL REFERENCES bps.fnd_tenants(tenant_id) ON DELETE CASCADE,
  item_id       bigint  NOT NULL REFERENCES bps.fnd_items(item_id) ON DELETE CASCADE,
  prep_item_id  bigint  NOT NULL REFERENCES bps.fnd_items(item_id) ON DELETE RESTRICT,
  is_default    boolean NOT NULL DEFAULT false,
  sort_order    integer NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now(),
  created_by    bigint,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  updated_by    bigint,
  CONSTRAINT uq_fnd_item_prep_options UNIQUE (item_id, prep_item_id)
);
COMMENT ON TABLE bps.fnd_item_prep_options IS
  'Prep options an item allows (prep_item_id: an item in an is_prep_option category); is_default = ticked on new lines.';
CREATE INDEX IF NOT EXISTS ix_fnd_item_prep_options_tenant ON bps.fnd_item_prep_options (tenant_id);
CREATE INDEX IF NOT EXISTS ix_fnd_item_prep_options_prep ON bps.fnd_item_prep_options (prep_item_id);
ALTER TABLE bps.fnd_item_prep_options OWNER TO bps_owner;

DROP TRIGGER IF EXISTS trg_fnd_item_prep_options_set_updated ON bps.fnd_item_prep_options;
CREATE TRIGGER trg_fnd_item_prep_options_set_updated BEFORE UPDATE ON bps.fnd_item_prep_options FOR EACH ROW EXECUTE FUNCTION bps.fn_set_updated_at_ts_only();
DROP TRIGGER IF EXISTS trg_fnd_item_prep_options_audit ON bps.fnd_item_prep_options;
CREATE TRIGGER trg_fnd_item_prep_options_audit AFTER INSERT OR DELETE OR UPDATE ON bps.fnd_item_prep_options FOR EACH ROW EXECUTE FUNCTION bps.fn_audit_log('item_prep_option_id');

ALTER TABLE bps.fnd_item_prep_options ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON bps.fnd_item_prep_options TO authenticated;
DROP POLICY IF EXISTS pol_fnd_item_prep_options_read ON bps.fnd_item_prep_options;
CREATE POLICY pol_fnd_item_prep_options_read ON bps.fnd_item_prep_options FOR SELECT TO authenticated USING (
  (SELECT bps.fnd_is_trusted()) OR (tenant_id = (SELECT bps.fnd_active_tenant_id()) AND (SELECT bps.fnd_has_any_access('R'))));
DROP POLICY IF EXISTS pol_fnd_item_prep_options_ins ON bps.fnd_item_prep_options;
CREATE POLICY pol_fnd_item_prep_options_ins ON bps.fnd_item_prep_options FOR INSERT TO authenticated WITH CHECK (
  (SELECT bps.fnd_is_trusted()) OR (tenant_id = (SELECT bps.fnd_active_tenant_id())
    AND (SELECT bps.fnd_has_access_any(ARRAY['inventory.item-profile', 'inventory.manage'], 'W'))));
DROP POLICY IF EXISTS pol_fnd_item_prep_options_upd ON bps.fnd_item_prep_options;
CREATE POLICY pol_fnd_item_prep_options_upd ON bps.fnd_item_prep_options FOR UPDATE TO authenticated USING (
  (SELECT bps.fnd_is_trusted()) OR (tenant_id = (SELECT bps.fnd_active_tenant_id())
    AND (SELECT bps.fnd_has_access_any(ARRAY['inventory.item-profile', 'inventory.manage'], 'W'))))
  WITH CHECK ((SELECT bps.fnd_is_trusted()) OR tenant_id = (SELECT bps.fnd_active_tenant_id()));
DROP POLICY IF EXISTS pol_fnd_item_prep_options_del ON bps.fnd_item_prep_options;
CREATE POLICY pol_fnd_item_prep_options_del ON bps.fnd_item_prep_options FOR DELETE TO authenticated USING (
  (SELECT bps.fnd_is_trusted()) OR (tenant_id = (SELECT bps.fnd_active_tenant_id())
    AND (SELECT bps.fnd_has_access_any(ARRAY['inventory.item-profile', 'inventory.manage'], 'D'))));

-- ── Fee columns ──────────────────────────────────────────────────────────
ALTER TABLE bps.om_order_lines ADD COLUMN IF NOT EXISTS prep_fee numeric(14,4) NOT NULL DEFAULT 0;
COMMENT ON COLUMN bps.om_order_lines.prep_fee IS
  'Prep fee for the line: sum of the chosen prep options'' prices x quantity in the fee''s unit (om_line_prep_fee). Not taxable; not in extended_amount.';
ALTER TABLE bps.om_orders ADD COLUMN IF NOT EXISTS prep_fee_amount numeric(14,4) NOT NULL DEFAULT 0;
COMMENT ON COLUMN bps.om_orders.prep_fee_amount IS 'Sum of the lines'' prep fees. Order total = amount + prep_fee_amount + delivery_charge.';

ALTER TABLE bps.ar_transaction_lines DROP CONSTRAINT IF EXISTS ar_transaction_lines_source_type_check;
ALTER TABLE bps.ar_transaction_lines ADD CONSTRAINT ar_transaction_lines_source_type_check
  CHECK (source_type IN ('ITEM', 'DELIVERY', 'FEE', 'PREP', 'ADJUSTMENT'));

-- ── ITEMPREP codes become prep option items ─────────────────────────────
-- The two unique indexes use om_prep_key, which changes below: dropped here and built again at the end.
DROP INDEX IF EXISTS bps.uq_om_standing_orders_line;
DROP INDEX IF EXISTS bps.uq_om_order_lines_item_prep;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'bps' AND table_name = 'fnd_items'
                    AND column_name = 'allowed_prep_options') THEN
    RETURN;   -- already migrated
  END IF;

  CREATE TEMP TABLE _prep_map ON COMMIT DROP AS
  SELECT s.tenant_id, upper(btrim(v.value)) AS code, v.display_order,
         CASE upper(btrim(v.value)) WHEN 'SLICED' THEN 'SLCD' WHEN 'WRAPPED' THEN 'BG' WHEN 'COVERED' THEN 'CVRD' ELSE upper(btrim(v.value)) END AS item_number,
         CASE upper(btrim(v.value)) WHEN 'WRAPPED' THEN 'Bagged' ELSE v.label END AS item_name,
         CASE upper(btrim(v.value)) WHEN 'SLICED' THEN 'DOZ' WHEN 'WRAPPED' THEN 'BAG' ELSE 'PCS' END AS uom_code,
         NULL::bigint AS prep_item_id
    FROM bps.fnd_valuesets s JOIN bps.fnd_valueset_values v ON v.valueset_id = s.valueset_id
   WHERE s.valueset_code = 'ITEMPREP';

  INSERT INTO bps.fnd_items (tenant_id, item_number, item_name, category_id, uom_id, is_active)
  SELECT m.tenant_id, m.item_number, m.item_name,
         (SELECT c.category_id FROM bps.inv_item_categories c WHERE c.tenant_id = m.tenant_id AND c.category_code = 'PREP'),
         COALESCE((SELECT u.uom_id FROM bps.fnd_uom u WHERE u.tenant_id = m.tenant_id AND u.uom_code = m.uom_code),
                  (SELECT u.uom_id FROM bps.fnd_uom u WHERE u.tenant_id = m.tenant_id AND u.uom_code = 'PCS')),
         true
    FROM _prep_map m
  ON CONFLICT (tenant_id, item_number) DO NOTHING;

  UPDATE _prep_map m SET prep_item_id = i.item_id
    FROM bps.fnd_items i WHERE i.tenant_id = m.tenant_id AND i.item_number = m.item_number;

  -- an item number already used by an ordinary item would be wrong to reuse
  IF EXISTS (SELECT 1 FROM _prep_map m JOIN bps.fnd_items i ON i.item_id = m.prep_item_id
               JOIN bps.inv_item_categories c ON c.category_id = i.category_id WHERE NOT c.is_prep_option) THEN
    RAISE EXCEPTION 'A prep option item number (SLCD, BG, CVRD...) is already used by an item outside Prep Options';
  END IF;

  INSERT INTO bps.fnd_item_prep_options (tenant_id, item_id, prep_item_id, is_default, sort_order)
  SELECT i.tenant_id, i.item_id, m.prep_item_id, bool_or(i.default_prep_options ? m.code), min(m.display_order)
    FROM bps.fnd_items i
    CROSS JOIN LATERAL (SELECT upper(btrim(x)) AS code FROM jsonb_array_elements_text(i.allowed_prep_options || i.default_prep_options) x) a
    JOIN _prep_map m ON m.tenant_id = i.tenant_id AND m.code = a.code
   GROUP BY i.tenant_id, i.item_id, m.prep_item_id
  ON CONFLICT (item_id, prep_item_id) DO NOTHING;

  -- lines: [{value, label}] or ["CODE"] -> [{item_id, value, label}]
  UPDATE bps.om_order_lines l
     SET prep_options = (SELECT COALESCE(jsonb_agg(DISTINCT jsonb_build_object('item_id', m.prep_item_id, 'value', m.item_number, 'label', m.item_name)), '[]'::jsonb)
                           FROM jsonb_array_elements(l.prep_options) e
                           JOIN _prep_map m ON m.tenant_id = l.tenant_id
                            AND m.code = upper(btrim(CASE jsonb_typeof(e) WHEN 'object' THEN e ->> 'value' ELSE e #>> '{}' END)))
   WHERE l.prep_options <> '[]'::jsonb;

  UPDATE bps.om_standing_orders so
     SET prep_options = (SELECT COALESCE(jsonb_agg(DISTINCT jsonb_build_object('item_id', m.prep_item_id, 'value', m.item_number, 'label', m.item_name)), '[]'::jsonb)
                           FROM jsonb_array_elements(so.prep_options) e
                           JOIN _prep_map m ON m.tenant_id = so.tenant_id
                            AND m.code = upper(btrim(CASE jsonb_typeof(e) WHEN 'object' THEN e ->> 'value' ELSE e #>> '{}' END)))
   WHERE so.prep_options <> '[]'::jsonb;

  ALTER TABLE bps.fnd_items DROP COLUMN allowed_prep_options, DROP COLUMN default_prep_options;
  UPDATE bps.fnd_valuesets SET is_active = false WHERE valueset_code = 'ITEMPREP';
  -- replaced by the BG prep option (owner, 2026-12-01)
  UPDATE bps.fnd_items SET is_active = false WHERE item_number = '20005-515' AND upper(item_name) = 'BAGGED FEE';
END $$;

-- ── Line key: item + prep options, compared by prep item ids ────────────
-- The prep options of a prep_options value, sorted and joined ('' for none): item ids, or codes for entries without one.
CREATE OR REPLACE FUNCTION bps.om_prep_key(p_prep jsonb) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = bps, public AS $$
  SELECT COALESCE(string_agg(DISTINCT k, ',' ORDER BY k), '')
    FROM (SELECT CASE WHEN jsonb_typeof(e) = 'object' AND e ? 'item_id' THEN e ->> 'item_id'
                      ELSE upper(trim(CASE jsonb_typeof(e) WHEN 'object' THEN e ->> 'value' ELSE e #>> '{}' END)) END AS k
            FROM jsonb_array_elements(CASE jsonb_typeof(p_prep) WHEN 'array' THEN p_prep ELSE '[]'::jsonb END) e) x
   WHERE k <> ''
$$;
GRANT EXECUTE ON FUNCTION bps.om_prep_key(jsonb) TO authenticated, service_role, bps_dev;

CREATE UNIQUE INDEX uq_om_standing_orders_line
    ON bps.om_standing_orders (tenant_id, customer_id, production_dow, production_code, item_id, bps.om_prep_key(prep_options));
CREATE UNIQUE INDEX uq_om_order_lines_item_prep
    ON bps.om_order_lines (order_id, item_id, bps.om_prep_key(prep_options));
