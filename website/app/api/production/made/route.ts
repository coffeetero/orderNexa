import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireStaff, toInt } from '@/lib/api/nav';
import { isDate } from '@/lib/api/production';

export const dynamic = 'force-dynamic';

/**
 * POST /api/production/made { tenant_id, production_date, dough_code, weight_lb }
 * → om_production_made_record: dough the baker has made in all that day for the dough, in lb (typed on the Now row; history kept).
 */
export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const tenantId = toInt(body.tenant_id);
  const weightLb = typeof body.weight_lb === 'number' ? body.weight_lb : NaN;
  if (tenantId === null || !isDate(body.production_date) || typeof body.dough_code !== 'string' || !Number.isFinite(weightLb)) {
    return NextResponse.json({ error: 'tenant_id, production_date, dough_code and weight_lb are required' }, { status: 400 });
  }
  const auth = await requireStaff();
  if (!auth.ok) return auth.response;

  const { error } = await (await createClient()).rpc('om_production_made_record', {
    p_tenant_id: tenantId, p_production_date: body.production_date, p_dough_code: body.dough_code, p_weight_lb: weightLb,
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ data: true });
}
