import { NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/service';
import { requireStaff } from '@/lib/api/nav';
import { ingestInboundEmail } from '@/lib/email/ingest';
import type { PostmarkInbound } from '@/lib/email/postmark-inbound';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

interface ExportedEmail {
  message_id: string; from_address: string; from_name: string | null; recipients: string[]; subject: string | null;
  sent_at: string | null; text_body: string | null; attachments: { file_name: string; content_type: string | null; storage_path: string | null }[];
}

const relay = () => {
  const url = process.env.EMAIL_RELAY_URL?.replace(/\/+$/, '');
  const secret = process.env.EMAIL_RELAY_SECRET;
  return url && secret ? { url, secret } : null;
};

/**
 * Email orders on a local instance (backlog 20): Postmark cannot reach a machine without a public address and its API does not
 * return attachments, so the "Get Emails" button pulls the emails the cloud received (/api/email/export) and processes each new
 * one here exactly as the webhook would. Set EMAIL_RELAY_URL (e.g. https://bps-uat.vercel.app) and EMAIL_RELAY_SECRET.
 * GET  /api/email/pull → { enabled }
 * POST /api/email/pull { days? } → { received, skipped, results }
 */
export async function GET() {
  const auth = await requireStaff();
  if (!auth.ok) return auth.response;
  return NextResponse.json({ data: { enabled: relay() !== null } });
}

export async function POST(request: Request) {
  const auth = await requireStaff();
  if (!auth.ok) return auth.response;
  const r = relay();
  if (!r) return NextResponse.json({ error: 'Getting emails is not set up on this server' }, { status: 503 });
  const body = (await request.json().catch(() => ({}))) as { days?: unknown };
  const days = Math.min(Math.max(Number(body.days) || 7, 1), 60);
  const headers = { Authorization: `Bearer ${r.secret}` };

  const list = await fetch(`${r.url}/api/email/export?days=${days}`, { headers, cache: 'no-store' }).catch(() => null);
  if (!list?.ok) return NextResponse.json({ error: `Could not reach the email server${list ? ` (${list.status})` : ''}` }, { status: 502 });
  const emails = ((await list.json()) as { data: ExportedEmail[] }).data ?? [];

  const supabase = createServiceClient();
  const { data: known, error } = await supabase.rpc('om_inbound_emails_known', { p_message_ids: emails.map((e) => e.message_id) });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const have = new Set(known as string[]);

  const results: { from: string; status: string }[] = [];
  for (const e of emails.filter((x) => !have.has(x.message_id))) {
    try {
      const Attachments: PostmarkInbound['Attachments'] = [];
      for (const a of e.attachments) {
        if (!a.storage_path) continue; // file not kept (too large) or already purged
        const f = await fetch(`${r.url}/api/email/export?path=${encodeURIComponent(a.storage_path)}`, { headers, cache: 'no-store' });
        if (!f.ok) throw new Error(`Could not download ${a.file_name}`);
        const bytes = Buffer.from(await f.arrayBuffer());
        Attachments.push({ Name: a.file_name, ContentType: a.content_type ?? undefined, Content: bytes.toString('base64'), ContentLength: bytes.length });
      }
      const status = await ingestInboundEmail(supabase, {
        MessageID: e.message_id, FromFull: { Email: e.from_address, Name: e.from_name ?? undefined },
        ToFull: e.recipients.map((Email) => ({ Email })), Subject: e.subject ?? undefined,
        Date: e.sent_at ?? undefined, TextBody: e.text_body ?? undefined, Attachments,
      });
      results.push({ from: e.from_address, status });
    } catch (err) {
      results.push({ from: e.from_address, status: `ERROR: ${(err as Error).message}` });
    }
  }
  return NextResponse.json({ data: { received: results.filter((x) => !x.status.startsWith('ERROR') && x.status !== 'DUPLICATE').length, skipped: have.size, results } });
}
