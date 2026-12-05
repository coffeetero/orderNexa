import { NextResponse } from 'next/server';
import { createClient, getSessionUser } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

/**
 * GET /api/orders/move?tenant_id=<n>&order_id=<n>&production_date=<yyyy-mm-dd>&production_code=<code>
 * Enter Orders › Move: the account's orders on that order's date and time, each with why it can't move (om_orders_move_list).
 * POST /api/orders/move  { tenant_id, order_ids, production_date, production_code }: moves them (om_orders_move).
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const p_tenant_id = Number(url.searchParams.get('tenant_id'));
  const p_order_id = Number(url.searchParams.get('order_id'));
  if (!Number.isInteger(p_tenant_id) || p_tenant_id <= 0 || !Number.isInteger(p_order_id) || p_order_id <= 0) {
    return NextResponse.json({ error: 'Invalid or missing tenant_id or order_id' }, { status: 400 });
  }

  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('om_orders_move_list', {
    p_tenant_id,
    p_order_id,
    p_production_date: url.searchParams.get('production_date') || null,
    p_production_code: url.searchParams.get('production_code') || null,
  });
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  return NextResponse.json({ data });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const p_tenant_id = Number(body?.tenant_id);
  if (!Number.isInteger(p_tenant_id) || p_tenant_id <= 0 || !Array.isArray(body?.order_ids)) {
    return NextResponse.json({ error: 'Invalid or missing tenant_id or order_ids' }, { status: 400 });
  }

  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('om_orders_move', {
    p_tenant_id,
    p_order_ids: body.order_ids.map(Number),
    p_production_date: body.production_date ?? null,
    p_production_code: body.production_code ?? null,
  });
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  return NextResponse.json({ data });
}
