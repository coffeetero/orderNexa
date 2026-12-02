import { NextResponse } from 'next/server';
import { adminRpc, readBody } from '@/lib/api/admin-rpc';

export const dynamic = 'force-dynamic';

/**
 * GET  /api/admin/inbox-topics?tenant_id=n → { topics, roles, can_edit } (fnd_inbox_topics_get)
 * POST /api/admin/inbox-topics { tenant_id, topics: [...] } → saves the whole list in order (fnd_inbox_topics_save)
 */
export async function GET(request: Request) {
  return adminRpc(new URL(request.url).searchParams.get('tenant_id'), 'fnd_inbox_topics_get', {});
}

export async function POST(request: Request) {
  const body = await readBody(request);
  if (!body || !Array.isArray(body.topics)) return NextResponse.json({ error: 'topics is required' }, { status: 400 });
  return adminRpc(body.tenant_id, 'fnd_inbox_topics_save', { p_topics: body.topics });
}
