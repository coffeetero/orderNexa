'use client';

import { useCallback, useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { AlertTriangle, Mail } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { badgeText, inboxLink, timeAgo, type InboxBadge } from '@/lib/organizer/inbox';
import { SecurityAlertsDialog, SIGNAL_LABEL, signalKey, useSecuritySignals } from '@/components/features/dashboard/SecurityAlerts';
import type { SecuritySignal } from '@/components/features/dashboard/SecurityTodo';

/** Loads the caller's new-message count; refreshes on page change, focus, every 2 minutes and when the Inbox changes a message. */
export function useInboxBadge(tenantId: number | null | undefined): InboxBadge | null {
  const [badge, setBadge] = useState<InboxBadge | null>(null);
  const pathname = usePathname();
  const load = useCallback(() => {
    if (!tenantId) return;
    fetch(`/api/organizer/inbox/badge?tenant_id=${tenantId}`).then((r) => r.json())
      .then((j: { data?: InboxBadge }) => { if (j.data) setBadge(j.data); }).catch(() => { /* keep the last count */ });
  }, [tenantId]);
  useEffect(() => { load(); }, [load, pathname]);
  useEffect(() => {
    const t = setInterval(load, 120_000);
    window.addEventListener('focus', load);
    window.addEventListener('bps:inbox-changed', load);
    return () => { clearInterval(t); window.removeEventListener('focus', load); window.removeEventListener('bps:inbox-changed', load); };
  }, [load]);
  return badge;
}

/**
 * Top bar envelope: my security alerts, new messages for me and my roles, the latest 5 and Open Inbox. The badge counts
 * alerts and new messages. Hidden for people with neither the inbox nor an alert.
 */
export function InboxEnvelope({ tenantId }: { tenantId: number | null | undefined }) {
  const badge = useInboxBadge(tenantId);
  const signals = useSecuritySignals(tenantId);
  const [alertKind, setAlertKind] = useState<SecuritySignal['kind'] | null>(null);
  const closeAlerts = useCallback(() => setAlertKind(null), []);
  const router = useRouter();
  const inbox = badge?.enabled ? badge : null;
  if (!tenantId || (!inbox && signals.length === 0)) return null;
  const n = (inbox?.new_count ?? 0) + signals.length;
  const label = [signals.length > 0 && `${signals.length} warning${signals.length === 1 ? '' : 's'}`, inbox && `${inbox.new_count} new`].filter(Boolean).join(', ');
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="relative h-9 w-9 text-muted-foreground" aria-label={`Messages: ${label}`}>
            <Mail className="h-4 w-4" />
            {n > 0 && (
              <span className="absolute right-0.5 top-0.5 min-w-4 rounded-full bg-destructive px-1 text-note font-semibold leading-4 text-destructive-foreground" aria-hidden>
                {badgeText(n)}
              </span>
            )}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-80 p-0">
          {signals.length > 0 && (
            <>
              <DropdownMenuLabel className="px-3 py-2">Warnings · {signals.length}</DropdownMenuLabel>
              <DropdownMenuSeparator className="m-0" />
              {signals.map((s) => (
                <DropdownMenuItem key={signalKey(s)} className="cursor-pointer gap-2 rounded-none border-b px-3 py-2" onSelect={() => setAlertKind(s.kind)}>
                  <AlertTriangle className="h-4 w-4 shrink-0 text-warning" aria-hidden />
                  <span className="min-w-0 flex-1 truncate text-nav"><span className="font-medium">{s.user_name}</span>
                    <span className="text-muted-foreground"> · {SIGNAL_LABEL[s.kind]}</span></span>
                </DropdownMenuItem>
              ))}
            </>
          )}
          {inbox && (
            <>
              <DropdownMenuLabel className="flex items-baseline justify-between px-3 py-2">
                <span>Messages · {inbox.new_count} new</span><span className="text-data leading-4 font-normal text-muted-foreground">for you and your roles</span>
              </DropdownMenuLabel>
              <DropdownMenuSeparator className="m-0" />
              {inbox.latest.length === 0 ? <p className="px-3 py-3 text-nav text-muted-foreground">No new messages.</p>
                : inbox.latest.map((m) => (
                  <DropdownMenuItem key={m.inbox_message_id} className="block cursor-pointer rounded-none border-b px-3 py-2" onSelect={() => router.push(inboxLink(m.inbox_message_id))}>
                    <span className="flex items-baseline gap-2">
                      <span className="min-w-0 flex-1 truncate text-nav font-medium">{m.sender_name}{m.company_name ? ` · ${m.company_name}` : ''}</span>
                      <span className="shrink-0 text-data leading-4 text-muted-foreground">{timeAgo(m.received_at)}</span>
                    </span>
                    <span className="block truncate text-data leading-4 text-muted-foreground">
                      {m.topic_name}{m.reply_preference === 'CALL' ? ' · Call back' : ''} · {m.first_line}
                    </span>
                  </DropdownMenuItem>
                ))}
              <DropdownMenuItem className="justify-center rounded-none py-2 text-nav font-medium text-primary" onSelect={() => router.push('/organizer/inbox')}>
                Open Inbox
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <SecurityAlertsDialog tenantId={tenantId} kind={alertKind} signals={signals} onClose={closeAlerts} />
    </>
  );
}
