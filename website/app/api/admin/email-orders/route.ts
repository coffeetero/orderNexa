import { NextResponse } from 'next/server';
import { adminRpc, readBody } from '@/lib/api/admin-rpc';

export const dynamic = 'force-dynamic';

/**
 * Company Settings › Email Orders (backlog 20).
 * GET  /api/admin/email-orders?tenant_id=n                 → the orders addresses (om_order_inbox_addresses_get)
 * POST /api/admin/email-orders { tenant_id, addresses }    → saves the company's own forwarding addresses (om_order_inbox_addresses_save)
 */
export async function GET(request: Request) {
  return adminRpc(new URL(request.url).searchParams.get('tenant_id'), 'om_order_inbox_addresses_get', {});
}

export async function POST(request: Request) {
  const body = await readBody(request);
  if (!body || !Array.isArray(body.addresses)) return NextResponse.json({ error: 'addresses is required' }, { status: 400 });
  const addresses = (body.addresses as unknown[]).slice(0, 50).map((a) => {
    const o = (a ?? {}) as Record<string, unknown>;
    return { inbox_address_id: o.inbox_address_id ?? null, email_address: String(o.email_address ?? '').slice(0, 320) };
  });
  return adminRpc(body.tenant_id, 'om_order_inbox_addresses_save', { p_addresses: addresses });
}
