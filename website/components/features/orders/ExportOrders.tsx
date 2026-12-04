'use client';

import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Download } from 'lucide-react';
import type { CustomerOption } from '@/components/features/account/order-entry/OrderHeaderRow';
import { AccountPicker } from '@/components/features/orders/AccountPicker';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { STANDARD_COLUMNS, toStandardCsv, writeStandardSheet, type StandardRow } from '@/lib/orders/import-csv';

interface Code { value: string; label: string }

async function call<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const j = (await res.json()) as { data?: T; error?: string };
  if (!res.ok || j.error) throw new Error(j.error ?? 'Request failed');
  return j.data as T;
}

// Grid alignment, by STANDARD_COLUMNS: names and descriptions left, Qty (an amount) right, everything else centered.
const COL_ALIGN = ['text-center', 'text-left', 'text-left', 'text-center', 'text-center', 'text-center',
  'text-center', 'text-left', 'text-right', 'text-left', 'text-left'];

const tomorrow = () => new Date(Date.now() + 86_400_000).toLocaleDateString('en-CA');

/** Downloads an account's orders for one production date and its chosen production times as a standard order file (CSV or Excel) that Import Orders
 *  and emailed orders read back. */
export function ExportOrders({ tenantId }: { tenantId: number }) {
  const [customers, setCustomers] = useState<CustomerOption[] | null>(null);
  const [codes, setCodes] = useState<Code[]>([]);
  const [account, setAccount] = useState<CustomerOption | null>(null);
  const [date, setDate] = useState(tomorrow());
  const [selected, setSelected] = useState<string[]>([]);
  const [accountIds, setAccountIds] = useState<Set<number> | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  useEffect(() => {
    call<CustomerOption[]>(`/api/customers?tenant_id=${tenantId}&hierarchy=true&active=true`)
      .then(setCustomers).catch((e: Error) => { setCustomers([]); setMessage({ text: e.message, error: true }); });
    call<{ production_codes: Code[] }>(`/api/production/defaults?tenant_id=${tenantId}`)
      .then((d) => { setCodes(d.production_codes); setSelected(d.production_codes.map((c) => c.value)); })
      .catch((e: Error) => setMessage({ text: e.message, error: true }));
  }, [tenantId]);

  // All times selected = blank (the database then takes every time, including ones added later).
  const allTimes = codes.length > 0 && selected.length === codes.length;
  const codesParam = allTimes ? '' : selected.join(',');
  const timesLabel = selected.length === 0 ? 'None selected' : allTimes ? 'All'
    : codes.filter((c) => selected.includes(c.value)).map((c) => c.label).join(', ');

  // Only the accounts with orders on the date and times are listed; a picked account without orders there is cleared.
  useEffect(() => {
    setAccountIds(null);
    if (codes.length === 0 || selected.length === 0 || !/^\d{4}-\d{2}-\d{2}$/.test(date)) { setAccountIds(new Set()); return; }
    let stale = false;
    const qs = new URLSearchParams({ tenant_id: String(tenantId), production_date: date, production_codes: codesParam });
    call<number[]>(`/api/orders/export/accounts?${qs}`)
      .then((ids) => {
        if (stale) return;
        const set = new Set(ids);
        setAccountIds(set);
        setAccount((a) => (a && set.has(a.customer_id) ? a : null));
      })
      .catch((e: Error) => { if (!stale) { setAccountIds(new Set()); setMessage({ text: e.message, error: true }); } });
    return () => { stale = true; };
  }, [tenantId, date, codesParam, codes.length, selected.length]);
  const listed = useMemo(
    () => (customers && accountIds ? customers.filter((c) => accountIds.has(c.customer_id)) : null),
    [customers, accountIds],
  );

  // Load the lines whenever the account, date or times change; Export downloads exactly what the grid shows.
  const [rows, setRows] = useState<StandardRow[] | null>(null);
  useEffect(() => {
    setRows(null); setMessage(null); setBusy(false);
    if (!account || selected.length === 0 || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    let stale = false;
    const qs = new URLSearchParams({ tenant_id: String(tenantId), customer_id: String(account.customer_id), production_date: date, production_codes: codesParam });
    setBusy(true);
    call<StandardRow[]>(`/api/orders/export?${qs}`)
      .then((r) => { if (!stale) setRows(r); })
      .catch((e: Error) => { if (!stale) setMessage({ text: e.message, error: true }); })
      .finally(() => { if (!stale) setBusy(false); });
    return () => { stale = true; };
  }, [tenantId, account, date, codesParam, selected.length]);

  const exportOrders = async (format: 'csv' | 'xlsx') => {
    if (!account || !rows || rows.length === 0) return;
    let blob: Blob;
    if (format === 'csv') {
      blob = new Blob([toStandardCsv(rows)], { type: 'text/csv' });
    } else {
      const { default: ExcelJS } = await import('exceljs');
      const wb = new ExcelJS.Workbook();
      writeStandardSheet(wb, rows);
      blob = new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `orders-${account.customer_number ?? account.customer_id}-${date}-${allTimes ? 'ALL' : selected.join('-')}.${format}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="mx-auto flex h-[calc(100dvh-7.5rem)] min-h-[32rem] max-w-6xl flex-col gap-2 p-2">
      <div>
        <h1 className="text-2xl font-semibold">Export Orders</h1>
      </div>
      <Card className="shrink-0"><CardContent className="space-y-2 p-3">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-[minmax(16rem,1fr)_10rem_10rem_auto] lg:items-end">
          <div>
            <Label htmlFor="exp-cust" className="text-data leading-4">Customer account</Label>
            <AccountPicker customers={listed} value={account} onChange={setAccount} id="exp-cust" />
          </div>
          <div><Label htmlFor="exp-date" className="text-data leading-4">Production date</Label><Input id="exp-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
          <div>
            <Label htmlFor="exp-code" className="text-data leading-4">Production Time</Label>
            <Popover>
              <PopoverTrigger asChild>
                <button id="exp-code" type="button" className="flex h-10 w-full items-center justify-between rounded-md border border-input bg-background px-3 text-data hover:bg-muted/50 focus:outline-none focus:ring-2 focus:ring-primary">
                  <span className="truncate">{timesLabel}</span>
                  <ChevronDown className="ml-2 h-4 w-4 shrink-0 text-muted-foreground" />
                </button>
              </PopoverTrigger>
              <PopoverContent className="w-48 p-1.5" align="start">
                {codes.map((c) => (
                  <label key={c.value} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-nav hover:bg-muted select-none">
                    <Checkbox
                      checked={selected.includes(c.value)}
                      onCheckedChange={(v) => setSelected((prev) => (v ? [...prev, c.value] : prev.filter((x) => x !== c.value)))}
                    />
                    {c.label}
                  </label>
                ))}
              </PopoverContent>
            </Popover>
          </div>
          <div className="flex gap-2">
            <Button onClick={() => void exportOrders('csv')} disabled={busy || !rows || rows.length === 0} className="gap-1.5"><Download className="h-4 w-4" />CSV</Button>
            <Button onClick={() => void exportOrders('xlsx')} disabled={busy || !rows || rows.length === 0} className="gap-1.5"><Download className="h-4 w-4" />Excel</Button>
          </div>
        </div>
        <p className="text-data leading-4 text-muted-foreground">Opening the CSV in Excel drops leading zeros from item numbers; to edit the orders in Excel, download the Excel file instead.</p>
        {message && <p role="status" className={`text-nav ${message.error ? 'text-destructive' : 'text-foreground'}`}>{message.text}</p>}
      </CardContent></Card>

      {account && (busy || rows) && (
        <Card className="flex min-h-0 flex-col"><CardContent className="flex min-h-0 flex-col gap-2 p-3">
          <h2 className="text-title font-medium">
            {account.customer_name}{account.customer_number ? ` (${account.customer_number})` : ''} · {date} {timesLabel}
            {rows && <span className="ml-2 text-nav font-normal text-muted-foreground">{rows.length} line{rows.length === 1 ? '' : 's'}</span>}
          </h2>
          {busy && !rows ? <p className="text-nav text-muted-foreground">Loading…</p> : rows && rows.length === 0 ? (
            <p className="text-nav text-muted-foreground">No orders for this account, date and times.</p>
          ) : rows && (
            <div className="min-h-0 overflow-auto rounded-md border">
              <table className="w-full text-data">
                <thead className="sticky top-0 bg-muted text-data">
                  <tr>{STANDARD_COLUMNS.map((h, i) => <th key={h} className={`px-2 py-1.5 ${COL_ALIGN[i]}`}>{h}</th>)}</tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i} className="border-t">
                      {[r.cus_no, r.customer_name, r.department_event, r.production_date, r.production_time, r.po_number,
                        r.item_number, r.item_desc, r.qty, r.prep_options, r.notes].map((v, j) => (
                        <td key={j} className={`px-2 py-1 ${COL_ALIGN[j]}${j === 8 ? ' tabular-nums' : ''}`}>{v}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent></Card>
      )}
    </div>
  );
}
