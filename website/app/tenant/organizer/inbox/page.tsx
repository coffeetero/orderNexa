import { requireArea } from '@/lib/supabase/guard';
import { getCurrentTenantId } from '@/lib/supabase/tenant';
import { InboxBoard } from '@/components/features/organizer/InboxBoard';

export const metadata = {
  title: 'Inbox — Organizer',
};

export default async function InboxPage() {
  await requireArea('organizer.inbox');
  const tenantId = await getCurrentTenantId();
  if (tenantId === null) {
    return <div className="p-6 text-nav text-muted-foreground">No company found for this user.</div>;
  }
  return <InboxBoard tenantId={tenantId} />;
}
