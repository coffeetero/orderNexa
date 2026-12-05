'use client';

import { useCallback, useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { GuardedLink as Link } from '@/components/layout/GuardedLink';
import { useNavGuard } from '@/components/layout/nav-context';
import { adminCall, PageHead, useBanner } from '@/components/features/admin/adminShared';
import { LookupListEditor, useLookupLists } from '@/components/features/admin/LookupListEditor';
import { cn } from '@/lib/utils';

type Kind = 'USED' | 'FIXED' | 'NOT_USED';
interface ListRow { code: string; name: string; kind: Kind; multi: boolean; active_codes: number }

/**
 * Admin › Company Settings › Lookup Codes (mockup lookup-codes.html): the code categories on the left, the codes of the one
 * picked on the right (LookupListEditor, also used by the lookup drawer). Edits are kept per category until Save (which saves
 * every changed category) or Cancel. Fixed categories are view only. ?list=CODE opens that category.
 */
export function LookupCodesAdmin({ tenantId, initialList }: { tenantId: number; initialList?: string }) {
  const { notify, banner } = useBanner();
  const [lists, setLists] = useState<ListRow[]>([]);
  const [cur, setCur] = useState(initialList || 'ITEMDOUGH');

  const loadLists = useCallback(async () => {
    try { setLists(await adminCall<ListRow[]>(`/api/admin/lookup-codes?tenant_id=${tenantId}`)); }
    catch (e) { notify((e as Error).message, 'error'); }
  }, [tenantId, notify]);
  useEffect(() => { void loadLists(); }, [loadLists]);

  const store = useLookupLists(tenantId, notify, { onInvalid: setCur, onSaved: () => void loadLists() });
  const { details, loadList } = store;
  useEffect(() => { if (!details[cur]) void loadList(cur); }, [cur, details, loadList]);
  useNavGuard(store.isDirty, store.save);

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-2 sm:p-3">
      <PageHead title="Lookup Codes">The lists people pick from on items, customers and orders: names, order, default and Active.</PageHead>
      {banner}
      <div className="grid items-start gap-3 md:grid-cols-[240px_minmax(0,1fr)]">
        <Card className="py-1.5">
          <p className="px-3 pb-1 pt-1.5 text-note font-bold uppercase tracking-wider text-primary">Categories</p>
          <nav aria-label="Code categories">
            {lists.map((l) => (
              <button key={l.code} type="button" aria-current={l.code === cur}
                onClick={() => setCur(l.code)}
                className={cn('flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-nav hover:bg-muted',
                  l.code === cur && 'bg-accent font-semibold text-accent-foreground shadow-[inset_3px_0_0_hsl(var(--primary))]')}>
                <span>
                  {l.name}
                  {l.kind === 'FIXED' && <span className="ml-1.5 text-note font-bold uppercase text-warning">fixed</span>}
                  {l.kind === 'NOT_USED' && <span className="ml-1.5 text-note font-bold uppercase text-muted-foreground">not used</span>}
                </span>
                <span className="tabular-nums text-muted-foreground">{l.active_codes}</span>
              </button>
            ))}
            <Link href="/admin/production?section=codes" className="flex w-full items-center justify-between px-3 py-1.5 text-nav text-muted-foreground hover:bg-muted">
              <span>Production Codes</span><ExternalLink className="h-3.5 w-3.5" />
            </Link>
            <Link href="/admin/item-setup" className="flex w-full items-center justify-between px-3 py-1.5 text-nav text-muted-foreground hover:bg-muted">
              <span>Item Categories, Units of Measure</span><ExternalLink className="h-3.5 w-3.5" />
            </Link>
          </nav>
        </Card>

        <Card className="min-w-0 gap-0 py-0">
          <LookupListEditor key={cur} store={store} code={cur} />
        </Card>
      </div>
    </div>
  );
}
