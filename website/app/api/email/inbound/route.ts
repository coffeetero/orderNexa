import { NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/service';
import { inboundAuthorized, MAX_STORED_BYTES, toReceivePayload, type PostmarkInbound } from '@/lib/email/postmark-inbound';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const BUCKET = 'order-emails';

/**
 * POST /api/email/inbound: Postmark's inbound webhook (email orders, backlog 20). Basic Auth with POSTMARK_INBOUND_USER and
 * POSTMARK_INBOUND_PASSWORD (set in the environment; the webhook URL in Postmark is https://<user>:<password>@<host>/api/email/inbound).
 * Reads CSV / text / .xlsx attachments, hands the email to om_inbound_email_receive (tenant by recipient, sender check, imports),
 * then stores the attachments in the private bucket order-emails at the paths the database gave. Errors answer 500 so
 * Postmark retries; a retry is recognised by its message id and imports nothing twice. Emails for no tenant answer 200.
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
  let parsed: Awaited<ReturnType<typeof toReceivePayload>>;
  try { parsed = await toReceivePayload(message); } catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 400 }); }

  const supabase = createServiceClient();
  const { data, error } = await supabase.rpc('om_inbound_email_receive', { p_payload: parsed.payload });
  if (error) {
    console.error('[email inbound] receive failed', error.message);
    return NextResponse.json({ error: 'Could not record the email' }, { status: 500 });
  }
  const result = data as { status: string; uploads: { index: number; storage_path: string }[]; purged_paths: string[] };

  for (const u of result.uploads ?? []) {
    const f = parsed.files[u.index];
    if (!f || !u.storage_path || f.bytes.length > MAX_STORED_BYTES) continue;
    const { error: upErr } = await supabase.storage.from(BUCKET).upload(u.storage_path, f.bytes, { contentType: f.contentType, upsert: true });
    if (upErr) {
      console.error('[email inbound] storing an attachment failed', upErr.message);
      return NextResponse.json({ error: 'Could not store an attachment' }, { status: 500 });
    }
  }
  if (result.purged_paths?.length) await supabase.storage.from(BUCKET).remove(result.purged_paths);
  return NextResponse.json({ status: result.status });
}
