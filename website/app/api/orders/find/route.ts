import { NextResponse } from 'next/server';
import { createClient, getSessionUser } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

/**
 * GET /api/orders/find?tenant_id=<n>&kind=ORDER|INVOICE|PO&number=<text>
 * Order Entry › Customer box commands /o, /i, /po: orders with that number on any date (om_orders_find).
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const p_tenant_id = Number(url.searchParams.get('tenant_id'));
  if (!Number.isInteger(p_tenant_id) || p_tenant_id <= 0) {
    return NextResponse.json({ error: 'Invalid or missing tenant_id' }, { status: 400 });
  }

  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('om_orders_find', {
    p_tenant_id,
    p_kind: url.searchParams.get('kind') ?? '',
    p_number: url.searchParams.get('number') ?? '',
  });
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  return NextResponse.json({ data });
}
