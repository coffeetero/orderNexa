-- Email orders relay (backlog 20): a local instance pulls the emails the cloud received, since Postmark's API does not
-- return attachment contents. The cloud route /api/email/export calls om_inbound_emails_export for the one tenant set in
-- its environment; the local route /api/email/pull calls om_inbound_emails_known to skip emails it already has, then hands
-- each new one to om_inbound_email_receive as if Postmark had posted it. The tenant's given address (<slug>@orders...) is added
-- to the recipients so the local database finds the same tenant. Service role only.

CREATE OR REPLACE FUNCTION bps.om_inbound_emails_export(p_tenant_id bigint, p_days integer)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'bps', 'public'
AS $function$
BEGIN
    IF p_tenant_id IS NULL THEN RAISE EXCEPTION 'tenant is required'; END IF;
    RETURN COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
                 'message_id', e.message_id, 'from_address', e.from_address, 'from_name', e.from_name,
                 'recipients', to_jsonb(e.recipients || ARRAY(SELECT g.email_address FROM om_order_inbox_addresses g
                                                                WHERE g.tenant_id = p_tenant_id AND g.is_given AND g.email_address <> ALL (e.recipients)
                                                                ORDER BY g.email_address)), 'subject', e.subject, 'sent_at', e.sent_at,
                 'received_at', e.received_at, 'text_body', e.text_body,
                 'attachments', COALESCE((SELECT jsonb_agg(jsonb_build_object('file_name', a.file_name, 'content_type', a.content_type,
                                                                              'storage_path', a.storage_path) ORDER BY a.attachment_id)
                                            FROM om_inbound_email_attachments a WHERE a.inbound_email_id = e.inbound_email_id), '[]'::jsonb))
               ORDER BY e.received_at)
          FROM om_inbound_emails e
         WHERE e.tenant_id = p_tenant_id
           AND e.received_at >= now() - make_interval(days => LEAST(GREATEST(COALESCE(p_days, 7), 1), 60))), '[]'::jsonb);
END;
$function$;
REVOKE EXECUTE ON FUNCTION bps.om_inbound_emails_export(bigint, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION bps.om_inbound_emails_export(bigint, integer) TO service_role, bps_dev;

-- Which of these message ids this database already has.
CREATE OR REPLACE FUNCTION bps.om_inbound_emails_known(p_message_ids text[])
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'bps', 'public'
AS $function$
    SELECT COALESCE(jsonb_agg(message_id), '[]'::jsonb) FROM om_inbound_emails WHERE message_id = ANY (p_message_ids);
$function$;
REVOKE EXECUTE ON FUNCTION bps.om_inbound_emails_known(text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION bps.om_inbound_emails_known(text[]) TO service_role, bps_dev;
