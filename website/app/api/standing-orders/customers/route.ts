import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireStaff, toInt } from '@/lib/api/nav';

export const dynamic = 'force-dynamic';

const DOWS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];

/**
 * GET /api/standing-orders/customers?tenant_id&production_dow&production_code
 *     → { data: [{ customer_id, customer_number, customer_name, customer_type, customer_parent_id, line_count, total_qty }] }
 * Customers with a standing order for that weekday and time, active account and parents only (om_standing_order_customers_get).
 */
export async function GET(request: Request): Promise<NextResponse> {
  const url = new URL(request.url);
  const tenantId = toInt(url.searchParams.get('tenant_id'));
  const dow = (url.searchParams.get('production_dow') ?? '').toUpperCase();
  const code = url.searchParams.get('production_code') ?? '';
  if (tenantId === null || !DOWS.includes(dow) || !code) {
    return NextResponse.json({ error: 'tenant_id, production_dow and production_code are required' }, { status: 400 });
  }
  const auth = await requireStaff();
  if (!auth.ok) return auth.response;
  const { data, error } = await (await createClient()).rpc('om_standing_order_customers_get', {
    p_tenant_id: tenantId, p_production_dow: dow, p_production_code: code,
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ data: data ?? [] });
}
