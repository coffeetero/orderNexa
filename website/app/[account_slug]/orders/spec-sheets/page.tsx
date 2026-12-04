import { notFound } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getCurrentTenantId } from '@/lib/supabase/tenant';
import { SpecSheetsList } from '@/components/features/customer/SpecSheetsList';

export const metadata = {
  title: 'Spec Sheets',
};

export default async function AccountSpecSheetsPage(props: { params: Promise<{ account_slug: string }> }) {
  const params = await props.params;
  const tenantId = await getCurrentTenantId();
  const { data } = await (await createClient()).rpc('fnd_customer_by_slug_get', { p_slug: params.account_slug });
  const customer = data as { customer_id: number } | null;
  if (tenantId === null || !customer) notFound();
  return (
    <div className="space-y-2">
      <h2 className="text-2xl font-bold text-foreground">Product Spec Sheets</h2>
      <p className="text-nav text-muted-foreground">Sizes, case details, shelf life, nutrition and ingredients for the products you order.</p>
      <SpecSheetsList tenantId={tenantId} customerId={customer.customer_id} />
    </div>
  );
}
