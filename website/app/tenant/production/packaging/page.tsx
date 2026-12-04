import { getCurrentTenantId } from '@/lib/supabase/tenant';
import { ReportRunner } from '@/components/features/production/ReportRunner';

export const metadata = {
  title: "Production Reports — Production",
};

// Production Reports hub (owner decision 2026-11-29): the reports come from the report catalog (fnd_reports), grouped in
// the sidebar, only those the user's roles allow. ?report=<code> opens one report first (quick buttons).
export default async function ProductionReportsPage(props: { searchParams: Promise<{ report?: string }> }) {
  const { report } = await props.searchParams;
  const tenantId = await getCurrentTenantId();
  if (tenantId === null) {
    return <div className="p-6 text-nav text-muted-foreground">No company found for this user.</div>;
  }
  return (
    <ReportRunner
      tenantId={tenantId}
      report="bakers"
      title={"Production Reports"}
      description={"Baker's, packing and label reports for the production dates."}
      fullWidth
      hub="PRODUCTION"
      initialReport={typeof report === 'string' ? report : undefined}
    />
  );
}
