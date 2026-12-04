'use client';

import { useCallback, useEffect, useState, type DragEvent, type KeyboardEvent } from 'react';
import { GripVertical, Plus, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { HoverTip } from '@/components/bps/HoverTip';
import { useNavGuard } from '@/components/layout/nav-context';
import { adminCall, adminPost, useBanner } from '@/components/features/admin/adminShared';
import { cn } from '@/lib/utils';

interface Topic {
  inbox_topic_id: number | null; topic_name: string; for_website: boolean; for_portal: boolean; asks_order_number: boolean;
  requires_company: boolean; send_to: string | null; role_ids: number[]; message_count: number; is_active: boolean;
  key?: string;
}
interface ApiData { topics: Topic[]; roles: { role_id: number; role_name: string }[]; can_edit: boolean }

const keyed = (d: ApiData) => d.topics.map((t) => ({ ...t, key: String(t.inbox_topic_id) }));
const sig = (list: Topic[]) => JSON.stringify(list.map(({ key: _k, message_count: _m, ...t }) => t));

/** Admin › Company Settings › Inbox Topics: the Contact us topics in order, who sees each in Organizer › Inbox and who is emailed (approved mockup docs/design/mockups/inbox.html). */
export function InboxTopicsAdmin({ tenantId }: { tenantId: number }) {
  const { notify, banner } = useBanner();
  const [loaded, setLoaded] = useState<ApiData | null>(null);
  const [rows, setRows] = useState<Topic[]>([]);
  const [saving, setSaving] = useState(false);
  const [drag, setDrag] = useState<{ from: number; over: number | null; after: boolean } | null>(null);
  const [newCount, setNewCount] = useState(0);

  const apply = useCallback((d: ApiData) => { setLoaded(d); setRows(keyed(d)); }, []);
  useEffect(() => {
    adminCall<ApiData>(`/api/admin/inbox-topics?tenant_id=${tenantId}`).then(apply).catch((e: Error) => notify(e.message, 'error'));
  }, [tenantId, apply, notify]);

  const ro = !loaded?.can_edit;
  const isDirty = loaded !== null && sig(rows) !== sig(loaded.topics);
  const roleName = (id: number) => loaded?.roles.find((r) => r.role_id === id)?.role_name ?? `Role ${id}`;
  const patch = (i: number, c: Partial<Topic>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...c } : r)));
  const moveTo = (from: number, to: number) => {
    if (from === to) return;
    const n = [...rows]; const [r] = n.splice(from, 1); n.splice(to, 0, r); setRows(n);
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`[data-grip="${r.key}"]`)?.focus());
  };
  const add = () => {
    setNewCount((n) => n + 1);
    setRows([...rows, { key: `new-${newCount}`, inbox_topic_id: null, topic_name: '', for_website: true, for_portal: true, asks_order_number: true,
      requires_company: true, send_to: '', role_ids: [], message_count: 0, is_active: true }]);
  };

  const save = async (): Promise<boolean> => {
    if (rows.some((r) => !r.topic_name.trim())) { notify('Each topic needs a name.', 'error'); return false; }
    setSaving(true);
    try {
      apply(await adminPost<ApiData>('/api/admin/inbox-topics', { tenant_id: tenantId, topics: rows.map(({ key: _k, message_count: _m, ...t }) => t) }));
      notify('Inbox topics saved.', 'success');
      return true;
    } catch (e) { notify((e as Error).message, 'error'); return false; } finally { setSaving(false); }
  };
  const cancel = () => { if (loaded) setRows(keyed(loaded)); notify('Changes undone.', 'success'); };
  useNavGuard(isDirty, save);

  const dragProps = (i: number) => ({
    onDragOver: (e: DragEvent<HTMLTableRowElement>) => {
      if (!drag) return;
      e.preventDefault();
      const b = e.currentTarget.getBoundingClientRect();
      const after = e.clientY > b.top + b.height / 2;
      if (drag.over !== i || drag.after !== after) setDrag({ ...drag, over: i, after });
    },
    onDrop: (e: DragEvent<HTMLTableRowElement>) => {
      e.preventDefault();
      if (!drag || drag.over === null) return;
      let to = drag.after ? drag.over + 1 : drag.over;
      if (drag.from < to) to -= 1;
      moveTo(drag.from, to);
      setDrag(null);
    },
  });
  const gripKeys = (i: number) => (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!e.altKey) return;
    if (e.key === 'ArrowUp' && i > 0) { e.preventDefault(); moveTo(i, i - 1); }
    if (e.key === 'ArrowDown' && i < rows.length - 1) { e.preventDefault(); moveTo(i, i + 1); }
  };
  const savedById = new Map(loaded?.topics.map((t, i) => [t.inbox_topic_id, { t, i }]) ?? []);
  const changed = (r: Topic, i: number) => {
    const b = savedById.get(r.inbox_topic_id);
    return !b || b.i !== i || sig([b.t]) !== sig([r]);
  };

  const th = 'px-2 py-1.5 align-bottom';
  const box = (i: number, r: Topic, k: 'for_website' | 'for_portal' | 'asks_order_number' | 'requires_company' | 'is_active', label: string) => (
    <td className="px-2 py-0.5 text-center"><Checkbox aria-label={`${label}: ${r.topic_name || 'new topic'}`} checked={r[k]} disabled={ro} onCheckedChange={(v) => patch(i, { [k]: v === true })} /></td>
  );

  return (
    <div className="mx-auto max-w-7xl space-y-4 p-2 sm:p-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Inbox Topics</h1>
          <p className="mt-1 max-w-3xl text-nav text-muted-foreground">What visitors pick under Topic on the Contact us form, who sees each topic in Organizer › Inbox and who is emailed.</p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {isDirty && <span className="text-nav text-muted-foreground">Unsaved changes</span>}
          <Button size="sm" variant="outline" disabled={!isDirty || saving} onClick={cancel}>Cancel</Button>
          <Button size="sm" disabled={!isDirty || saving} onClick={() => void save()}>{saving ? 'Saving…' : 'Save'}</Button>
        </div>
      </div>
      {banner}

      <Card className="min-w-0 gap-0 py-0">
        {loaded && ro && <p className="border-b bg-muted px-3 py-2 text-nav text-muted-foreground">You can view these. Changing them needs Phone &amp; Messaging write access.</p>}
        <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
          <span className="text-data leading-4 text-muted-foreground">Drag the grip to set the order: the first topic is the form&apos;s default. A message is seen by its topic&apos;s roles, the person it is assigned to and company administrators; no roles = administrators only.</span>
          <span className="flex-1" />
          <Button size="sm" variant="outline" disabled={ro} onClick={add}>+ Topic</Button>
        </div>
        <div className="max-h-[65vh] overflow-auto">
          <table className="w-full min-w-[1080px] text-data">
            <thead className="sticky top-0 z-10 bg-muted text-note uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className={cn(th, 'w-10')}><span className="sr-only">Order</span></th>
                <th className={cn(th, 'min-w-[12rem] text-left')}>Topic</th>
                <th className={cn(th, 'w-20')}>Website</th><th className={cn(th, 'w-20')}>Portal</th>
                <th className={cn(th, 'w-20')}>Asks<br />order no.</th><th className={cn(th, 'w-20')}>Company<br />required</th>
                <th className={cn(th, 'min-w-[14rem] text-left')}>Roles who see it</th>
                <th className={cn(th, 'min-w-[14rem] text-left')}>Also email</th>
                <th className={cn(th, 'w-20')}>Messages</th><th className={cn(th, 'w-16')}>Active</th>
                <th className={cn(th, 'w-12')}><span className="sr-only">Delete</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const mark = drag && drag.over === i && drag.from !== i ? (drag.after ? 'after' : 'before') : null;
                const free = loaded?.roles.filter((x) => !r.role_ids.includes(x.role_id)) ?? [];
                return (
                  <tr key={r.key} {...dragProps(i)} draggable={!ro && drag?.from === i} onDragEnd={() => setDrag(null)}
                    className={cn('border-t', r.inbox_topic_id === null ? 'bg-info/10' : changed(r, i) && 'bg-warning/10', !r.is_active && 'text-muted-foreground',
                      drag?.from === i && 'opacity-40', mark === 'before' && '[&>td]:shadow-[inset_0_2px_0_hsl(var(--primary))]', mark === 'after' && '[&>td]:shadow-[inset_0_-2px_0_hsl(var(--primary))]')}>
                    <td className="px-1 py-0.5">
                      <HoverTip label="Drag to reorder (Alt+↑ / Alt+↓)">
                        <button type="button" data-grip={r.key} disabled={ro} aria-label="Drag to reorder, or Alt+Up / Alt+Down"
                          className="flex h-7 w-7 cursor-grab items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-40"
                          onMouseDown={() => setDrag({ from: i, over: null, after: false })}
                          onMouseUp={() => { if (drag && drag.over === null) setDrag(null); }}
                          onKeyDown={gripKeys(i)}
                          onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', r.key ?? ''); }}>
                          <GripVertical className="h-4 w-4" />
                        </button>
                      </HoverTip>
                    </td>
                    <td className="px-2 py-0.5">
                      <Input aria-label="Topic name" className="h-7" value={r.topic_name} maxLength={60} disabled={ro} autoFocus={r.inbox_topic_id === null}
                        onChange={(e) => patch(i, { topic_name: e.target.value })} />
                    </td>
                    {box(i, r, 'for_website', 'Website')}
                    {box(i, r, 'for_portal', 'Portal')}
                    {box(i, r, 'asks_order_number', 'Asks order no.')}
                    {box(i, r, 'requires_company', 'Company required')}
                    <td className="px-2 py-0.5">
                      <div className="flex flex-wrap items-center gap-1">
                        {r.role_ids.length === 0 && <span className="text-data leading-4 text-muted-foreground">Administrators only</span>}
                        {r.role_ids.map((id) => (
                          <span key={id} className="inline-flex items-center gap-0.5 rounded-full border bg-muted/50 py-0.5 pl-2 pr-0.5 text-note leading-4">
                            {roleName(id)}
                            {!ro && (
                              <button type="button" aria-label={`Remove ${roleName(id)}`} className="rounded-full p-0.5 hover:bg-muted hover:text-destructive"
                                onClick={() => patch(i, { role_ids: r.role_ids.filter((x) => x !== id) })}><X className="h-3 w-3" /></button>
                            )}
                          </span>
                        ))}
                        {!ro && free.length > 0 && (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="sm" className="h-6 px-1.5 text-data leading-4 text-primary" aria-label={`Add a role to ${r.topic_name || 'new topic'}`}><Plus className="mr-0.5 h-3 w-3" />Role</Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="start">
                              {free.map((x) => <DropdownMenuItem key={x.role_id} onSelect={() => patch(i, { role_ids: [...r.role_ids, x.role_id] })}>{x.role_name}</DropdownMenuItem>)}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
                      </div>
                    </td>
                    <td className="px-2 py-0.5">
                      <Input aria-label="Also email" className="h-7" value={r.send_to ?? ''} placeholder="Replies go to address" disabled={ro}
                        onChange={(e) => patch(i, { send_to: e.target.value })} />
                    </td>
                    <td className="px-2 py-0.5 text-right tabular-nums">{r.message_count}</td>
                    {box(i, r, 'is_active', 'Active')}
                    <td className="px-1 py-0.5 text-center">
                      <HoverTip label={r.message_count > 0 ? `In use on ${r.message_count} message${r.message_count === 1 ? '' : 's'}: clear Active instead` : 'Delete this topic'}>
                        <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-destructive" disabled={ro || r.message_count > 0}
                          aria-label={r.message_count > 0 ? 'Delete (in use)' : 'Delete'} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </HoverTip>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
