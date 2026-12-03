import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireStaff, toInt } from '@/lib/api/nav';
import { bodyList, isDate } from '@/lib/api/production';

export const dynamic = 'force-dynamic';

/**
 * POST /api/production/postings { tenant_id, from, to, codes?: string[], doughs?: string[], basis?, pct?, note? }
 * → om_production_posting_save: the baker posts the doughs picked (left out = all) for the dates and times (left out = all),
 * from the basis and %. Builds no shipments. Returns { posting_id, posting_no }.
 */
export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const tenantId = toInt(body.tenant_id);
  if (tenantId === null || !isDate(body.from) || !isDate(body.to)) {
    return NextResponse.json({ error: 'tenant_id, from and to (YYYY-MM-DD) are required' }, { status: 400 });
  }
  const codes = bodyList(body.codes, 50);
  const doughs = bodyList(body.doughs);
  if (codes === undefined || doughs === undefined) {
    return NextResponse.json({ error: 'codes and doughs must be lists' }, { status: 400 });
  }
  const pct = body.pct === undefined || body.pct === null ? 100 : Number(body.pct);
  if (!Number.isFinite(pct)) return NextResponse.json({ error: 'pct must be a number' }, { status: 400 });
  const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : null);
  const auth = await requireStaff();
  if (!auth.ok) return auth.response;

  const { data, error } = await (await createClient()).rpc('om_production_posting_save', {
    p_tenant_id: tenantId, p_from: body.from, p_to: body.to, p_codes: codes, p_doughs: doughs,
    p_basis: str(body.basis) ?? 'ORDERS', p_pct: pct, p_note: str(body.note),
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ data });
}
