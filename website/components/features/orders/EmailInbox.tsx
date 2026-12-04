'use client';

import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Archive, ArchiveRestore, CheckCircle2, Download, MailPlus, Trash2 } from 'lucide-react';
import type { CustomerOption } from '@/components/features/account/order-entry/OrderHeaderRow';
import { EntityComboBox } from '@/components/bps/EntityComboBox';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';
import { OrderFileGrid, readOrderFileAny } from '@/components/features/orders/OrderFileGrid';
import type { OrderFile } from '@/lib/orders/import-csv';

/** Import Orders › Email Orders (email orders, backlog 20). The email list sits in the sidebar's Email Orders group (listTarget);
 *  the opened email shows on the page while `active`. The imports themselves open in Import Orders' import panel. */
type Status = 'READY' | 'ISSUES' | 'APPROVED' | 'REFUSED' | 'SENDER' | 'NO_FILE' | 'REPLACED';
interface EmailImport { order_import_id: number; production_date: string; production_code: string; import_status: string; error_count: number }
export interface EmailRow {
  inbound_email_id: number; sent_at: string | null; received_at: string; from_address: string; from_name: string | null; subject: string | null;
  customer_id: number | null; customer_name: string | null; customer_number: string | null; issue: string | null; after_cutoff: boolean;
  files: string[]; imports: EmailImport[]; status: Status; suggested_customer_id: number | null; suggested_customer: string | null; archived: boolean;
}
interface EmailDetail {
  inbound_email_id: number; sent_at: string | null; received_at: string; from_address: string; to_address: string | null; subject: string | null;
  text_body: string | null; customer_id: number | null; email_status: string; issue: string | null; after_cutoff: boolean; archived: boolean;
  checks: { ok: boolean; text: string }[]; issues: { severity: 'ERROR' | 'WARNING'; text: string }[];
  attachments: { attachment_id: number; file_name: string; size_bytes: number | null; is_order_file: boolean; read_error: string | null }[];
  imports: { order_import_id: number; production_date: string; production_code: string; delivery_date: string; order_count: number; row_count: number;
    quantity: number; total_amount: number; import_status: 'IMPORTED' | 'ISSUES' | 'APPROVED'; error_count: number; warning_count: number }[];
}

