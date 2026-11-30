import { NextResponse } from 'next/server';
import { createClient, getSessionUser } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

/**
 * GET /api/production-codes?tenant_id=N → { data: [{ value, label, display_order }] }
 * The company's active production codes in display order (om_production_codes, the one place they are defined since
 * 2026-11-29; they were the PRODUCTIONCODE lookup list before), from om_production_codes_get. Any signed-in user of the company (RLS).
 */
export async function GET(request: Request) {
  const tenantId = Number(new URL(request.url).searchParams.get('tenant_id'));
  if (!Number.isFinite(tenantId)) return NextResponse.json({ error: 'Missing tenant_id' }, { status: 400 });

  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { data, error } = await (await createClient()).rpc('om_production_codes_get', { p_tenant_id: tenantId });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  type Code = { production_code: string; label: string; display_order: number; is_active: boolean };
  return NextResponse.json({
    data: ((data ?? []) as Code[]).filter((c) => c.is_active)
      .map((c) => ({ value: c.production_code, label: c.label, display_order: c.display_order })),
  });
}
