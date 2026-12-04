import { requireArea } from '@/lib/supabase/guard';
import { getCurrentTenantId } from '@/lib/supabase/tenant';
import { InboxTopicsAdmin } from '@/components/features/admin/InboxTopicsAdmin';

export const metadata = {
  title: 'Inbox Topics — Admin',
};

export default async function AdminInboxTopicsPage() {
  await requireArea('admin.channels');
  const tenantId = await getCurrentTenantId();
  if (tenantId === null) {
    return <div className="p-6 text-nav text-muted-foreground">No company found for this user.</div>;
  }
  return <InboxTopicsAdmin tenantId={tenantId} />;
}
