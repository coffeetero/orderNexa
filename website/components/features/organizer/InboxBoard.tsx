'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { toast } from 'sonner';
import { Archive, ArchiveRestore, Inbox, Mail, Phone, Reply, Tag, UserRound, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import { useDeepLinkId } from '@/lib/use-deep-link';
import { useNav } from '@/components/layout/nav-context';
import { INBOX_VIEWS, replyMailto, type InboxMessage, type InboxPage, type InboxView } from '@/lib/organizer/inbox';
import { api } from './contacts-ui';
import { SIDEBAR_DIVIDER, SIDEBAR_HEADER, SIDEBAR_ROW } from '@/lib/sidebar-styles';

type Sel = { view: InboxView } | { view: 'TOPIC'; topicId: number };
const fmt = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const selKey = (s: Sel) => (s.view === 'TOPIC' ? `T${s.topicId}` : s.view);

function useWide(): boolean {
  const [wide, setWide] = useState(true);
  useEffect(() => {
    const m = window.matchMedia('(min-width: 1280px)');
    const on = () => setWide(m.matches);
    on();
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return wide;
}

function Pills({ m }: { m: InboxMessage }) {
  const pill = 'inline-flex items-center rounded-full border px-1.5 text-note font-medium leading-4';
  return (
    <span className="flex flex-wrap gap-1">
      {m.topic_name && <span className={cn(pill, 'text-muted-foreground')}>{m.topic_name}</span>}
      {m.message_status === 'NEW' && <span className={cn(pill, 'border-primary/40 bg-primary/10 text-primary')}>New</span>}
      {m.reply_preference === 'CALL' && <span className={cn(pill, 'border-warning/40 bg-warning/10 text-warning-foreground')}>Call back</span>}
      {m.customer_id ? <span className={cn(pill, 'border-success/40 bg-success/10 text-success')}>Known contact</span>
        : m.is_current_customer && <span className={cn(pill, 'text-muted-foreground')}>Says current customer</span>}
    </span>
  );
}

/** Organizer › Inbox: views and topics on the left, the messages, and the open message (approved mockup docs/design/mockups/inbox.html). */
export function InboxBoard({ tenantId }: { tenantId: number }) {
  const [sel, setSel] = useState<Sel>({ view: 'MINE' });
  const [page, setPage] = useState<InboxPage | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [q, setQ] = useState('');
  const [sheetOpen, setSheetOpen] = useState(false);
  const wide = useWide();
  const url = '/api/organizer/inbox';
  const loadSeq = useRef(0);
  // docked sidebar: the views and topics live there; while it is closed (hidden slot) the header dropdown switches views
  const { sidebarSlot } = useNav();
  const docked = !!sidebarSlot && !sidebarSlot.hidden;

  const load = useCallback((s: Sel, search: string) => {
    const seq = ++loadSeq.current;
    const p = new URLSearchParams({ tenant_id: String(tenantId), view: s.view });
    if (s.view === 'TOPIC') p.set('topic_id', String(s.topicId));
    if (search.trim()) p.set('q', search.trim());
    return api<InboxPage>(`${url}?${p}`)
      .then((r) => { if (seq === loadSeq.current) setPage(r); return r; })
      .catch((e: Error) => { toast.error(e.message); return null; });
  }, [tenantId]);

  useEffect(() => {
    const t = setTimeout(() => { load(sel, q); }, q ? 250 : 0);
    return () => clearTimeout(t);
  }, [sel, q, load]);

  const selected = page?.messages.find((m) => m.inbox_message_id === selectedId) ?? null;

  const change = useCallback(async (id: number, changes: Record<string, unknown>, reload = false) => {
    try {
      const m = await api<InboxMessage>(url, 'POST', { tenant_id: tenantId, inbox_message_id: id, changes });
      setPage((p) => p && { ...p, messages: p.messages.map((x) => (x.inbox_message_id === id ? m : x)) });
      if (reload) await load(sel, q);
      window.dispatchEvent(new Event('bps:inbox-changed'));
      return m;
    } catch (e) { toast.error((e as Error).message); return null; }
  }, [tenantId, load, sel, q]);

  const open = useCallback((m: InboxMessage) => {
    setSelectedId(m.inbox_message_id);
    setSheetOpen(true);
    // shared read state: opening a new message marks it read for everyone
    if (m.message_status === 'NEW' && page?.can_edit) change(m.inbox_message_id, { message_status: 'READ' }, true);
  }, [change, page?.can_edit]);

  // the envelope opens a message: /organizer/inbox?message=id (in For me; else All)
  useDeepLinkId('message', page !== null, async (id) => {
    let m = page?.messages.find((x) => x.inbox_message_id === id);
    if (!m) {
      setSel({ view: 'ALL' });
      setQ('');
      m = (await load({ view: 'ALL' }, ''))?.messages.find((x) => x.inbox_message_id === id);
    }
    if (m) open(m); else toast.error('That message is not in your inbox.');
  });

  const choose = (s: Sel) => { setSel(s); setSelectedId(null); };
  const views = INBOX_VIEWS;
  const title = sel.view === 'TOPIC' ? page?.topics.find((t) => t.inbox_topic_id === sel.topicId)?.topic_name ?? 'Topic'
    : views.find((v) => v.view === sel.view)?.label;
  const canEdit = page?.can_edit ?? false;

  const navBtn = (key: string, label: string, count: number, onClick: () => void, Icon?: typeof Inbox) => (
    <button key={key} type="button" onClick={onClick} aria-current={selKey(sel) === key ? 'page' : undefined}
      className={cn('flex w-full items-center gap-2 rounded-md px-2 text-left hover:bg-muted/60', SIDEBAR_ROW, ' focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        selKey(sel) === key && 'bg-accent font-medium text-accent-foreground')}>
      {Icon && <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count > 0 && <span className="rounded-full bg-primary px-1.5 text-note leading-4 font-semibold tabular-nums text-primary-foreground">{count}<span className="sr-only"> new</span></span>}
    </button>
  );
  const viewIcon: Record<InboxView, typeof Inbox> = { MINE: Users, ME: UserRound, ALL: Inbox, UNASSIGNED: Inbox, CALL: Phone, ARCHIVED: Archive };

  const detail = selected ? (
    <div className="flex h-full flex-col">
      <div className="space-y-2 border-b p-3">
        <h2 className="text-title font-semibold leading-tight">{selected.sender_name}{selected.company_name ? ` · ${selected.company_name}` : ''}</h2>
        <Pills m={selected} />
        <div className="flex flex-wrap gap-2 pt-1">
          <Button asChild size="sm" className="h-8"><a href={replyMailto(selected)}><Reply className="mr-1 h-4 w-4" />Reply by email</a></Button>
          {selected.phone && <Button asChild size="sm" variant="outline" className="h-8"><a href={`tel:${selected.phone.replace(/[^\d+]/g, '')}`}><Phone className="mr-1 h-4 w-4" />Call</a></Button>}
          {canEdit && (selected.message_status === 'ARCHIVED'
            ? <Button size="sm" variant="outline" className="h-8" onClick={() => change(selected.inbox_message_id, { message_status: 'READ' }, true)}><ArchiveRestore className="mr-1 h-4 w-4" />Restore</Button>
            : <Button size="sm" variant="outline" className="h-8" onClick={() => change(selected.inbox_message_id, { message_status: 'ARCHIVED' }, true)}><Archive className="mr-1 h-4 w-4" />Archive</Button>)}
          {canEdit && selected.message_status === 'READ' && (
            <Button size="sm" variant="outline" className="h-8" onClick={() => change(selected.inbox_message_id, { message_status: 'NEW' }, true)}><Mail className="mr-1 h-4 w-4" />Mark unread</Button>
          )}
        </div>
      </div>
      <div className="flex-1 space-y-3 overflow-y-auto p-3 text-nav">
        <p className="whitespace-pre-wrap rounded-md border bg-muted/30 p-2.5">{selected.message_text}</p>
        <dl className="grid grid-cols-[9.5rem_minmax(0,1fr)] gap-x-3 gap-y-1">
          <dt className="text-muted-foreground">Received</dt><dd>{fmt(selected.received_at)} · {selected.source === 'WEBSITE' ? 'website Contact us' : 'customer portal'}</dd>
          <dt className="text-muted-foreground">Email</dt><dd className="break-all">{selected.email}</dd>
          <dt className="text-muted-foreground">Phone</dt><dd>{selected.phone ?? <span className="text-muted-foreground">none</span>}</dd>
          <dt className="text-muted-foreground">Answer by</dt><dd>{selected.reply_preference === 'CALL' ? `Call back${selected.best_time_to_call ? `, best ${selected.best_time_to_call}` : ''}` : 'Email'}</dd>
          <dt className="text-muted-foreground">Current customer</dt><dd>{selected.is_current_customer ? 'Yes' : 'No'}</dd>
          <dt className="text-muted-foreground">Registered contact</dt>
          <dd>{selected.customer_id ? <Link className="text-primary underline-offset-2 hover:underline" href={`/customers?customer=${selected.customer_id}`}>{selected.customer_label}</Link>
            : <span className="text-muted-foreground">Not matched</span>}</dd>
          {selected.order_reference && (<>
            <dt className="text-muted-foreground">Existing Order No.</dt>
            <dd>{selected.order_id ? <Link className="text-primary underline-offset-2 hover:underline" href={`/orders/${selected.order_id}/edit`}>{selected.order_reference}</Link>
              : <>{selected.order_reference} <span className="text-muted-foreground">(no such order)</span></>}</dd>
          </>)}
          <dt className="text-muted-foreground">Emailed to</dt>
          <dd>{selected.emailed_to || <span className="text-muted-foreground">nobody</span>}{selected.email_error && <span className="block text-destructive">{selected.email_error}</span>}</dd>
        </dl>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="inbox-assign" className="mb-1 block text-data leading-4 font-medium text-muted-foreground">Assigned to</label>
            <select id="inbox-assign" disabled={!canEdit} className="h-9 w-full rounded-md border border-input bg-background px-2 text-data"
              value={selected.assigned_user_id ?? ''} onChange={(e) => change(selected.inbox_message_id, { assigned_user_id: e.target.value ? Number(e.target.value) : null }, true)}>
              <option value="">Nobody (topic roles)</option>
              {page?.staff.map((s) => <option key={s.user_id} value={s.user_id}>{s.user_name}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="inbox-topic" className="mb-1 block text-data leading-4 font-medium text-muted-foreground">Topic</label>
            <select id="inbox-topic" disabled={!canEdit} className="h-9 w-full rounded-md border border-input bg-background px-2 text-data"
              value={selected.inbox_topic_id ?? ''} onChange={(e) => change(selected.inbox_message_id, { inbox_topic_id: Number(e.target.value) }, true)}>
              {page?.topics.map((t) => <option key={t.inbox_topic_id} value={t.inbox_topic_id}>{t.topic_name}</option>)}
            </select>
          </div>
        </div>
        <p className="text-data leading-4 text-muted-foreground">
          Seen by: {[selected.seen_by, selected.assigned_name].filter(Boolean).join(', ') || 'nobody else'} and company administrators.
        </p>
      </div>
    </div>
  ) : null;

  const rail = (
    <nav aria-label="Inbox views and topics" className={sidebarSlot ? cn('flex-1 px-0', SIDEBAR_DIVIDER) : 'hidden w-56 shrink-0 flex-col overflow-y-auto rounded-lg border bg-card p-2 md:flex'}>
      <h1 className={cn('px-2 pb-2 pt-1 text-title font-semibold', sidebarSlot && 'sr-only')}>Inbox</h1>
      {views.map((v) => navBtn(v.view, v.label, v.view === 'ARCHIVED' ? 0 : page?.counts[v.view] ?? 0, () => choose({ view: v.view }), viewIcon[v.view]))}
      <div className={cn('mt-[22px] px-2 pb-1', SIDEBAR_DIVIDER, SIDEBAR_HEADER)}>Topics</div>
      {page?.topics.map((t) => navBtn(`T${t.inbox_topic_id}`, t.topic_name, t.new_count, () => choose({ view: 'TOPIC', topicId: t.inbox_topic_id }), Tag))}
    </nav>
  );

  return (
    <div className="flex h-[calc(100dvh-7.5rem)] min-h-[32rem] gap-3 p-2 sm:p-3">
      {sidebarSlot ? createPortal(rail, sidebarSlot) : rail}

      <section aria-label={title ?? 'Messages'} className="flex min-w-0 flex-1 flex-col rounded-lg border bg-card">
        <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-1.5">
          <div className={cn('min-w-0', docked ? 'hidden' : !sidebarSlot && 'md:hidden')}>
            <label htmlFor="inbox-pick" className="sr-only">View or topic</label>
            <select id="inbox-pick" className="h-9 max-w-[12rem] rounded-md border border-input bg-background px-2 text-data font-semibold" value={selKey(sel)}
              onChange={(e) => { const v = e.target.value; choose(v.startsWith('T') ? { view: 'TOPIC', topicId: Number(v.slice(1)) } : { view: v as InboxView }); }}>
              {views.map((v) => <option key={v.view} value={v.view}>{v.label}</option>)}
              {page?.topics.map((t) => <option key={t.inbox_topic_id} value={`T${t.inbox_topic_id}`}>{t.topic_name}</option>)}
            </select>
          </div>
          <h2 className={cn('hidden truncate text-nav font-semibold', docked ? 'block' : !sidebarSlot && 'md:block')}>{title}</h2>
          <span className="flex-1" />
          <Input aria-label="Search messages" placeholder="Search name, company, email, order no." value={q} onChange={(e) => setQ(e.target.value)} className="h-8 w-full sm:w-72" />
        </div>
        <div role="listbox" aria-label="Messages" className="flex-1 overflow-y-auto">
          {page === null ? <p className="p-3 text-nav text-muted-foreground">Loading…</p>
            : page.messages.length === 0 ? <p className="p-3 text-nav text-muted-foreground">{q ? 'No messages match.' : sel.view === 'TOPIC' ? 'No messages on this topic.' : views.find((v) => v.view === sel.view)?.empty}</p>
              : page.messages.map((m) => (
                <div key={m.inbox_message_id} role="option" aria-selected={m.inbox_message_id === selectedId} tabIndex={0}
                  onClick={() => open(m)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(m); } }}
                  className={cn('flex cursor-pointer gap-2 border-b px-3 py-2 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                    m.inbox_message_id === selectedId && 'bg-accent/60')}>
                  <span className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', m.message_status === 'NEW' ? 'bg-primary' : 'bg-transparent')} aria-hidden />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2">
                      <span className={cn('min-w-0 flex-1 truncate text-nav', m.message_status === 'NEW' && 'font-semibold')}>{m.sender_name}{m.company_name ? ` · ${m.company_name}` : ''}</span>
                      <span className="shrink-0 text-data leading-4 tabular-nums text-muted-foreground">{fmt(m.received_at)}</span>
                    </div>
                    <p className="truncate text-nav text-muted-foreground">{m.message_text.split('\n')[0]}</p>
                    <div className="mt-1"><Pills m={m} /></div>
                  </div>
                </div>
              ))}
        </div>
      </section>

      {wide && (
        <aside aria-label="Message" aria-live="polite" className="hidden w-[26rem] shrink-0 rounded-lg border bg-card xl:block">
          {detail ?? <p className="p-4 text-nav text-muted-foreground">Pick a message.</p>}
        </aside>
      )}
      {!wide && (
        <Sheet open={sheetOpen && selected !== null} onOpenChange={setSheetOpen}>
          <SheetContent className="w-full p-0 sm:max-w-md">
            <SheetTitle className="sr-only">Message</SheetTitle>
            <div className="h-full pt-8">{detail}</div>
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}
