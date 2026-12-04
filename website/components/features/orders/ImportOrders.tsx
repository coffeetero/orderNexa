'use client';

import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, Download, Trash2, Upload } from 'lucide-react';
import type { CustomerOption } from '@/components/features/account/order-entry/OrderHeaderRow';
import { AccountPicker } from '@/components/features/orders/AccountPicker';
import { EmailInbox, emailCounts } from '@/components/features/orders/EmailInbox';
import { useNav } from '@/components/layout/nav-context';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { standardTemplateCsv, type OrderFile } from '@/lib/orders/import-csv';
import { OrderFileGrid, readOrderFileAny } from '@/components/features/orders/OrderFileGrid';
import { useDeepLinkId } from '@/lib/use-deep-link';
import { SIDEBAR_DIVIDER, SIDEBAR_HEADER } from '@/lib/sidebar-styles';
import { cn } from '@/lib/utils';

interface Code { value: string; label: string }
type Status = 'IMPORTED' | 'ISSUES' | 'APPROVED';
interface ImportSummary {
  order_import_id: number; customer_name: string; customer_number: string | null; production_date: string; production_code: string;
  file_name: string | null; import_status: Status; row_count: number; order_count: number; error_count: number; warning_count: number;
  total_amount: number; created_at: string; approved_at: string | null;
}
interface ImportRowOut {
  row_number: number; cus_no: string | null; item_number: string | null; item_desc: string | null; qty: string | null;
  customer_name: string | null; item_name: string | null; unit_price: number | null; amount: number | null;
  severity: 'ERROR' | 'WARNING' | null; issue: string | null; order_number: string | null; department_event: string | null;
  production_time: string | null; po_number: string | null; prep_options_text: string | null; prep_labels: string | null; notes: string | null;
}
interface ImportOrder { order_id: number; order_number: string; customer_number: string | null; customer_name: string; department_event: string | null; po_number: string | null; lines: number; quantity: number; amount: number }
interface ImportDetail extends ImportSummary { delivery_date: string; run_status: string | null; rows: ImportRowOut[]; orders: ImportOrder[]; needs_reprocess?: boolean;
  file_imports?: { order_import_id: number; production_date: string; production_code: string; error_count: number }[] }

