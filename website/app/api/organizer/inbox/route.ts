import { NextResponse } from 'next/server';
import { adminRpc, readBody } from '@/lib/api/admin-rpc';
import { toInt } from '@/lib/api/nav';

export const dynamic = 'force-dynamic';

const VIEWS = ['MINE', 'ME', 'ALL', 'UNASSIGNED', 'CALL', 'ARCHIVED', 'TOPIC'];

/**
 * GET  /api/organizer/inbox?tenant_id=n&view=MINE&topic_id=n&q=text → messages of a view, counts, topics, staff (fnd_inbox_get)
 * POST /api/organizer/inbox { tenant_id, inbox_message_id, changes: { message_status?, assigned_user_id?, inbox_topic_id? } }
 *      → the changed message (fnd_inbox_message_update)
 */
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  const view = (q.get('view') ?? 'MINE').toUpperCase();
  if (!VIEWS.includes(view)) return NextResponse.json({ error: 'Unknown view' }, { status: 400 });
  const topicId = toInt(q.get('topic_id'));
  if (view === 'TOPIC' && topicId === null) return NextResponse.json({ error: 'Invalid topic_id' }, { status: 400 });
  return adminRpc(q.get('tenant_id'), 'fnd_inbox_get', { p_view: view, p_topic_id: topicId, p_search: q.get('q') || null });
}

export async function POST(request: Request) {
  const body = await readBody(request);
  if (!body) return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  const id = toInt(body.inbox_message_id);
  if (id === null || !body.changes || typeof body.changes !== 'object') return NextResponse.json({ error: 'inbox_message_id and changes are required' }, { status: 400 });
  return adminRpc(body.tenant_id, 'fnd_inbox_message_update', { p_inbox_message_id: id, p_changes: body.changes });
}
