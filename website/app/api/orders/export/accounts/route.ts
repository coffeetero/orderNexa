import { NextResponse } from 'next/server';
import { adminRpc } from '@/lib/api/admin-rpc';

export const dynamic = 'force-dynamic';

/**
 * GET /api/orders/export/accounts?tenant_id=n&production_date=YYYY-MM-DD&production_codes=A,B (blank = all times)
 *     → the customer account ids with orders on that date and times (om_order_export_accounts)
 */
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  const date = q.get('production_date');
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return NextResponse.json({ error: 'production_date must be YYYY-MM-DD' }, { status: 400 });
  const codes = (q.get('production_codes') ?? '').split(',').map((c) => c.trim()).filter(Boolean);
  return adminRpc(q.get('tenant_id'), 'om_order_export_accounts', { p_production_date: date, p_production_codes: codes });
}
