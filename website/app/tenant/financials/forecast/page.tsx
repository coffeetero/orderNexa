import { requireArea } from '@/lib/supabase/guard';
import { getCurrentTenantId } from '@/lib/supabase/tenant';
import { FinancialReport } from '@/components/features/financials/FinancialReport';

export const metadata = {
  title: 'Revenue Forecasting — Financials',
};

export default async function FinancialForecastPage() {
  await requireArea('financials.forecast');
  const tenantId = await getCurrentTenantId();
  if (tenantId === null) {
    return <div className="p-6 text-nav text-muted-foreground">No company found for this user.</div>;
  }
  return <FinancialReport tenantId={tenantId} kind="forecast" />;
}
