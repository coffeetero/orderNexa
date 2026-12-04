import { createClient } from '@/lib/supabase/server';
import { requireArea } from '@/lib/supabase/guard';
import { PostOrdersToAR } from '@/components/features/production/PostOrdersToAR';

export const metadata = {
  title: 'Post Orders to AR — Production',
};

export default async function PostOrdersToARPage() {
  await requireArea('production.post-to-ar');
  const { data } = await (await createClient()).rpc('fnd_tenants_get');
  const tenants = Array.isArray(data) ? data : [];
  const tenantId: number | null = tenants.length > 0 ? tenants[0].tenant_id : null;
  if (tenantId === null) {
    return <div className="p-6 text-nav text-muted-foreground">No company found for this user.</div>;
  }
  return <PostOrdersToAR tenantId={tenantId} />;
}