const money = (v: unknown) => Number(v ?? 0).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const qty = (v: unknown) => Number(v ?? 0).toLocaleString('en-US', { maximumFractionDigits: 3 });
const mdy = (iso: string | null) => (iso ? `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}` : '');
const when = (ts: string) => new Date(ts).toLocaleString('en-US', { month: '2-digit', day: '2-digit', hour: 'numeric', minute: '2-digit' });
// "12/03 12:37AM" for the Get New Emails button
const sinceLabel = (ts: string) => {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}/${p(d.getDate())} ${d.getHours() % 12 || 12}:${p(d.getMinutes())}${d.getHours() < 12 ? 'AM' : 'PM'}`;
};
const kb = (n: number | null) => (n == null ? '' : n < 1024 ? `${n} B` : `${Math.round(n / 1024)} KB`);

const STATUS: Record<Status, { label: string; cls: string }> = {
  READY: { label: 'Ready to approve', cls: 'bg-info-soft text-info' },
  ISSUES: { label: 'Has issues', cls: 'bg-warning-soft text-warning' },
  APPROVED: { label: 'Approved', cls: 'bg-success-soft text-success' },
  REFUSED: { label: 'Rejected', cls: 'bg-destructive/10 text-destructive' },
  SENDER: { label: 'Rejected: sender not registered', cls: 'bg-destructive/10 text-destructive' },
  NO_FILE: { label: 'No order file', cls: 'bg-muted text-muted-foreground' },
  REPLACED: { label: 'Replaced', cls: 'bg-muted text-muted-foreground' },
};
// Short labels for the sidebar rows
const SHORT: Record<Status, string> = { READY: 'Ready', ISSUES: 'Issues', APPROVED: 'Approved', REFUSED: 'Rejected', SENDER: 'Sender?', NO_FILE: 'No file', REPLACED: 'Replaced' };
const Pill = ({ s }: { s: Status }) => <span className={`whitespace-nowrap rounded px-2 py-0.5 text-data leading-4 font-medium ${STATUS[s].cls}`}>{STATUS[s].label}</span>;

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const j = (await res.json()) as { data?: T; error?: string };
  if (!res.ok || j.error) throw new Error(j.error ?? 'Request failed');
  return j.data as T;
}

/** Emails of the last 30 days that need someone: imports to approve or fix, senders to register. For the tab label. */
export async function emailCounts(tenantId: number): Promise<number> {
  const a = await call<EmailRow[]>(`/api/orders/email?tenant_id=${tenantId}&days=30`);
  return a.filter((e) => e.status === 'READY' || e.status === 'ISSUES' || e.status === 'SENDER').length;
}

const custLabel = (c: CustomerOption) => (c.customer_number ? `${c.customer_number} - ${c.customer_name}` : c.customer_name);

export function EmailInbox({ tenantId, customers, openImport, onCount, listTarget, active, onOpened }: {
  tenantId: number; customers: CustomerOption[] | null;
  openImport: (id: number, view: 'file' | 'orders') => void;
  onCount: (n: number) => void;
  listTarget: HTMLElement | null; active: boolean; onOpened: () => void;
}) {
  const days = 60; // every email still kept (the retention clean-up removes older ones; no period picker, owner 2026-12-03)
  const [rows, setRows] = useState<EmailRow[] | null>(null);
  const [selected, setSelected] = useState<EmailDetail | null>(null);
  const [showText, setShowText] = useState(false);
  const [pick, setPick] = useState<Record<number, CustomerOption | null>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [canPull, setCanPull] = useState(false);
  const [pulledAt, setPulledAt] = useState<string | null>(null); // last successful Get Emails (cloud time)
  // The opened email's attachment shown in a grid: which one, and its rows as read (or why it could not be read)
  const [viewId, setViewId] = useState<number | null>(null);
  const [content, setContent] = useState<{ id: number; file?: OrderFile; error?: string } | null>(null);

  const load = useCallback(() => {
    call<EmailRow[]>(`/api/orders/email?tenant_id=${tenantId}&days=${days}${showArchived ? '&archived=1' : ''}`)
      .then(setRows).catch((e: Error) => { setRows([]); setMessage({ text: e.message, error: true }); });
    emailCounts(tenantId).then(onCount).catch(() => undefined);
  }, [tenantId, days, showArchived, onCount]);
  useEffect(() => { load(); setSelected(null); setMessage(null); }, [load]);
  // Local instances only: Get Emails pulls what the cloud received (/api/email/pull); hidden where it is not set up.
  useEffect(() => {
    call<{ enabled: boolean; pulled_through: string | null }>(`/api/email/pull?tenant_id=${tenantId}`)
      .then((d) => { setCanPull(d.enabled); setPulledAt(d.pulled_through); }).catch(() => undefined);
  }, [tenantId]);

  const pull = async () => {
    setBusy(true); setMessage(null);
    try {
      const d = await call<{ pulled_through: string | null; received: number; skipped: number; results: { from: string; status: string }[] }>('/api/email/pull', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenant_id: tenantId, days: 7 }) });
      setPulledAt(d.pulled_through);
      const failed = d.results.filter((r) => r.status.startsWith('ERROR'));
      setMessage({ text: d.received === 0 && failed.length === 0 ? 'No new emails.'
        : `${d.received} new email${d.received === 1 ? '' : 's'} received.${failed.length ? ` ${failed.length} could not be read: ${failed.map((f) => f.from).join(', ')}.` : ''}`,
        error: failed.length > 0 });
      load();
    } catch (e) { setMessage({ text: (e as Error).message, error: true }); }
    finally { setBusy(false); }
  };

  const open = async (id: number, auto = false) => {
    onOpened();
    setBusy(true); if (!auto) setMessage(null); setShowText(false); setConfirmDelete(null);
    try { setSelected(await call<EmailDetail>(`/api/orders/email?tenant_id=${tenantId}&id=${id}`)); }
    catch (e) { setMessage({ text: (e as Error).message, error: true }); }
    finally { setBusy(false); }
  };

  // Opening an email shows its first order file's rows; another attachment can be picked
  const firstFile = selected?.attachments.find((x) => x.is_order_file)?.attachment_id ?? null;
  useEffect(() => { setViewId(firstFile); }, [selected?.inbound_email_id, firstFile]);
  useEffect(() => {
    if (viewId === null || !selected) { setContent(null); return; }
    const att = selected.attachments.find((x) => x.attachment_id === viewId);
    if (!att) return;
    let stale = false;
    setContent({ id: viewId });
    (async () => {
      const res = await fetch(`/api/orders/email/attachments/${viewId}?tenant_id=${tenantId}`);
      if (!res.ok) throw new Error('Could not download the file');
      return readOrderFileAny(new File([await res.blob()], att.file_name));
    })()
      .then((file) => { if (!stale) setContent({ id: viewId, file }); })
      .catch((e: Error) => { if (!stale) setContent({ id: viewId, error: e.message }); });
    return () => { stale = true; };
  }, [viewId, selected, tenantId]);

  // The first email opens by itself when the Email Orders tab shows and none is open (owner 2026-12-03)
  const firstId = rows?.[0]?.inbound_email_id;
  useEffect(() => {
    if (active && !selected && firstId !== undefined) void open(firstId, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the tab, the list or the selection changes
  }, [active, firstId, selected]);

  const approveAll = async () => {
    if (!selected) return;
    const ready = selected.imports.filter((i) => i.import_status === 'IMPORTED');
    setBusy(true); setMessage(null);
    try {
      for (const i of ready) {
        await call(`/api/orders/import/${i.order_import_id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenant_id: tenantId, action: 'approve' }) });
      }
      setMessage({ text: `Approved ${ready.length} import${ready.length === 1 ? '' : 's'}. The orders are now part of production.`, error: false });
      await open(selected.inbound_email_id); load();
    } catch (e) { setMessage({ text: (e as Error).message, error: true }); }
    finally { setBusy(false); }
  };

  const archive = async (id: number, archived: boolean) => {
    setBusy(true); setMessage(null); setConfirmDelete(null);
    try {
      const d = await call<EmailDetail>('/api/orders/email', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenant_id: tenantId, id, action: 'archive', archived }),
      });
      if (selected?.inbound_email_id === id) setSelected(archived && !showArchived ? null : d);
      load();
    } catch (e) { setMessage({ text: (e as Error).message, error: true }); }
    finally { setBusy(false); }
  };

  const chosenFor = (r: EmailRow) => pick[r.inbound_email_id] ?? (customers ?? []).find((x) => x.customer_id === r.suggested_customer_id) ?? null;

  const registerSender = async (row: EmailRow) => {
    const c = chosenFor(row);
    if (!c) return;
    setBusy(true); setMessage(null);
    try {
      const d = await call<EmailDetail>('/api/orders/email', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenant_id: tenantId, id: row.inbound_email_id, action: 'approve_sender', customer_id: c.customer_id }),
      });
      setMessage({ text: `${row.from_address} is now an approved contact of ${c.customer_name} and the email was processed.`, error: false });
      setSelected(d); load();
    } catch (e) { setMessage({ text: (e as Error).message, error: true }); }
    finally { setBusy(false); }
  };

  const ready = selected?.imports.filter((i) => i.import_status === 'IMPORTED').length ?? 0;
  const pending = selected?.imports.filter((i) => i.import_status !== 'APPROVED').length ?? 0;
  const th = 'px-2 py-1.5 font-medium';
  const selRow = selected ? rows?.find((r) => r.inbound_email_id === selected.inbound_email_id) ?? null : null;
  const chosen = selRow?.status === 'SENDER' ? chosenFor(selRow) : null;

  const list = (
    <>
      {canPull && (
        <div className="px-1 pb-1">
          <Button size="sm" onClick={pull} disabled={busy} className="h-7 w-full gap-1 px-2 text-data leading-4 tabular-nums"
            title="Reads the emails received since the last time they were read">
            <MailPlus className="h-3.5 w-3.5" />{busy ? 'Working…' : pulledAt ? `Get New Emails Since ${sinceLabel(pulledAt)}` : 'Get New Emails'}
          </Button>
        </div>
      )}
      <label className="mb-1 flex items-center justify-end gap-1.5 border-b-2 border-border px-1 pb-[5px] text-data leading-4 text-muted-foreground">
        Show Archived <Checkbox checked={showArchived} onCheckedChange={(v) => setShowArchived(v === true)} />
      </label>
      {message && <p role="status" className={`px-1 pb-1 text-data leading-4 ${message.error ? 'text-destructive' : 'text-foreground'}`}>{message.text}</p>}
      <ul className="max-h-[300px] space-y-px overflow-y-auto">
        {rows === null && <li className="px-2 py-1 text-data leading-4 text-muted-foreground">Loading…</li>}
        {rows?.length === 0 && <li className="px-2 py-1 text-data leading-4 text-muted-foreground">No emails.</li>}
        {(rows ?? []).map((r) => {
          const errors = r.imports.reduce((n, i) => n + i.error_count, 0);
          const on = active && selected?.inbound_email_id === r.inbound_email_id;
          return (
            <li key={r.inbound_email_id}>
              <button type="button" onClick={() => open(r.inbound_email_id)} aria-current={on ? 'true' : undefined}
                className={cn('block w-full rounded px-1.5 py-1 text-left hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', on && 'bg-accent')}>
                <span className="flex items-center gap-1.5">
                  {r.status === 'SENDER'
                    ? <span className="min-w-0 flex-1 truncate text-data font-medium italic text-warning">{r.from_address}</span>
                    : <span className="min-w-0 flex-1 truncate text-data font-medium">{r.customer_number ? `${r.customer_number} ` : ''}{r.customer_name ?? r.from_address}</span>}
                  <span className={`shrink-0 rounded-full px-1.5 text-note font-semibold leading-4 ${STATUS[r.status].cls}`}>
                    {r.status === 'ISSUES' && errors > 0 ? `${errors} error${errors === 1 ? '' : 's'}` : SHORT[r.status]}
                  </span>
                </span>
                <span className="block truncate text-note tabular-nums text-muted-foreground">
                  Rcvd {when(r.received_at)} · {r.files.length} file{r.files.length === 1 ? '' : 's'}
                  {r.imports.length > 0 ? ` · ${r.imports.length} import${r.imports.length === 1 ? '' : 's'}` : ''}
                  {r.after_cutoff && <span className="text-destructive"> · after cutoff</span>}{r.archived && ' · archived'}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );

  return (
    <>
      {listTarget ? createPortal(list, listTarget) : null}
      {active && !selected && (
        <p className="rounded-lg border bg-card p-6 text-center text-nav text-muted-foreground">Pick an email in the sidebar to see it.</p>
      )}
      {active && selected && (
        <Card><CardContent className="space-y-2 p-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <h2 className="text-title font-medium">{selected.subject || '(no subject)'}</h2>
              <p className="text-nav text-muted-foreground">
                From {selected.from_address}{selected.to_address ? ` to ${selected.to_address}` : ''}
                {selected.sent_at ? ` · sent ${when(selected.sent_at)}` : ''} · received {when(selected.received_at)} ·{' '}
                <button type="button" className="font-medium text-primary hover:underline" onClick={() => setShowText((v) => !v)}>{showText ? 'Hide' : 'Show'} the email text</button>
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {/* No Delete (owner 2026-12-03): emails are archived and the retention clean-up removes them. Archiving removes the
                  imports not approved yet, so it asks first when there are any. */}
              {confirmDelete === selected.inbound_email_id ? (
                <>
                  <span className="self-center text-nav">Archive and remove its {pending} pending import{pending === 1 ? '' : 's'} and their orders? Approved orders stay.</span>
                  <Button variant="outline" size="sm" onClick={() => setConfirmDelete(null)} disabled={busy}>Keep</Button>
                  <Button size="sm" onClick={() => archive(selected.inbound_email_id, true)} disabled={busy}>Archive</Button>
                </>
              ) : (
                <Button variant="outline" size="sm" className="gap-1.5" disabled={busy}
                  onClick={() => (selected.archived ? archive(selected.inbound_email_id, false)
                    : pending > 0 ? setConfirmDelete(selected.inbound_email_id) : archive(selected.inbound_email_id, true))}>
                  {selected.archived ? <><ArchiveRestore className="h-4 w-4" />Back to inbox</> : <><Archive className="h-4 w-4" />Archive</>}
                </Button>
              )}
              {ready > 0 && (
                <Button size="sm" className="gap-1.5" disabled={busy || selected.imports.some((i) => i.import_status === 'ISSUES')}
                  title={selected.imports.some((i) => i.import_status === 'ISSUES') ? 'Some imports have rows with errors: open them first' : undefined}
                  onClick={approveAll}><CheckCircle2 className="h-4 w-4" />Approve {ready} import{ready === 1 ? '' : 's'}</Button>
              )}
            </div>
          </div>
          {showText && <pre className="max-h-60 overflow-auto whitespace-pre-wrap rounded-md border bg-muted/40 p-3 font-sans text-nav">{selected.text_body || '(no text)'}</pre>}
          {selected.customer_id === null && (
            <div className="space-y-2 rounded-md border border-warning/40 bg-warning-soft/40 px-3 py-2 text-nav">
              <p>
                <span className="font-semibold text-destructive">Rejected: {(selected.issue ?? 'Sender not registered').toLowerCase()}.</span>{' '}
                Emails from senders who are not registered get no reply and import nothing. Pick the customer to add the sender as an approved contact and
                process the email. Those emails are deleted after 7 days.
              </p>
              {selRow?.status === 'SENDER' && (
                <div className="flex flex-wrap items-end gap-2">
                  <div className="w-80 max-w-full">
                    <EntityComboBox<CustomerOption>
                      items={customers ?? []} value={chosen?.customer_id ?? null}
                      onChange={(c) => setPick((p) => ({ ...p, [selRow.inbound_email_id]: c }))}
                      getId={(c) => c.customer_id} getLabel={custLabel} getSearchText={(c) => `${c.customer_number ?? ''} ${c.customer_name}`}
                      getParentId={(c) => c.customer_parent_id ?? null} getSortKey={(c) => c.sort_path}
                      placeholder="Pick the account or department…" loading={customers === null} disabled={customers === null || busy}
                      emptyText="No customers found." clearable triggerId={`sender-${selRow.inbound_email_id}`}
                    />
                  </div>
                  <Button size="sm" disabled={busy || !chosen} onClick={() => registerSender(selRow)}>Add sender and import</Button>
                  {selRow.suggested_customer && !pick[selRow.inbound_email_id] && <span className="pb-1.5 text-data leading-4 text-muted-foreground">Suggested: same domain as {selRow.suggested_customer}</span>}
                </div>
              )}
            </div>
          )}
          {selected.checks.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {selected.checks.map((c) => (
                <span key={c.text} className={`rounded-md px-2.5 py-1 text-data leading-4 font-medium ${c.ok ? 'bg-success-soft text-success' : 'bg-warning-soft text-warning'}`}>{c.ok ? '✓ ' : '! '}{c.text}</span>
              ))}
            </div>
          )}
          {selected.issues.length > 0 && (
            <div className="space-y-1">
              <h3 className="text-nav font-medium">Issues</h3>
              <ul className="space-y-0.5 text-data">
                {selected.issues.map((i) => (
                  <li key={i.text} className={i.severity === 'ERROR' ? 'text-destructive' : 'text-warning'}>{i.severity === 'ERROR' ? '✕ ' : '! '}{i.text}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(16rem,1fr)]">
            <div className="space-y-1.5">
              <h3 className="text-nav font-medium">Imports from this email</h3>
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full text-data">
                  <thead className="bg-muted/50 text-left text-data leading-4 text-muted-foreground"><tr>
                    <th className={th}>Production</th><th className={th}>Delivery</th><th className={`${th} text-right`}>Orders</th><th className={`${th} text-right`}>Rows</th>
                    <th className={`${th} text-right`}>Qty</th><th className={`${th} text-right`}>Total</th><th className={th}>Status</th><th className={th}>View</th>
                  </tr></thead>
                  <tbody>
                    {selected.imports.map((i) => (
                      <tr key={i.order_import_id} className="border-t">
                        <td className="whitespace-nowrap px-2 py-1">{mdy(i.production_date)} {i.production_code}</td>
                        <td className="px-2 py-1">{mdy(i.delivery_date)}</td>
                        <td className="px-2 py-1 text-right">{i.order_count}</td>
                        <td className="px-2 py-1 text-right">{i.row_count}</td>
                        <td className="px-2 py-1 text-right">{qty(i.quantity)}</td>
                        <td className="px-2 py-1 text-right">{money(i.total_amount)}</td>
                        <td className="px-2 py-1"><Pill s={i.import_status === 'IMPORTED' ? 'READY' : i.import_status} />{i.error_count > 0 && <span className="ml-1 text-data leading-4 text-destructive">{i.error_count} errors</span>}</td>
                        <td className="whitespace-nowrap px-2 py-1">
                          <button type="button" className="font-medium text-primary hover:underline" onClick={() => openImport(i.order_import_id, 'file')}>File rows</button>{' · '}
                          <button type="button" className="font-medium text-primary hover:underline" onClick={() => openImport(i.order_import_id, 'orders')}>Orders</button>
                        </td>
                      </tr>
                    ))}
                    {selected.imports.length === 0 && <tr><td colSpan={8} className="px-2 py-3 text-muted-foreground">No imports.</td></tr>}
                  </tbody>
                </table>
              </div>
              <p className="text-data leading-4 text-muted-foreground">File rows and Orders open the import, as for an uploaded file (row issues, prices, Approve for production).</p>
            </div>
            <div className="space-y-1.5">
              <h3 className="text-nav font-medium">Attachments</h3>
              {selected.attachments.map((a) => (
                <div key={a.attachment_id} className="flex items-start justify-between gap-2 rounded-md border px-2.5 py-1.5 text-nav">
                  <span className="min-w-0"><span className="break-all">{a.file_name}</span> <span className="text-muted-foreground">· {kb(a.size_bytes)}</span></span>
                  <span className="flex shrink-0 gap-3">
                    {/\.(csv|txt|xlsx|pdf)$/i.test(a.file_name) && (
                      <button type="button" className={cn('font-medium text-primary hover:underline', viewId === a.attachment_id && 'underline')}
                        onClick={() => setViewId(a.attachment_id)}>View</button>
                    )}
                    <a className="inline-flex items-center gap-1 font-medium text-primary hover:underline" href={`/api/orders/email/attachments/${a.attachment_id}?tenant_id=${tenantId}`}>
                      <Download className="h-3.5 w-3.5" />Download</a>
                  </span>
                </div>
              ))}
              {selected.attachments.length === 0 && <p className="text-nav text-muted-foreground">None.</p>}
            </div>
          </div>
          {content && (
            <div className="space-y-1.5">
              <h3 className="text-nav font-medium">
                {selected.attachments.find((x) => x.attachment_id === content.id)?.file_name}
                {content.file && <span className="ml-2 text-data leading-4 font-normal text-muted-foreground">{content.file.rows.length} row{content.file.rows.length === 1 ? '' : 's'} as in the file</span>}
              </h3>
              {content.error ? <p className="text-nav text-destructive">{content.error}</p>
                : content.file ? <OrderFileGrid file={content.file} />
                : <p className="text-nav text-muted-foreground">Reading the file…</p>}
            </div>
          )}
        </CardContent></Card>
      )}
    </>
  );
}
