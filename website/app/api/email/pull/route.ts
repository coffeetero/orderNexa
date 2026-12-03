import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { requireStaff, toInt } from '@/lib/api/nav';
import { ingestInboundEmail } from '@/lib/email/ingest';
import type { PostmarkInbound } from '@/lib/email/postmark-inbound';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

interface ExportedEmail {
  message_id: string; from_address: string; from_name: string | null; recipients: string[]; subject: string | null;
  sent_at: string | null; text_body: string | null; attachments: { file_name: string; content_type: string | null; storage_path: string | null }[];
}

const OVERLAP_MS = 2 * 60_000; // an email committed just after the last pull's time is still caught

const relay = () => {
  const url = process.env.EMAIL_RELAY_URL?.replace(/\/+$/, '');
  const secret = process.env.EMAIL_RELAY_SECRET;
  return url && secret ? { url, secret } : null;
};

/**
 * Email orders on a local instance (backlog 20): Postmark cannot reach a machine without a public address and its API does not
 * return attachments, so the "Get Emails" button pulls the emails the cloud received (/api/email/export) and processes each new
 * one here exactly as the webhook would. Set EMAIL_RELAY_URL (e.g. https://bps-uat.vercel.app) and EMAIL_RELAY_SECRET.
 * GET  /api/email/pull?tenant_id=n → { enabled, pulled_through } (the last successful pull, null = never)
 * POST /api/email/pull { tenant_id, days? } → { pulled_through, received, skipped, results }
 * Only what is new (owner 2026-12-03): it asks for the emails received since the last successful pull (the cloud's time,
 * saved by om_email_pulled_through_mark) less a 2-minute overlap, so an email deleted here is not pulled again; never pulled
 * = the last `days` days. A pull with an error leaves the mark where it was, so nothing is skipped.
 */
export async function GET(request: Request) {
  const auth = await requireStaff();
  if (!auth.ok) return auth.response;
  const tenantId = toInt(new URL(request.url).searchParams.get('tenant_id'));
  if (!relay() || tenantId === null) return NextResponse.json({ data: { enabled: relay() !== null, pulled_through: null } });
  const { data, error } = await (await createClient()).rpc('om_email_pulled_through_get', { p_tenant_id: tenantId });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ data: { enabled: true, pulled_through: data ?? null } });
}

export async function POST(request: Request) {
  const auth = await requireStaff();
  if (!auth.ok) return auth.response;
  const r = relay();
  if (!r) return NextResponse.json({ error: 'Getting emails is not set up on this server' }, { status: 503 });
  const body = (await request.json().catch(() => ({}))) as { days?: unknown; tenant_id?: unknown };
  const tenantId = toInt(body.tenant_id);
  if (tenantId === null) return NextResponse.json({ error: 'Invalid or missing tenant_id' }, { status: 400 });
  const days = Math.min(Math.max(Number(body.days) || 7, 1), 60);
  const headers = { Authorization: `Bearer ${r.secret}` };

  const user = await createClient();
  const { data: through, error: markError } = await user.rpc('om_email_pulled_through_get', { p_tenant_id: tenantId });
  if (markError) return NextResponse.json({ error: markError.message }, { status: 400 });
  const qs = through ? `since=${encodeURIComponent(new Date(Date.parse(through as string) - OVERLAP_MS).toISOString())}` : `days=${days}`;
  const list = await fetch(`${r.url}/api/email/export?${qs}`, { headers, cache: 'no-store' }).catch(() => null);
  if (!list?.ok) return NextResponse.json({ error: `Could not reach the email server${list ? ` (${list.status})` : ''}` }, { status: 502 });
  // { as_of, emails }; a cloud not updated yet answers with the plain list (and ignores since)
  const payload = ((await list.json()) as { data: ExportedEmail[] | { as_of: string; emails: ExportedEmail[] } }).data;
  const emails = (Array.isArray(payload) ? payload : payload?.emails) ?? [];
  const asOf = Array.isArray(payload) ? null : payload?.as_of ?? null;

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
  let pulledThrough = (through as string | null) ?? null;
  // A cloud not updated yet sends no as_of: this server's time stands in (that cloud ignores since anyway)
  if (!results.some((x) => x.status.startsWith('ERROR'))) {
    const { data: m, error: e2 } = await user.rpc('om_email_pulled_through_mark', { p_tenant_id: tenantId, p_through: asOf ?? new Date().toISOString() });
    if (e2) return NextResponse.json({ error: e2.message }, { status: 400 });
    pulledThrough = m as string;
  }
  return NextResponse.json({ data: { pulled_through: pulledThrough, received: results.filter((x) => !x.status.startsWith('ERROR') && x.status !== 'DUPLICATE').length, skipped: have.size, results } });
}
