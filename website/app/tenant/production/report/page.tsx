import { getCurrentTenantId } from '@/lib/supabase/tenant';
import { ReportRunner } from '@/components/features/production/ReportRunner';

export const metadata = {
  title: "Baker's Report — Production",
};

export default async function ReportReportPage() {
  const tenantId = await getCurrentTenantId();
  if (tenantId === null) {
    return <div className="p-6 text-sm text-muted-foreground">No company found for this user.</div>;
  }
  return (
    <ReportRunner
      tenantId={tenantId}
      report="bakers"
      title={"Baker's Report"}
      description={"Item totals to bake for the production dates."}
      variants={[
        { value: 1, label: "Baker's Production List #1", description: "All production times together (or one), grouped by dough, then shape and weight, in two columns. Printing records the print time, so a later change to an order is flagged." },
        { value: 2, label: "Baker's Production List #2", description: "By dough, then production time (AM, PM…), then shape and weight, with each item's machine setting. Printing records the print time, so a later change to an order is flagged." },
      ]}
    />
  );
}
