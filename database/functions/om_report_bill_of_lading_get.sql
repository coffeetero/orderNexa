-- ============================================================
-- om_report_bill_of_lading_get: Bill of Lading (owner request 2026-11-29), the invoice layout without money, built from the
-- approved orders so it prints before the orders are posted to AR. Production Reports › Packing.
-- One document per customer (the order's customer), production date and time, for the chosen customers and production
-- dates (one code when given), in route stop order:
--   - the customer's Shipping address, phone and the Shipping address's delivery instructions;
--   - route, stop and the route's default driver for the delivery date (production date + the code's delivery days);
--   - the orders grouped by department / event (with the department number of a migrated order, as on the invoice), each
--     with its order number and lines: item number (masked), description, quantity, unit;
--   - the total quantity and the bag / box count (om_pack_boxes_build, the same count as Packing Labels).
-- SECURITY DEFINER (reads the internal route plan and the bag split): the active company, staff access and the report's own
-- area (reports.bill-of-lading) are checked first; every read is limited to p_tenant_id.
-- Returns { company_name, footer_note, tagline, documents: [{ customer_id, customer_name, customer_number, account_type,
--   address_lines, phone, delivery_instructions, production_date, weekday, production_code, production_code_label,
--   delivery_date, route_name, stop_no, driver_name, item_quantity, bag_count,
--   groups: [{ department_event, department_number, order_number, lines: [{ item_number, description, quantity, unit }] }] }] }
-- ============================================================
CREATE OR REPLACE FUNCTION bps.om_report_bill_of_lading_get(p_tenant_id bigint, p_from date, p_to date, p_production_code text, p_customer_ids bigint[])
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'bps', 'public'
AS $function$
DECLARE
    v_code text := NULLIF(UPPER(TRIM(p_production_code)), '');
    v_ten  record;
