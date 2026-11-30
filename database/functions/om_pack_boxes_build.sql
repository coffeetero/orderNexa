-- ============================================================
-- om_pack_boxes_build: splits the approved orders' packing items into bags and boxes (2026-11-29, taken out of
-- om_report_box_labels_get so Packing Labels and the Bill of Lading count the same bags).
-- For the chosen customers and production dates (one code when given), fills two temporary tables (dropped at commit):
--   tmp_bl_box  (box_seq, kind 1 full / 2 shared remainder, order_id, box_sort, box_legacy, box_name)
--   tmp_bl_line (box_seq, line_seq, item_number, item_name, quantity, unit, prep)
-- Rule: per order (department / event), per box (the item's box, in box order), each full box holds one item at its box
-- capacity (fnd_items.box_capacity_volume); what is left of the items going into that box is packed together, in order line
-- order, while it fits (the shares quantity / capacity add up to 1 at most), then a new box starts. An item with no capacity
-- takes a box of its own. Approved orders only; only items whose category requires packing; compound items as ordered.
-- Internal: no access checks and not granted to signed-in users; only the report functions call it, after their own checks.
-- ============================================================
CREATE OR REPLACE FUNCTION bps.om_pack_boxes_build(p_tenant_id bigint, p_from date, p_to date, p_production_code text, p_customer_ids bigint[])
RETURNS void
LANGUAGE plpgsql
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_code  text := NULLIF(UPPER(TRIM(p_production_code)), '');
    l       record;
    v_key   text := '';
    v_box   integer := 0;      -- running box id
    v_rem   integer;           -- the open remainder box for the current order and box type
    v_fill  numeric;
    v_share numeric;
    v_full  integer;
    v_left  numeric;
BEGIN
    DROP TABLE IF EXISTS tmp_bl_line, tmp_bl_box;
    CREATE TEMP TABLE tmp_bl_box (box_seq integer, kind integer, order_id bigint, box_sort integer, box_legacy integer, box_name text) ON COMMIT DROP;
    CREATE TEMP TABLE tmp_bl_line (box_seq integer, line_seq bigint, item_number text, item_name text, quantity numeric, unit text, prep text) ON COMMIT DROP;

    FOR l IN
        SELECT o.order_id, ol.order_line_id, i.item_number, COALESCE(i.item_name, i.item_description) AS item_name, ol.quantity,
               NULLIF(i.box_capacity_volume, 0) AS cap, u.uom_name AS unit,
               (SELECT string_agg(left(COALESCE(p ->> 'label', p ->> 'value', p #>> '{}'), 1), '' ORDER BY ord)
                  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(ol.prep_options) = 'array' THEN ol.prep_options ELSE '[]'::jsonb END)
                       WITH ORDINALITY x(p, ord)) AS prep,
               b.box_id, b.sort_order AS box_sort, b.legacy_box_id AS box_legacy, b.box_name
          FROM om_orders o
          JOIN om_order_lines ol ON ol.order_id = o.order_id AND ol.tenant_id = o.tenant_id AND ol.quantity > 0
          JOIN fnd_items i ON i.item_id = ol.item_id
          JOIN inv_item_categories cat ON cat.category_id = i.category_id AND cat.requires_packing
          JOIN fnd_uom u ON u.uom_id = i.uom_id
          LEFT JOIN inv_boxes b ON b.box_id = i.box_id
         WHERE o.tenant_id = p_tenant_id AND o.production_date BETWEEN p_from AND p_to AND o.customer_id = ANY (p_customer_ids)
           AND (v_code IS NULL OR o.production_code = v_code) AND COALESCE(o.import_status, 'APPROVED') = 'APPROVED'
         ORDER BY o.order_id, b.sort_order NULLS LAST, b.legacy_box_id NULLS LAST, b.box_name NULLS LAST, ol.order_line_id
    LOOP
        IF v_key IS DISTINCT FROM l.order_id || '|' || COALESCE(l.box_id::text, '') THEN
            v_key := l.order_id || '|' || COALESCE(l.box_id::text, '');
            v_rem := NULL; v_fill := 0;
        END IF;
        IF l.cap IS NULL THEN          -- no capacity: the line takes a box of its own
            v_box := v_box + 1;
            INSERT INTO tmp_bl_box VALUES (v_box, 1, l.order_id, l.box_sort, l.box_legacy, l.box_name);
            INSERT INTO tmp_bl_line VALUES (v_box, l.order_line_id, l.item_number, l.item_name, l.quantity, l.unit, l.prep);
            CONTINUE;
        END IF;
        v_full := floor(l.quantity / l.cap);
        FOR k IN 1..v_full LOOP        -- full boxes of this item
            v_box := v_box + 1;
            INSERT INTO tmp_bl_box VALUES (v_box, 1, l.order_id, l.box_sort, l.box_legacy, l.box_name);
            INSERT INTO tmp_bl_line VALUES (v_box, l.order_line_id, l.item_number, l.item_name, l.cap, l.unit, l.prep);
        END LOOP;
        v_left := l.quantity - v_full * l.cap;
        IF v_left > 0 THEN             -- what is left joins the open remainder box while it fits
            v_share := v_left / l.cap;
            IF v_rem IS NULL OR v_fill + v_share > 1.0000001 THEN
                v_box := v_box + 1; v_rem := v_box; v_fill := 0;
                INSERT INTO tmp_bl_box VALUES (v_box, 2, l.order_id, l.box_sort, l.box_legacy, l.box_name);
            END IF;
            v_fill := v_fill + v_share;
            INSERT INTO tmp_bl_line VALUES (v_rem, l.order_line_id, l.item_number, l.item_name, v_left, l.unit, l.prep);
        END IF;
    END LOOP;
END;
$function$;

REVOKE EXECUTE ON FUNCTION bps.om_pack_boxes_build(bigint, date, date, text, bigint[]) FROM PUBLIC, anon, authenticated;
