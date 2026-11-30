import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireStaff, toInt } from '@/lib/api/nav';

export const dynamic = 'force-dynamic';

/**
 * GET /api/reports/catalog?tenant_id=n&hub=PRODUCTION → the hub's reports the user's roles allow (fnd_reports_get):
 * [{ report_code, report_name, description, group_name, kind, run_kind, run_list, parameters: [{ key, type, label, required, default_from, default_to, customer_basis, list_label }] }]
 */
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  const tenantId = toInt(q.get('tenant_id'));
  if (tenantId === null) return NextResponse.json({ error: 'Invalid or missing tenant_id' }, { status: 400 });
  const auth = await requireStaff();
  if (!auth.ok) return auth.response;
  const { data, error } = await (await createClient()).rpc('fnd_reports_get', { p_tenant_id: tenantId, p_hub: q.get('hub') ?? 'PRODUCTION' });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ data });
}
