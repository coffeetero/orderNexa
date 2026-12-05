'use client';

import { useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { SIDEBAR_BAND, SIDEBAR_ROW, SIDEBAR_SECTION_GAP } from '@/lib/sidebar-styles';

export interface AccountWithOrders {
  customer_id: number;
  customer_number: string | null;
  customer_name: string;
  order_count: number;
  amount: number;
  orders: AccountOrder[];
}

export interface AccountOrder {
  order_id: number;
  order_number: string;
  /** Department / event, after the site's name when the order is not the account's own. */
  label: string;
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
 * Clicking an account opens it. With onOrderOpen (Enter Orders, owner request 2026-12-05) each account expands to its
 * orders for the day (its chevron); double-clicking an order (or Enter) opens that order.
 */
export function AccountsWithOrdersPanel({
  tenantId,
  date,
  selectedId,
  refreshKey,
  onOpen,
  selectedOrderId,
  onOrderOpen,
  small,
}: {
  tenantId: number;
  /** YYYY-MM-DD; today when left out. */
  date?: string;
  selectedId?: number | null;
  /** Changes when an order is saved, so totals stay current. */
  refreshKey?: unknown;
  onOpen: (account: AccountWithOrders) => void;
  selectedOrderId?: number | null;
  /** When given, each account's chevron shows its orders; double-clicking one opens it. */
  onOrderOpen?: (order: AccountOrder) => void;
  /** Enter Orders: rows in 8pt and tighter padding (owner requests 2026-12-05). */
  small?: boolean;
}) {
  const row = small ? 'h-[18px] text-note' : SIDEBAR_ROW;
  /** Enter Orders (small): 2px side padding, no list inset (owner 2026-12-05). */
  const pad = small ? 'px-0.5' : 'px-1.5';
  const padRight = small ? 'pr-0.5' : 'pr-1.5';
  /** One account open at a time: opening another closes the previous one (owner 2026-12-05). */
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const toggle = (id: number) => setExpandedId((prev) => (prev === id ? null : id));
  /**
   * Enter Orders: the account picked with a single click (highlight only, nothing else). Cleared when
   * another order or customer opens, so the highlight follows the order form again (owner 2026-12-05).
   */
  const [picked, setPicked] = useState<{ id: number; customer?: number | null; order?: number | null } | null>(null);
  const pickedId = picked && picked.customer === selectedId && picked.order === selectedOrderId ? picked.id : null;
  const pick = (id: number) => {
    setPicked({ id, customer: selectedId, order: selectedOrderId });
  };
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
      <ul className={cn('mt-1 min-h-0 flex-1 overflow-y-auto scrollbar-thin', !small && 'px-1')}>
        {data === null && !failed && <li className={cn(SIDEBAR_ROW, pad, 'text-muted-foreground')}>Loading…</li>}
        {failed && <li className={cn(SIDEBAR_ROW, pad, 'text-muted-foreground')}>Couldn&apos;t load the accounts.</li>}
        {data && accounts.length === 0 && <li className={cn(SIDEBAR_ROW, pad, 'text-muted-foreground')}>No orders for this day yet.</li>}
        {accounts.map((a) => {
          const open = Boolean(onOrderOpen) && expandedId === a.customer_id;
          // The open order's row takes the fill when it is visible; the account keeps it otherwise (owner 2026-12-05).
          const childShown = open && a.orders.some((o) => o.order_id === selectedOrderId);
          // A picked account takes the only fill; otherwise the account of the order form, unless its open order shows.
          const filled = pickedId !== null ? pickedId === a.customer_id : selectedId === a.customer_id && !childShown;
          return (
          <li key={a.customer_id}>
            <div className="flex items-center">
            {onOrderOpen && (
              <button
                type="button"
                onClick={() => toggle(a.customer_id)}
                aria-expanded={open}
                aria-label={`${open ? 'Hide' : 'Show'} the orders of ${a.customer_name}`}
                className={cn(SIDEBAR_ROW, 'flex w-4 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring')}
              >
                <ChevronRight className={cn('h-3 w-3 transition-transform', open && 'rotate-90')} aria-hidden />
              </button>
            )}
            <button
              type="button"
              // Enter Orders: the chevron shows / hides the orders; a click on the account only highlights it (owner 2026-12-05).
              onClick={onOrderOpen ? () => pick(a.customer_id) : () => onOpen(a)}
              title={`${a.customer_name}: ${a.order_count} order${a.order_count === 1 ? '' : 's'}`}
              className={cn(row, onOrderOpen ? cn('pl-0.5', padRight) : pad, 'flex w-full min-w-0 items-center gap-2 rounded text-left hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                selectedId === a.customer_id && 'font-medium', filled && 'bg-primary/10')}
            >
              <span className="min-w-0 flex-1 truncate">{a.customer_number ? `${a.customer_number} · ` : ''}{a.customer_name}</span>
              <span className="shrink-0 tabular-nums">{money(a.amount)}</span>
            </button>
            </div>
            {open && (
              <ul aria-label={`Orders of ${a.customer_name}`}>
                {a.orders.map((o) => (
                  <li key={o.order_id}>
                    <button
                      type="button"
                      // Double-click (or Enter) opens the order (owner 2026-12-05).
                      onDoubleClick={() => { setPicked(null); onOrderOpen?.(o); }}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); setPicked(null); onOrderOpen?.(o); } }}
                      title={`Double-click to open order ${o.order_number}`}
                      className={cn(row, padRight, 'flex w-full select-none items-center gap-2 rounded pl-6 text-left hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        selectedOrderId === o.order_id && 'font-medium', selectedOrderId === o.order_id && pickedId === null && 'bg-primary/10')}
                    >
                      <span className="min-w-0 flex-1 truncate">{o.order_number}{o.label ? ` · ${o.label}` : ''}</span>
                      <span className="shrink-0 tabular-nums">{money(o.amount)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </li>
          );
        })}
      </ul>
    </section>
  );
}
