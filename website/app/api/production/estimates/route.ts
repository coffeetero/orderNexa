import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireStaff, toInt } from '@/lib/api/nav';
import { isDate } from '@/lib/api/production';

export const dynamic = 'force-dynamic';

/**
 * POST /api/production/estimates { tenant_id, production_date, dough_code, basis, pct, weight_lb: number | null }
 * → om_production_estimate_record: the Est. Dough (lb) the baker typed for the day and dough under that basis and % (null = back
 * to the computed estimate; history kept).
 */
export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const tenantId = toInt(body.tenant_id);
  const weightLb = body.weight_lb === null ? null : typeof body.weight_lb === 'number' ? body.weight_lb : NaN;
  const pct = typeof body.pct === 'number' ? body.pct : NaN;
  if (tenantId === null || !isDate(body.production_date) || typeof body.dough_code !== 'string' || typeof body.basis !== 'string'
      || !Number.isFinite(pct) || (weightLb !== null && !Number.isFinite(weightLb))) {
    return NextResponse.json({ error: 'tenant_id, production_date, dough_code, basis, pct and weight_lb are required' }, { status: 400 });
  }
  const auth = await requireStaff();
  if (!auth.ok) return auth.response;

  const { error } = await (await createClient()).rpc('om_production_estimate_record', {
    p_tenant_id: tenantId, p_production_date: body.production_date, p_dough_code: body.dough_code, p_basis: body.basis,
    p_pct: pct, p_weight_lb: weightLb,
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ data: true });
}
