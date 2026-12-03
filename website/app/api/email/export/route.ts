import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/service';
import { ORDER_EMAILS_BUCKET } from '@/lib/email/ingest';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const authorized = (header: string | null, secret: string) => {
  if (!header) return false;
  const a = Buffer.from(header);
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
};

/**
 * Email orders relay (backlog 20): the cloud side of a local instance's "Get Emails" button (/api/email/pull).
 * Off unless EMAIL_RELAY_SECRET (32+ characters) and EMAIL_RELAY_TENANT_ID are set; only that one tenant's emails go out.
 * GET /api/email/export?days=n          → { as_of, emails }: that tenant's emails received in the last n days (om_inbound_emails_export)
 * GET /api/email/export?since=<iso>     → { as_of, emails }: those received since then (at most 60 days back)
 * GET /api/email/export?path=<storage>  → one attachment's bytes, only under that tenant's folder
 * Authorization: Bearer <EMAIL_RELAY_SECRET>.
 */
export async function GET(request: Request) {
  const secret = process.env.EMAIL_RELAY_SECRET;
  const tenantId = Number(process.env.EMAIL_RELAY_TENANT_ID);
  if (!secret || secret.length < 32 || !Number.isSafeInteger(tenantId) || tenantId <= 0) {
    return NextResponse.json({ error: 'The email relay is not configured' }, { status: 503 });
  }
  if (!authorized(request.headers.get('authorization'), secret)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const q = new URL(request.url).searchParams;
  const supabase = createServiceClient();
  const path = q.get('path');
  if (path !== null) {
    if (!path.startsWith(`${tenantId}/`) || path.includes('..')) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    const { data, error } = await supabase.storage.from(ORDER_EMAILS_BUCKET).download(path);
    if (error || !data) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return new NextResponse(data, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' } });
  }
  const days = Math.min(Math.max(Number(q.get('days')) || 7, 1), 60);
  const since = q.get('since');
  if (since !== null && Number.isNaN(Date.parse(since))) return NextResponse.json({ error: 'since must be a date and time' }, { status: 400 });
  const { data, error } = await supabase.rpc('om_inbound_emails_export', { p_tenant_id: tenantId, p_days: days, p_since: since });
  if (error) return NextResponse.json({ error: 'Could not list the emails' }, { status: 500 });
  return NextResponse.json({ data }, { headers: { 'Cache-Control': 'no-store' } });
}
