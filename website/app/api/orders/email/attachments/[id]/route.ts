import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { requireStaff, toInt } from '@/lib/api/nav';

export const dynamic = 'force-dynamic';

/** GET /api/orders/email/attachments/:id?tenant_id=n → downloads an emailed attachment. Row security on
 *  om_inbound_email_attachment_path decides who may; the file comes from the private bucket order-emails. */
export async function GET(request: Request, props: { params: Promise<{ id: string }> }) {
  const id = toInt((await props.params).id);
  const tenantId = toInt(new URL(request.url).searchParams.get('tenant_id'));
  if (id === null || tenantId === null) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  const auth = await requireStaff();
  if (!auth.ok) return auth.response;
  const { data, error } = await (await createClient()).rpc('om_inbound_email_attachment_path', { p_tenant_id: tenantId, p_attachment_id: id });
  if (error) return NextResponse.json({ error: error.message }, { status: 404 });
  const a = data as { storage_path: string | null; file_name: string; content_type: string | null };
  if (!a.storage_path) return NextResponse.json({ error: 'The file was not stored' }, { status: 404 });
  const { data: blob, error: dlErr } = await createServiceClient().storage.from('order-emails').download(a.storage_path);
  if (dlErr || !blob) return NextResponse.json({ error: 'The file was not found' }, { status: 404 });
  return new NextResponse(blob, {
    headers: {
      'Content-Type': a.content_type || 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${a.file_name.replace(/["\r\n]/g, '_')}"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
