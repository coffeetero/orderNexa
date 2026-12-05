-- ============================================================
-- om_orders_save
-- Atomically saves an order header + lines.
--
-- department_event defaulting (new orders only):
--   1. If department_event is passed in the payload → use it
--   2. Else → the name of the customer the clerk selected (account, department or site)
--   (fallback 'ORDER' when no customer)
--
-- When department_event collides with an existing order for the same
-- slot (customer + production_date + production_code + department_event),
-- a suffix is appended: 'ORDER-01', 'KITCHEN-02', etc.
--
-- delivery_amount (payload) is stored in om_orders.delivery_charge; entered with the order, defaults to 0.
--
-- lines[].is_sample: the clerk marked the line as a sample (saved on om_order_lines.is_sample).
-- lines[].prep_options: prep option items ([{item_id}] or typed codes [{value: 'SLCD'}]), stored as [{item_id, value, label}]
--   (om_prep_options_normalize). One line per item and prep options: the same item with the same prep options twice is
--   refused. prep_fee per line = om_line_prep_fee with the customer's prices on the delivery date (0 on a sample);
--   om_orders.prep_fee_amount = their sum. Lines left out of the payload are removed before the others are saved.
--   Owner decisions 2026-12-01 (migration/add_prep_fee_typed.sql): a prep option is offered only when the customer's
--   pricing books price it on the delivery date. Staff may still save an option the books don't price (fee 0 unless
--   typed); anyone else is refused one that was not already on that line. Staff may type the line's fee:
--   lines[].prep_fee_typed true + lines[].prep_fee (the whole line's fee, kept when the quantity changes; 0 on a sample).
--   When someone other than staff saves, a line's typed fee is kept while its prep options stay the same.
-- lines[].notes: the line's note (from an imported file). Saved only when the line carries the key, so a save that
--   leaves it out keeps the note.
-- from_standing_order (payload, true): the order was filled in from the customer's standing order in Order Entry; it is
-- recorded in om_standing_order_postings so posting standing orders later finds this order and only adds missing items.
--
-- Customer types (as in the old BPS): an ACCOUNT or SITE order is stored under that customer's own customer_id
-- (own order number; a SITE is a location with its own invoice). A DEPARTMENT is within its account or site: its order
-- is stored under the parent customer_id and the department name is the default department_event (can be overridden).
-- ============================================================

CREATE OR REPLACE FUNCTION bps.om_orders_save(
    p_tenant_id bigint,
    p_action    text    DEFAULT NULL,
    p_order_id  bigint  DEFAULT NULL,
    p_payload   jsonb   DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_order_id     BIGINT;
    v_order_number TEXT;
    v_po_number    TEXT;
    v_mode         TEXT;
    v_line         JSONB;
    v_line_id      BIGINT;
    v_deleted_line_count INTEGER := 0;
    v_line_refs    JSONB := '[]'::JSONB;
    v_qty          NUMERIC(14,4);
    v_price        NUMERIC(14,4);
    v_discount     NUMERIC(14,4);
    v_extended     NUMERIC(14,4);
    v_total_qty    NUMERIC(14,4) := 0;
    v_total_amt    NUMERIC(14,4) := 0;
    v_total_disc   NUMERIC(14,4) := 0;
    v_payload_customer_id   BIGINT;
    v_order_customer_id     BIGINT;
    v_order_customer_name   TEXT;
    v_is_department         BOOLEAN := FALSE;
    v_payload_customer_name TEXT;
    v_production_date DATE;
    v_production_code TEXT;
    v_department_event TEXT;
    v_base_department_event TEXT;
    v_next_department_event_suffix INTEGER;
    v_requires_gapless BOOLEAN;
    v_constraint_name TEXT;
    v_has_po_number BOOLEAN := FALSE;
    v_delivery_charge NUMERIC(12,2);
    v_run_id        BIGINT;
    v_old_order     om_orders%ROWTYPE;
    v_prices        JSONB;
    v_prep          JSONB;
    v_prep_fee      NUMERIC(14,4);
    v_total_prep    NUMERIC(14,4) := 0;
    v_sample        BOOLEAN;
    v_staff         BOOLEAN;
    v_typed         BOOLEAN;
    v_old_prep      JSONB;
    v_old_fee       NUMERIC(14,4);
    v_old_typed     BOOLEAN;
    v_not_priced    TEXT;
BEGIN
    IF p_tenant_id IS NULL THEN
        RAISE EXCEPTION 'p_tenant_id is required';
    END IF;

    -- ── DELETE ────────────────────────────────────────────────────────────
    IF LOWER(COALESCE(p_action, '')) = 'delete' THEN
        IF p_order_id IS NULL THEN
            RAISE EXCEPTION 'p_order_id is required for delete';
        END IF;
        SELECT * INTO v_old_order FROM om_orders WHERE order_id = p_order_id AND tenant_id = p_tenant_id;
        IF FOUND THEN
            PERFORM bps.om_production_cutoff_assert(p_tenant_id, v_old_order.production_date,
                                                    v_old_order.production_code, v_old_order.customer_id);
        END IF;
        v_requires_gapless := FALSE;
        SELECT COALESCE(seq.requires_gapless, FALSE)
          INTO v_requires_gapless
          FROM fnd_tenant_sequences seq
         WHERE seq.tenant_id = p_tenant_id
           AND seq.sequence_name = 'order_number';
        IF COALESCE(v_requires_gapless, FALSE) THEN
            RAISE EXCEPTION 'Order % cannot be deleted because this tenant requires gapless order numbers. Cancel or void the order instead.', p_order_id;
        END IF;
        DELETE FROM om_orders WHERE order_id = p_order_id AND tenant_id = p_tenant_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Order % not found for this tenant', p_order_id;
        END IF;
        RETURN jsonb_build_object('success', TRUE, 'order_id', p_order_id, 'order_number', NULL, 'message', 'Order deleted.');
    END IF;

    IF p_payload IS NULL THEN
        RAISE EXCEPTION 'p_payload is required';
    END IF;

    v_production_date  := NULLIF(TRIM(p_payload->>'production_date'), '')::DATE;
    v_production_code  := NULLIF(UPPER(TRIM(p_payload->>'production_code')), '');
    v_department_event := NULLIF(UPPER(TRIM(p_payload->>'department_event')), '');
    v_po_number        := NULLIF(TRIM(p_payload->>'po_number'), '');

    SELECT EXISTS (
        SELECT 1
          FROM information_schema.columns
         WHERE table_schema = 'bps'
           AND table_name = 'om_orders'
           AND column_name = 'po_number'
    ) INTO v_has_po_number;

    v_payload_customer_id := NULLIF((p_payload->>'customer_id')::TEXT, 'null')::BIGINT;
    v_order_customer_id   := v_payload_customer_id;

    -- ── Customer lookup: DEPARTMENT → store order under parent ───────────
    IF v_payload_customer_id IS NOT NULL THEN
        SELECT
            CASE
                WHEN UPPER(TRIM(selected.customer_type)) = 'DEPARTMENT'
                 AND selected.customer_parent_id IS NOT NULL
                THEN parent.customer_id
                ELSE selected.customer_id
            END,
            CASE
                WHEN UPPER(TRIM(selected.customer_type)) = 'DEPARTMENT'
                 AND selected.customer_parent_id IS NOT NULL
                THEN parent.customer_name
                ELSE selected.customer_name
            END,
            UPPER(TRIM(selected.customer_type)) = 'DEPARTMENT',
            selected.customer_name
          INTO v_order_customer_id, v_order_customer_name,
               v_is_department, v_payload_customer_name
          FROM fnd_customers selected
          LEFT JOIN fnd_customers parent
                 ON parent.tenant_id   = selected.tenant_id
                AND parent.customer_id = selected.customer_parent_id
         WHERE selected.tenant_id   = p_tenant_id
           AND selected.customer_id = v_payload_customer_id;
    END IF;

    -- ── Cutoff: customers cannot enter or change orders for a run past its cutoff ──
    IF p_order_id IS NOT NULL THEN
        SELECT * INTO v_old_order FROM om_orders WHERE order_id = p_order_id AND tenant_id = p_tenant_id;
        IF FOUND THEN
            PERFORM bps.om_production_cutoff_assert(p_tenant_id, v_old_order.production_date,
                                                    v_old_order.production_code, v_old_order.customer_id);
        END IF;
    END IF;
    PERFORM bps.om_production_cutoff_assert(p_tenant_id, v_production_date, v_production_code, v_order_customer_id);
    v_run_id := bps.om_production_run_get_or_create(p_tenant_id, v_production_date, v_production_code);
    v_delivery_charge := COALESCE(NULLIF(TRIM(p_payload->>'delivery_amount'), '')::NUMERIC, 0);
    IF v_delivery_charge < 0 THEN
        RAISE EXCEPTION 'delivery_amount cannot be negative';
    END IF;

    -- ── Default department_event when not supplied in payload ─────────────
    -- The selected customer's own name (department name for a department, site name, account name); 'ORDER' without a customer.
    IF v_department_event IS NULL THEN
        v_department_event := COALESCE(NULLIF(UPPER(TRIM(v_payload_customer_name)), ''), 'ORDER');
    END IF;

    -- ── HEADER INSERT (new order) ─────────────────────────────────────────
    IF p_order_id IS NULL THEN
        v_base_department_event := v_department_event;

        v_order_number := TRIM(p_payload->>'order_number');
        IF v_order_number IS NULL OR v_order_number = '' OR v_order_number = 'New Order' THEN
            v_order_number := fnd_tenant_sequence_next(
                p_tenant_id, 'order_number', COALESCE(v_production_date, CURRENT_DATE)
            );
        END IF;

        -- Check for collision; append suffix if needed
        IF EXISTS (
            SELECT 1 FROM om_orders existing
             WHERE existing.tenant_id       = p_tenant_id
               AND existing.customer_id    IS NOT DISTINCT FROM v_order_customer_id
               AND existing.production_date = v_production_date
               AND existing.production_code IS NOT DISTINCT FROM v_production_code
               AND existing.department_event = v_base_department_event
        ) THEN
            SELECT COALESCE(MAX(
                CASE
                    WHEN existing.department_event = v_base_department_event THEN 0
                    WHEN substring(existing.department_event FROM length(v_base_department_event) + 2) ~ '^[0-9]+$'
                    THEN substring(existing.department_event FROM length(v_base_department_event) + 2)::INTEGER
                    ELSE NULL
                END), 0) + 1
              INTO v_next_department_event_suffix
              FROM om_orders existing
             WHERE existing.tenant_id       = p_tenant_id
               AND existing.customer_id    IS NOT DISTINCT FROM v_order_customer_id
               AND existing.production_date = v_production_date
               AND existing.production_code IS NOT DISTINCT FROM v_production_code
               AND (existing.department_event = v_base_department_event
                    OR existing.department_event LIKE v_base_department_event || '-%');
            v_department_event := v_base_department_event || '-' || LPAD(v_next_department_event_suffix::TEXT, 2, '0');
        END IF;

        LOOP
            BEGIN
                IF v_has_po_number THEN
                    INSERT INTO om_orders (
                        order_number, po_number, order_date, production_date, production_code,
                        quantity, amount, discount_amount,
                        customer_id, customer_name, department_event,
                        order_source, tenant_id, snapshot_data,
                        delivery_charge, production_run_id
                    ) VALUES (
                        v_order_number,
                        v_po_number,
                        NULLIF(TRIM(p_payload->>'order_date'), '')::DATE,
                        v_production_date, v_production_code,
                        0, 0, 0,
                        v_order_customer_id, v_order_customer_name,
                        v_department_event,
                        'Clerk', p_tenant_id,
                        COALESCE(p_payload->'snapshot_data', '{}'::JSONB),
                        v_delivery_charge, v_run_id
                    )
                    RETURNING order_id INTO v_order_id;
                ELSE
                    INSERT INTO om_orders (
                        order_number, order_date, production_date, production_code,
                        quantity, amount, discount_amount,
                        customer_id, customer_name, department_event,
                        order_source, tenant_id, snapshot_data,
                        delivery_charge, production_run_id
                    ) VALUES (
                        v_order_number,
                        NULLIF(TRIM(p_payload->>'order_date'), '')::DATE,
                        v_production_date, v_production_code,
                        0, 0, 0,
                        v_order_customer_id, v_order_customer_name,
                        v_department_event,
                        'Clerk', p_tenant_id,
                        COALESCE(p_payload->'snapshot_data', '{}'::JSONB),
                        v_delivery_charge, v_run_id
                    )
                    RETURNING order_id INTO v_order_id;
                END IF;
                EXIT;
            EXCEPTION WHEN unique_violation THEN
                GET STACKED DIAGNOSTICS v_constraint_name = CONSTRAINT_NAME;
                IF v_constraint_name <> 'uq_om_orders_slot_department_event' THEN RAISE; END IF;
                SELECT COALESCE(MAX(
                    CASE
                        WHEN existing.department_event = v_base_department_event THEN 0
                        WHEN substring(existing.department_event FROM length(v_base_department_event) + 2) ~ '^[0-9]+$'
                        THEN substring(existing.department_event FROM length(v_base_department_event) + 2)::INTEGER
                        ELSE NULL
                    END), 0) + 1
                  INTO v_next_department_event_suffix
                  FROM om_orders existing
                 WHERE existing.tenant_id       = p_tenant_id
                   AND existing.customer_id    IS NOT DISTINCT FROM v_order_customer_id
                   AND existing.production_date = v_production_date
                   AND existing.production_code IS NOT DISTINCT FROM v_production_code
                   AND (existing.department_event = v_base_department_event
                        OR existing.department_event LIKE v_base_department_event || '-%');
                v_department_event := v_base_department_event || '-' || LPAD(v_next_department_event_suffix::TEXT, 2, '0');
            END;
        END LOOP;
        v_mode := 'created';

    ELSE
        -- ── HEADER UPDATE ─────────────────────────────────────────────────
        v_order_id := p_order_id;
        IF v_has_po_number THEN
            UPDATE om_orders SET
                order_number     = COALESCE(NULLIF(TRIM(p_payload->>'order_number'), ''), order_number),
                po_number        = CASE WHEN p_payload ? 'po_number' THEN v_po_number ELSE po_number END,
                order_date       = NULLIF(TRIM(p_payload->>'order_date'), '')::DATE,
                production_date  = v_production_date,
                production_code  = v_production_code,
                production_run_id = v_run_id,
                delivery_charge  = CASE WHEN p_payload ? 'delivery_amount' THEN v_delivery_charge ELSE delivery_charge END,
                customer_id      = v_order_customer_id,
                customer_name    = v_order_customer_name,
                department_event = CASE
                    WHEN p_payload ? 'department_event' THEN v_department_event
                    ELSE department_event
                END
            WHERE order_id = v_order_id AND tenant_id = p_tenant_id;
        ELSE
            UPDATE om_orders SET
                order_number     = COALESCE(NULLIF(TRIM(p_payload->>'order_number'), ''), order_number),
                order_date       = NULLIF(TRIM(p_payload->>'order_date'), '')::DATE,
                production_date  = v_production_date,
                production_code  = v_production_code,
                production_run_id = v_run_id,
                delivery_charge  = CASE WHEN p_payload ? 'delivery_amount' THEN v_delivery_charge ELSE delivery_charge END,
                customer_id      = v_order_customer_id,
                customer_name    = v_order_customer_name,
                department_event = CASE
                    WHEN p_payload ? 'department_event' THEN v_department_event
                    ELSE department_event
                END
            WHERE order_id = v_order_id AND tenant_id = p_tenant_id;
        END IF;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Order % not found for this tenant', v_order_id;
        END IF;
        v_mode := 'updated';
    END IF;

    -- ── LINES ─────────────────────────────────────────────────────────────
    -- One line per item and prep options.
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(p_payload->'lines', '[]'::JSONB)) l
                GROUP BY NULLIF((l->>'item_id')::TEXT, 'null')::BIGINT,
                         bps.om_prep_key(bps.om_prep_options_normalize(p_tenant_id,
                             bps.om_prep_with_required(p_tenant_id, NULLIF((l->>'item_id')::TEXT, 'null')::BIGINT, l->'prep_options')))
               HAVING count(*) > 1) THEN
        RAISE EXCEPTION 'An item is on the order twice with the same prep options. Change the quantity of one line instead.';
    END IF;

    -- Remove lines omitted from payload (full-state save contract), first, so a new line may take the item and prep
    -- options of a removed one.
    DELETE FROM om_order_lines l
     WHERE l.order_id  = v_order_id
       AND l.tenant_id = p_tenant_id
       AND NOT EXISTS (
            SELECT 1 FROM jsonb_array_elements(COALESCE(p_payload->'lines', '[]'::JSONB)) x
             WHERE NULLIF((x->>'order_line_id')::TEXT, 'null')::BIGINT = l.order_line_id
       );
    GET DIAGNOSTICS v_deleted_line_count = ROW_COUNT;

    -- Prep fee prices: the customer's pricing books on the delivery date.
    v_prices := bps.om_prep_prices(p_tenant_id, v_payload_customer_id,
                    bps.om_delivery_date_calc(p_tenant_id, COALESCE(v_production_date, CURRENT_DATE), v_production_code));
    v_staff  := bps.fnd_is_tenant_staff(p_tenant_id);

    FOR v_line IN SELECT jsonb_array_elements(COALESCE(p_payload->'lines', '[]'::JSONB)) LOOP
        v_qty      := COALESCE((v_line->>'quantity')::NUMERIC,     0);
        v_price    := COALESCE((v_line->>'unit_price')::NUMERIC,   0);
        v_discount := COALESCE((v_line->>'unit_discount')::NUMERIC,0);
        v_extended := v_qty * (v_price - v_discount);
        v_line_id  := NULLIF((v_line->>'order_line_id')::TEXT, 'null')::BIGINT;
        v_sample   := COALESCE((v_line->>'is_sample')::BOOLEAN, FALSE);
        -- the item's Always options are added (2026-12-05)
        v_prep     := bps.om_prep_options_normalize(p_tenant_id,
                        bps.om_prep_with_required(p_tenant_id, NULLIF((v_line->>'item_id')::TEXT, 'null')::BIGINT, v_line->'prep_options'));
        v_old_prep := NULL; v_old_fee := NULL; v_old_typed := FALSE;
        IF v_line_id IS NOT NULL THEN
            SELECT prep_options, prep_fee, prep_fee_typed INTO v_old_prep, v_old_fee, v_old_typed
              FROM om_order_lines WHERE order_line_id = v_line_id AND order_id = v_order_id AND tenant_id = p_tenant_id;
        END IF;
        -- Options the customer's pricing books don't price: staff only (or already on this line, or Always on the item).
        IF NOT v_staff THEN
            SELECT string_agg(e->>'label', ', ') INTO v_not_priced
              FROM jsonb_array_elements(v_prep) e
             WHERE NOT v_prices ? (e->>'item_id')
               AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(v_old_prep, '[]'::JSONB)) o
                                WHERE o->>'item_id' = e->>'item_id')
               AND NOT EXISTS (SELECT 1 FROM fnd_item_prep_options r
                                WHERE r.tenant_id = p_tenant_id AND r.is_required
                                  AND r.item_id = NULLIF((v_line->>'item_id')::TEXT, 'null')::BIGINT
                                  AND r.prep_item_id = (e->>'item_id')::BIGINT);
            IF v_not_priced IS NOT NULL THEN
                RAISE EXCEPTION 'Not in your pricing book: %', v_not_priced;
            END IF;
        END IF;
        v_typed := FALSE;
        IF v_sample THEN
            v_prep_fee := 0;
        ELSIF v_staff AND COALESCE((v_line->>'prep_fee_typed')::BOOLEAN, FALSE) THEN
            v_prep_fee := round(COALESCE(NULLIF(v_line->>'prep_fee', '')::NUMERIC, 0), 2);
            IF v_prep_fee < 0 THEN
                RAISE EXCEPTION 'A prep fee cannot be negative.';
            END IF;
            v_typed := TRUE;
        ELSIF NOT v_staff AND v_old_typed AND bps.om_prep_key(v_prep) = bps.om_prep_key(v_old_prep) THEN
            v_prep_fee := v_old_fee;
            v_typed := TRUE;
        ELSE
            v_prep_fee := bps.om_line_prep_fee(p_tenant_id, NULLIF((v_line->>'item_id')::TEXT, 'null')::BIGINT, v_prep, v_qty, v_prices);
        END IF;

        IF v_line_id IS NULL THEN
            INSERT INTO om_order_lines (
                order_id, item_id, item_description,
                quantity, unit_price, unit_discount, extended_amount,
                prep_options, prep_fee, prep_fee_typed, is_sample, notes, tenant_id
            ) VALUES (
                v_order_id,
                NULLIF((v_line->>'item_id')::TEXT, 'null')::BIGINT,
                COALESCE(TRIM(v_line->>'item_description'), ''),
                v_qty, v_price, v_discount, v_extended,
                v_prep, v_prep_fee, v_typed, v_sample,
                NULLIF(TRIM(v_line->>'notes'), ''),
                p_tenant_id
            )
            RETURNING order_line_id INTO v_line_id;
        ELSE
            UPDATE om_order_lines SET
                item_id          = NULLIF((v_line->>'item_id')::TEXT, 'null')::BIGINT,
                item_description = COALESCE(TRIM(v_line->>'item_description'), ''),
                quantity         = v_qty,
                unit_price       = v_price,
                unit_discount    = v_discount,
                extended_amount  = v_extended,
                prep_options     = v_prep,
                prep_fee         = v_prep_fee,
                prep_fee_typed   = v_typed,
                is_sample        = v_sample,
                notes            = CASE WHEN v_line ? 'notes' THEN NULLIF(TRIM(v_line->>'notes'), '') ELSE notes END
            WHERE order_line_id = v_line_id
              AND order_id      = v_order_id
              AND tenant_id     = p_tenant_id;
            IF NOT FOUND THEN
                RAISE EXCEPTION 'Order line % not found for order % and tenant %', v_line_id, v_order_id, p_tenant_id;
            END IF;
        END IF;

        v_line_refs  := v_line_refs || jsonb_build_array(jsonb_build_object(
            'client_temp_id', NULLIF(TRIM(v_line->>'client_temp_id'), ''),
            'order_line_id',  v_line_id,
            'prep_options',   v_prep,
            'prep_fee',       v_prep_fee,
            'prep_fee_typed', v_typed
        ));
        v_total_qty  := v_total_qty  + v_qty;
        v_total_amt  := v_total_amt  + v_extended;
        v_total_disc := v_total_disc + (v_qty * v_discount);
        v_total_prep := v_total_prep + v_prep_fee;
    END LOOP;

    -- Update header rollups
    UPDATE om_orders SET
        quantity        = v_total_qty,
        amount          = v_total_amt,
        discount_amount = v_total_disc,
        prep_fee_amount = v_total_prep
    WHERE order_id = v_order_id;

    IF v_order_number IS NULL THEN
        SELECT order_number INTO v_order_number FROM om_orders WHERE order_id = v_order_id;
    END IF;

    -- Filled in from the standing order: posting standing orders for this slot later only adds missing items to it.
    IF COALESCE((p_payload->>'from_standing_order')::BOOLEAN, FALSE) AND v_payload_customer_id IS NOT NULL
       AND bps.fnd_is_tenant_staff(p_tenant_id) THEN
        INSERT INTO om_standing_order_postings (tenant_id, customer_id, production_date, production_code, order_id, lines_added, posted_by)
        VALUES (p_tenant_id, v_payload_customer_id, v_production_date, v_production_code, v_order_id, 0, bps.fnd_nav_app_user_id())
        ON CONFLICT (tenant_id, customer_id, production_date, production_code) DO UPDATE
           SET order_id = EXCLUDED.order_id, last_posted_at = now(), posted_by = EXCLUDED.posted_by;
    END IF;

    RETURN jsonb_build_object(
        'success',          TRUE,
        'order_id',         v_order_id,
        'order_number',     v_order_number,
        'po_number',        v_po_number,
        'department_event', v_department_event,
        'mode',             v_mode,
        'line_refs',        v_line_refs,
        'deleted_lines',    v_deleted_line_count,
        'prep_fee_amount',  v_total_prep,
        'message',          'Order saved.'
    );

EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_constraint_name = CONSTRAINT_NAME;
    IF v_constraint_name = 'uq_om_orders_slot_department_event' THEN
        RAISE EXCEPTION 'An order already exists for this customer, production date, production code, and Department/Event.';
    END IF;
    IF v_constraint_name = 'uq_om_order_lines_item_prep' THEN
        RAISE EXCEPTION 'An item is on the order twice with the same prep options. Change the quantity of one line instead.';
    END IF;
    RAISE EXCEPTION 'Order number % already exists for this tenant.', v_order_number;
END;
$function$;
