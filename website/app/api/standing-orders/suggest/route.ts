import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireStaff, toInt } from '@/lib/api/nav';

export const dynamic = 'force-dynamic';

const DOWS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];

/**
 * GET /api/standing-orders/suggest?tenant_id&customer_id&production_dow&production_code
 *     → { orders, from, to, lines: [{ item_id, item_number, item_name, quantity, prep_options, orders_with_item, regular }] }
 * A suggested standing order from the customer's last 12 weeks of orders for that day and time (om_standing_order_suggest).
 * Staff only for now; the database function also allows customer users for their own accounts.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const url = new URL(request.url);
  const tenantId = toInt(url.searchParams.get('tenant_id'));
  const customerId = toInt(url.searchParams.get('customer_id'));
  const dow = (url.searchParams.get('production_dow') ?? '').toUpperCase();
  const code = url.searchParams.get('production_code') ?? '';
  if (tenantId === null || customerId === null || !DOWS.includes(dow) || !code) {
    return NextResponse.json({ error: 'tenant_id, customer_id, production_dow and production_code are required' }, { status: 400 });
  }
  const auth = await requireStaff();
  if (!auth.ok) return auth.response;
  const { data, error } = await (await createClient()).rpc('om_standing_order_suggest', {
    p_tenant_id: tenantId, p_customer_id: customerId, p_production_dow: dow, p_production_code: code,
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ data });
}
