import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { createClient, getSessionUser } from '@/lib/supabase/server';
import { getUserAccess } from '@/lib/supabase/access';
import { CustomerLayoutShell } from '@/components/layout/CustomerLayoutShell';
import { parseTenantSubdomain } from '@/lib/tenant-subdomain';

const DEFAULT_TIMEOUT_MINUTES = 5;

export default async function AccountSlugLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ account_slug: string }>;
}) {
  const host = (await headers()).get('host') || '';
  if (!parseTenantSubdomain(host)) {
    notFound();
  }

  const { account_slug } = await params;
  const user = await getSessionUser();

  if (!user) {
    redirect('/login');
  }

  const supabase = await createClient();
  const access = await getUserAccess(user.id);

  if (access.userType === 'TENANCY_USER') {
    redirect('/dashboard');
  }

  if (access.userType === 'CUSTOMER_USER') {
    if (!access.accountSlug) {
      notFound();
    }
    if (access.accountSlug !== account_slug) {
      redirect(`/${access.accountSlug}`);
    }
  }

  const { data: customerData, error: customerError } = await supabase.rpc('fnd_customer_by_slug_get', { p_slug: account_slug });
  const customer = customerData as { customer_id: number; customer_name: string } | null;

  if (customerError || !customer) {
    notFound();
  }

  // Note: user.app_metadata (from auth.getUser) does not contain the hook's app_user_id claim — use fnd_users.user_id.
  let timeoutMinutes = DEFAULT_TIMEOUT_MINUTES;

  if (access.userId !== null) {
    const { data } = await supabase.rpc('fnd_session_get_timeout', {
      p_user_id: access.userId,
    });
    if (typeof data === 'number' && Number.isFinite(data)) {
      timeoutMinutes = data;
    }
  }

  const basePath = `/${account_slug}`;
  const { data: areaData } = await supabase.rpc('fnd_my_areas');
  const areas = Array.isArray(areaData) ? (areaData as string[]) : [];

  return (
    <CustomerLayoutShell
      timeoutMinutes={timeoutMinutes}
      basePath={basePath}
      userName={access.userName}
      areas={areas}
    >
      {children}
    </CustomerLayoutShell>
  );
}
