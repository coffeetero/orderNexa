import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireStaff, toInt } from '@/lib/api/nav';
import { isDate } from '@/lib/api/production';

export const dynamic = 'force-dynamic';

/** "A,B" → ['A','B']; "" → []; null → null (all). The token ~ stands for '' (items with no dough). */
const list = (v: string | null): string[] | null =>
  v === null ? null : v === '' ? [] : v.split(',').map((x) => (x === '~' ? '' : x)).slice(0, 200);


/**
 * GET /api/production/plan?tenant_id&from&to[&codes=AM,PM][&doughs=LIGHTRYE,CIAPATA][&basis=ORDERS|LAST_WEEK][&pct=100]
 * → om_production_plan_get. codes / doughs: comma lists; left out = all, present but empty = none ('' in doughs = no dough
 * is sent as the token ~). Returns the dough checklist, and per dough picked its postings and a Now row, and the total.
 */
export async function GET(request: Request) {
  const p = new URL(request.url).searchParams;
  const tenantId = toInt(p.get('tenant_id'));
  const from = p.get('from');
  const to = p.get('to');
  if (tenantId === null || !isDate(from) || !isDate(to)) {
    return NextResponse.json({ error: 'tenant_id, from and to (YYYY-MM-DD) are required' }, { status: 400 });
  }
  const pct = p.get('pct') === null ? 100 : Number(p.get('pct'));
  if (!Number.isFinite(pct)) return NextResponse.json({ error: 'pct must be a number' }, { status: 400 });
  const auth = await requireStaff();
  if (!auth.ok) return auth.response;

  const { data, error } = await (await createClient()).rpc('om_production_plan_get', {
    p_tenant_id: tenantId, p_from: from, p_to: to, p_codes: list(p.get('codes')), p_doughs: list(p.get('doughs')),
    p_basis: p.get('basis') || 'ORDERS', p_pct: pct,
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ data });
}
