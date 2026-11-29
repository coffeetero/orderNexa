import { NextResponse } from 'next/server';
import { adminRpc, readBody } from '@/lib/api/admin-rpc';

export const dynamic = 'force-dynamic';

/**
 * GET  /api/admin/lookup-codes?tenant_id=n             → the code lists (categories) with their active code counts
 * GET  /api/admin/lookup-codes?tenant_id=n&list=CODE   → one list: what it is for, can_edit, its codes in order with usage
 * POST /api/admin/lookup-codes { tenant_id, list, codes: [{ value, label, is_default, is_active }], deleted?: string[] }
 *      → saves names, order, defaults, Active, new codes and deletes of unused codes; returns the list
 */
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  const list = q.get('list');
  if (list) return adminRpc(q.get('tenant_id'), 'fnd_lookup_codes_get', { p_code: list });
  return adminRpc(q.get('tenant_id'), 'fnd_lookup_lists_get', {});
}

export async function POST(request: Request) {
  const body = await readBody(request);
  if (!body || typeof body.list !== 'string' || !Array.isArray(body.codes)) {
    return NextResponse.json({ error: 'list and codes are required' }, { status: 400 });
  }
  const deleted = Array.isArray(body.deleted) ? body.deleted.filter((d): d is string => typeof d === 'string') : [];
  return adminRpc(body.tenant_id, 'fnd_lookup_codes_save', { p_code: body.list, p_codes: body.codes, p_deleted: deleted });
}
