import { requireArea } from '@/lib/supabase/guard';
import { getCurrentTenantId } from '@/lib/supabase/tenant';
import { RolesAdmin } from '@/components/features/admin/RolesAdmin';

export const metadata = {
  title: 'Company Roles — Admin',
};

export default async function AdminTenantRolesPage() {
  await requireArea('admin.roles');
  const tenantId = await getCurrentTenantId();
  if (tenantId === null) {
    return <div className="p-6 text-nav text-muted-foreground">No company found for this user.</div>;
  }
  return <RolesAdmin tenantId={tenantId} audience="TENANT" />;
}
