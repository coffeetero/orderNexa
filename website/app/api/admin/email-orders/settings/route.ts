import { NextResponse } from 'next/server';
import { adminRpc, readBody } from '@/lib/api/admin-rpc';

export const dynamic = 'force-dynamic';

/**
 * Company Settings › Email Orders: retention.
 * GET  /api/admin/email-orders/settings?tenant_id=n             → { retain_days, unregistered_days } (om_email_orders_settings_get)
 * POST /api/admin/email-orders/settings { tenant_id, retain_days } → saves the days emailed orders are kept, 7 to 60 (om_email_orders_settings_save)
 */
export async function GET(request: Request) {
  return adminRpc(new URL(request.url).searchParams.get('tenant_id'), 'om_email_orders_settings_get', {});
}

export async function POST(request: Request) {
  const body = await readBody(request);
  const days = Number(body?.retain_days);
  if (!body || !Number.isInteger(days)) return NextResponse.json({ error: 'retain_days must be a whole number' }, { status: 400 });
  return adminRpc(body.tenant_id, 'om_email_orders_settings_save', { p_retain_days: days });
}