const money = (v: unknown) => Number(v ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qty = (v: unknown) => Number(v ?? 0).toLocaleString('en-US', { maximumFractionDigits: 3 });
const isoDay = (offset: number) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString('en-CA');
const STATUS: Record<Status, { label: string; cls: string }> = {
  IMPORTED: { label: 'Ready to approve', cls: 'bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-100' },
  ISSUES: { label: 'Has issues', cls: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-100' },
  APPROVED: { label: 'Approved', cls: 'bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-100' },
};
const SHORT: Record<Status, string> = { IMPORTED: 'Ready', ISSUES: 'Issues', APPROVED: 'Approved' };
const mdyIso = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}` : iso);
const mmdd = (iso: string) => `${iso.slice(5, 7)}/${iso.slice(8, 10)}`;
const Badge = ({ s }: { s: Status }) => <span className={`rounded px-2 py-0.5 text-data leading-4 font-medium ${STATUS[s].cls}`}>{STATUS[s].label}</span>;

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const j = (await res.json()) as { data?: T; error?: string };
  if (!res.ok || j.error) throw new Error(j.error ?? 'Request failed');
  return j.data as T;
}

export function ImportOrders({ tenantId }: { tenantId: number }) {
  const [customers, setCustomers] = useState<CustomerOption[] | null>(null);
  const [codes, setCodes] = useState<Code[]>([]);
  const [account, setAccount] = useState<CustomerOption | null>(null);
  const [date, setDate] = useState(isoDay(1));
  const [code, setCode] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<OrderFile | null>(null); // the picked file's rows, shown before Upload
  const [useSelected, setUseSelected] = useState(false); // Override with: the date and time chosen replace the file's (standard files)
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [detail, setDetail] = useState<ImportDetail | null>(null);
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [recent, setRecent] = useState<ImportSummary[]>([]);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [view, setView] = useState<'file' | 'orders'>('file');
  // What the page shows: the upload form, the opened import, or the email opened in the sidebar's Email Orders group
  const [pane, setPane] = useState<'upload' | 'import' | 'email'>('email');
  // The sidebar tab: its list shows below it and picks what the page shows (Email Orders first, as the old page tabs)
  const [tab, setTab] = useState<'email' | 'upload'>('email');
  const chooseTab = (t: 'email' | 'upload') => { setTab(t); setPane(t); setMessage(null); };
  const { sidebarSlot } = useNav();
  const [emailTarget, setEmailTarget] = useState<HTMLElement | null>(null);
  const [emailCount, setEmailCount] = useState(0);
  useEffect(() => { emailCounts(tenantId).then(setEmailCount).catch(() => undefined); }, [tenantId]);

  const loadRecent = useCallback(() => {
    call<ImportSummary[]>(`/api/orders/import?tenant_id=${tenantId}&from=${isoDay(-14)}&to=${isoDay(30)}`)
      .then(setRecent).catch((e: Error) => setMessage({ text: e.message, error: true }));
  }, [tenantId]);

  useEffect(() => {
    call<CustomerOption[]>(`/api/customers?tenant_id=${tenantId}&hierarchy=true&active=true`)
      .then(setCustomers).catch((e: Error) => { setCustomers([]); setMessage({ text: e.message, error: true }); });
    call<{ production_codes: Code[] }>(`/api/production/defaults?tenant_id=${tenantId}`)
      .then((d) => { setCodes(d.production_codes); setCode((c) => c || d.production_codes[0]?.value || ''); })
      .catch((e: Error) => setMessage({ text: e.message, error: true }));
    loadRecent();
  }, [tenantId, loadRecent]);


  // Excel and PDF files are read on the server; CSV / text here
  const readFile = readOrderFileAny;

  // Picking a file reads it and shows its rows on the upload form; nothing is saved until Upload
  const pickFile = async (f: File | null) => {
    setFile(f); setPreview(null); setMessage(null); setPane('upload'); setTab('upload');
    if (!f) return;
    setBusy(true);
    try {
      const r = await readFile(f);
      if (r.rows.length === 0) throw new Error('The file has no rows');
      setPreview(r);
    } catch (e) {
      setMessage({ text: (e as Error).message, error: true });
    } finally { setBusy(false); }
  };

  const clearFile = () => { setFile(null); setPreview(null); if (fileInput.current) fileInput.current.value = ''; };

  const upload = async () => {
    if (!uploadAccount || !file || !code || !preview) return;
    setBusy(true); setMessage(null); setConfirmDelete(false);
    try {
      const f = preview;
      // "Use selected above": the chosen production date and time replace the file's on every row
      const rows = f.layout === 'standard' && override ? f.rows.map((r) => ({ ...r, production_date: date, production_time: code })) : f.rows;
      const d = await call<ImportDetail>('/api/orders/import', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenant_id: tenantId, customer_id: uploadAccount.customer_id, production_date: date, production_code: code, file_name: file.name,
          layout: f.layout, file_total: f.file_total, rows }),
      });
      setDetail(d); setIssuesOnly(d.error_count > 0); setView('file'); setPane('import');
      const parts = d.file_imports ?? [];
      const errors = parts.reduce((n, p) => n + p.error_count, 0) || d.error_count;
      const split = parts.length > 1 ? ` as ${parts.length} imports, one per production date and time (${parts.map((p) => `${p.production_date} ${p.production_code}`).join(', ')}); the first is shown` : '';
      setMessage({ text: errors > 0 ? `Imported${split}, with ${errors} row${errors === 1 ? '' : 's'} that need fixing.` : `Imported${split}. Review the orders and approve them.`, error: false });
      clearFile();
      loadRecent();
    } catch (e) {
      setMessage({ text: (e as Error).message, error: true });
    } finally { setBusy(false); }
  };

  const open = async (id: number, v: 'file' | 'orders') => {
    setView(v); setPane('import');
    if (detail?.order_import_id === id) return;
    setBusy(true); setMessage(null); setConfirmDelete(false);
    try { const d = await call<ImportDetail>(`/api/orders/import?tenant_id=${tenantId}&id=${id}`); setDetail(d); setIssuesOnly(d.error_count > 0); }
    catch (e) { setMessage({ text: (e as Error).message, error: true }); }
    finally { setBusy(false); }
  };

  // Opened from the Enter Orders sidebar (Imports Waiting Approval): /orders/import?import=<id>
  useDeepLinkId('import', true, (id) => { setTab('upload'); void open(id, 'file'); });

  const approve = async () => {
    if (!detail) return;
    setBusy(true); setMessage(null);
    try {
      const d = await call<ImportDetail>(`/api/orders/import/${detail.order_import_id}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenant_id: tenantId, action: 'approve' }),
      });
      setDetail(d);
      setMessage({ text: d.needs_reprocess ? 'Approved. This run was already processed: process it again so these orders get their deliveries and invoice.' : 'Approved. The orders are now part of production.', error: false });
      loadRecent();
    } catch (e) { setMessage({ text: (e as Error).message, error: true }); }
    finally { setBusy(false); }
  };

  const remove = async () => {
    if (!detail) return;
    setBusy(true); setMessage(null);
    try {
      const r = await call<{ deleted_orders: number }>(`/api/orders/import/${detail.order_import_id}?tenant_id=${tenantId}`, { method: 'DELETE' });
      setDetail(null); setConfirmDelete(false); setPane(tab);
      setMessage({ text: `Import deleted with its ${r.deleted_orders} order${r.deleted_orders === 1 ? '' : 's'}.`, error: false });
      loadRecent();
    } catch (e) { setMessage({ text: (e as Error).message, error: true }); }
    finally { setBusy(false); }
  };

  const downloadTemplate = () => {
    const url = URL.createObjectURL(new Blob([standardTemplateCsv()], { type: 'text/csv' }));
    const a = document.createElement('a'); a.href = url; a.download = 'order-file-template.csv'; a.click();
    URL.revokeObjectURL(url);
  };

  const rows = detail ? (issuesOnly ? detail.rows.filter((r) => r.severity) : detail.rows) : [];
  const standard = !!detail?.rows.some((r) => r.production_time);

  // The account the file's customer numbers belong to (each walked up to its ACCOUNT); null = none in the file, unknown or
  // several accounts, so the Customer account field is shown.
  const fileAccount = (() => {
    if (!preview || !customers) return null;
    const byNo = new Map(customers.filter((c) => c.customer_number).map((c) => [c.customer_number!.trim().toUpperCase(), c]));
    const byId = new Map(customers.map((c) => [c.customer_id, c]));
    const nos = [...new Set(preview.rows.map((r) => r.cus_no.trim().toUpperCase()))];
    if (nos.length === 0 || nos.includes('')) return null;
    let found: CustomerOption | null = null;
    for (const no of nos) {
      let c = byNo.get(no);
      while (c && (c.customer_type ?? '').trim().toUpperCase() !== 'ACCOUNT' && c.customer_parent_id) c = byId.get(c.customer_parent_id);
      if (!c || (c.customer_type ?? '').trim().toUpperCase() !== 'ACCOUNT' || (found && found.customer_id !== c.customer_id)) return null;
      found = c;
    }
    return found;
  })();
  const uploadAccount = fileAccount ?? account;
  const override = !!preview && (preview.layout !== 'standard' || useSelected); // a file without dates always uses the chosen ones

  const tabCls = (t: 'email' | 'upload') => cn('-mb-0.5 flex flex-1 items-center justify-center gap-1.5 border-b-2 px-1 py-1.5', SIDEBAR_HEADER,
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
    tab === t ? 'border-primary text-foreground' : 'border-transparent hover:text-foreground');
  const side = (
    <div className={cn('flex flex-col', SIDEBAR_DIVIDER)}>
      <div role="tablist" aria-label="Import source" className="mb-2 flex border-b-2 border-border">
        <button type="button" role="tab" id="tab-email" aria-selected={tab === 'email'} aria-controls="side-email" className={tabCls('email')} onClick={() => chooseTab('email')}>
          Email Orders
          {emailCount > 0 && <span className="rounded-full bg-primary px-1.5 text-note normal-case leading-4 tracking-normal text-primary-foreground tabular-nums">{emailCount}</span>}
        </button>
        <button type="button" role="tab" id="tab-upload" aria-selected={tab === 'upload'} aria-controls="side-upload" className={tabCls('upload')} onClick={() => chooseTab('upload')}>
          Upload Orders
        </button>
      </div>
      {/* both stay mounted (the email list is portalled into its panel); only the chosen tab's shows */}
      <section id="side-email" role="tabpanel" aria-labelledby="tab-email" hidden={tab !== 'email'}>
        <div ref={setEmailTarget} />
      </section>
      <section id="side-upload" role="tabpanel" aria-labelledby="tab-upload" hidden={tab !== 'upload'}>
        <div className="px-1 pb-2">
          <Button size="sm" className="h-7 w-full text-data leading-4" disabled={busy}
            onClick={() => { clearFile(); setMessage(null); setPane('upload'); }}>New Import</Button>
        </div>
        <p className="px-1 pb-0.5 text-note font-semibold text-muted-foreground">Recent imports</p>
        <ul className="max-h-[300px] space-y-px overflow-y-auto">
          {recent.length === 0 && <li className="px-2 py-1 text-data leading-4 text-muted-foreground">No imports yet.</li>}
          {recent.map((i) => {
            const on = pane === 'import' && detail?.order_import_id === i.order_import_id;
            return (
              <li key={i.order_import_id}>
                <button type="button" disabled={busy} onClick={() => { setTab('upload'); void open(i.order_import_id, 'file'); }} aria-current={on ? 'true' : undefined}
                  className={cn('block w-full rounded px-1.5 py-1 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', on && 'bg-accent')}>
                  <span className="flex items-center gap-1.5">
                    <span className="min-w-0 flex-1 truncate text-data font-medium">{i.customer_name}</span>
                    <span className={`shrink-0 rounded-full px-1.5 text-note font-semibold leading-4 ${STATUS[i.import_status].cls}`}>
                      {i.error_count > 0 ? `${i.error_count} error${i.error_count === 1 ? '' : 's'}` : SHORT[i.import_status]}
                    </span>
                  </span>
                  <span className="block truncate text-note tabular-nums text-muted-foreground">
                    {mmdd(i.production_date)} {i.production_code} · {i.order_count} order{i.order_count === 1 ? '' : 's'} · ${money(i.total_amount)}{i.file_name ? ` · ${i.file_name}` : ''}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );

  return (
    <div className="mx-auto max-w-6xl space-y-2 p-2">
      <div>
        <h1 className="text-2xl font-semibold">Import Orders</h1>
      </div>
      {sidebarSlot ? createPortal(side, sidebarSlot) : <div className="rounded-lg border bg-card p-2">{side}</div>}
      <input ref={fileInput} type="file" accept=".csv,.txt,.xlsx,.pdf,text/csv" className="sr-only" tabIndex={-1} aria-hidden="true"
        onChange={(e) => void pickFile(e.target.files?.[0] ?? null)} />
      {message && <p role="status" className={`text-nav ${message.error ? 'text-destructive' : 'text-foreground'}`}>{message.text}</p>}

      <EmailInbox tenantId={tenantId} customers={customers} openImport={open} onCount={setEmailCount}
        listTarget={emailTarget} active={pane === 'email'} onOpened={() => { setPane('email'); setMessage(null); }} />

      {pane === 'upload' && (
      <Card><CardContent className="space-y-2 p-3">
        <h2 className="text-title font-medium">Upload a file</h2>
        <div className="w-full sm:w-80">
          <div className="flex items-baseline justify-between gap-2">
            <Label htmlFor="imp-file" className="text-data leading-4">Order file (.csv, .xlsx, .pdf)</Label>
            <button type="button" onClick={downloadTemplate} className="inline-flex items-center gap-1 text-data leading-4 font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <Download className="h-3.5 w-3.5" />Download Sample
            </button>
          </div>
          {/* shows only the file name once one is picked (the native box also shows "Choose File") */}
          <button id="imp-file" type="button" onClick={() => fileInput.current?.click()}
            className="mt-1 flex h-10 w-full items-center rounded-md border border-input bg-background px-3 text-left text-data hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <span className={`min-w-0 flex-1 truncate ${file ? '' : 'text-muted-foreground'}`} title={file?.name}>{file?.name ?? 'Choose a file…'}</span>
          </button>
        </div>
        {busy && file && !preview && <p className="text-nav text-muted-foreground">Reading {file.name}…</p>}
        {preview && (<>
          {/* The customer only when the file names none (or several accounts). Override with: the date and time chosen here replace
              the file's on every row; a file without them always uses these. */}
          <div className="flex flex-wrap items-end gap-3 pt-1">
            {fileAccount === null ? (
              <div className="w-full sm:w-80">
                <Label htmlFor="imp-cust" className="text-data leading-4">Customer account</Label>
                <AccountPicker customers={customers} value={account} onChange={setAccount} id="imp-cust" />
              </div>
            ) : (
              <p className="pb-2.5 text-nav">Customer <span className="font-medium">{fileAccount.customer_number ? `${fileAccount.customer_number} - ` : ''}{fileAccount.customer_name}</span> <span className="text-muted-foreground">(from the file)</span></p>
            )}
            <label className="flex h-10 items-center gap-2 text-nav"
              title={preview.layout === 'standard' ? undefined : 'This file has no production date or time: the ones chosen here are used'}>
              <Checkbox checked={override} disabled={preview.layout !== 'standard'} onCheckedChange={(v) => setUseSelected(v === true)} />
              Override with
            </label>
            <div className="w-40"><Label htmlFor="imp-date" className="text-data leading-4">Production date</Label>
              <Input id="imp-date" type="date" value={date} disabled={!override} onChange={(e) => setDate(e.target.value)} /></div>
            <div className="w-36">
              <Label htmlFor="imp-code" className="text-data leading-4">Production Time</Label>
              <select id="imp-code" className="h-10 w-full rounded-md border border-input bg-background px-2 text-data disabled:opacity-50" value={code} disabled={!override}
                onChange={(e) => setCode(e.target.value)}>
                {codes.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            </div>
            <span className="ml-auto pb-2.5 text-data leading-4 text-muted-foreground">{preview.rows.length} row{preview.rows.length === 1 ? '' : 's'}</span>
            <Button onClick={upload} disabled={busy || !uploadAccount || !code} className="gap-1.5"><Upload className="h-4 w-4" />{busy ? 'Working…' : 'Upload'}</Button>
          </div>
          <OrderFileGrid file={preview} override={override ? { date: mdyIso(date), time: code } : null} />
        </>)}
      </CardContent></Card>
      )}

      {pane === 'import' && detail && (
        <Card><CardContent className="space-y-2 p-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-title font-medium">{detail.customer_name}{detail.customer_number ? ` (${detail.customer_number})` : ''}</h2>
                <Badge s={detail.import_status} />
              </div>
              <p className="text-nav text-muted-foreground">
                {detail.production_date} · {detail.production_code} · delivery {detail.delivery_date}{detail.file_name ? ` · ${detail.file_name}` : ''}
              </p>
              <p className="text-nav">
                {detail.row_count} rows · {detail.order_count} orders · total {money(detail.total_amount)}
                {detail.error_count > 0 && <span className="text-destructive"> · {detail.error_count} with errors</span>}
                {detail.warning_count > 0 && <span className="text-amber-700 dark:text-amber-400"> · {detail.warning_count} warnings</span>}
              </p>
            </div>
            {detail.import_status !== 'APPROVED' && (
              <div className="flex flex-wrap gap-2">
                {confirmDelete ? (
                  <>
                    <span className="self-center text-nav">Delete this import and its {detail.order_count} orders?</span>
                    <Button variant="destructive" size="sm" onClick={remove} disabled={busy}>Delete</Button>
                    <Button variant="outline" size="sm" onClick={() => setConfirmDelete(false)} disabled={busy}>Keep</Button>
                  </>
                ) : (
                  <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setConfirmDelete(true)} disabled={busy}><Trash2 className="h-4 w-4" />Delete import</Button>
                )}
                <Button size="sm" className="gap-1.5" onClick={approve} disabled={busy || detail.error_count > 0}
                  title={detail.error_count > 0 ? 'Fix the rows with errors and upload the file again' : undefined}>
                  <CheckCircle2 className="h-4 w-4" />Approve for production
                </Button>
              </div>
            )}
          </div>

          <div role="tablist" aria-label="Show" className="flex gap-1 border-b">
            {([['file', 'File Rows'], ['orders', 'Orders Created']] as const).map(([v, label]) => (
              <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)}
                className={cn('-mb-px border-b-2 px-3 py-2 text-nav font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  view === v ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}>
                {label}
              </button>
            ))}
          </div>
          {view === 'file' && (<>
          <div className="flex items-center justify-end gap-2">
            <label className="flex items-center gap-2 text-nav">
              <input type="checkbox" className="h-4 w-4 rounded border-input" checked={issuesOnly} onChange={(e) => setIssuesOnly(e.target.checked)} />
              Only rows with issues
            </label>
          </div>
          <div className="max-h-[28rem] overflow-auto rounded-md border">
            <table className="w-full text-data">
              <thead className="sticky top-0 bg-muted text-left text-data leading-4">
                <tr>
                  <th className="px-2 py-1.5">Row</th><th className="px-2 py-1.5">Cus no</th><th className="px-2 py-1.5">Customer</th><th className="px-2 py-1.5">Event</th>
                  {standard && <th className="px-2 py-1.5">PO</th>}
                  <th className="px-2 py-1.5">Item no</th><th className="px-2 py-1.5">Item</th><th className="px-2 py-1.5 text-right">Qty</th>
                  {standard && <><th className="px-2 py-1.5">Prep Options</th><th className="px-2 py-1.5">Notes</th></>}
                  <th className="px-2 py-1.5 text-right">Price</th><th className="px-2 py-1.5 text-right">Amount</th><th className="px-2 py-1.5">Order</th><th className="px-2 py-1.5">Issue</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.row_number} className={`border-t ${r.severity === 'ERROR' ? 'bg-red-50 dark:bg-red-950/40' : r.severity === 'WARNING' ? 'bg-amber-50 dark:bg-amber-950/30' : ''}`}>
                    <td className="px-2 py-1 text-muted-foreground">{r.row_number}</td>
                    <td className="px-2 py-1">{r.cus_no}</td>
                    <td className="px-2 py-1">{r.customer_name}</td>
                    <td className="px-2 py-1">{r.department_event}</td>
                    {standard && <td className="px-2 py-1">{r.po_number}</td>}
                    <td className="px-2 py-1">{r.item_number}</td>
                    <td className="px-2 py-1">{r.item_name ?? r.item_desc}</td>
                    <td className="px-2 py-1 text-right">{r.qty}</td>
                    {standard && <><td className="px-2 py-1">{r.prep_labels ?? r.prep_options_text}</td><td className="px-2 py-1">{r.notes}</td></>}
                    <td className="px-2 py-1 text-right">{r.unit_price != null ? money(r.unit_price) : ''}</td>
                    <td className="px-2 py-1 text-right">{r.amount != null ? money(r.amount) : ''}</td>
                    <td className="px-2 py-1">{r.order_number}</td>
                    <td className={`px-2 py-1 ${r.severity === 'ERROR' ? 'text-destructive' : 'text-amber-700 dark:text-amber-400'}`}>{r.issue}</td>
                  </tr>
                ))}
                {rows.length === 0 && <tr><td colSpan={standard ? 14 : 11} className="px-2 py-3 text-muted-foreground">No rows with issues.</td></tr>}
              </tbody>
            </table>
          </div>
          </>)}

          {view === 'orders' && (<>
          <div className="overflow-auto rounded-md border">
            <table className="w-full text-data">
              <thead className="bg-muted text-left text-data leading-4">
                <tr><th className="px-2 py-1.5">Item no</th><th className="px-2 py-1.5">Item</th><th className="px-2 py-1.5 text-right">Qty</th><th className="px-2 py-1.5 text-right">Amount</th></tr>
              </thead>
              <tbody>
                {/* Sections: customer (from the order's customer_id), then order number + event, then its items from the file rows */}
                {detail.orders.map((o, idx) => {
                  const prev = detail.orders[idx - 1];
                  const newCustomer = !prev || prev.customer_number !== o.customer_number || prev.customer_name !== o.customer_name;
                  return (
                    <Fragment key={o.order_id}>
                      {newCustomer && (
                        <tr className="border-t bg-muted/50"><td colSpan={4} className="px-2 py-1.5 font-semibold">{o.customer_name}{o.customer_number ? ` (${o.customer_number})` : ''}</td></tr>
                      )}
                      <tr className="border-t"><td colSpan={4} className="px-2 py-1 pl-4 font-medium">{o.order_number} {o.department_event ?? ''}{o.po_number ? ` · PO ${o.po_number}` : ''}</td></tr>
                      {detail.rows.filter((r) => r.order_number === o.order_number).map((r) => (
                        <tr key={r.row_number}>
                          <td className="px-2 py-0.5 pl-8">{r.item_number}</td><td className="px-2 py-0.5">{r.item_name ?? r.item_desc}</td>
                          <td className="px-2 py-0.5 text-right">{qty(r.qty)}</td><td className="px-2 py-0.5 text-right">{r.amount != null ? money(r.amount) : ''}</td>
                        </tr>
                      ))}
                    </Fragment>
                  );
                })}
                {detail.orders.length === 0 && <tr><td colSpan={4} className="px-2 py-3 text-muted-foreground">No orders were created.</td></tr>}
              </tbody>
            </table>
          </div>
          </>)}
        </CardContent></Card>
      )}

    </div>
  );
}
