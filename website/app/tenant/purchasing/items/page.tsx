import { requireArea } from '@/lib/supabase/guard';
import { getCurrentTenantId } from '@/lib/supabase/tenant';
import { createClient } from '@/lib/supabase/server';
import { VendorItemsList } from '@/components/features/purchasing/VendorItemsList';

export const metadata = {
  title: 'Vendor Items — Purchasing',
};

export default async function Page() {
  await requireArea('purchasing.vendors');
  const tenantId = await getCurrentTenantId();
  if (tenantId === null) {
    return <div className="p-6 text-nav text-muted-foreground">No company found for this user.</div>;
  }
  const supabase = await createClient();
  const [w, d] = await Promise.all([
    supabase.rpc('fnd_has_access', { p_area: 'purchasing.vendors', p_action: 'W' }),
    supabase.rpc('fnd_has_access', { p_area: 'purchasing.vendors', p_action: 'D' }),
  ]);
  return <VendorItemsList tenantId={tenantId} canEdit={w.data === true} canDelete={d.data === true} />;
}
