import { adminRpc } from '@/lib/api/admin-rpc';

export const dynamic = 'force-dynamic';

/** GET /api/organizer/inbox/badge?tenant_id=n → { enabled, new_count, latest } for the top bar envelope and the Dashboard (fnd_inbox_badge_get). */
export async function GET(request: Request) {
  return adminRpc(new URL(request.url).searchParams.get('tenant_id'), 'fnd_inbox_badge_get', {});
}