BEGIN
    PERFORM bps.fnd_assert_active_tenant(p_tenant_id);
    IF NOT bps.fnd_is_tenant_staff(p_tenant_id) THEN
        RAISE EXCEPTION 'Only tenant staff can run reports';
    END IF;
    IF NOT bps.fnd_has_access('reports.bill-of-lading', 'R') THEN   -- the report's own access area (fnd_reports, Admin › Company Roles)
        RAISE EXCEPTION 'Your role does not allow this report';
    END IF;
    IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN
        RAISE EXCEPTION 'A valid from date and to date are required';
    END IF;
    IF p_customer_ids IS NULL OR COALESCE(array_length(p_customer_ids, 1), 0) = 0 THEN
        RAISE EXCEPTION 'Select at least one customer';
    END IF;
    SELECT tenant_name, customer_number_mask, item_number_mask, invoice_footer_note, invoice_tagline INTO v_ten
      FROM fnd_tenants WHERE tenant_id = p_tenant_id;

    PERFORM bps.om_pack_boxes_build(p_tenant_id, p_from, p_to, v_code, p_customer_ids);   -- fills tmp_bl_box (bag count)

    RETURN (
      WITH ord AS (
          SELECT o.order_id, o.order_number, o.customer_id, o.department_event, o.snapshot_data, o.production_date, o.production_code,
                 o.production_date + COALESCE(pc.delivery_days_after, 0) AS delivery_date, COALESCE(pc.label, o.production_code) AS code_label
            FROM om_orders o
            LEFT JOIN om_production_codes pc ON pc.tenant_id = o.tenant_id AND pc.production_code = o.production_code
           WHERE o.tenant_id = p_tenant_id AND o.production_date BETWEEN p_from AND p_to AND o.customer_id = ANY (p_customer_ids)
             AND (v_code IS NULL OR o.production_code = v_code) AND COALESCE(o.import_status, 'APPROVED') = 'APPROVED'
             AND EXISTS (SELECT 1 FROM om_order_lines ol WHERE ol.order_id = o.order_id AND ol.quantity > 0)
      ), plan AS (
          SELECT s.delivery_date, s.production_code, p.ship_to_customer_id, min(p.stop_no) AS stop_no,
                 min(r.route_name) AS route_name, min(u.user_name) AS driver_name
            FROM (SELECT DISTINCT delivery_date, production_code FROM ord) s
            CROSS JOIN LATERAL bps.om_route_plan(p_tenant_id, s.delivery_date, s.production_code) p
            JOIN om_routes r ON r.route_id = p.route_id
            LEFT JOIN fnd_users u ON u.user_id = r.default_driver_user_id
           GROUP BY s.delivery_date, s.production_code, p.ship_to_customer_id
      ), bags AS (
          SELECT o.customer_id, o.production_date, o.production_code, count(*) AS bag_count
            FROM tmp_bl_box b JOIN ord o ON o.order_id = b.order_id
           GROUP BY o.customer_id, o.production_date, o.production_code
      ), grp AS (
          -- one group per order: its lines, department / event and (migrated orders) department number
          SELECT o.customer_id, o.production_date, o.production_code, o.order_id, o.order_number, o.department_event,
                 CASE WHEN o.snapshot_data ->> 'cus_key' IS DISTINCT FROM c.customer_number THEN o.snapshot_data ->> 'cus_key' END AS department_number,
                 sum(ol.quantity) AS quantity,
                 jsonb_agg(jsonb_build_object(
                     'item_number', bps.fnd_customer_number_format(v_ten.item_number_mask, i.item_number),
                     'description', COALESCE(i.item_name, i.item_description), 'quantity', trim_scale(ol.quantity),
                     'unit', u.uom_name) ORDER BY ol.order_line_id) AS lines
            FROM ord o
            JOIN fnd_customers c ON c.customer_id = o.customer_id
            JOIN om_order_lines ol ON ol.order_id = o.order_id AND ol.quantity > 0
            JOIN fnd_items i ON i.item_id = ol.item_id
            LEFT JOIN fnd_uom u ON u.uom_id = i.uom_id
           GROUP BY o.customer_id, o.production_date, o.production_code, o.order_id, o.order_number, o.department_event, o.snapshot_data, c.customer_number
      ), doc AS (
          SELECT g.customer_id, g.production_date, g.production_code, min(o.delivery_date) AS delivery_date, min(o.code_label) AS code_label,
                 sum(g.quantity) AS item_quantity,
                 jsonb_agg(jsonb_build_object('department_event', g.department_event, 'department_number', g.department_number,
                                              'order_number', g.order_number, 'lines', g.lines)
                           ORDER BY g.department_number NULLS LAST, g.department_event NULLS FIRST, g.order_number) AS groups
            FROM grp g JOIN ord o ON o.order_id = g.order_id
           GROUP BY g.customer_id, g.production_date, g.production_code
      )
      SELECT jsonb_build_object(
               'company_name', v_ten.tenant_name, 'footer_note', v_ten.invoice_footer_note, 'tagline', v_ten.invoice_tagline,
               'documents', COALESCE(jsonb_agg(jsonb_build_object(
                   'customer_id', c.customer_id, 'customer_name', c.customer_name,
                   'customer_number', bps.fnd_customer_number_format(v_ten.customer_number_mask, c.customer_number),
                   'account_type', initcap(c.customer_type),
                   'address_lines', COALESCE((SELECT jsonb_agg(a) FROM regexp_split_to_table(btrim(COALESCE((
                         SELECT cp.value FROM fnd_contact_points cp WHERE cp.contact_point_id = sp.ship_id), '')), '\s*\n\s*') a WHERE a <> ''), '[]'::jsonb),
                   'delivery_instructions', (SELECT cp.instructions FROM fnd_contact_points cp WHERE cp.contact_point_id = sp.ship_id),
                   -- a PHONE contact point; migrated customers have their phone only as "Phone1: ..." in the Legacy Data note
                   'phone', (SELECT COALESCE(CASE WHEN cp.type = 'PHONE' THEN cp.value END, btrim(substring(cp.value FROM 'Phone1:\s*([^\n]+)')))
                               FROM fnd_contacts k JOIN fnd_contact_points cp ON cp.contact_id = k.contact_id
                              WHERE k.tenant_id = p_tenant_id AND k.source_table = 'fnd_customers' AND k.entity_id = c.customer_id AND cp.is_active
                                AND (cp.type = 'PHONE' OR (cp.type = 'NOTE' AND cp.value ~ 'Phone1:\s*\S'))
                              ORDER BY (cp.type = 'PHONE') DESC, cp.is_primary DESC, cp.sequence LIMIT 1),
                   'production_date', d.production_date, 'weekday', trim(to_char(d.production_date, 'Day')),
                   'production_code', d.production_code, 'production_code_label', d.code_label, 'delivery_date', d.delivery_date,
                   'route_name', pl.route_name, 'stop_no', pl.stop_no, 'driver_name', pl.driver_name,
                   'item_quantity', trim_scale(d.item_quantity), 'bag_count', COALESCE(bg.bag_count, 0),
                   'groups', d.groups)
                 ORDER BY d.production_date, d.production_code, pl.stop_no NULLS LAST, c.customer_name), '[]'::jsonb))
        FROM doc d
        JOIN fnd_customers c ON c.customer_id = d.customer_id
        CROSS JOIN LATERAL (SELECT bps.fnd_customer_address_pick(p_tenant_id, c.customer_id, 'SHIP') AS ship_id) sp
        LEFT JOIN plan pl ON pl.delivery_date = d.delivery_date AND pl.production_code = d.production_code AND pl.ship_to_customer_id = d.customer_id
        LEFT JOIN bags bg ON bg.customer_id = d.customer_id AND bg.production_date = d.production_date AND bg.production_code = d.production_code
    );
END;
$function$;

REVOKE EXECUTE ON FUNCTION bps.om_report_bill_of_lading_get(bigint, date, date, text, bigint[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bps.om_report_bill_of_lading_get(bigint, date, date, text, bigint[]) TO authenticated, service_role, bps_dev;
