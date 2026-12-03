import { NextResponse } from 'next/server';
import { adminRpc } from '@/lib/api/admin-rpc';

export const dynamic = 'force-dynamic';

const codesParam = (v: string | null) => (v ?? '').split(',').map((c) => c.trim()).filter(Boolean);
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/**
 * GET /api/orders/export?tenant_id=n&customer_id=n&production_date=YYYY-MM-DD&production_codes=A,B (blank = all times)
 *     → the account's orders for that date and times as standard order file rows (om_order_export_get)
 */
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  const customerId = Number(q.get('customer_id'));
  const date = q.get('production_date');
  if (!Number.isSafeInteger(customerId) || customerId <= 0) return NextResponse.json({ error: 'customer_id is required' }, { status: 400 });
  if (!isDate(date)) return NextResponse.json({ error: 'production_date must be YYYY-MM-DD' }, { status: 400 });
  return adminRpc(q.get('tenant_id'), 'om_order_export_get', {
    p_account_id: customerId, p_production_date: date, p_production_codes: codesParam(q.get('production_codes')),
  });
}
