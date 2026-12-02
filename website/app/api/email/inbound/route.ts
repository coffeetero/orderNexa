import { NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/service';
import { inboundAuthorized, type PostmarkInbound } from '@/lib/email/postmark-inbound';
import { IngestError, ingestInboundEmail } from '@/lib/email/ingest';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * POST /api/email/inbound: Postmark's inbound webhook (email orders, backlog 20). Basic Auth with POSTMARK_INBOUND_USER and
 * POSTMARK_INBOUND_PASSWORD (set in the environment; the webhook URL in Postmark is https://<user>:<password>@<host>/api/email/inbound).
 * Reads CSV / text / .xlsx attachments, hands the email to om_inbound_email_receive (tenant by recipient, sender check, imports),
 * then stores the attachments in the private bucket order-emails at the paths the database gave (lib/email/ingest.ts). Errors
 * answer 500 so Postmark retries; a retry is recognised by its message id and imports nothing twice. Emails for no tenant answer 200.
 */
export async function POST(request: Request) {
  const user = process.env.POSTMARK_INBOUND_USER;
  const password = process.env.POSTMARK_INBOUND_PASSWORD;
  if (!user || !password) return NextResponse.json({ error: 'Inbound email is not configured' }, { status: 503 });
  if (!inboundAuthorized(request.headers.get('authorization'), user, password)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="inbound"' } });
  }

  let message: PostmarkInbound;
  try { message = (await request.json()) as PostmarkInbound; } catch { return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 }); }
  try {
    return NextResponse.json({ status: await ingestInboundEmail(createServiceClient(), message) });
  } catch (e) {
    const status = e instanceof IngestError ? e.status : 500;
    return NextResponse.json({ error: (e as Error).message }, { status });
  }
}
