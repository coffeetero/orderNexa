import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireStaff, toInt } from '@/lib/api/nav';

export const dynamic = 'force-dynamic';

/** GET /api/accounts-with-orders?tenant_id[&date] → the day's accounts with orders and their totals, today when no date (om_accounts_with_orders_get) */
export async function GET(request: Request): Promise<NextResponse> {
  const url = new URL(request.url);
  const tenantId = toInt(url.searchParams.get('tenant_id'));
  const date = url.searchParams.get('date');
  if (tenantId === null || (date !== null && !/^\d{4}-\d{2}-\d{2}$/.test(date))) {
    return NextResponse.json({ error: 'tenant_id is required; date must be YYYY-MM-DD' }, { status: 400 });
  }
  const auth = await requireStaff();
  if (!auth.ok) return auth.response;
  const { data, error } = await (await createClient()).rpc('om_accounts_with_orders_get', { p_tenant_id: tenantId, p_date: date });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ data });
}
