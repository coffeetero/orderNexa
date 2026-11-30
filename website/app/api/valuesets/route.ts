import { NextResponse } from 'next/server';
import { createClient, getSessionUser } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

/**
 * GET /api/valuesets?tenant_id=N&code=ITEMDOUGH (production codes: /api/production-codes)
 * Returns the list's active codes in display order (fnd_valueset_values_get).
 */
export async function GET(request: Request) {
  const url      = new URL(request.url);
  const tenantId = Number(url.searchParams.get('tenant_id'));
  const code     = url.searchParams.get('code');

  if (!Number.isFinite(tenantId) || !code) {
    return NextResponse.json({ error: 'Missing tenant_id or code' }, { status: 400 });
  }

  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { data, error } = await (await createClient()).rpc('fnd_valueset_values_get', { p_tenant_id: tenantId, p_codes: [code] });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  const list = ((data ?? {}) as Record<string, { value: string; label: string }[]>)[code.trim().toUpperCase()] ?? [];
  return NextResponse.json({ data: list.map((v) => ({ value: v.value, label: v.label })) });
}
