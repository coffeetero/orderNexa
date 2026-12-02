import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { adminRpc, readBody } from '@/lib/api/admin-rpc';
import { requireStaff, toInt } from '@/lib/api/nav';

export const dynamic = 'force-dynamic';

/**
 * Import Orders › Email and Hold list (email orders, backlog 20).
 * GET    /api/orders/email?tenant_id=n&days=n[&archived=1]    → emails, archived ones too with archived=1 (om_inbound_emails_get)
 * GET    /api/orders/email?tenant_id=n&id=n                   → one email with checks, attachments, imports (om_inbound_email_get)
 * POST   /api/orders/email { tenant_id, id, action: 'approve_sender', customer_id } → approves the sender and imports (om_inbound_email_approve_sender)
 * POST   /api/orders/email { tenant_id, id, action: 'archive', archived }        → archives or restores the email (om_inbound_email_archive)
 * DELETE /api/orders/email?tenant_id=n&id=n                   → deletes the email (any status) and its pending imports; approved ones stay (om_inbound_email_delete), then its stored files
 */
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  const id = toInt(q.get('id'));
  if (id !== null) return adminRpc(q.get('tenant_id'), 'om_inbound_email_get', { p_email_id: id });
  return adminRpc(q.get('tenant_id'), 'om_inbound_emails_get', { p_days: toInt(q.get('days')) ?? 7, p_archived: q.get('archived') === '1' });
}

export async function POST(request: Request) {
  const body = await readBody(request);
  if (!body) return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  const id = toInt(body.id);
  if (body.action === 'archive') {
    if (id === null || typeof body.archived !== 'boolean') return NextResponse.json({ error: 'id and archived are required' }, { status: 400 });
    return adminRpc(body.tenant_id, 'om_inbound_email_archive', { p_email_id: id, p_archived: body.archived });
  }
  if (body.action !== 'approve_sender') return NextResponse.json({ error: "action must be 'approve_sender' or 'archive'" }, { status: 400 });
  const customerId = toInt(body.customer_id);
  if (id === null || customerId === null) return NextResponse.json({ error: 'id and customer_id are required' }, { status: 400 });
  return adminRpc(body.tenant_id, 'om_inbound_email_approve_sender', { p_email_id: id, p_customer_id: customerId });
}

export async function DELETE(request: Request) {
  const q = new URL(request.url).searchParams;
  const tenantId = toInt(q.get('tenant_id'));
  const id = toInt(q.get('id'));
  if (tenantId === null || id === null) return NextResponse.json({ error: 'tenant_id and id are required' }, { status: 400 });
  const auth = await requireStaff();
  if (!auth.ok) return auth.response;
  const { data, error } = await (await createClient()).rpc('om_inbound_email_delete', { p_tenant_id: tenantId, p_email_id: id });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  const paths = ((data as { storage_paths?: string[] }).storage_paths ?? []).filter(Boolean);
  if (paths.length) await createServiceClient().storage.from('order-emails').remove(paths);
  return NextResponse.json({ data });
}
