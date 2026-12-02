'use client';

import { useCallback, useEffect, useState } from 'react';
import { Archive, ArchiveRestore, CheckCircle2, Download, MailPlus, Trash2 } from 'lucide-react';
import type { CustomerOption } from '@/components/features/account/order-entry/OrderHeaderRow';
import { EntityComboBox } from '@/components/bps/EntityComboBox';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';

/** Import Orders › Email Orders (email orders, backlog 20). The imports themselves open in Import Orders' import panel. */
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
const Pill = ({ s }: { s: Status }) => <span className={`whitespace-nowrap rounded px-2 py-0.5 text-xs font-medium ${STATUS[s].cls}`}>{STATUS[s].label}</span>;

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

export function EmailInbox({ tenantId, customers, openImport, onCount }: {
  tenantId: number; customers: CustomerOption[] | null;
  openImport: (id: number, view: 'file' | 'orders') => void;
  onCount: (n: number) => void;
}) {
  const [days, setDays] = useState(7);
  const [rows, setRows] = useState<EmailRow[] | null>(null);
  const [selected, setSelected] = useState<EmailDetail | null>(null);
  const [showText, setShowText] = useState(false);
  const [pick, setPick] = useState<Record<number, CustomerOption | null>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [canPull, setCanPull] = useState(false);

  const load = useCallback(() => {
    call<EmailRow[]>(`/api/orders/email?tenant_id=${tenantId}&days=${days}${showArchived ? '&archived=1' : ''}`)
      .then(setRows).catch((e: Error) => { setRows([]); setMessage({ text: e.message, error: true }); });
    emailCounts(tenantId).then(onCount).catch(() => undefined);
  }, [tenantId, days, showArchived, onCount]);
  useEffect(() => { load(); setSelected(null); setMessage(null); }, [load]);
  // Local instances only: Get Emails pulls what the cloud received (/api/email/pull); hidden where it is not set up.
  useEffect(() => { call<{ enabled: boolean }>('/api/email/pull').then((d) => setCanPull(d.enabled)).catch(() => undefined); }, []);

  const pull = async () => {
    setBusy(true); setMessage(null);
    try {
      const d = await call<{ received: number; skipped: number; results: { from: string; status: string }[] }>('/api/email/pull', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ days: Math.max(days, 7) }) });
      const failed = d.results.filter((r) => r.status.startsWith('ERROR'));
      setMessage({ text: d.received === 0 && failed.length === 0 ? 'No new emails.'
        : `${d.received} new email${d.received === 1 ? '' : 's'} received.${failed.length ? ` ${failed.length} could not be read: ${failed.map((f) => f.from).join(', ')}.` : ''}`,
        error: failed.length > 0 });
      load();
    } catch (e) { setMessage({ text: (e as Error).message, error: true }); }
    finally { setBusy(false); }
  };

  const open = async (id: number) => {
    setBusy(true); setMessage(null); setShowText(false); setConfirmDelete(null);
    try { setSelected(await call<EmailDetail>(`/api/orders/email?tenant_id=${tenantId}&id=${id}`)); }
    catch (e) { setMessage({ text: (e as Error).message, error: true }); }
    finally { setBusy(false); }
  };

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

  const remove = async (id: number) => {
    setBusy(true); setMessage(null);
    try {
      const r = await call<{ deleted_orders: number; kept_imports: number }>(`/api/orders/email?tenant_id=${tenantId}&id=${id}`, { method: 'DELETE' });
      const kept = r.kept_imports ? ` Its ${r.kept_imports} approved import${r.kept_imports === 1 ? '' : 's'} and their orders stay.` : '';
      setMessage({ text: `Email deleted${r.deleted_orders ? ` with its ${r.deleted_orders} pending order${r.deleted_orders === 1 ? '' : 's'}` : ''}.${kept}`, error: false });
      if (selected?.inbound_email_id === id) setSelected(null);
      setConfirmDelete(null); load();
    } catch (e) { setMessage({ text: (e as Error).message, error: true }); }
    finally { setBusy(false); }
  };

  const archive = async (id: number, archived: boolean) => {
    setBusy(true); setMessage(null); setConfirmDelete(null);
    try {
      const d = await call<EmailDetail>('/api/orders/email', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenant_id: tenantId, id, action: 'archive', archived }),
      });
      setMessage({ text: archived ? 'Email archived. Tick Show archived to see it; it is still deleted after the retention period.' : 'Email back in the inbox.', error: false });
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
  const th = 'px-2 py-1.5 font-medium';

  return (
    <div className="space-y-4">
      <Card><CardContent className="space-y-3 pt-6">
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">Received
            <select className="h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground" value={days} onChange={(e) => setDays(Number(e.target.value))}>
              <option value={1}>Today</option><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option>
            </select>
          </label>
          <label className="flex h-9 items-center gap-2 text-sm text-muted-foreground">
            <Checkbox checked={showArchived} onCheckedChange={(v) => setShowArchived(v === true)} /> Show archived
          </label>
          {canPull && <Button variant="outline" onClick={pull} disabled={busy} className="gap-1.5"><MailPlus className="h-4 w-4" />{busy ? 'Working…' : 'Get Emails'}</Button>}
          <p className="max-w-3xl pb-1 text-xs text-muted-foreground">
            Emails from senders who are not registered get no reply and import nothing: pick the customer in the row to add the sender as an approved contact
            and process the email. Those emails are deleted after 7 days.
          </p>
        </div>
        {message && <p role="status" className={`text-sm ${message.error ? 'text-destructive' : 'text-foreground'}`}>{message.text}</p>}
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full min-w-[72rem] text-[13px]">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground"><tr>
              <th className={th}>Email header</th><th className={th}>Customer</th><th className={th}>Subject</th>
              <th className={th}>Files</th><th className={th}>Imports</th><th className={th}>Status</th><th className={th}><span className="sr-only">Actions</span></th>
            </tr></thead>
            <tbody>
              {(rows ?? []).map((r) => {
                const chosen = r.status === 'SENDER' ? chosenFor(r) : null;
                return (
                  <tr key={r.inbound_email_id} onClick={() => open(r.inbound_email_id)}
                    className={`cursor-pointer border-t align-top hover:bg-muted/40 ${selected?.inbound_email_id === r.inbound_email_id ? 'bg-accent' : ''}`}>
                    <td className="px-2 py-1.5">
                      <button type="button" className="text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        onClick={(e) => { e.stopPropagation(); open(r.inbound_email_id); }}>
                        <div className="whitespace-nowrap"><span className="text-muted-foreground">Sent:</span> {r.sent_at ? when(r.sent_at) : '—'}</div>
                        <div className="whitespace-nowrap"><span className="text-muted-foreground">Rcvd:</span> {when(r.received_at)}</div>
                        <div><span className="text-muted-foreground">From:</span> {r.from_name ? `${r.from_name} <${r.from_address}>` : r.from_address}</div>
                      </button>
                    </td>
                    {r.status === 'SENDER' ? (
                      <td className="w-80 px-2 py-1.5" onClick={(e) => e.stopPropagation()}>
                        <EntityComboBox<CustomerOption>
                          items={customers ?? []} value={chosen?.customer_id ?? null}
                          onChange={(c) => setPick((p) => ({ ...p, [r.inbound_email_id]: c }))}
                          getId={(c) => c.customer_id} getLabel={custLabel} getSearchText={(c) => `${c.customer_number ?? ''} ${c.customer_name}`}
                          getParentId={(c) => c.customer_parent_id ?? null} getSortKey={(c) => c.sort_path}
                          placeholder="Pick the account or department…" loading={customers === null} disabled={customers === null || busy}
                          emptyText="No customers found." clearable triggerId={`sender-${r.inbound_email_id}`}
                        />
                        {r.suggested_customer && !pick[r.inbound_email_id] && <div className="mt-0.5 text-xs text-muted-foreground">Suggested: same domain as {r.suggested_customer}</div>}
                        <Button size="sm" className="mt-1" disabled={busy || !chosen} onClick={() => registerSender(r)}>Add sender and import</Button>
                      </td>
                    ) : (
                      <td className="px-2 py-1.5">{r.customer_name}{r.customer_number ? ` (${r.customer_number})` : ''}</td>
                    )}
                    <td className="px-2 py-1.5">{r.subject}</td>
                    <td className="px-2 py-1.5">{r.files.join(', ') || <span className="text-muted-foreground">none</span>}</td>
                    <td className="px-2 py-1.5">{r.imports.map((i) => `${mdy(i.production_date).slice(0, 5)} ${i.production_code}`).join(', ') || <span className="text-muted-foreground">none</span>}</td>
                    <td className="px-2 py-1.5"><span className="flex flex-wrap gap-1"><Pill s={r.status} />
                      {r.after_cutoff && <span className="whitespace-nowrap rounded bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive">After cutoff</span>}
                      {r.archived && <span className="whitespace-nowrap rounded bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">Archived</span>}</span></td>
                    <td className="whitespace-nowrap px-1 py-1 text-right" onClick={(e) => e.stopPropagation()}>
                      {confirmDelete === r.inbound_email_id ? (
                        <span className="inline-flex items-center gap-1">
                          <span className="text-xs">Delete?</span>
                          <Button variant="outline" size="sm" className="h-7 px-2" onClick={() => setConfirmDelete(null)} disabled={busy}>Keep</Button>
                          <Button variant="destructive" size="sm" className="h-7 px-2" onClick={() => remove(r.inbound_email_id)} disabled={busy}>Delete</Button>
                        </span>
                      ) : (
                        <>
                          <Button size="icon" variant="ghost" className="h-7 w-7" disabled={busy} onClick={() => archive(r.inbound_email_id, !r.archived)}
                            aria-label={`${r.archived ? 'Restore' : 'Archive'} the email from ${r.from_address}`} title={r.archived ? 'Back to the inbox' : 'Archive'}>
                            {r.archived ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
                          </Button>
                          <Button size="icon" variant="ghost" className="h-7 w-7" disabled={busy} onClick={() => setConfirmDelete(r.inbound_email_id)}
                            aria-label={`Delete the email from ${r.from_address}`} title="Delete the email, its files and its imports not yet approved">
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
              {rows?.length === 0 && <tr><td colSpan={7} className="px-2 py-3 text-muted-foreground">No emails in this period.</td></tr>}
            </tbody>
          </table>
        </div>
      </CardContent></Card>

      {selected && (
        <Card><CardContent className="space-y-3 pt-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <h2 className="text-lg font-medium">{selected.subject || '(no subject)'}</h2>
              <p className="text-sm text-muted-foreground">
                From {selected.from_address}{selected.to_address ? ` to ${selected.to_address}` : ''}
                {selected.sent_at ? ` · sent ${when(selected.sent_at)}` : ''} · received {when(selected.received_at)} ·{' '}
                <button type="button" className="font-medium text-primary hover:underline" onClick={() => setShowText((v) => !v)}>{showText ? 'Hide' : 'Show'} the email text</button>
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {confirmDelete === selected.inbound_email_id ? (
                <>
                  <span className="self-center text-sm">Delete this email, its files and its imports not yet approved? Approved orders stay.</span>
                  <Button variant="outline" size="sm" onClick={() => setConfirmDelete(null)} disabled={busy}>Keep</Button>
                  <Button variant="destructive" size="sm" onClick={() => remove(selected.inbound_email_id)} disabled={busy}>Delete</Button>
                </>
              ) : (
                <>
                  <Button variant="outline" size="sm" className="gap-1.5" disabled={busy} onClick={() => archive(selected.inbound_email_id, !selected.archived)}>
                    {selected.archived ? <><ArchiveRestore className="h-4 w-4" />Back to inbox</> : <><Archive className="h-4 w-4" />Archive</>}
                  </Button>
                  <Button variant="outline" size="sm" className="gap-1.5" disabled={busy}
                    onClick={() => setConfirmDelete(selected.inbound_email_id)}><Trash2 className="h-4 w-4" />Delete email</Button>
                </>
              )}
              {ready > 0 && (
                <Button size="sm" className="gap-1.5" disabled={busy || selected.imports.some((i) => i.import_status === 'ISSUES')}
                  title={selected.imports.some((i) => i.import_status === 'ISSUES') ? 'Some imports have rows with errors: open them first' : undefined}
                  onClick={approveAll}><CheckCircle2 className="h-4 w-4" />Approve {ready} import{ready === 1 ? '' : 's'}</Button>
              )}
            </div>
          </div>
          {showText && <pre className="max-h-60 overflow-auto whitespace-pre-wrap rounded-md border bg-muted/40 p-3 font-sans text-sm">{selected.text_body || '(no text)'}</pre>}
          {selected.customer_id === null && (
            <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              Rejected: {(selected.issue ?? 'Sender not registered').toLowerCase()}. Pick the account or department in the email&rsquo;s row above and press Add sender and import.
            </p>
          )}
          {selected.checks.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {selected.checks.map((c) => (
                <span key={c.text} className={`rounded-md px-2.5 py-1 text-xs font-medium ${c.ok ? 'bg-success-soft text-success' : 'bg-warning-soft text-warning'}`}>{c.ok ? '✓ ' : '! '}{c.text}</span>
              ))}
            </div>
          )}
          {selected.issues.length > 0 && (
            <div className="space-y-1">
              <h3 className="text-sm font-medium">Issues</h3>
              <ul className="space-y-0.5 text-[13px]">
                {selected.issues.map((i) => (
                  <li key={i.text} className={i.severity === 'ERROR' ? 'text-destructive' : 'text-warning'}>{i.severity === 'ERROR' ? '✕ ' : '! '}{i.text}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(16rem,1fr)]">
            <div className="space-y-1.5">
              <h3 className="text-sm font-medium">Imports from this email</h3>
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full text-[13px]">
                  <thead className="bg-muted/50 text-left text-xs text-muted-foreground"><tr>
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
                        <td className="px-2 py-1"><Pill s={i.import_status === 'IMPORTED' ? 'READY' : i.import_status} />{i.error_count > 0 && <span className="ml-1 text-xs text-destructive">{i.error_count} errors</span>}</td>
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
              <p className="text-xs text-muted-foreground">File rows and Orders open the import below, as for an uploaded file (row issues, prices, Approve for production).</p>
            </div>
            <div className="space-y-1.5">
              <h3 className="text-sm font-medium">Attachments</h3>
              {selected.attachments.map((a) => (
                <div key={a.attachment_id} className="flex items-start justify-between gap-2 rounded-md border px-2.5 py-1.5 text-sm">
                  <span className="min-w-0"><span className="break-all">{a.file_name}</span> <span className="text-muted-foreground">· {kb(a.size_bytes)}</span></span>
                  <a className="inline-flex shrink-0 items-center gap-1 font-medium text-primary hover:underline" href={`/api/orders/email/attachments/${a.attachment_id}?tenant_id=${tenantId}`}>
                    <Download className="h-3.5 w-3.5" />Download</a>
                </div>
              ))}
              {selected.attachments.length === 0 && <p className="text-sm text-muted-foreground">None.</p>}
            </div>
          </div>
        </CardContent></Card>
      )}
    </div>
  );
}
