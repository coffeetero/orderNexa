import { NextResponse } from 'next/server';
import { createClient, getSessionUser } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { requireStaff, toInt } from '@/lib/api/nav';
import { readBody } from '@/lib/api/admin-rpc';
import { buildSpecSheetPdf, loadSpecSheet, specSheetFilename } from '@/lib/api/spec-sheet';
import { sendEmail } from '@/lib/email/send';
import { defaultFromAddress, specSheetEmail, type Sender } from '@/lib/email/user-emails';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const fail = (message: string, status = 400) => NextResponse.json({ error: message }, { status });
const EMAIL = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]+$/;

/**
 * GET /api/items/spec-sheet?tenant_id&item_id[&customer_id][&download=1] → the Product Specification Sheet PDF.
 * Staff, or a portal customer for customer_id (fnd_item_spec_sheet_get decides).
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const tenantId = toInt(url.searchParams.get('tenant_id'));
  const itemId = toInt(url.searchParams.get('item_id'));
  if (tenantId === null || itemId === null) return fail('tenant_id and item_id are required');
  if (!(await getSessionUser())) return fail('Unauthorized', 401);

  const loaded = await loadSpecSheet(await createClient(), tenantId, itemId, toInt(url.searchParams.get('customer_id')));
  if ('error' in loaded) return fail(loaded.error ?? 'Not available');
  const bytes = await buildSpecSheetPdf(loaded.sheet);
  const disposition = url.searchParams.get('download') === '1' ? 'attachment' : 'inline';
  return new Response(new Uint8Array(bytes), {
    headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `${disposition}; filename="${specSheetFilename(loaded.sheet)}"`, 'Cache-Control': 'no-store' },
  });
}

/**
 * POST /api/items/spec-sheet { tenant_id, item_id, to, note? } → emails the PDF from the bakery (staff only).
 * The sender (the bakery's name and verified address, else OrderNexa's) comes from fnd_email_sender_get.
 */
export async function POST(request: Request) {
  const body = await readBody(request);
  if (!body) return fail('Invalid JSON body');
  const tenantId = toInt(body.tenant_id);
  const itemId = toInt(body.item_id);
  const to = typeof body.to === 'string' ? body.to.trim() : '';
  const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 2000) : null;
  if (tenantId === null || itemId === null) return fail('tenant_id and item_id are required');
  if (!EMAIL.test(to)) return fail('Enter one valid email address');

  const auth = await requireStaff();
  if (!auth.ok) return auth.response;
  const loaded = await loadSpecSheet(await createClient(), tenantId, itemId, null);
  if ('error' in loaded) return fail(loaded.error ?? 'Not available');
  const sheet = loaded.sheet;

  const { data: sender, error } = await createServiceClient().rpc('fnd_email_sender_get', { p_tenant_id: tenantId, p_user_type: 'CUSTOMER_USER' });
  if (error) return fail(error.message);
  const bytes = await buildSpecSheetPdf(sheet);
  const result = await sendEmail(specSheetEmail(
    { to, tenantName: sheet.company_name, sender: sender as Sender, fallbackAddress: defaultFromAddress() },
    sheet.item_name, note, Buffer.from(bytes).toString('base64'), specSheetFilename(sheet)));
  if (!result.sent) return fail(result.error ?? 'The email was not sent', 502);
  return NextResponse.json({ data: { sent: true, to } });
}
