'use client';

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { SIDEBAR_BAND, SIDEBAR_ROW, SIDEBAR_SECTION_GAP } from '@/lib/sidebar-styles';

export interface AccountWithOrders {
  customer_id: number;
  customer_number: string | null;
  customer_name: string;
  order_count: number;
  amount: number;
}

const money = (n: number) => Number(n ?? 0).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
/** 2026-12-04 → Fri 12/04 */
const dayLabel = (iso: string) => {
  const d = new Date(`${iso}T12:00:00`);
  return `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${iso.slice(5, 7)}/${iso.slice(8, 10)}`;
};

/**
 * Sidebar section "Orders For <date>" (Customer Management, Enter Orders; owner request 2026-12-04): the accounts with
 * orders for production on the date (Enter Orders: its Production Date; else today), all times, with their total.
 * Clicking an account opens it.
 */
export function AccountsWithOrdersPanel({
  tenantId,
  date,
  selectedId,
  refreshKey,
  onOpen,
}: {
  tenantId: number;
  /** YYYY-MM-DD; today when left out. */
  date?: string;
  selectedId?: number | null;
  /** Changes when an order is saved, so totals stay current. */
  refreshKey?: unknown;
  onOpen: (account: AccountWithOrders) => void;
}) {
  const [data, setData] = useState<{ date: string; accounts: AccountWithOrders[] } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    fetch(`/api/accounts-with-orders?tenant_id=${tenantId}${date ? `&date=${date}` : ''}`)
      .then(async (res) => {
        const json = (await res.json()) as { data?: { date: string; accounts: AccountWithOrders[] }; error?: string };
        if (!res.ok || !json.data) throw new Error(json.error ?? 'failed');
        if (live) { setData(json.data); setFailed(false); }
      })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [tenantId, date, refreshKey]);

  const accounts = data?.accounts ?? [];
  const total = accounts.reduce((s, a) => s + Number(a.amount ?? 0), 0);

  return (
    <section aria-label="Orders for the day" className={cn('flex max-h-[40vh] min-h-0 shrink-0 flex-col', SIDEBAR_SECTION_GAP)}>
      <h2 className={SIDEBAR_BAND}>
        <span>Orders For {data ? dayLabel(data.date) : ''}</span>
        {accounts.length > 0 && <span className="tabular-nums normal-case tracking-normal">{money(total)}</span>}
      </h2>
      <ul className="mt-1 min-h-0 flex-1 overflow-y-auto px-1">
        {data === null && !failed && <li className={cn(SIDEBAR_ROW, 'px-1.5 text-muted-foreground')}>Loading…</li>}
        {failed && <li className={cn(SIDEBAR_ROW, 'px-1.5 text-muted-foreground')}>Couldn&apos;t load the accounts.</li>}
        {data && accounts.length === 0 && <li className={cn(SIDEBAR_ROW, 'px-1.5 text-muted-foreground')}>No orders for this day yet.</li>}
        {accounts.map((a) => (
          <li key={a.customer_id}>
            <button
              type="button"
              onClick={() => onOpen(a)}
              title={`${a.customer_name}: ${a.order_count} order${a.order_count === 1 ? '' : 's'}`}
              className={cn(SIDEBAR_ROW, 'flex w-full items-center gap-2 rounded px-1.5 text-left hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                selectedId === a.customer_id && 'bg-primary/10 font-medium')}
            >
              <span className="min-w-0 flex-1 truncate">{a.customer_number ? `${a.customer_number} · ` : ''}{a.customer_name}</span>
              <span className="shrink-0 tabular-nums">{money(a.amount)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
