import { NextResponse } from 'next/server';
import { adminRpc, readBody } from '@/lib/api/admin-rpc';

export const dynamic = 'force-dynamic';

/**
 * GET  /api/admin/item-setup?tenant_id=n → { can_edit, categories, uoms, boxes } (each row with active_items / all_items)
 * POST /api/admin/item-setup { tenant_id, categories?, uoms?, boxes?, deleted?: { categories?, uoms?, boxes? } }
 *      → saves the lists sent, in the order sent; returns the three lists. Rules are in inv_item_setup_save.
 */
export async function GET(request: Request) {
  return adminRpc(new URL(request.url).searchParams.get('tenant_id'), 'inv_item_setup_get', {});
}

export async function POST(request: Request) {
  const body = await readBody(request);
  if (!body) return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  const payload: Record<string, unknown> = {};
  for (const k of ['categories', 'uoms', 'boxes'] as const) if (Array.isArray(body[k])) payload[k] = body[k];
  if (body.deleted && typeof body.deleted === 'object') payload.deleted = body.deleted;
  return adminRpc(body.tenant_id, 'inv_item_setup_save', { p_payload: payload });
}
