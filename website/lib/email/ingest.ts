import type { createServiceClient } from '@/lib/supabase/service';
import { MAX_STORED_BYTES, toReceivePayload, type PostmarkInbound } from '@/lib/email/postmark-inbound';

export const ORDER_EMAILS_BUCKET = 'order-emails';

export class IngestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

/**
 * One received email → om_inbound_email_receive (tenant by recipient, sender check, imports), then its attachments into the
 * private bucket at the paths the database gave, then the files of emails past retention removed. Used by the Postmark
 * webhook (/api/email/inbound) and the local pull (/api/email/pull). Throws IngestError (400 bad email, 500 retry).
 */
export async function ingestInboundEmail(supabase: ReturnType<typeof createServiceClient>, message: PostmarkInbound): Promise<string> {
  let parsed: Awaited<ReturnType<typeof toReceivePayload>>;
  try { parsed = await toReceivePayload(message); } catch (e) { throw new IngestError((e as Error).message, 400); }

  const { data, error } = await supabase.rpc('om_inbound_email_receive', { p_payload: parsed.payload });
  if (error) {
    console.error('[email inbound] receive failed', error.message);
    throw new IngestError('Could not record the email', 500);
  }
  const result = data as { status: string; uploads: { index: number; storage_path: string }[]; purged_paths: string[] };

  for (const u of result.uploads ?? []) {
    const f = parsed.files[u.index];
    if (!f || !u.storage_path || f.bytes.length > MAX_STORED_BYTES) continue;
    const { error: upErr } = await supabase.storage.from(ORDER_EMAILS_BUCKET).upload(u.storage_path, f.bytes, { contentType: f.contentType, upsert: true });
    if (upErr) {
      console.error('[email inbound] storing an attachment failed', upErr.message);
      throw new IngestError('Could not store an attachment', 500);
    }
  }
  if (result.purged_paths?.length) await supabase.storage.from(ORDER_EMAILS_BUCKET).remove(result.purged_paths);
  return result.status;
}
