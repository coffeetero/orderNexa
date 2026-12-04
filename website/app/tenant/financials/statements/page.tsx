import { requireArea } from '@/lib/supabase/guard';
import { getCurrentTenantId } from '@/lib/supabase/tenant';
import { FinancialReport } from '@/components/features/financials/FinancialReport';

export const metadata = {
  title: 'Customer Statements — Financials',
};

export default async function FinancialStatementsPage() {
  await requireArea('financials.statements');
  const tenantId = await getCurrentTenantId();
  if (tenantId === null) {
    return <div className="p-6 text-nav text-muted-foreground">No company found for this user.</div>;
  }
  return <FinancialReport tenantId={tenantId} kind="statements" />;
}
