-- ============================================================
-- om_order_import_upload
-- Imports a customer's order file for one account. Staff only (row security applies).
-- p_payload: { customer_id (the ACCOUNT), sender_customer_id, file_name, layout, production_date, production_code, file_total, rows: [...] }
--   sender_customer_id: an emailed file's approved sender's customer (the account, a site or a department). It is the
--   customer for rows with a blank Cus no, and the sender's reach: rows may only be for it or customers under it (owner
--   2026-12-01: a contact on a department orders for that department, on a site for its departments, on the account for
--   all). When not given (an upload in Import Orders), the account.
--   Dept/Event (standard layout): when it is the customer number (exact, any case) or else the only name (any case) of a
--   department or site of the account, the row is for that department (blank event); it must be the row's customer or
--   under it and inside the sender's reach, else an ERROR. An inactive department, or no match, keeps the text as the
--   order's event; with a WARNING unless the account's dept_event_own_codes is on (codes of the customer's own, e.g.
--   Featherstone's C-2003).
--   rows are the data rows only, in file order. Two layouts:
--   layout 'standard' (email orders, backlog 20; owner decisions 2026-12-01):
--     Cus no | Customer | Dept/Event | Production date | Production time | PO Number | Item no | Item description | Qty |
--     Prep Options | Notes
--     rows: [{ cus_no, customer_name, department_event, production_date, production_time, po_number, item_number, item_desc,
--              qty, prep_options, notes }]
--     Every row needs its production date (YYYY-MM-DD, M/D/YYYY or M/D/YY, om_import_date) and production time (a production
--     code or its label, e.g. MORNING or AM); a missing or unknown one refuses the file, one line per distinct problem with its rows. The payload's
--     production_date and production_code are not used.
--     file_total: the optional last row "Total, <qty>"; when it differs from the sum of the rows' quantities, a WARNING on
--     the file's last row (staff can still approve).
--   any other layout (the Export Orders layout Cus no, Customer, Department/Event, Item no, Item description, Qty):
--     rows: [{ cus_no, customer_name, department_event, item_number, item_desc, qty }], all for the payload's
--     production_date and production_code (required).
-- A file becomes one import per production date and code (the "slot"), grouped by file name and upload time.
-- department_event: rows of one cus no with different events become separate orders with that event (a reseller's own
-- customer code); blank = the usual default event. Different PO numbers also become separate orders.
-- customer_name: optional; when filled and less than 40% similar (pg_trgm, ignoring case, punctuation and & vs AND) to both
-- the customer's name and the account's name, a WARNING.
-- prep_options: full names or item numbers of prep options, comma separated ("sliced,bagged"), matched to the item's
-- allowed prep options; each must be priced by the customer's pricing books on the delivery date (as for customers in
-- Order Entry). The fee is computed by om_orders_save. Two options of one prep group (e.g. two Slicing options) make the
-- row an error (2026-12-05). notes: saved on the order line.
-- Every row is kept in om_order_import_rows with what it matched and its issue:
--   ERROR   customer number not found / not in this account, item not found / inactive, quantity not above 0, no price,
--           a prep option the item does not allow or the customer's pricing books do not price, the item with the same
--           prep options already on an earlier row for the same customer, event and PO
--   WARNING the description differs from the item's name (the item number wins); the customer name differs; the file total
-- Rows without an ERROR become order lines: one order per cus no, event and PO, saved through om_orders_save (numbering, run,
-- totals), priced from the customer's pricing books for the delivery date (fnd_item_prices_map, as Order Entry). Orders are
-- marked order_source 'Import' and import_status IMPORTED, or ISSUES when some of that customer's rows have errors.
-- A not-yet-approved import for the same account, date and code is replaced (its orders deleted). Approved imports and
-- hand-entered orders are never touched. Refused when a slot's run is closed or has shipped deliveries.
-- Returns om_order_import_get for the file's first import, plus file_imports: [{ order_import_id, production_date,
-- production_code, import_status, row_count, order_count, error_count, warning_count, total_amount }] for all of them.
-- ============================================================
CREATE OR REPLACE FUNCTION bps.om_order_import_upload(p_tenant_id bigint, p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_actor    bigint  := bps.fnd_nav_app_user_id();
    v_account  bigint  := NULLIF(p_payload ->> 'customer_id', '')::bigint;
    v_standard boolean := COALESCE(p_payload ->> 'layout', '') = 'standard';
    v_rows     jsonb   := COALESCE(p_payload -> 'rows', '[]'::jsonb);
    v_total    text    := NULLIF(btrim(p_payload ->> 'file_total'), '');
    v_reach    bigint  := COALESCE(NULLIF(p_payload ->> 'sender_customer_id', '')::bigint, v_account);
    v_acc_name text;
    v_own_codes boolean;
    v_src      jsonb;
    v_bad      text;
    v_slot     record;
    v_delivery date;
    v_import   bigint;
    v_imports  bigint[] := '{}';
    v_cust     record;
    v_prices   jsonb;
    v_lines    jsonb;
    v_saved    jsonb;
    v_sum      numeric;
    v_last     bigint;
BEGIN
    IF NOT bps.fnd_is_tenant_staff(p_tenant_id) THEN
        RAISE EXCEPTION 'Only tenant staff can import orders';
    END IF;
    IF v_account IS NULL OR NOT EXISTS (SELECT 1 FROM fnd_customers WHERE tenant_id = p_tenant_id AND customer_id = v_account
                                           AND upper(btrim(customer_type)) = 'ACCOUNT') THEN
        RAISE EXCEPTION 'Pick the customer account the file is for';
    END IF;
    SELECT customer_name, dept_event_own_codes INTO v_acc_name, v_own_codes FROM fnd_customers WHERE customer_id = v_account;
    IF v_reach <> v_account AND NOT EXISTS (SELECT 1 FROM fnd_customers WHERE tenant_id = p_tenant_id AND customer_id = v_reach AND top_customer_id = v_account) THEN
        RAISE EXCEPTION 'The sender''s customer is not part of this account';
    END IF;
    IF jsonb_typeof(v_rows) <> 'array' OR jsonb_array_length(v_rows) = 0 THEN
        RAISE EXCEPTION 'The file has no rows';
    END IF;
    IF jsonb_array_length(v_rows) > 10000 THEN
        RAISE EXCEPTION 'The file has more than 10,000 rows';
    END IF;

    -- each row with its file row number and its slot (production date and code)
    IF v_standard THEN
        SELECT jsonb_agg(x.r || jsonb_build_object('row_number', x.ord, 'p_date', bps.om_import_date(x.r ->> 'production_date'),
                         'p_code', (SELECT pc.production_code FROM om_production_codes pc WHERE pc.tenant_id = p_tenant_id
                                       AND upper(btrim(x.r ->> 'production_time')) IN (pc.production_code, upper(btrim(pc.label)))
                                     ORDER BY (pc.production_code = upper(btrim(x.r ->> 'production_time'))) DESC LIMIT 1))
                         ORDER BY x.ord)
          INTO v_src FROM jsonb_array_elements(v_rows) WITH ORDINALITY AS x(r, ord);
        -- one line per distinct problem with its rows: "Production date is not a date (e.g. 150): 108 rows (rows 1–108)"
        SELECT string_agg(g.reason || COALESCE(' (e.g. ' || g.example || ')', '') || ': ' || bps.om_rows_note(g.rows), E'\n' ORDER BY g.first_row)
          INTO v_bad
          FROM (SELECT b.reason, (array_agg(b.val ORDER BY b.rn))[1] AS example, array_agg(b.rn) AS rows, min(b.rn) AS first_row
                  FROM (SELECT (e ->> 'row_number')::int AS rn,
                               CASE WHEN NULLIF(btrim(e ->> 'production_date'), '') IS NULL THEN 'Production date is missing'
                                    WHEN e ->> 'p_date' IS NULL THEN 'Production date is not a date'
                                    WHEN NULLIF(btrim(e ->> 'production_time'), '') IS NULL THEN 'Production time is missing'
                                    ELSE 'Production time is not a production time' END AS reason,
                               CASE WHEN NULLIF(btrim(e ->> 'production_date'), '') IS NULL THEN NULL
                                    WHEN e ->> 'p_date' IS NULL THEN left(btrim(e ->> 'production_date'), 40)
                                    ELSE left(NULLIF(btrim(e ->> 'production_time'), ''), 40) END AS val
                          FROM jsonb_array_elements(v_src) e WHERE e ->> 'p_date' IS NULL OR e ->> 'p_code' IS NULL) b
                 GROUP BY b.reason) g;
        IF v_bad IS NOT NULL THEN
            RAISE EXCEPTION E'The file was rejected: every row needs a production date and time.\n%', v_bad;
        END IF;
    ELSE
        IF NULLIF(p_payload ->> 'production_date', '') IS NULL OR NULLIF(btrim(p_payload ->> 'production_code'), '') IS NULL THEN
            RAISE EXCEPTION 'Production date and production code are required';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM om_production_codes WHERE tenant_id = p_tenant_id
                          AND production_code = upper(btrim(p_payload ->> 'production_code'))) THEN
            RAISE EXCEPTION 'Production code % does not exist', upper(btrim(p_payload ->> 'production_code'));
        END IF;
        SELECT jsonb_agg(x.r || jsonb_build_object('row_number', x.ord, 'p_date', (p_payload ->> 'production_date')::date,
                         'p_code', upper(btrim(p_payload ->> 'production_code'))) ORDER BY x.ord)
          INTO v_src FROM jsonb_array_elements(v_rows) WITH ORDINALITY AS x(r, ord);
    END IF;

    FOR v_slot IN SELECT (e ->> 'p_date')::date AS p_date, e ->> 'p_code' AS p_code
                    FROM jsonb_array_elements(v_src) e
                   GROUP BY 1, 2 ORDER BY min((e ->> 'row_number')::int) LOOP
        IF EXISTS (SELECT 1 FROM om_production_runs r WHERE r.tenant_id = p_tenant_id AND r.production_date = v_slot.p_date
                      AND r.production_code = v_slot.p_code
                      AND (r.run_status = 'CLOSED' OR EXISTS (SELECT 1 FROM om_shipments s WHERE s.production_run_id = r.production_run_id
                                                                AND s.shipment_status IN ('SHIPPED', 'DELIVERED')))) THEN
            RAISE EXCEPTION 'The % % run is closed or has shipped deliveries; orders can no longer be imported', v_slot.p_date, v_slot.p_code;
        END IF;
        v_delivery := bps.om_delivery_date_calc(p_tenant_id, v_slot.p_date, v_slot.p_code);

        -- replace a not-yet-approved import for the same slot
        DELETE FROM om_orders o USING om_order_imports i
         WHERE o.order_import_id = i.order_import_id AND i.tenant_id = p_tenant_id AND i.customer_id = v_account
           AND i.production_date = v_slot.p_date AND i.production_code = v_slot.p_code AND i.import_status <> 'APPROVED';
        DELETE FROM om_order_imports
         WHERE tenant_id = p_tenant_id AND customer_id = v_account AND production_date = v_slot.p_date
           AND production_code = v_slot.p_code AND import_status <> 'APPROVED';

        INSERT INTO om_order_imports (tenant_id, customer_id, production_date, production_code, file_name, import_status, created_by, updated_by)
        VALUES (p_tenant_id, v_account, v_slot.p_date, v_slot.p_code, NULLIF(btrim(p_payload ->> 'file_name'), ''), 'IMPORTED', v_actor, v_actor)
        RETURNING order_import_id INTO v_import;
        v_imports := v_imports || v_import;

        -- the rows, matched to customers (acct: the account and its departments/sites; tree: the sender's reach) and items
        WITH RECURSIVE acct(customer_id) AS (
            SELECT v_account
            UNION ALL
            SELECT c.customer_id FROM fnd_customers c JOIN acct ON c.customer_parent_id = acct.customer_id
             WHERE c.tenant_id = p_tenant_id AND upper(btrim(c.customer_type)) <> 'ACCOUNT'
        ), tree(customer_id) AS (
            SELECT v_reach
            UNION ALL
            SELECT c.customer_id FROM fnd_customers c JOIN tree ON c.customer_parent_id = tree.customer_id
             WHERE c.tenant_id = p_tenant_id AND upper(btrim(c.customer_type)) <> 'ACCOUNT'
        ), src AS (
            SELECT (r ->> 'row_number')::int AS row_number, NULLIF(btrim(r ->> 'cus_no'), '') AS cus_no, NULLIF(btrim(r ->> 'item_number'), '') AS item_number,
                   NULLIF(btrim(r ->> 'item_desc'), '') AS item_desc, NULLIF(btrim(r ->> 'qty'), '') AS qty_text,
                   NULLIF(upper(btrim(r ->> 'department_event')), '') AS department_event,
                   NULLIF(btrim(r ->> 'customer_name'), '') AS customer_name,
                   NULLIF(btrim(r ->> 'production_date'), '') AS production_date_text, NULLIF(btrim(r ->> 'production_time'), '') AS production_time,
                   NULLIF(btrim(r ->> 'po_number'), '') AS po_number, NULLIF(btrim(r ->> 'prep_options'), '') AS prep_options_text,
                   NULLIF(btrim(r ->> 'notes'), '') AS notes
              FROM jsonb_array_elements(v_src) r
             WHERE (r ->> 'p_date')::date = v_slot.p_date AND r ->> 'p_code' = v_slot.p_code
        )
        INSERT INTO om_order_import_rows (tenant_id, order_import_id, row_number, cus_no, customer_name, item_number, item_desc, qty_text, department_event,
                                          production_date_text, production_time, po_number, prep_options_text, notes,
                                          customer_id, item_id, quantity, severity, issue)
        SELECT p_tenant_id, v_import, s.row_number, s.cus_no, s.customer_name, s.item_number, s.item_desc, s.qty_text,
               CASE WHEN dm.is_active AND dm.in_reach AND du.under THEN NULL ELSE s.department_event END,
               s.production_date_text, s.production_time, s.po_number, s.prep_options_text, s.notes,
               CASE WHEN dm.is_active AND dm.in_reach AND du.under THEN dm.customer_id ELSE cin.customer_id END, it.item_id, q.qty,
               CASE WHEN e.issue IS NOT NULL THEN 'ERROR' WHEN w.issue IS NOT NULL THEN 'WARNING' END,
               COALESCE(e.issue, w.issue)
          FROM src s
          LEFT JOIN LATERAL (SELECT c.customer_id, c.customer_name FROM fnd_customers c WHERE c.tenant_id = p_tenant_id
                                AND CASE WHEN s.cus_no IS NULL THEN c.customer_id = v_reach ELSE c.customer_number = s.cus_no END
                                AND c.customer_id IN (SELECT customer_id FROM tree) LIMIT 1) cin ON TRUE
          LEFT JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM fnd_customers c WHERE c.tenant_id = p_tenant_id AND c.customer_number = s.cus_no) AS found,
                                    EXISTS (SELECT 1 FROM fnd_customers c WHERE c.tenant_id = p_tenant_id AND c.customer_number = s.cus_no
                                               AND c.customer_id IN (SELECT customer_id FROM acct)) AS in_account) cany ON TRUE
          -- Dept/Event naming a department or site of the account: its customer number first, else its name when only one has it
          LEFT JOIN LATERAL (SELECT d.customer_id, d.customer_name, d.is_active, d.customer_id IN (SELECT customer_id FROM tree) AS in_reach
                               FROM fnd_customers d
                              WHERE v_standard AND s.department_event IS NOT NULL
                                AND d.customer_id = COALESCE(
                                      (SELECT x.customer_id FROM fnd_customers x WHERE x.tenant_id = p_tenant_id AND x.customer_id <> v_account
                                          AND x.customer_id IN (SELECT customer_id FROM acct) AND upper(btrim(x.customer_number)) = s.department_event LIMIT 1),
                                      (SELECT min(x.customer_id) FROM fnd_customers x WHERE x.tenant_id = p_tenant_id AND x.customer_id <> v_account
                                          AND x.customer_id IN (SELECT customer_id FROM acct)
                                          AND upper(regexp_replace(btrim(x.customer_name), '\s+', ' ', 'g')) = regexp_replace(s.department_event, '\s+', ' ', 'g')
                                       HAVING count(*) = 1))) dm ON TRUE
          LEFT JOIN LATERAL (SELECT EXISTS (WITH RECURSIVE up(id) AS (SELECT dm.customer_id
                                                                     UNION ALL
                                                                     SELECT c.customer_parent_id FROM fnd_customers c JOIN up ON c.customer_id = up.id
                                                                      WHERE c.customer_parent_id IS NOT NULL)
                                            SELECT 1 FROM up WHERE up.id = cin.customer_id) AS under) du ON TRUE
          LEFT JOIN LATERAL (SELECT i.item_id, i.item_name, i.is_active FROM fnd_items i WHERE i.tenant_id = p_tenant_id AND i.item_number = s.item_number
                              ORDER BY i.is_active DESC LIMIT 1) it ON TRUE
          LEFT JOIN LATERAL (SELECT CASE WHEN s.qty_text ~ '^\d+(\.\d+)?$' THEN s.qty_text::numeric END AS qty) q ON TRUE
          LEFT JOIN LATERAL (SELECT CASE
                 WHEN s.cus_no IS NULL AND cin.customer_id IS NULL THEN 'Customer number is missing'
                 WHEN cin.customer_id IS NULL AND cany.in_account THEN 'Customer number ' || s.cus_no || ' is outside what this sender may order for'
                 WHEN cin.customer_id IS NULL AND cany.found THEN 'Customer number ' || s.cus_no || ' belongs to another account'
                 WHEN cin.customer_id IS NULL THEN 'Customer number ' || s.cus_no || ' not found'
                 WHEN dm.is_active AND NOT dm.in_reach THEN 'Dept/Event ' || s.department_event || ' (' || dm.customer_name || ') is outside what this sender may order for'
                 WHEN dm.is_active AND NOT du.under THEN 'Dept/Event ' || s.department_event || ' (' || dm.customer_name || ') is not under customer ' || cin.customer_name
                 WHEN s.item_number IS NULL THEN 'Item number is missing'
                 WHEN it.item_id IS NULL THEN 'Item ' || s.item_number || ' not found'
                 WHEN NOT it.is_active THEN 'Item ' || s.item_number || ' is not active'
                 WHEN q.qty IS NULL OR q.qty <= 0 THEN 'Quantity ' || COALESCE(s.qty_text, '(blank)') || ' is not a number above 0'
               END AS issue) e ON TRUE
          -- customer name check: normalised (upper case, & as AND, punctuation as spaces), then trigram similarity
          LEFT JOIN LATERAL (SELECT
                 CASE WHEN s.customer_name IS NOT NULL AND cin.customer_id IS NOT NULL
                       AND extensions.similarity(nm.f, nm.c) < 0.4 AND extensions.similarity(nm.f, nm.a) < 0.4
                      THEN 'Customer name differs (' || cin.customer_name || ')' END AS name_issue
                 FROM (SELECT btrim(regexp_replace(regexp_replace(upper(replace(x.f, '&', ' AND ')), '[^A-Z0-9]+', ' ', 'g'), '\s+', ' ', 'g')) AS f,
                              btrim(regexp_replace(regexp_replace(upper(replace(x.c, '&', ' AND ')), '[^A-Z0-9]+', ' ', 'g'), '\s+', ' ', 'g')) AS c,
                              btrim(regexp_replace(regexp_replace(upper(replace(x.a, '&', ' AND ')), '[^A-Z0-9]+', ' ', 'g'), '\s+', ' ', 'g')) AS a
                         FROM (SELECT COALESCE(s.customer_name, '') AS f, COALESCE(cin.customer_name, '') AS c,
                                      COALESCE((SELECT customer_name FROM fnd_customers WHERE customer_id = v_account), '') AS a) x) nm) wn ON TRUE
          LEFT JOIN LATERAL (SELECT NULLIF(concat_ws('; ',
                                     CASE WHEN dm.customer_id IS NOT NULL AND NOT dm.is_active
                                            THEN 'Dept/Event ' || s.department_event || ' is an inactive department; kept as an event'
                                          WHEN v_standard AND s.department_event IS NOT NULL AND dm.customer_id IS NULL AND NOT COALESCE(v_own_codes, false)
                                            THEN 'Dept/Event ' || s.department_event || ' is not a department of ' || v_acc_name || '; kept as an event' END,
                                     wn.name_issue, CASE WHEN s.item_desc IS NOT NULL AND it.item_name IS NOT NULL
                                          AND upper(regexp_replace(s.item_desc, '\s+', ' ', 'g')) <> upper(regexp_replace(it.item_name, '\s+', ' ', 'g'))
                                         THEN 'Description differs from the item name (' || it.item_name || ')' END), '') AS issue) w ON TRUE;

        -- prep options: each name (or item number) must be one the item allows
        UPDATE om_order_import_rows r SET
               prep_options = m.matched,
               severity = CASE WHEN m.unknown IS NOT NULL THEN 'ERROR' ELSE r.severity END,
               issue    = CASE WHEN m.unknown IS NOT NULL THEN 'Item ' || r.item_number || ' has no prep option ' || m.unknown ELSE r.issue END
          FROM (SELECT r2.order_import_row_id,
                       jsonb_agg(DISTINCT jsonb_build_object('item_id', p.prep_item_id)) FILTER (WHERE p.prep_item_id IS NOT NULL) AS matched,
                       string_agg(t.token, ', ') FILTER (WHERE p.prep_item_id IS NULL) AS unknown
                  FROM om_order_import_rows r2
                  CROSS JOIN LATERAL (SELECT btrim(x) AS token FROM unnest(string_to_array(r2.prep_options_text, ',')) x WHERE btrim(x) <> '') t
                  LEFT JOIN LATERAL (SELECT o.prep_item_id FROM fnd_item_prep_options o JOIN fnd_items pi ON pi.item_id = o.prep_item_id
                                      WHERE o.item_id = r2.item_id AND upper(t.token) IN (upper(pi.item_name), upper(pi.item_number)) LIMIT 1) p ON TRUE
                 WHERE r2.order_import_id = v_import AND r2.item_id IS NOT NULL AND r2.severity IS DISTINCT FROM 'ERROR'
                 GROUP BY r2.order_import_row_id) m
         WHERE r.order_import_row_id = m.order_import_row_id;
        -- the item's Always options are added (2026-12-05)
        UPDATE om_order_import_rows r SET prep_options = bps.om_prep_with_required(p_tenant_id, r.item_id, r.prep_options)
         WHERE r.order_import_id = v_import AND r.item_id IS NOT NULL AND r.severity IS DISTINCT FROM 'ERROR'
           AND EXISTS (SELECT 1 FROM fnd_item_prep_options o WHERE o.item_id = r.item_id AND o.is_required);
        -- prep groups are pick-one (2026-12-05): two Slicing options on a row is an error
        UPDATE om_order_import_rows r SET severity = 'ERROR', issue = c.msg
          FROM (SELECT order_import_row_id, bps.om_prep_group_clash(p_tenant_id, prep_options) AS msg
                  FROM om_order_import_rows WHERE order_import_id = v_import AND prep_options IS NOT NULL) c
         WHERE r.order_import_row_id = c.order_import_row_id AND c.msg IS NOT NULL AND r.severity IS DISTINCT FROM 'ERROR';

        -- prices for the delivery date, per customer; prep options must be priced too
        FOR v_cust IN SELECT DISTINCT customer_id FROM om_order_import_rows
                       WHERE order_import_id = v_import AND customer_id IS NOT NULL AND item_id IS NOT NULL LOOP
            v_prices := bps.fnd_item_prices_map(p_tenant_id, v_cust.customer_id, v_delivery,
                          ARRAY(SELECT DISTINCT item_id FROM om_order_import_rows WHERE order_import_id = v_import AND customer_id = v_cust.customer_id));
            UPDATE om_order_import_rows r SET unit_price = (v_prices ->> r.item_id::text)::numeric
             WHERE r.order_import_id = v_import AND r.customer_id = v_cust.customer_id AND r.item_id IS NOT NULL;
            v_prices := bps.om_prep_prices(p_tenant_id, v_cust.customer_id, v_delivery);
            UPDATE om_order_import_rows r SET severity = 'ERROR',
                   issue = 'Not in the customer''s pricing book: ' || np.labels
              FROM (SELECT r2.order_import_row_id, string_agg(pi.item_name, ', ' ORDER BY pi.item_name) AS labels
                      FROM om_order_import_rows r2
                      CROSS JOIN LATERAL jsonb_array_elements(r2.prep_options) e
                      JOIN fnd_items pi ON pi.item_id = (e ->> 'item_id')::bigint
                     WHERE r2.order_import_id = v_import AND r2.customer_id = v_cust.customer_id AND NOT v_prices ? (e ->> 'item_id')
                       AND NOT EXISTS (SELECT 1 FROM fnd_item_prep_options o   -- an Always option is added unpriced ($0)
                                        WHERE o.item_id = r2.item_id AND o.prep_item_id = (e ->> 'item_id')::bigint AND o.is_required)
                     GROUP BY r2.order_import_row_id) np
             WHERE r.order_import_row_id = np.order_import_row_id AND r.severity IS DISTINCT FROM 'ERROR';
        END LOOP;
        UPDATE om_order_import_rows SET severity = 'ERROR', issue = 'No price for this item in the customer''s pricing book'
         WHERE order_import_id = v_import AND item_id IS NOT NULL AND customer_id IS NOT NULL AND unit_price IS NULL
           AND severity IS DISTINCT FROM 'ERROR';

        -- an order holds an item once per set of prep options: a later row repeating it for the same customer, event and PO
        UPDATE om_order_import_rows r SET severity = 'ERROR',
               issue = 'Item ' || COALESCE(r.item_number, '') || ' with the same prep options is already on row ' || f.first_row || ' for this customer'
          FROM (SELECT customer_id, department_event, po_number, item_id, bps.om_prep_key(COALESCE(prep_options, '[]'::jsonb)) AS prep_key,
                       min(row_number) AS first_row
                  FROM om_order_import_rows
                 WHERE order_import_id = v_import AND customer_id IS NOT NULL AND item_id IS NOT NULL AND severity IS DISTINCT FROM 'ERROR'
                 GROUP BY 1, 2, 3, 4, 5 HAVING count(*) > 1) f
         WHERE r.order_import_id = v_import AND r.customer_id = f.customer_id AND r.department_event IS NOT DISTINCT FROM f.department_event
           AND r.po_number IS NOT DISTINCT FROM f.po_number AND r.item_id = f.item_id
           AND bps.om_prep_key(COALESCE(r.prep_options, '[]'::jsonb)) = f.prep_key
           AND r.row_number > f.first_row AND r.severity IS DISTINCT FROM 'ERROR';

        -- one order per customer, event and PO from its good rows
        FOR v_cust IN SELECT customer_id, department_event, po_number, bool_or(severity = 'ERROR') AS has_errors FROM om_order_import_rows
                       WHERE order_import_id = v_import AND customer_id IS NOT NULL GROUP BY customer_id, department_event, po_number
                       ORDER BY min(row_number) LOOP
            SELECT jsonb_agg(jsonb_build_object('client_temp_id', r.order_import_row_id::text, 'item_id', r.item_id,
                                                'quantity', r.quantity, 'unit_price', r.unit_price, 'unit_discount', 0,
                                                'prep_options', COALESCE(r.prep_options, '[]'::jsonb), 'notes', r.notes) ORDER BY r.row_number)
              INTO v_lines
              FROM om_order_import_rows r
             WHERE r.order_import_id = v_import AND r.customer_id = v_cust.customer_id
               AND r.department_event IS NOT DISTINCT FROM v_cust.department_event
               AND r.po_number IS NOT DISTINCT FROM v_cust.po_number AND r.severity IS DISTINCT FROM 'ERROR';
            CONTINUE WHEN v_lines IS NULL;
            v_saved := bps.om_orders_save(p_tenant_id, NULL, NULL, jsonb_build_object(
                         'customer_id', v_cust.customer_id, 'order_date', CURRENT_DATE, 'production_date', v_slot.p_date,
                         'production_code', v_slot.p_code, 'lines', v_lines)
                       || CASE WHEN v_cust.department_event IS NOT NULL THEN jsonb_build_object('department_event', v_cust.department_event) ELSE '{}'::jsonb END
                       || CASE WHEN v_cust.po_number IS NOT NULL THEN jsonb_build_object('po_number', v_cust.po_number) ELSE '{}'::jsonb END);
            UPDATE om_orders SET order_import_id = v_import, order_source = 'Import',
                                 import_status = CASE WHEN v_cust.has_errors THEN 'ISSUES' ELSE 'IMPORTED' END
             WHERE order_id = (v_saved ->> 'order_id')::bigint;
            UPDATE om_order_import_rows r SET order_id = (v_saved ->> 'order_id')::bigint, order_line_id = (ref ->> 'order_line_id')::bigint
              FROM jsonb_array_elements(v_saved -> 'line_refs') ref
             WHERE r.order_import_row_id = (ref ->> 'client_temp_id')::bigint;
        END LOOP;
    END LOOP;

    -- the file's Total row against the sum of its quantities: a WARNING on the file's last row
    IF v_standard AND v_total IS NOT NULL THEN
        SELECT COALESCE(sum(CASE WHEN btrim(e ->> 'qty') ~ '^\d+(\.\d+)?$' THEN btrim(e ->> 'qty')::numeric END), 0) INTO v_sum
          FROM jsonb_array_elements(v_src) e;
        IF v_total !~ '^\d+(\.\d+)?$' OR v_total::numeric <> v_sum THEN
            SELECT order_import_row_id INTO v_last FROM om_order_import_rows
             WHERE order_import_id = ANY (v_imports) ORDER BY row_number DESC LIMIT 1;
            UPDATE om_order_import_rows SET severity = COALESCE(severity, 'WARNING'),
                   issue = concat_ws('; ', issue, 'The file''s Total row says ' || v_total || ', the rows add up to ' || trim_scale(v_sum))
             WHERE order_import_row_id = v_last;
        END IF;
    END IF;

    UPDATE om_order_imports i SET
           import_status = CASE WHEN EXISTS (SELECT 1 FROM om_order_import_rows r WHERE r.order_import_id = i.order_import_id AND r.severity = 'ERROR')
                                THEN 'ISSUES' ELSE 'IMPORTED' END,
           row_count     = (SELECT count(*) FROM om_order_import_rows r WHERE r.order_import_id = i.order_import_id),
           error_count   = (SELECT count(*) FROM om_order_import_rows r WHERE r.order_import_id = i.order_import_id AND r.severity = 'ERROR'),
           warning_count = (SELECT count(*) FROM om_order_import_rows r WHERE r.order_import_id = i.order_import_id AND r.severity = 'WARNING'),
           order_count   = (SELECT count(*) FROM om_orders o WHERE o.order_import_id = i.order_import_id),
           total_amount  = COALESCE((SELECT SUM(o.amount) FROM om_orders o WHERE o.order_import_id = i.order_import_id), 0)
     WHERE i.order_import_id = ANY (v_imports);

    RETURN bps.om_order_import_get(p_tenant_id, v_imports[1]) || jsonb_build_object('file_imports', (
        SELECT jsonb_agg(jsonb_build_object('order_import_id', i.order_import_id, 'production_date', i.production_date,
                 'production_code', i.production_code, 'import_status', i.import_status, 'row_count', i.row_count,
                 'order_count', i.order_count, 'error_count', i.error_count, 'warning_count', i.warning_count,
                 'total_amount', i.total_amount) ORDER BY array_position(v_imports, i.order_import_id))
          FROM om_order_imports i WHERE i.order_import_id = ANY (v_imports)));
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.om_order_import_upload(bigint, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_order_import_upload(bigint, jsonb) TO authenticated, service_role, bps_dev;
