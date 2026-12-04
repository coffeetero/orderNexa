'use client';

import { useEffect, useState } from 'react';
import { GuardedLink } from '@/components/layout/GuardedLink';
import { cn } from '@/lib/utils';

interface WaitingImport {
  order_import_id: number;
  customer_name: string;
  customer_number: string | null;
  production_date: string;
  production_code: string;
  import_status: 'IMPORTED' | 'ISSUES';
  order_count: number;
  error_count: number;
  source: 'EMAIL' | 'UPLOAD';
  received_at: string;
  is_past: boolean;
}

const dayLabel = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: '2-digit', day: '2-digit' }).replace(',', '');
};
const receivedLabel = (iso: string) => {
  const t = new Date(iso);
  const time = t.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return t.toDateString() === new Date().toDateString() ? time : `${t.toLocaleDateString('en-US', { month: '2-digit', day: '2-digit' })} ${time}`;
};

/**
 * Enter Orders side panel, above the Call Up List: imports not approved yet, whatever their date (approved 2026-12-01).
 * A click opens Import Orders with that import open; approving stays there.
 */
export function ImportsWaitingPanel({
  tenantId,
  refreshKey,
  codeLabel,
}: {
  tenantId: number;
  /** Changes when an order is saved or opened, so the list stays current. */
  refreshKey: unknown;
  codeLabel: (code: string) => string;
}) {
  const [rows, setRows] = useState<WaitingImport[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const ac = new AbortController();
    fetch(`/api/orders/import?tenant_id=${tenantId}&waiting=1`, { signal: ac.signal })
      .then(async (res) => {
        const json = (await res.json()) as { data?: WaitingImport[]; error?: string };
        if (!res.ok || json.error) throw new Error(json.error ?? 'failed');
        setRows(json.data ?? []);
        setFailed(false);
      })
      .catch((e: Error) => { if (e.name !== 'AbortError') setFailed(true); });
    return () => ac.abort();
  }, [tenantId, refreshKey]);

  return (
    <section className="shrink-0 border-t-2 border-border pb-[22px] pt-[5px]" aria-label="Imports Waiting Approval">
      <div className="px-2">
        <h2 className="flex items-baseline justify-between text-[10pt] font-bold uppercase tracking-wider text-muted-foreground">
          <span>Imports Waiting Approval</span>
          {rows && rows.length > 0 && <span className="tabular-nums normal-case tracking-normal">{rows.length}</span>}
        </h2>
      </div>
      {rows === null && !failed && <p className="px-2 pt-1 text-[10pt] text-muted-foreground">Loading…</p>}
      {rows !== null && rows.length === 0 && <p className="px-2 pt-1 text-[10pt] text-muted-foreground">None waiting</p>}
      {rows !== null && rows.length > 0 && (
        <>
          <ul className="mt-1.5 max-h-[232px] space-y-0.5 overflow-y-auto px-1">
            {rows.map((r) => (
              <li key={r.order_import_id}>
                <GuardedLink
                  href={`/orders/import?import=${r.order_import_id}`}
                  className="group block rounded px-1.5 py-1 hover:bg-muted/40"
                  title={`${r.customer_number ? `${r.customer_number} · ` : ''}${r.customer_name}`}
                >
                  <div className="flex items-center gap-1.5">
                    <span className="min-w-0 flex-1 truncate text-[10pt] font-medium text-foreground group-hover:underline">{r.customer_name}</span>
                    <span className={cn('shrink-0 rounded-full px-1.5 text-[8pt] font-semibold leading-4',
                      r.error_count > 0
                        ? 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-100'
                        : 'bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-100')}>
                      {r.error_count > 0 ? `${r.error_count} error${r.error_count === 1 ? '' : 's'}` : 'Ready'}
                    </span>
                  </div>
                  <div className="truncate text-[8pt] tabular-nums text-muted-foreground">
                    <span className={cn(r.is_past && 'font-semibold text-destructive')}>{dayLabel(r.production_date)} {codeLabel(r.production_code)}</span>
                    {' · '}{r.order_count} order{r.order_count === 1 ? '' : 's'}
                    {' · '}{r.source === 'EMAIL' ? 'emailed' : 'uploaded'} {receivedLabel(r.received_at)}
                  </div>
                </GuardedLink>
              </li>
            ))}
          </ul>
          <GuardedLink href="/orders/import" className="block px-2.5 pt-1 text-[10pt] font-semibold text-primary hover:underline">
            Open Import Orders
          </GuardedLink>
        </>
      )}
      {failed && <p className="px-2 pt-1 text-[10pt] text-muted-foreground">Couldn&apos;t refresh the waiting imports.</p>}
    </section>
  );
}
