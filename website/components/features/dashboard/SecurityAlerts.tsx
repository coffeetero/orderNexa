'use client';

import { useCallback, useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { SecurityTodo, TODOS_CHANGED, type SecuritySignal } from './SecurityTodo';

export const SIGNAL_LABEL: Record<SecuritySignal['kind'], string> = {
  INACTIVE_USER: 'Inactive staff', NEW_LOCATION: 'New sign-in place', EMAIL_REUSE: 'Email already in use',
};
export const signalKey = (s: SecuritySignal) => `${s.kind}-${s.user_id}-${s.city ?? ''}-${s.event_id ?? ''}`;

/** The caller's security alerts; refreshes on page change, focus, every 2 minutes and when one is acted on. */
export function useSecuritySignals(tenantId: number | null | undefined): SecuritySignal[] {
  const [signals, setSignals] = useState<SecuritySignal[]>([]);
  const pathname = usePathname();
  const load = useCallback(() => {
    if (!tenantId) return;
    fetch(`/api/todos?tenant_id=${tenantId}`).then((r) => r.json())
      .then((j: { data?: SecuritySignal[] }) => { if (Array.isArray(j.data)) setSignals(j.data); }).catch(() => { /* keep the last list */ });
  }, [tenantId]);
  useEffect(() => { load(); }, [load, pathname]);
  useEffect(() => {
    const t = setInterval(load, 120_000);
    window.addEventListener('focus', load);
    window.addEventListener(TODOS_CHANGED, load);
    return () => { clearInterval(t); window.removeEventListener('focus', load); window.removeEventListener(TODOS_CHANGED, load); };
  }, [load]);
  return signals;
}

/** The alerts of one kind with their buttons; opened from the sidebar Warnings and the top bar envelope. Closes when none are left. */
export function SecurityAlertsDialog({ tenantId, kind, signals, onClose }: { tenantId: number; kind: SecuritySignal['kind'] | null; signals: SecuritySignal[]; onClose: () => void }) {
  const rows = signals.filter((s) => s.kind === kind);
  useEffect(() => { if (kind && rows.length === 0) onClose(); }, [kind, rows.length, onClose]);
  return (
    <Dialog open={rows.length > 0} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[85dvh] max-w-2xl gap-3 overflow-y-auto p-4">
        <DialogHeader>
          <DialogTitle className="text-title">{kind ? SIGNAL_LABEL[kind] : ''}</DialogTitle>
          <DialogDescription className="sr-only">Security alerts that need your answer</DialogDescription>
        </DialogHeader>
        <ul className="divide-y divide-border rounded-md border border-border">
          {rows.map((s) => <SecurityTodo key={signalKey(s)} tenantId={tenantId} signal={s} />)}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
