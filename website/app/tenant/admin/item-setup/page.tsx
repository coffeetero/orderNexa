import { requireArea } from '@/lib/supabase/guard';
import { getCurrentTenantId } from '@/lib/supabase/tenant';
import { ItemSetupAdmin, type ItemSetupSection } from '@/components/features/admin/ItemSetupAdmin';

const SECTIONS: ItemSetupSection[] = ['categories', 'uoms', 'boxes'];

export const metadata = {
  title: 'Item Setup — Admin',
};

export default async function AdminItemSetupPage(props: { searchParams: Promise<{ section?: string }> }) {
  const searchParams = await props.searchParams;
  await requireArea('admin.production');
  const tenantId = await getCurrentTenantId();
  if (tenantId === null) {
    return <div className="p-6 text-nav text-muted-foreground">No company found for this user.</div>;
  }
  const section = SECTIONS.find((s) => s === searchParams.section) ?? 'categories';
  return <ItemSetupAdmin tenantId={tenantId} section={section} />;
}
