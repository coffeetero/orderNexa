-- ============================================================
-- Operations › Post Orders to Production, by batches (owner requests 2026-12-02; backlog 21). Tables: migration/add_production_postings.sql.
-- Production times are a list (p_codes text[]; NULL = all times); doughs picked on the screen are a list too (p_doughs text[];
-- NULL = all doughs, '' = items with no dough).
--
-- om_production_plan_rows (internal)  what the production dates [p_from, p_to] need, per production date, time and dough, from
--   a basis: ORDERS = the approved orders entered so far (om_production_item_quantities: compound items expanded);
--   LAST_WEEK = the orders of the same weekday a week earlier (date - 7, same time), counted for date. x p_pct / 100.
--   pieces = quantity x the sales unit's pieces (Pcs 1, Doz 12…; units with no piece count, e.g. Box or Lb, add none).
--   weight_lb = quantity x the item's weight per sales unit in pounds (as the Baker's Report). batch_lb = the dough's recipe
--   base batch after loss (the active DOUGH recipe with that dough code, first by name), in lb; batches = weight / batch_lb.
-- om_production_estimate_rows (internal)  per production date, time and dough: the actual pieces and weight (approved orders
--   so far) and the estimated dough (lb): the basis x % (plan_rows), or, where the baker typed Est. Dough for that day and
--   dough under the same basis and %, that weight spread over the day's times in the estimate's proportions (the orders'
--   when the estimate has none). Batches follow the estimate. A typed estimate is for the whole day, so it is worked out
--   over all times and then the times asked for are kept.
-- om_production_order_doughs (internal)  each order in the range and the doughs it needs (compound items expanded), whether it
--   is approved and its pieces per dough; orders with nothing to produce are left out.
-- om_production_plan_get  the baker's screen:
--   doughs  every dough in the range (the sidebar checklist; not filtered), with To Make now.
--   groups  per dough picked: its postings, oldest first, and a Now row. Per posting (as recorded then): Total Curr Orders
--           (orders it counted), Ttl Pcs and Ttl Wt (actual then), Delta Wt (since the dough's previous posting), Est. Dough
--           (lb), Completed (lb typed by then), To Make (Est. Dough - Completed then, at least 0). Now: Total Curr Orders
--           (approved), Waiting approval (pieces in orders not approved yet), Ttl Pcs, Ttl Wt, Delta Wt (since the last
--           posting), Est. Dough (typed = the baker's), Completed (lb), To Make (lb; leftover stock to come, backlog 22).
--           Batches (from the estimate) are returned too, for when doughs have recipes.
-- om_production_posting_save  posts the doughs picked for the dates and times (basis and %): keeps the per-date/time/dough
--   lines (actual and estimated) and the current approved orders per dough. Builds no shipments.
-- om_production_estimate_record  the baker types Est. Dough (lb) for a dough and production day on the Now row (one day, all
--   times); kept under the basis and % in use; NULL goes back to the computed estimate. A new entry each time, the latest counts.
-- om_production_made_record  the baker types the dough made in all (lb) for a dough and production day on the Now row: a new
--   entry each time, the latest counts. A posting row shows the latest entry made up to its time (Completed then).
-- om_production_prepare_shipments  shipments and draft invoices for the dates and times, all doughs
--   (om_production_runs_process per time), once all orders are in. Needed by Packing, Print Invoices, Post Orders to AR.
--   Not on a screen yet (owner removed the button from this page 2026-12-02; where it goes is still to decide).
-- Access: area production.process (R to read, W to save/record), active tenant only. SECURITY DEFINER (recipes and user names
-- are read for the user); every query is filtered by tenant.
-- ============================================================
DROP FUNCTION IF EXISTS bps.om_production_plan_rows(bigint, date, date, text, text, numeric);
DROP FUNCTION IF EXISTS bps.om_production_estimate_rows(bigint, date, date, text[], text, numeric);
DROP FUNCTION IF EXISTS bps.om_production_plan_rows(bigint, date, date, text[], text, numeric);
DROP FUNCTION IF EXISTS bps.om_production_estimate_record(bigint, date, text, text, numeric, numeric);
DROP FUNCTION IF EXISTS bps.om_production_batches_record(bigint, date, text, numeric);
DROP FUNCTION IF EXISTS bps.om_production_plan_get(bigint, date, date, text, text, numeric);
DROP FUNCTION IF EXISTS bps.om_production_plan_get(bigint, date, date, text[], text[], text, numeric);
DROP FUNCTION IF EXISTS bps.om_production_posting_save(bigint, text, date, date, text, text, numeric, text);
DROP FUNCTION IF EXISTS bps.om_production_posting_save(bigint, text, date, date, text[], text, numeric, text);
DROP FUNCTION IF EXISTS bps.om_production_batches_record(bigint, date, text, text, numeric, text);

CREATE OR REPLACE FUNCTION bps.om_production_plan_rows(p_tenant_id bigint, p_from date, p_to date, p_codes text[],
                                                       p_basis text, p_pct numeric)
RETURNS TABLE (production_date date, production_code text, dough_code text, pieces numeric, weight_lb numeric,
               batch_lb numeric, batches numeric)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'bps', 'public'
AS $$
    WITH prm AS (
        SELECT CASE WHEN upper(p_basis) = 'LAST_WEEK' THEN 7 ELSE 0 END AS off, COALESCE(p_pct, 100) / 100.0 AS f
    ), slots AS (
        SELECT DISTINCT o.production_date AS src_date, o.production_date + prm.off AS target_date, o.production_code
          FROM om_orders o, prm
         WHERE o.tenant_id = p_tenant_id AND o.production_date BETWEEN p_from - prm.off AND p_to - prm.off
           AND (p_codes IS NULL OR o.production_code = ANY (p_codes)) AND COALESCE(o.import_status, 'APPROVED') = 'APPROVED'
    ), q AS (
        SELECT s.target_date, COALESCE(s.production_code, '') AS pc, x.item_id, x.quantity
          FROM slots s CROSS JOIN LATERAL bps.om_production_item_quantities(p_tenant_id, s.src_date, s.production_code) x
    ), it AS (
        SELECT q.target_date, q.pc, COALESCE(NULLIF(upper(btrim(i.dough_type)), ''), '') AS dough,
               SUM(q.quantity * CASE WHEN u.base_unit = 'PIECE' THEN u.base_qty ELSE 0 END) * (SELECT f FROM prm) AS pieces,
               SUM(q.quantity * COALESCE(i.item_weight, 0) * COALESCE(w.base_qty / 453.59237, 1)) * (SELECT f FROM prm) AS weight_lb
          FROM q JOIN fnd_items i ON i.item_id = q.item_id
          LEFT JOIN fnd_uom w ON w.uom_id = i.weight_uom_id
          LEFT JOIN fnd_uom u ON u.uom_id = i.uom_id
         GROUP BY 1, 2, 3
        HAVING SUM(q.quantity) <> 0
    ), rc AS (        -- one recipe per dough code: the active DOUGH recipe, first by name
        SELECT DISTINCT ON (upper(r.dough_code)) upper(r.dough_code) AS dough, r.recipe_id
          FROM inv_recipes r
         WHERE r.tenant_id = p_tenant_id AND r.is_active AND r.recipe_type = 'DOUGH' AND NULLIF(btrim(r.dough_code), '') IS NOT NULL
           AND upper(r.dough_code) IN (SELECT dough FROM it)
         ORDER BY upper(r.dough_code), lower(r.recipe_name)
    ), bw AS (
        SELECT rc.dough,
               NULLIF((c.calc -> 'totals' ->> 'total_g')::numeric * (1 - COALESCE((c.calc -> 'totals' ->> 'loss_pct')::numeric, 0) / 100)
                      / 453.59237, 0) AS batch_lb
          FROM rc CROSS JOIN LATERAL (SELECT bps.inv_recipe_calc(p_tenant_id, bps.inv_recipe_json(p_tenant_id, rc.recipe_id)) AS calc) c
    )
    SELECT it.target_date, it.pc, it.dough, round(it.pieces, 1), round(it.weight_lb, 2), round(bw.batch_lb, 3),
           round(it.weight_lb / bw.batch_lb, 2)
      FROM it LEFT JOIN bw ON bw.dough = it.dough
$$;
REVOKE EXECUTE ON FUNCTION bps.om_production_plan_rows(bigint, date, date, text[], text, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION bps.om_production_plan_rows(bigint, date, date, text[], text, numeric) TO service_role, bps_dev;

CREATE OR REPLACE FUNCTION bps.om_production_estimate_rows(p_tenant_id bigint, p_from date, p_to date, p_codes text[],
                                                           p_basis text, p_pct numeric)
RETURNS TABLE (production_date date, production_code text, dough_code text, actual_pieces numeric, actual_weight_lb numeric,
               weight_lb numeric, batch_lb numeric, batches numeric)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'bps', 'public'
AS $function$
#variable_conflict use_column
DECLARE
    v_basis text := upper(COALESCE(p_basis, 'ORDERS'));
    v_pct   numeric := round(COALESCE(p_pct, 100), 2);
    v_same  boolean;
    v_codes text[];
BEGIN
    v_same := v_basis = 'ORDERS' AND v_pct = 100;
    -- a typed estimate is for the whole day: work it out over all times, then keep the times asked for
    v_codes := CASE WHEN EXISTS (SELECT 1 FROM om_production_estimates e WHERE e.tenant_id = p_tenant_id
                                    AND e.production_date BETWEEN p_from AND p_to) THEN NULL ELSE p_codes END;
    RETURN QUERY
    WITH base AS (
        SELECT * FROM bps.om_production_plan_rows(p_tenant_id, p_from, p_to, v_codes, v_basis, v_pct)
    ), act AS (
        SELECT * FROM base WHERE v_same
        UNION ALL
        SELECT * FROM bps.om_production_plan_rows(p_tenant_id, p_from, p_to, v_codes, 'ORDERS', 100) WHERE NOT v_same
    ), j AS (
        SELECT COALESCE(b.production_date, a.production_date) AS d, COALESCE(b.production_code, a.production_code) AS pc,
               COALESCE(b.dough_code, a.dough_code) AS dough, COALESCE(a.pieces, 0) AS ap, COALESCE(a.weight_lb, 0) AS aw,
               COALESCE(b.weight_lb, 0) AS bw, COALESCE(b.batch_lb, a.batch_lb) AS blb
          FROM base b FULL JOIN act a ON a.production_date = b.production_date AND a.production_code = b.production_code
                                     AND a.dough_code = b.dough_code
    ), dd AS (
        SELECT j.d, j.dough, SUM(j.bw) AS sbw, SUM(j.aw) AS saw FROM j GROUP BY 1, 2
    ), ov AS (      -- the latest typed estimate per day and dough under this basis and % (NULL = back to computed)
        SELECT DISTINCT ON (e.production_date, e.dough_code) e.production_date AS d, e.dough_code AS dough, e.weight_lb AS w
          FROM om_production_estimates e
         WHERE e.tenant_id = p_tenant_id AND e.production_date BETWEEN p_from AND p_to AND e.basis = v_basis AND e.pct = v_pct
         ORDER BY e.production_date, e.dough_code, e.recorded_at DESC, e.estimate_entry_id DESC
    ), x AS (
        SELECT j.*, CASE WHEN ov.w IS NULL THEN j.bw
                         WHEN dd.sbw > 0 THEN j.bw * ov.w / dd.sbw
                         WHEN dd.saw > 0 THEN j.aw * ov.w / dd.saw
                         ELSE 0 END AS ew
          FROM j JOIN dd ON dd.d = j.d AND dd.dough = j.dough
          LEFT JOIN ov ON ov.d = j.d AND ov.dough = j.dough
    )
    SELECT x.d, x.pc, x.dough, x.ap, x.aw, round(x.ew, 2), x.blb, round(x.ew / x.blb, 2)
      FROM x
     WHERE (p_codes IS NULL OR x.pc = ANY (p_codes)) AND (x.aw <> 0 OR x.ap <> 0 OR x.ew <> 0);
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.om_production_estimate_rows(bigint, date, date, text[], text, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION bps.om_production_estimate_rows(bigint, date, date, text[], text, numeric) TO service_role, bps_dev;

DROP FUNCTION IF EXISTS bps.om_production_order_doughs(bigint, date, date, text[]);
CREATE OR REPLACE FUNCTION bps.om_production_order_doughs(p_tenant_id bigint, p_from date, p_to date, p_codes text[])
RETURNS TABLE (order_id bigint, customer_id bigint, dough_code text, approved boolean, pieces numeric)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'bps', 'public'
AS $$
    SELECT o.order_id, o.customer_id, COALESCE(NULLIF(upper(btrim(i.dough_type)), ''), ''),
           COALESCE(o.import_status, 'APPROVED') = 'APPROVED',
           SUM(ol.quantity * CASE WHEN pi.item_type = 'COMPOUND' THEN b.quantity ELSE 1 END * CASE WHEN u.base_unit = 'PIECE' THEN u.base_qty ELSE 0 END)
      FROM om_orders o
      JOIN om_order_lines ol ON ol.order_id = o.order_id AND ol.tenant_id = o.tenant_id AND ol.quantity <> 0
      JOIN fnd_items pi ON pi.item_id = ol.item_id
      LEFT JOIN fnd_item_bom b ON pi.item_type = 'COMPOUND' AND b.parent_item_id = pi.item_id AND b.tenant_id = pi.tenant_id
      JOIN fnd_items i ON i.item_id = CASE WHEN pi.item_type = 'COMPOUND' THEN b.item_id ELSE pi.item_id END
      LEFT JOIN fnd_uom u ON u.uom_id = i.uom_id
     WHERE o.tenant_id = p_tenant_id AND o.production_date BETWEEN p_from AND p_to
       AND (p_codes IS NULL OR o.production_code = ANY (p_codes))
     GROUP BY 1, 2, 3, 4
$$;
REVOKE EXECUTE ON FUNCTION bps.om_production_order_doughs(bigint, date, date, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION bps.om_production_order_doughs(bigint, date, date, text[]) TO service_role, bps_dev;

-- Guard shared by the functions below.
CREATE OR REPLACE FUNCTION bps.om_production_postings_check(p_tenant_id bigint, p_mode text, p_from date, p_to date)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'bps', 'public'
AS $$
BEGIN
    PERFORM fnd_assert_active_tenant(p_tenant_id);
    IF bps.fnd_nav_app_user_id() IS NULL OR NOT fnd_has_access('production.process', p_mode) THEN
        RAISE EXCEPTION 'Your role does not allow Post Orders to Production' USING ERRCODE = '42501';
    END IF;
    IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN
        RAISE EXCEPTION 'A valid from date and to date are required';
    END IF;
    IF p_to - p_from > 13 THEN
        RAISE EXCEPTION 'Choose at most 14 production days';
    END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION bps.om_production_postings_check(bigint, text, date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION bps.om_production_postings_check(bigint, text, date, date) TO service_role, bps_dev;

-- Normalizes a list from the screen: trimmed, upper case, no duplicates; NULL stays NULL (= all).
CREATE OR REPLACE FUNCTION bps.om_production_list(p_list text[], p_keep_blank boolean DEFAULT false)
RETURNS text[]
LANGUAGE sql
IMMUTABLE
SET search_path TO 'bps', 'public'
AS $$
    SELECT CASE WHEN p_list IS NULL THEN NULL ELSE COALESCE((SELECT array_agg(DISTINCT upper(btrim(x))) FROM unnest(p_list) x
                                                              WHERE x IS NOT NULL AND (p_keep_blank OR btrim(x) <> '')), '{}') END
$$;

CREATE OR REPLACE FUNCTION bps.om_production_plan_get(p_tenant_id bigint, p_from date, p_to date, p_codes text[] DEFAULT NULL,
                                                      p_doughs text[] DEFAULT NULL, p_basis text DEFAULT 'ORDERS',
                                                      p_pct numeric DEFAULT 100)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_codes  text[] := bps.om_production_list(p_codes);
    v_doughs text[] := bps.om_production_list(p_doughs, true);
    v_basis  text := upper(COALESCE(NULLIF(btrim(p_basis), ''), 'ORDERS'));
    v_pct    numeric := COALESCE(p_pct, 100);
    v_result jsonb;
BEGIN
    PERFORM bps.om_production_postings_check(p_tenant_id, 'R', p_from, p_to);
    IF v_basis NOT IN ('ORDERS', 'LAST_WEEK') THEN RAISE EXCEPTION 'Unknown basis %', p_basis; END IF;
    IF v_pct <= 0 OR v_pct > 500 THEN RAISE EXCEPTION 'The percentage must be above 0 and at most 500'; END IF;

    WITH cur AS (
        SELECT * FROM bps.om_production_estimate_rows(p_tenant_id, p_from, p_to, v_codes, v_basis, v_pct)
    ), pp AS (      -- postings whose dates and times overlap the screen
        SELECT p.* FROM om_production_postings p
         WHERE p.tenant_id = p_tenant_id AND p.from_date <= p_to AND p.to_date >= p_from
           AND (v_codes IS NULL OR p.production_codes IS NULL OR p.production_codes && v_codes)
    ), pdl AS (     -- each posting per dough: actual pieces and weight, estimated dough, batches (dates and times on screen)
        SELECT l.posting_id, l.dough_code AS d, SUM(l.actual_pieces) AS ap, SUM(l.actual_weight_lb) AS aw, SUM(l.weight_lb) AS w,
               CASE WHEN bool_and(l.batches IS NOT NULL) THEN SUM(l.batches) END AS b
          FROM om_production_posting_lines l JOIN pp ON pp.posting_id = l.posting_id
         WHERE l.production_date BETWEEN p_from AND p_to AND (v_codes IS NULL OR l.production_code = ANY (v_codes))
         GROUP BY 1, 2
    ), pod AS (     -- each posting's orders per dough
        SELECT po.posting_id, po.dough_code AS d, po.order_id
          FROM om_production_posting_orders po JOIN pp ON pp.posting_id = po.posting_id
    ), made AS (    -- the baker's entries for the days on screen (the latest per day and dough counts)
        SELECT m.production_date, m.dough_code AS d, m.weight_lb, m.recorded_at, m.made_entry_id
          FROM om_production_made m
         WHERE m.tenant_id = p_tenant_id AND m.production_date BETWEEN p_from AND p_to
    ), seq AS (     -- posting x dough, in order per dough
        SELECT x.posting_id, x.d, p.posted_at, p.posting_no, p.basis, p.pct, p.posted_by,
               row_number() OVER (PARTITION BY x.d ORDER BY p.posted_at DESC, p.posting_id DESC) AS rn_last
          FROM (SELECT posting_id, d FROM pdl UNION SELECT DISTINCT posting_id, d FROM pod) x JOIN pp p ON p.posting_id = x.posting_id
    ), prow AS (
        SELECT s.*, COALESCE(l.ap, 0) AS ap, COALESCE(l.aw, 0) AS aw, COALESCE(l.w, 0) AS w, l.b,
               (SELECT SUM(x.weight_lb) FROM (SELECT DISTINCT ON (m.production_date) m.weight_lb FROM made m
                                               WHERE m.d = s.d AND m.recorded_at <= s.posted_at
                                               ORDER BY m.production_date, m.recorded_at DESC, m.made_entry_id DESC) x) AS completed,
               COALESCE(l.aw, 0) - COALESCE(lag(l.aw) OVER (PARTITION BY s.d ORDER BY s.posted_at, s.posting_id), 0) AS delta,
               (SELECT count(DISTINCT o.order_id) FROM pod o WHERE o.posting_id = s.posting_id AND o.d = s.d) AS orders
          FROM seq s LEFT JOIN pdl l ON l.posting_id = s.posting_id AND l.d = s.d
    ), od AS (      -- orders now, per dough, with their pieces
        SELECT x.order_id, x.dough_code AS d, x.approved, x.pieces
          FROM bps.om_production_order_doughs(p_tenant_id, p_from, p_to, v_codes) x
    ), ov AS (      -- typed estimates in effect (one production day on screen only)
        SELECT DISTINCT ON (e.dough_code) e.dough_code AS d, e.weight_lb
          FROM om_production_estimates e
         WHERE p_from = p_to AND e.tenant_id = p_tenant_id AND e.production_date = p_from AND e.basis = v_basis AND e.pct = round(v_pct, 2)
         ORDER BY e.dough_code, e.recorded_at DESC, e.estimate_entry_id DESC
    ), nowd AS (
        SELECT dough_code AS d, SUM(actual_pieces) AS ap, SUM(actual_weight_lb) AS aw, SUM(weight_lb) AS w,
               CASE WHEN bool_and(batches IS NOT NULL) THEN SUM(batches) END AS b
          FROM cur GROUP BY 1
    ), keys AS (
        SELECT d FROM nowd UNION SELECT d FROM seq UNION SELECT d FROM od
    ), g AS (       -- per dough: the Now row
        SELECT k.d, COALESCE(lk.label, NULLIF(k.d, ''), 'No dough') AS dough_name, lk.display_order,
               COALESCE(n.ap, 0) AS ap, COALESCE(n.aw, 0) AS aw, COALESCE(n.w, 0) AS w, n.b,
               COALESCE(n.aw, 0) - COALESCE((SELECT r.aw FROM prow r WHERE r.d = k.d AND r.rn_last = 1), 0) AS delta,
               EXISTS (SELECT 1 FROM ov WHERE ov.d = k.d AND ov.weight_lb IS NOT NULL) AS typed,
               (SELECT COALESCE(SUM(x.weight_lb), 0) FROM (SELECT DISTINCT ON (m.production_date) m.weight_lb FROM made m WHERE m.d = k.d
                                                            ORDER BY m.production_date, m.recorded_at DESC, m.made_entry_id DESC) x) AS completed,
               (SELECT count(DISTINCT order_id) FROM od WHERE od.d = k.d AND od.approved) AS orders,
               (SELECT COALESCE(SUM(pieces), 0) FROM od WHERE od.d = k.d AND NOT od.approved) AS waiting,
               (v_doughs IS NULL OR k.d = ANY (v_doughs)) AS picked
          FROM keys k LEFT JOIN nowd n ON n.d = k.d
          LEFT JOIN LATERAL (SELECT v.label, v.display_order FROM fnd_valueset_values v JOIN fnd_valuesets vs ON vs.valueset_id = v.valueset_id
                              WHERE vs.tenant_id = p_tenant_id AND vs.valueset_code = 'ITEMDOUGH' AND upper(v.value) = k.d LIMIT 1) lk ON true
    ), gn AS (
        SELECT g.*, greatest(g.w - g.completed, 0) AS make FROM g
    )
    SELECT jsonb_build_object(
        'from', p_from, 'to', p_to, 'production_codes', v_codes, 'doughs_picked', v_doughs, 'basis', v_basis, 'pct', v_pct,
        'date_label', to_char(p_from, 'FMDay, MM.DD.YY') || CASE WHEN p_to > p_from THEN ' - ' || to_char(p_to, 'FMDay, MM.DD.YY') ELSE '' END,
        'last_week_label', CASE WHEN v_basis = 'LAST_WEEK' THEN to_char(p_from - 7, 'FMDay, MM.DD.YY')
                                || CASE WHEN p_to > p_from THEN ' - ' || to_char(p_to - 7, 'FMDay, MM.DD.YY') ELSE '' END END,
        'doughs', COALESCE((SELECT jsonb_agg(jsonb_build_object('dough_code', d, 'dough_name', dough_name,
                     'weight_lb', round(w, 2), 'make', round(make, 2)) ORDER BY d = '', display_order NULLS LAST, dough_name) FROM gn), '[]'::jsonb),
        'groups', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                     'dough_code', gn.d, 'dough_name', gn.dough_name,
                     'postings', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                          'posting_id', r.posting_id, 'posting_no', r.posting_no, 'posted_at', r.posted_at, 'posted_by_name', u.user_name,
                          'basis', r.basis, 'pct', r.pct, 'orders', r.orders, 'pieces', r.ap, 'delta_lb', round(r.delta, 2),
                          'actual_lb', round(r.aw, 2), 'estimated_lb', round(r.w, 2), 'batches', r.b, 'completed', r.completed,
                          'make', round(greatest(r.w - COALESCE(r.completed, 0), 0), 2))
                          ORDER BY r.posted_at, r.posting_id)
                          FROM prow r LEFT JOIN fnd_users u ON u.user_id = r.posted_by WHERE r.d = gn.d), '[]'::jsonb),
                     'now', jsonb_build_object('orders', gn.orders, 'waiting', gn.waiting, 'pieces', gn.ap, 'delta_lb', round(gn.delta, 2),
                          'actual_lb', round(gn.aw, 2), 'estimated_lb', round(gn.w, 2), 'typed', gn.typed, 'batches', gn.b,
                          'completed', gn.completed, 'make', round(gn.make, 2)))
                     ORDER BY gn.d = '', gn.display_order NULLS LAST, gn.dough_name) FROM gn WHERE gn.picked), '[]'::jsonb))
      INTO v_result;
    RETURN v_result;
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.om_production_plan_get(bigint, date, date, text[], text[], text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_production_plan_get(bigint, date, date, text[], text[], text, numeric) TO authenticated, service_role, bps_dev;

CREATE OR REPLACE FUNCTION bps.om_production_posting_save(p_tenant_id bigint, p_from date, p_to date, p_codes text[] DEFAULT NULL,
                                                          p_doughs text[] DEFAULT NULL, p_basis text DEFAULT 'ORDERS',
                                                          p_pct numeric DEFAULT 100, p_note text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_codes  text[] := bps.om_production_list(p_codes);
    v_doughs text[] := bps.om_production_list(p_doughs, true);
    v_basis  text := upper(COALESCE(NULLIF(btrim(p_basis), ''), 'ORDERS'));
    v_pct    numeric := COALESCE(p_pct, 100);
    v_id     bigint;
    v_no     integer;
BEGIN
    PERFORM bps.om_production_postings_check(p_tenant_id, 'W', p_from, p_to);
    IF v_basis NOT IN ('ORDERS', 'LAST_WEEK') THEN RAISE EXCEPTION 'Unknown basis %', p_basis; END IF;
    IF v_pct <= 0 OR v_pct > 500 THEN RAISE EXCEPTION 'The percentage must be above 0 and at most 500'; END IF;
    IF v_codes = '{}' THEN RAISE EXCEPTION 'Choose at least one production time'; END IF;
    IF v_doughs = '{}' THEN RAISE EXCEPTION 'Choose at least one dough'; END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended('om_production_postings', p_tenant_id));   -- one Posting No at a time per company
    INSERT INTO om_production_postings (tenant_id, posting_no, from_date, to_date, production_codes, dough_codes, basis, pct, note, posted_by)
    VALUES (p_tenant_id, (SELECT COALESCE(max(posting_no), 0) + 1 FROM om_production_postings WHERE tenant_id = p_tenant_id),
            p_from, p_to, v_codes, v_doughs, v_basis, v_pct, NULLIF(btrim(p_note), ''), bps.fnd_nav_app_user_id())
    RETURNING posting_id, posting_no INTO v_id, v_no;

    INSERT INTO om_production_posting_lines (posting_id, tenant_id, production_date, production_code, dough_code, actual_pieces,
                                             actual_weight_lb, weight_lb, batch_lb, batches)
    SELECT v_id, p_tenant_id, r.production_date, r.production_code, r.dough_code, r.actual_pieces, r.actual_weight_lb, r.weight_lb,
           r.batch_lb, r.batches
      FROM bps.om_production_estimate_rows(p_tenant_id, p_from, p_to, v_codes, v_basis, v_pct) r
     WHERE v_doughs IS NULL OR r.dough_code = ANY (v_doughs);

    INSERT INTO om_production_posting_orders (posting_id, tenant_id, order_id, customer_id, dough_code)
    SELECT v_id, p_tenant_id, x.order_id, x.customer_id, x.dough_code
      FROM bps.om_production_order_doughs(p_tenant_id, p_from, p_to, v_codes) x
     WHERE x.approved AND (v_doughs IS NULL OR x.dough_code = ANY (v_doughs));

    UPDATE om_production_postings p
       SET pieces = COALESCE(t.pieces, 0), actual_weight_lb = COALESCE(t.aw, 0), weight_lb = COALESCE(t.weight_lb, 0), batches = t.batches,
           order_count = o.n, customer_count = o.c
      FROM (SELECT SUM(actual_pieces) AS pieces, SUM(actual_weight_lb) AS aw, SUM(weight_lb) AS weight_lb, SUM(batches) AS batches
              FROM om_production_posting_lines WHERE posting_id = v_id) t,
           (SELECT count(DISTINCT order_id) AS n, count(DISTINCT customer_id) AS c
              FROM om_production_posting_orders WHERE posting_id = v_id) o
     WHERE p.posting_id = v_id;

    RETURN jsonb_build_object('posting_id', v_id, 'posting_no', v_no);
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.om_production_posting_save(bigint, date, date, text[], text[], text, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_production_posting_save(bigint, date, date, text[], text[], text, numeric, text) TO authenticated, service_role, bps_dev;

CREATE OR REPLACE FUNCTION bps.om_production_estimate_record(p_tenant_id bigint, p_production_date date, p_dough_code text,
                                                             p_basis text, p_pct numeric, p_weight_lb numeric)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_basis text := upper(COALESCE(NULLIF(btrim(p_basis), ''), 'ORDERS'));
    v_pct   numeric := COALESCE(p_pct, 100);
BEGIN
    PERFORM bps.om_production_postings_check(p_tenant_id, 'W', p_production_date, p_production_date);
    IF v_basis NOT IN ('ORDERS', 'LAST_WEEK') THEN RAISE EXCEPTION 'Unknown basis %', p_basis; END IF;
    IF v_pct <= 0 OR v_pct > 500 THEN RAISE EXCEPTION 'The percentage must be above 0 and at most 500'; END IF;
    IF p_weight_lb < 0 OR p_weight_lb > 99999 THEN RAISE EXCEPTION 'Est. Dough must be between 0 and 99,999 lb'; END IF;
    INSERT INTO om_production_estimates (tenant_id, production_date, dough_code, basis, pct, weight_lb, recorded_by)
    VALUES (p_tenant_id, p_production_date, COALESCE(upper(btrim(p_dough_code)), ''), v_basis, round(v_pct, 2), p_weight_lb,
            bps.fnd_nav_app_user_id());
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.om_production_estimate_record(bigint, date, text, text, numeric, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_production_estimate_record(bigint, date, text, text, numeric, numeric) TO authenticated, service_role, bps_dev;

CREATE OR REPLACE FUNCTION bps.om_production_made_record(p_tenant_id bigint, p_production_date date, p_dough_code text, p_weight_lb numeric)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'bps', 'public'
AS $function$
BEGIN
    PERFORM bps.om_production_postings_check(p_tenant_id, 'W', p_production_date, p_production_date);
    IF p_weight_lb IS NULL OR p_weight_lb < 0 OR p_weight_lb > 99999 THEN RAISE EXCEPTION 'Completed must be between 0 and 99,999 lb'; END IF;
    INSERT INTO om_production_made (tenant_id, production_date, dough_code, weight_lb, recorded_by)
    VALUES (p_tenant_id, p_production_date, COALESCE(upper(btrim(p_dough_code)), ''), p_weight_lb, bps.fnd_nav_app_user_id());
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.om_production_made_record(bigint, date, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_production_made_record(bigint, date, text, numeric) TO authenticated, service_role, bps_dev;

CREATE OR REPLACE FUNCTION bps.om_production_prepare_shipments(p_tenant_id bigint, p_from date, p_to date, p_codes text[] DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_codes  text[] := bps.om_production_list(p_codes);
    v_result jsonb := '[]'::jsonb;
    v_code   text;
BEGIN
    PERFORM bps.om_production_postings_check(p_tenant_id, 'W', p_from, p_to);
    IF v_codes = '{}' THEN RAISE EXCEPTION 'Choose at least one production time'; END IF;
    IF v_codes IS NULL THEN
        RETURN bps.om_production_runs_process(p_tenant_id, p_from, p_to, NULL);
    END IF;
    FOREACH v_code IN ARRAY v_codes LOOP
        BEGIN
            v_result := v_result || bps.om_production_runs_process(p_tenant_id, p_from, p_to, v_code);
        EXCEPTION WHEN raise_exception THEN
            IF SQLERRM NOT LIKE 'No open production runs%' THEN RAISE; END IF;   -- a time with no runs is skipped
        END;
    END LOOP;
    IF jsonb_array_length(v_result) = 0 THEN
        RAISE EXCEPTION 'No open production runs between % and % for these times', p_from, p_to;
    END IF;
    RETURN v_result;
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.om_production_prepare_shipments(bigint, date, date, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_production_prepare_shipments(bigint, date, date, text[]) TO authenticated, service_role, bps_dev;
