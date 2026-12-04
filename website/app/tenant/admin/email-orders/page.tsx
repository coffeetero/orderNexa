import { requireArea } from '@/lib/supabase/guard';
import { getCurrentTenantId } from '@/lib/supabase/tenant';
import { EmailOrdersAdmin } from '@/components/features/admin/EmailOrdersAdmin';

export const metadata = {
  title: 'Email Orders — Admin',
};

export default async function AdminEmailOrdersPage() {
  await requireArea('admin.channels');
  const tenantId = await getCurrentTenantId();
  if (tenantId === null) {
    return <div className="p-6 text-nav text-muted-foreground">No company found for this user.</div>;
  }
  return <EmailOrdersAdmin tenantId={tenantId} />;
}
