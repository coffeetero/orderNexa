'use client';

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useNav } from '@/components/layout/nav-context';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ChevronDown, ChevronRight, Download, RefreshCw } from 'lucide-react';
import { HoverTip } from '@/components/bps/HoverTip';
import { LABEL_STOCK_NAMES, isLabelStock, type LabelStock } from '@/lib/label-stocks';
import { SIDEBAR_DIVIDER, SIDEBAR_HEADER, SIDEBAR_ROW } from '@/lib/sidebar-styles';

export type ReportKind = 'bakers' | 'packaging' | 'invoices' | 'delivery' | 'item_packing' | 'packing_manager' | 'category_packing' | 'box_labels' | 'bill_of_lading';

interface Defaults {
  from_date: string;
  to_date: string;
  production_codes: { value: string; label: string }[];
}
interface CustomerRow {
  customer_id: number;
  customer_name: string;
  customer_number: string | null;
  document_count?: number;
  // Packing Labels list (customer basis LABELS)
  route_name?: string | null;
  stop_no?: number | null;
  label_count?: number;
}

interface Props {
  tenantId: number;
  report: ReportKind;
  title: string;
  description: string;
  /** When set, the user first lists customers and ticks the ones to include (none are ticked by default). */
  customerBasis?: 'ORDER' | 'INVOICE' | 'PRINT' | 'LABELS';
  customerColumnLabel?: string;
  /** A reports hub: the reports come from the report catalog (fnd_reports, only those the user's roles allow) and are picked
   *  in the sidebar, grouped, with a filter. Each report names its own report kind, list and customer list. */
  hub?: 'PRODUCTION';
  /** Report code to open first (?report= on the page, for quick buttons). */
  initialReport?: string;
  /** Use the full page width with small margins so the PDF preview is as large as possible (Packing Reports, owner request 2026-11-29). */
  fullWidth?: boolean;
}

/** A report input from the catalog (fnd_report_parameters); type is one of the kinds this screen draws. */
interface ReportParam {
  key: string; type: 'DATE_RANGE' | 'PRODUCTION_CODE' | 'CUSTOMER_LIST' | 'LABEL_STOCK'; label: string; required: boolean;
  default_from: string | null; default_to: string | null; customer_basis: 'ORDER' | 'INVOICE' | 'LABELS' | null; list_label: string | null;
  default_value?: string | null;
}
interface CatalogReport {
  report_code: string; report_name: string; description: string | null; group_name: string;
  run_kind: ReportKind | null; run_list: number | null; parameters: ReportParam[];
}
interface Variant { value: string; label: string; description: string; group: string; report: ReportKind; list?: number; params: ReportParam[] }

