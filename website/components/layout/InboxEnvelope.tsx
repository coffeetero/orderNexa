'use client';

import { useCallback, useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Mail } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { badgeText, inboxLink, timeAgo, type InboxBadge } from '@/lib/organizer/inbox';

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

/** Top bar envelope: new messages for me and my roles, the latest 5 and Open Inbox. Hidden for people without the inbox. */
export function InboxEnvelope({ tenantId }: { tenantId: number | null | undefined }) {
  const badge = useInboxBadge(tenantId);
  const router = useRouter();
  if (!badge?.enabled) return null;
  const n = badge.new_count;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="relative h-9 w-9 text-muted-foreground" aria-label={`Messages: ${n} new`}>
          <Mail className="h-4 w-4" />
          {n > 0 && (
            <span className="absolute right-0.5 top-0.5 min-w-4 rounded-full bg-destructive px-1 text-[10px] font-semibold leading-4 text-destructive-foreground" aria-hidden>
              {badgeText(n)}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 p-0">
        <DropdownMenuLabel className="flex items-baseline justify-between px-3 py-2">
          <span>Messages · {n} new</span><span className="text-xs font-normal text-muted-foreground">for you and your roles</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator className="m-0" />
        {badge.latest.length === 0 ? <p className="px-3 py-3 text-sm text-muted-foreground">No new messages.</p>
          : badge.latest.map((m) => (
            <DropdownMenuItem key={m.inbox_message_id} className="block cursor-pointer rounded-none border-b px-3 py-2" onSelect={() => router.push(inboxLink(m.inbox_message_id))}>
              <span className="flex items-baseline gap-2">
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{m.sender_name}{m.company_name ? ` · ${m.company_name}` : ''}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(m.received_at)}</span>
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                {m.topic_name}{m.reply_preference === 'CALL' ? ' · Call back' : ''} · {m.first_line}
              </span>
            </DropdownMenuItem>
          ))}
        <DropdownMenuItem className="justify-center rounded-none py-2 text-sm font-medium text-primary" onSelect={() => router.push('/organizer/inbox')}>
          Open Inbox
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
