import { NextResponse } from 'next/server';
import { createClient, getSessionUser } from '@/lib/supabase/server';
import { toInt } from '@/lib/api/nav';

export const dynamic = 'force-dynamic';

/** GET /api/items/spec-sheets?tenant_id&customer_id → the items whose spec sheet the customer may open (portal). */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const tenantId = toInt(url.searchParams.get('tenant_id'));
  const customerId = toInt(url.searchParams.get('customer_id'));
  if (tenantId === null || customerId === null) return NextResponse.json({ error: 'tenant_id and customer_id are required' }, { status: 400 });
  if (!(await getSessionUser())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { data, error } = await (await createClient()).rpc('fnd_item_spec_sheets_get', { p_tenant_id: tenantId, p_customer_id: customerId });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ data: data ?? [] });
}
