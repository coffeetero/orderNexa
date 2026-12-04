'use client';

import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, AlertTriangle, CheckCircle2, ChevronDown, Info } from 'lucide-react';
import { GuardedLink as Link } from '@/components/layout/GuardedLink';
import { useNav } from '@/components/layout/nav-context';
import { cn } from '@/lib/utils';
import { SIDEBAR_DIVIDER, SIDEBAR_HEADER, SIDEBAR_ROW } from '@/lib/sidebar-styles';
import { SecurityAlertsDialog, SIGNAL_LABEL, useSecuritySignals } from './SecurityAlerts';
import type { SecuritySignal } from './SecurityTodo';

type FindingType = 'Error' | 'Warning' | 'Information';
interface Finding { log_id: number; check_code: string; check_name: string; type: FindingType; findings: string; link_path: string | null }
interface Status { state: 'none' | 'never' | 'ok' | 'info' | 'warning' | 'error'; last_run_at: string | null }

const TYPES: { type: FindingType; label: string; Icon: typeof Info; cls: string }[] = [
  { type: 'Error', label: 'Errors', Icon: AlertCircle, cls: 'text-destructive' },
  { type: 'Warning', label: 'Warnings', Icon: AlertTriangle, cls: 'text-warning' },
  { type: 'Information', label: 'Information', Icon: Info, cls: 'text-info' },
];
const ADMIN_HREF = '/admin/health';
const FINDINGS_HREF = '/production/health-checks';

/**
 * Sidebar list of the open health check findings by type, then by check with its count.
 * On the Dashboard a check opens Operations › Health Checks filtered to it (Open opens that page; Run lives in Admin › Health).
 * On the Health Checks page itself (onSelect given) a check selects it there instead; refreshKey reloads it after a run or an inactivation.
 * The caller's security alerts are listed under Warnings too, also for user administrators without health check access;
 * a row opens them in a dialog.
 */
export function HealthChecksSidebar({ selected = null, onSelect, refreshKey = 0 }: { selected?: string | null; onSelect?: (code: string | null) => void; refreshKey?: number } = {}) {
  const { tenantId, sidebarSlot } = useNav();
  const [status, setStatus] = useState<Status | null>(null);
  const [findings, setFindings] = useState<Finding[] | null>(null);
  const [folded, setFolded] = useState<Partial<Record<FindingType, boolean>>>({});

  const signals = useSecuritySignals(tenantId);
  const [alertKind, setAlertKind] = useState<SecuritySignal['kind'] | null>(null);
  const closeAlerts = useCallback(() => setAlertKind(null), []);

  useEffect(() => {
    if (tenantId === null) return;
    const ac = new AbortController();
    Promise.all([
      fetch('/api/health/status', { signal: ac.signal }).then((r) => r.json()),
      fetch(`/api/admin/health?tenant_id=${tenantId}&view=findings`, { signal: ac.signal }).then((r) => r.json()),
    ])
      .then(([s, f]: [{ data?: Status }, { data?: Finding[] }]) => {
        const list = Array.isArray(f.data) ? f.data : [];
        setStatus(s.data ?? null);
        setFindings(list);
        setFolded({ Information: list.some((x) => x.type === 'Error') });
      })
      .catch(() => { /* the sidebar stays empty */ });
    return () => ac.abort();
  }, [tenantId, refreshKey]);

  if (!sidebarSlot || tenantId === null || !status || findings === null) return null;
  const health = status.state !== 'none';
  if (!health && signals.length === 0) return null;
  const alertKinds = [...new Set(signals.map((s) => s.kind))];
  const rowCls = cn('flex w-full items-center gap-2 pl-1 pr-1 text-left leading-none text-foreground hover:bg-muted hover:text-primary', SIDEBAR_ROW);
  // without findings to list, only Warnings shows, and only when there is an alert
  const types = health && status.state !== 'never' && findings.length > 0 ? TYPES : TYPES.filter((t) => t.type === 'Warning' && signals.length > 0);

  const lastRun = status.last_run_at
    ? `Last run ${new Date(status.last_run_at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · ${findings.length} open`
    : 'Not run yet';

  return createPortal(
    <section aria-label={health ? 'Health Checks' : 'Warnings'} className={SIDEBAR_DIVIDER}>
      {health && (
        <>
          <div className="flex items-center justify-between px-2">
            <h2 className={SIDEBAR_HEADER}>Health Checks</h2>
            {!onSelect && <Link href={FINDINGS_HREF} className="rounded px-1 text-data leading-4 font-semibold text-primary hover:underline">Open</Link>}
          </div>
          <p className="px-2 pb-2 text-note text-muted-foreground">{lastRun}</p>

          {status.state === 'never' ? (
            <p className="px-2 text-data leading-4 text-muted-foreground">The checks have not run yet. Run them in <Link href={ADMIN_HREF} className="font-semibold text-primary hover:underline">Admin › Health</Link>.</p>
          ) : findings.length === 0 && (
            <p className="flex items-start gap-2 px-2 text-data leading-4 text-muted-foreground"><CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden />No open findings. All checks passed.</p>
          )}
        </>
      )}

      {types.map(({ type, label, Icon, cls }) => {
        const rows = findings.filter((f) => f.type === type);
        const checks = [...new Set(rows.map((f) => f.check_code))];
        const alerts = type === 'Warning' ? alertKinds : [];
        const open = !folded[type];
        return (
          <div key={type} className={cn(health && 'mt-[22px]', health && SIDEBAR_DIVIDER)}>
            <button type="button" aria-expanded={open} onClick={() => setFolded((p) => ({ ...p, [type]: open }))}
              className={cn('flex h-[18px] w-full items-center gap-2 rounded-md px-2 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', SIDEBAR_HEADER)}>
              <span>{label}</span>
              <Icon className={cn('h-4 w-4 shrink-0', cls)} aria-hidden />
              <span className="flex-1" />
              <ChevronDown className={cn('h-3 w-3 shrink-0 text-muted-foreground transition-transform', !open && '-rotate-90')} aria-hidden />
            </button>
            {open && (
              <div className="pt-1">
                {rows.length === 0 && alerts.length === 0 && <p className="pb-1 pl-4 pr-2 text-data leading-4 text-muted-foreground">None open</p>}
                <div className="ml-3 mr-2">
                  {alerts.map((kind) => (
                    <button key={kind} type="button" onClick={() => setAlertKind(kind)}
                      className={cn(rowCls, 'rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring')}>
                      <span className="min-w-0 flex-1">{SIGNAL_LABEL[kind]}</span>
                      <span className="tabular-nums text-muted-foreground">{signals.filter((s) => s.kind === kind).length}</span>
                    </button>
                  ))}
                  {checks.map((code) => {
                    const items = rows.filter((f) => f.check_code === code);
                    const body = (
                      <>
                        <span className="min-w-0 flex-1 truncate py-0.5" title={items[0].check_name}>{items[0].check_name}</span>
                        <span className="tabular-nums text-muted-foreground">{items.length}</span>
                      </>
                    );
                    return onSelect ? (
                      <button key={code} type="button" aria-pressed={selected === code} onClick={() => onSelect(code)}
                        className={cn(rowCls, 'rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', selected === code && 'bg-accent font-semibold text-accent-foreground hover:bg-accent')}>
                        {body}
                      </button>
                    ) : (
                      <Link key={code} href={`${FINDINGS_HREF}?check=${encodeURIComponent(code)}`} className={rowCls}>{body}</Link>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        );
      })}
      <SecurityAlertsDialog tenantId={tenantId} kind={alertKind} signals={signals} onClose={closeAlerts} />
    </section>,
    sidebarSlot,
  );
}