export function ReportRunner({ tenantId, report: pageReport, title, description, customerBasis: pageBasis, customerColumnLabel: pageColumnLabel, hub, initialReport, fullWidth = false }: Props) {
  const { sidebarSlot } = useNav();
  const [variants, setVariants] = useState<Variant[] | null>(null);
  const [variant, setVariant] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const picked = variants?.find((v) => v.value === variant);
  const report = picked?.report ?? pageReport;
  // A hub report's inputs come from its parameters; other pages always show dates and production code.
  const paramOf = (t: ReportParam['type']) => picked?.params.find((p) => p.type === t);
  const customerParam = paramOf('CUSTOMER_LIST');
  const showDates = !hub || Boolean(paramOf('DATE_RANGE'));
  const showCode = !hub || Boolean(paramOf('PRODUCTION_CODE'));
  const datesRequired = !hub || Boolean(paramOf('DATE_RANGE')?.required);
  const customerBasis = hub ? (customerParam?.customer_basis ?? undefined) : pageBasis;
  const customerColumnLabel = hub ? (customerParam?.list_label ?? undefined) : pageColumnLabel;
  const stockParam = paramOf('LABEL_STOCK');
  const isLabels = customerBasis === 'LABELS';
  const [codes, setCodes] = useState<Defaults['production_codes']>([]);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [code, setCode] = useState('');
  const [customers, setCustomers] = useState<CustomerRow[] | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  // Packing Labels: label numbers to print per customer (First / Last, default 1 and 9999) and the label stock
  const [ranges, setRanges] = useState<Record<number, { first: string; last: string }>>({});
  const [stock, setStock] = useState<LabelStock>('AVERY_5160');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfName, setPdfName] = useState('report.pdf');
  const [listOpen, setListOpen] = useState(true);   // the customer list can be folded away
  const lastUrl = useRef<string | null>(null);

  useEffect(() => {
    fetch(`/api/production/defaults?tenant_id=${tenantId}`)
      .then((r) => r.json())
      .then((json: { data?: Defaults; error?: string }) => {
        if (json.error || !json.data) throw new Error(json.error ?? 'Could not load defaults');
        setFrom(json.data.from_date);
        setTo(json.data.to_date);
        setCodes(json.data.production_codes);
      })
      .catch((e: Error) => setError(e.message));
  }, [tenantId]);

  useEffect(() => {
    if (!hub) return;
    fetch(`/api/reports/catalog?tenant_id=${tenantId}&hub=${hub}`)
      .then((r) => r.json())
      .then((json: { data?: CatalogReport[]; error?: string }) => {
        if (json.error) throw new Error(json.error);
        const list: Variant[] = (json.data ?? []).filter((r) => r.run_kind).map((r) => ({
          value: r.report_code, label: r.report_name, description: r.description ?? '', group: r.group_name, report: r.run_kind as ReportKind,
          list: r.run_list ?? undefined, params: r.parameters ?? [],
        }));
        setVariants(list);
        const first = list.find((v) => v.value === initialReport) ?? list[0];
        setVariant(first?.value ?? null);
        const sd = first?.params.find((p) => p.type === 'LABEL_STOCK')?.default_value;
        if (sd && isLabelStock(sd)) setStock(sd);
        // the first report's default dates (worked out in the database) when the dates are still empty
        const d = first?.params.find((p) => p.type === 'DATE_RANGE');
        if (d?.default_from) setFrom((f) => f || d.default_from!);
        if (d?.default_to) setTo((t) => t || d.default_to!);
      })
      .catch((e: Error) => setError(e.message));
  }, [tenantId, hub, initialReport]);

  useEffect(() => () => { if (lastUrl.current) URL.revokeObjectURL(lastUrl.current); }, []);

  const resetSelection = useCallback(() => {
    setCustomers(null);
    setSelected(new Set());
    setRanges({});
    setPdfUrl(null);   // a new date, time or report makes the shown preview stale (owner request 2026-11-29)
  }, [setRanges]);

  const findCustomers = async () => {
    setBusy(true);
    setError(null);
    setPdfUrl(null);     // a new search closes the preview and opens the list (owner request 2026-11-29)
    setListOpen(true);
    try {
      const qs = new URLSearchParams({ tenant_id: String(tenantId), from, to, basis: customerBasis ?? 'ORDER' });
      if (code) qs.set('production_code', code);
      const res = await fetch(`/api/reports/customers?${qs.toString()}`);
      const json = (await res.json()) as { data?: CustomerRow[]; error?: string };
      if (!res.ok || json.error) throw new Error(json.error ?? 'Could not load customers');
      setCustomers(json.data ?? []);
      setListOpen(true);
      setSelected(new Set());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/reports/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          report, tenant_id: tenantId, from, to, production_code: code || null, customer_ids: Array.from(selected),
          list: picked?.list,
          report_name: picked?.label ?? title,
          ...(stockParam ? { label_stock: stock } : {}),
          ...(isLabels ? { ranges: Object.fromEntries(Array.from(selected).map((id) => [id, [Number(ranges[id]?.first || 1), Number(ranges[id]?.last || 9999)]])) } : {}),
        }),
      });
      if (!res.ok) {
        const json = (await res.json()) as { error?: string };
        throw new Error(json.error ?? 'Report failed');
      }
      const url = URL.createObjectURL(await res.blob());
      if (lastUrl.current) URL.revokeObjectURL(lastUrl.current);
      lastUrl.current = url;
      setPdfUrl(url);
      setListOpen(false);   // fold the customer list so the preview gets the room (unfold it with its heading)
      // the file name the server gave the PDF: "<report name> - <date>.pdf"
      const cd = res.headers.get('Content-Disposition') ?? '';
      setPdfName(/filename="([^"]+)"/.exec(cd)?.[1] ?? 'report.pdf');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // Enter in a field moves to the next one, like Tab (buttons and checkboxes keep Enter / Space as their own action)
  const enterMovesNext = (e: KeyboardEvent<HTMLElement>) => {
    const t = e.target as HTMLElement;
    if (e.key !== 'Enter' || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
    if (!(t instanceof HTMLInputElement || t instanceof HTMLSelectElement)) return;
    e.preventDefault();
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('input, select, button, [tabindex]:not([tabindex="-1"])'))
      .filter((el) => !el.hasAttribute('disabled') && el.offsetParent !== null);
    const next = items[items.indexOf(t) + 1];
    next?.focus();
  };

  const allSelected = customers !== null && customers.length > 0 && selected.size === customers.length;
  const someSelected = selected.size > 0 && !allSelected;
  const toggleAll = (checked: boolean) =>
    setSelected(checked && customers ? new Set(customers.map((c) => c.customer_id)) : new Set());
  const toggleOne = (id: number, checked: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id); else next.delete(id);
      return next;
    });

  const needsList = customerBasis !== undefined;
  const ready = !hub || Boolean(picked);   // a hub runs only a report from its catalog
  const datesOk = !datesRequired || Boolean(from && to);
  const canFind = ready && !busy && datesOk;
  const canRun = ready && !busy && datesOk && (!needsList || selected.size > 0);

  return (
    <div className={fullWidth ? 'space-y-3 p-2' : 'mx-auto max-w-5xl space-y-6 p-2 sm:p-3'}>
      <div>
        <h1 className="text-2xl font-semibold">{picked?.label ?? title}</h1>
        <p className="text-nav text-muted-foreground">{picked?.description ?? description}</p>
      </div>
      {hub && variants && sidebarSlot && createPortal(
        <section aria-label="Reports" className="pt-1">
          <h2 className={cn('px-2', SIDEBAR_HEADER)}>Reports</h2>
          <Input type="search" aria-label="Filter reports" placeholder="Filter reports" className="mt-2 h-8" value={filter} onChange={(e) => setFilter(e.target.value)} />
          {Array.from(new Set(variants.map((v) => v.group))).map((g) => {
            const f = filter.trim().toLowerCase();
            const items = variants.filter((v) => v.group === g && (!f || v.label.toLowerCase().includes(f) || g.toLowerCase().includes(f)));
            if (items.length === 0) return null;
            return (
              <div key={g} className={cn('mt-[22px]', SIDEBAR_DIVIDER)}>
                <h3 className={cn('px-2 pb-1', SIDEBAR_HEADER)}>{g}</h3>
                <div className="ml-3 mr-2">
                {items.map((v) => (
                  <button key={v.value} type="button" aria-pressed={variant === v.value}
                    onClick={() => {
                      setVariant(v.value); setPdfUrl(null); setError(null); resetSelection();
                      const sd = v.params.find((p) => p.type === 'LABEL_STOCK')?.default_value;
                      if (sd && isLabelStock(sd)) setStock(sd);
                    }}
                    className={cn('flex w-full items-center rounded-sm pl-1 pr-1 text-left leading-none text-foreground', SIDEBAR_ROW, ' hover:bg-muted hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      variant === v.value && 'bg-accent font-semibold text-accent-foreground hover:bg-accent')}>
                    {v.label}
                  </button>
                ))}
                </div>
              </div>
            );
          })}
        </section>,
        sidebarSlot,
      )}
      {hub && variants && variants.length === 0 && (
        <p className="rounded-md border px-3 py-2 text-nav text-muted-foreground">Your role doesn&apos;t include any of these reports. Ask your administrator to tick them in Admin › Company Roles.</p>
      )}

      <Card><CardContent className="pt-6" onKeyDown={enterMovesNext}>
        <div className="flex flex-wrap items-end gap-3">
        <div className={cn('grid flex-1 grid-cols-1 items-end gap-3', stockParam ? 'sm:grid-cols-[10rem_10rem_12rem_17rem_auto]' : 'sm:grid-cols-[10rem_10rem_12rem_auto]')}>
          {showDates && (
            <>
              <div>
                <Label className="text-data leading-4">From production date</Label>
                <Input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setTo(e.target.value); resetSelection(); }} />
              </div>
              <div>
                <Label className="text-data leading-4">To production date</Label>
                <Input type="date" value={to} onChange={(e) => { setTo(e.target.value); resetSelection(); }} />
              </div>
            </>
          )}
          {showCode && <div>
            <Label className="text-data leading-4">{paramOf('PRODUCTION_CODE')?.label ?? 'Production code'}</Label>
            <select
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-data"
              value={code}
              onChange={(e) => { setCode(e.target.value); resetSelection(); }}
            >
              <option value="">All codes</option>
              {codes.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
          </div>}
          {stockParam && <div>
            <Label className="text-data leading-4">{stockParam.label}</Label>
            <select aria-label={stockParam.label} className="h-9 w-full rounded-md border border-input bg-background px-2 text-data"
              value={stock} onChange={(e) => { if (isLabelStock(e.target.value)) setStock(e.target.value); }}>
              {(Object.keys(LABEL_STOCK_NAMES) as LabelStock[]).map((k) => <option key={k} value={k}>{LABEL_STOCK_NAMES[k]}</option>)}
            </select>
          </div>}
          {needsList ? (
            <HoverTip label="Find customers">
              <Button variant="outline" size="icon" className="h-9 w-9" onClick={findCustomers} disabled={!canFind} aria-label="Find customers">
                <RefreshCw className="h-4 w-4" />
              </Button>
            </HoverTip>
          ) : <span />}
        </div>
        <Button className="ml-auto" onClick={run} disabled={!canRun}>{busy ? 'Working…' : 'Preview'}</Button>
        </div>
        {error && <p role="alert" className="mt-3 text-nav text-destructive">{error}</p>}

      {/* the customer list sits in the same panel, under the inputs, and folds away */}
      {needsList && customers !== null && (
        <div className="mt-3 border-t pt-3">
          <button type="button" aria-expanded={listOpen} onClick={() => setListOpen((o) => !o)}
            className="mb-2 flex items-center gap-1.5 text-nav font-medium hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {listOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            Customers
          </button>
          {!listOpen ? null : customers.length === 0 ? (
            <p className="text-nav text-muted-foreground">
              {customerBasis === 'INVOICE'
                ? 'No invoices for these dates. Post the orders to production first (Production > Post Orders to Production).'
                : customerBasis === 'PRINT'
                  ? 'No issued invoices for these dates. Draft invoices get their numbers when the Packaging List is printed.'
                  : customerBasis === 'LABELS'
                    ? 'No labels for these dates: no orders with packed items.'
                    : 'No orders for these dates.'}
            </p>
          ) : (
            <>
              {isLabels ? (
                <table className="w-full text-data">
                  <thead className="text-data leading-4 text-muted-foreground">
                    <tr className="border-b">
                      <th className="px-2 py-1 align-bottom">Customer No</th><th className="px-2 py-1 align-bottom">Customer Name</th>
                      <th className="px-2 py-1 align-bottom">Route Name</th><th className="w-16 px-2 py-1 align-bottom">Stop</th>
                      <th className="w-20 px-2 py-1 align-bottom">{customerColumnLabel ?? 'Labels'}</th>
                      <th className="w-24 px-2 py-1 align-bottom">First Label</th><th className="w-24 px-2 py-1 align-bottom">Last Label</th>
                      <th className="w-12 px-2 py-1 text-center align-bottom"><Checkbox
                        checked={allSelected ? true : someSelected ? 'indeterminate' : false}
                        onCheckedChange={(v) => toggleAll(v === true)}
                        aria-label="Select all customers"
                      /></th>
                    </tr>
                  </thead>
                  <tbody>
                    {customers.map((c) => {
                      const r = ranges[c.customer_id] ?? { first: '1', last: '9999' };
                      const setR = (part: 'first' | 'last', v: string) =>
                        setRanges((p) => ({ ...p, [c.customer_id]: { ...r, [part]: v.replace(/[^0-9]/g, '') } }));
                      return (
                        <tr key={c.customer_id} className="border-b hover:bg-muted/40">
                          <td className="px-2 py-1 tabular-nums text-muted-foreground">{c.customer_number ?? ''}</td>
                          <td className="px-2 py-1">{c.customer_name}</td>
                          <td className="px-2 py-1">{c.route_name ?? 'No route'}</td>
                          <td className="px-2 py-1 text-right tabular-nums">{c.stop_no ?? ''}</td>
                          <td className="px-2 py-1 text-right tabular-nums">{c.label_count ?? 0}</td>
                          <td className="px-2 py-1"><Input aria-label={`First label for ${c.customer_name}`} inputMode="numeric" className="h-8 text-right tabular-nums" value={r.first} onChange={(e) => setR('first', e.target.value)} /></td>
                          <td className="px-2 py-1"><Input aria-label={`Last label for ${c.customer_name}`} inputMode="numeric" className="h-8 text-right tabular-nums" value={r.last} onChange={(e) => setR('last', e.target.value)} /></td>
                          <td className="px-2 py-1 text-center">
                            <Checkbox aria-label={`Print labels for ${c.customer_name}`} checked={selected.has(c.customer_id)} onCheckedChange={(v) => toggleOne(c.customer_id, v === true)} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              ) : (<>
              <div className="grid grid-cols-[7rem_1fr_6rem_2rem] items-end gap-2 border-b pb-1 text-data leading-4 font-medium text-muted-foreground">
                <span>Customer No</span><span>Customer</span><span className="text-right">{customerColumnLabel ?? 'Orders'}</span>
                <span className="flex justify-center"><Checkbox
                    checked={allSelected ? true : someSelected ? 'indeterminate' : false}
                    onCheckedChange={(v) => toggleAll(v === true)}
                    aria-label="Select all customers"
                  /></span>
              </div>
              {customers.map((c) => (
                <label key={c.customer_id} className="grid cursor-pointer grid-cols-[7rem_1fr_6rem_2rem] items-center gap-2 border-b py-2 text-nav">
                  <span className="tabular-nums text-muted-foreground">{c.customer_number ?? ''}</span>
                  <span>{c.customer_name}</span>
                  <span className="text-right tabular-nums">{c.document_count}</span>
                  <span className="flex justify-center"><Checkbox checked={selected.has(c.customer_id)} onCheckedChange={(v) => toggleOne(c.customer_id, v === true)} aria-label={`Include ${c.customer_name}`} /></span>
                </label>
              ))}
              </>)}
            </>
          )}
        </div>
      )}
      </CardContent></Card>

      {pdfUrl && (
        <Card><CardContent className={fullWidth ? 'p-2' : 'pt-6'}>
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-title font-medium">Report</h2>
            <div className="flex items-center gap-4 text-nav">
              <span className="text-muted-foreground">{pdfName}</span>
              <a className="inline-flex items-center gap-1 underline" href={pdfUrl} download={pdfName}><Download className="h-3.5 w-3.5" />Download</a>
              <a className="underline" href={pdfUrl} target="_blank" rel="noreferrer">Open in new tab</a>
            </div>
          </div>
          <iframe title={`${title} PDF`} src={fullWidth ? `${pdfUrl}#view=Fit&navpanes=0` : pdfUrl} className={cn('w-full rounded border', fullWidth ? 'h-[calc(100vh-11rem)] min-h-[32rem]' : 'h-[75vh]')} />
        </CardContent></Card>
      )}
    </div>
  );
}
