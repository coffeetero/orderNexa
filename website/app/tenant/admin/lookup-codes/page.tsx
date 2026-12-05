import { requireArea } from '@/lib/supabase/guard';
import { getCurrentTenantId } from '@/lib/supabase/tenant';
import { LookupCodesAdmin } from '@/components/features/admin/LookupCodesAdmin';

export const metadata = {
  title: 'Lookup Codes — Admin',
};

// ?list=CODE opens that list (e.g. the Prep Group link on Item Management)
export default async function AdminLookupCodesPage({ searchParams }: { searchParams: Promise<{ list?: string }> }) {
  const { list } = await searchParams;
  await requireArea('admin.production');
  const tenantId = await getCurrentTenantId();
  if (tenantId === null) {
    return <div className="p-6 text-nav text-muted-foreground">No company found for this user.</div>;
  }
  return <LookupCodesAdmin tenantId={tenantId} initialList={list?.toUpperCase()} />;
}
