'use client';

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { useNav } from '@/components/layout/nav-context';
import {
  BASIS_LABEL, basisNote, fmtQty, fmtWeight, pickedList, timesLabel, type Basis, type NowRow, type Plan,
} from '@/lib/production/postings';
import { SIDEBAR_DIVIDER, SIDEBAR_HEADER, SIDEBAR_ROW } from '@/lib/sidebar-styles';

type Defaults = { from_date: string; to_date: string; production_codes: { value: string; label: string }[] };

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const json = (await res.json()) as { data?: T; error?: string };
  if (!res.ok || json.error) throw new Error(json.error ?? 'Request failed');
  return json.data as T;
}

const postedAt = (iso: string) => {
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return d.toLocaleString(undefined, today ? { timeStyle: 'short' } : { dateStyle: 'short', timeStyle: 'short' });
};

/** A checkbox that can show "some" (indeterminate), for select all / none. */
function TriCheckbox({ checked, some, onChange, label }: { checked: boolean; some?: boolean; onChange: () => void; label: string }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = !!some && !checked; }, [some, checked]);
  return (
    <input ref={ref} type="checkbox" aria-label={label} checked={checked} onChange={onChange}
      className="h-4 w-4 shrink-0 cursor-pointer accent-primary" />
  );
}

/** A number the baker types on the Now row: saved on Enter or when leaving the box. An empty box saves `empty` (0 for
 * Completed; null = back to the computed estimate for Estimated Qty). Keyed by its saved value by the caller, so a reload
 * resets it. */
function NowInput({ value, label, max, step, empty, className, onSave }: {
  value: number | null; label: string; max: number; step: number; empty: 0 | null; className?: string;
  onSave: (v: number | null) => Promise<void>;
}) {
  const shown = value === null ? '' : String(Number(value));
  const [text, setText] = useState(shown);
  const [saving, setSaving] = useState(false);
  const commit = async () => {
    const t = text.trim();
    if (t === shown) return;
    const v = t === '' ? empty : Number(t);
    if (v !== null && (!Number.isFinite(v) || v < 0 || v > max)) { toast.error(`Enter a number from 0 to ${max.toLocaleString('en-US')}`); setText(shown); return; }
    setSaving(true);
    try { await onSave(v); } catch (e) { toast.error((e as Error).message); setText(shown); } finally { setSaving(false); }
  };
  return (
    <Input type="number" inputMode="decimal" min={0} max={max} step={step} aria-label={label} value={text} disabled={saving}
      onChange={(e) => setText(e.target.value)} onBlur={() => void commit()}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
      className={cn('mx-auto h-8 text-center tabular-nums', className)} placeholder="—" />
  );
}

export function PostToProduction({ tenantId }: { tenantId: number }) {
  const [codes, setCodes] = useState<Defaults['production_codes']>([]);
  const [offCodes, setOffCodes] = useState<Set<string>>(new Set());   // production times unticked (default: all ticked)
  const [offDoughs, setOffDoughs] = useState<Set<string>>(new Set()); // doughs unticked (default: all ticked, new ones too)
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [basis, setBasis] = useState<Basis>('ORDERS');
  const [pct, setPct] = useState('100');
  const [plan, setPlan] = useState<Plan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'' | 'POST'>('');
  const [open, setOpen] = useState<Set<string>>(new Set()); // doughs showing their earlier postings (folded by default)
  const { sidebarSlot } = useNav();
  const seq = useRef(0);

  useEffect(() => {
    api<Defaults>(`/api/production/defaults?tenant_id=${tenantId}`)
      .then((d) => { setFrom(d.from_date); setTo(d.to_date); setCodes(d.production_codes); })
      .catch((e: Error) => setError(e.message));
  }, [tenantId]);

  const pctNum = Number(pct);
  const pctOk = Number.isFinite(pctNum) && pctNum > 0 && pctNum <= 500;
  const isEstimate = basis !== 'ORDERS' || pctNum !== 100;
  const codeList = pickedList(codes.map((c) => c.value), offCodes);
  const codesKey = codeList === null ? null : codeList.join(',');
  const allDoughs = useMemo(() => (plan?.doughs ?? []).map((d) => d.dough_code), [plan]);
  const doughList = useMemo(() => pickedList(allDoughs, offDoughs), [allDoughs, offDoughs]);
  const doughsKey = useMemo(() => (doughList === null ? null : doughList.map((d) => (d === '' ? '~' : d)).join(',')), [doughList]);

  const load = useCallback(() => {
    if (!from || !to || !pctOk) return;
    const n = ++seq.current;
    const p = new URLSearchParams({ tenant_id: String(tenantId), from, to, basis, pct: String(pctNum) });
    if (codesKey !== null) p.set('codes', codesKey);
    if (doughsKey !== null) p.set('doughs', doughsKey);
    api<Plan>(`/api/production/plan?${p}`)
      .then((r) => { if (n === seq.current) { setPlan(r); setError(null); } })
      .catch((e: Error) => { if (n === seq.current) setError(e.message); });
  }, [tenantId, from, to, basis, pctNum, pctOk, codesKey, doughsKey]);

  useEffect(() => {
    const t = setTimeout(load, 250); // typing a percentage reloads once it settles
    return () => clearTimeout(t);
  }, [load]);

  const post = async () => {
    setBusy('POST');
    try {
      const r = await api<{ posting_no: number }>('/api/production/postings', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenant_id: tenantId, from, to, codes: codeList, doughs: doughList, basis, pct: pctNum }),
      });
      toast.success(`Posting ${r.posting_no} saved`);
      setOpen(new Set(doughList ?? allDoughs)); // the doughs just posted open to show it
      load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  const saveEstimate = async (dough: string, weightLb: number | null) => {
    await api('/api/production/estimates', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tenant_id: tenantId, production_date: from, dough_code: dough, basis, pct: pctNum, weight_lb: weightLb }),
    });
    load();
  };

  const saveCompleted = async (dough: string, weightLb: number) => {
    await api('/api/production/made', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tenant_id: tenantId, production_date: from, dough_code: dough, weight_lb: weightLb }),
    });
    load();
  };

  const toggle = (set: Set<string>, v: string) => { const n = new Set(set); if (n.has(v)) n.delete(v); else n.add(v); return n; };
  const noTimes = codeList !== null && codeList.length === 0;
  const pickedCount = doughList === null ? allDoughs.length : doughList.length;
  const allDoughsOn = allDoughs.every((d) => !offDoughs.has(d));
  const someDoughsOn = allDoughs.some((d) => !offDoughs.has(d));
  const timesText = timesLabel(codes, new Set(codes.map((c) => c.value).filter((v) => !offCodes.has(v))));

  const doughChecklist = (
    <nav aria-label="Doughs" className={sidebarSlot ? cn('flex-1', SIDEBAR_DIVIDER) : 'rounded-lg border bg-card p-2'}>
      <div className="flex items-center gap-2 px-2 pb-1">
        <span className={cn('flex-1', SIDEBAR_HEADER)}>Doughs</span>
        <span className="text-data leading-4 text-muted-foreground">To make</span>
        <TriCheckbox label="Select all doughs or none" checked={allDoughsOn} some={someDoughsOn}
          onChange={() => setOffDoughs(allDoughsOn ? new Set(allDoughs) : new Set())} />
      </div>
      {plan && plan.doughs.length === 0 && <p className="px-2 text-nav text-muted-foreground">Nothing to produce for these dates.</p>}
      {plan?.doughs.map((d) => {
        const on = !offDoughs.has(d.dough_code);
        return (
          <label key={d.dough_code || '~'}
            className={cn('flex cursor-pointer items-center gap-2 rounded-md px-2 hover:bg-muted/40 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring', SIDEBAR_ROW)}>
            <span className={cn('min-w-0 flex-1 truncate', (!d.dough_code || !on) && 'text-muted-foreground')}>{d.dough_name}</span>
            <span className="shrink-0 text-data leading-4 tabular-nums text-muted-foreground">
              {fmtWeight(d.make)} lb
            </span>
            <input type="checkbox" checked={on} onChange={() => setOffDoughs((s) => toggle(s, d.dough_code))}
              className="h-4 w-4 shrink-0 cursor-pointer accent-primary" />
          </label>
        );
      })}
    </nav>
  );

  const c = 'text-center tabular-nums';
  // nothing left to make: dimmed, at the bottom (otherwise dough order)
  const rows = plan ? [...plan.groups].sort((a, b) => Number(a.now.make === 0) - Number(b.now.make === 0)) : [];
  const oneDayAllTimes = from === to && codeList === null; // a typed estimate is for one whole production day
  const counts = (r: NowRow | (Omit<NowRow, 'waiting' | 'typed'> & { waiting?: number })) => (
    <>
      <td className={c}>{fmtQty(r.orders)}</td>
      <td className={c}>
        {r.waiting === undefined ? '' : r.waiting > 0 ? <span className="rounded bg-info-soft px-1.5 py-0.5 text-info">{fmtQty(r.waiting)}</span>
          : <span className="text-muted-foreground">0</span>}
      </td>
      <td className={c}>{fmtQty(r.pieces)} <span className="text-data leading-4 text-muted-foreground">pcs</span></td>
      <td className={c}>{fmtWeight(r.actual_lb)}</td>
      <td className={c}>
        {r.delta_lb !== 0 ? <span className="rounded bg-warning-soft px-1.5 py-0.5 text-warning">{r.delta_lb > 0 ? '+' : ''}{fmtWeight(r.delta_lb)}</span>
          : <span className="text-muted-foreground">0</span>}
      </td>
    </>
  );

  return (
    <div className="space-y-3 p-2 sm:p-3">
      {sidebarSlot && createPortal(doughChecklist, sidebarSlot)}

      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="mr-auto min-w-0">
          <h1 className="text-title font-semibold">Post Orders to Production</h1>
          <p className="text-data leading-4 text-muted-foreground">
            {plan?.date_label ?? '…'}
            {plan?.last_week_label ? ` · estimate from ${plan.last_week_label}` : ''}
          </p>
        </div>
        <div className="flex gap-2">
          <Button onClick={() => void post()} disabled={!!busy || !plan || !pctOk || noTimes || pickedCount === 0}>
            {busy === 'POST' ? 'Posting…' : `Post ${pickedCount === allDoughs.length ? 'all doughs' : `${pickedCount} dough${pickedCount === 1 ? '' : 's'}`}`}
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-3 rounded-lg border bg-card px-3 py-2">
        <label className="text-data leading-4 font-medium">From
          <Input type="date" className="mt-0.5 h-9 w-40" value={from} onChange={(e) => { setFrom(e.target.value); setTo(e.target.value); }} />
        </label>
        <label className="text-data leading-4 font-medium">To
          <Input type="date" className="mt-0.5 h-9 w-40" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <div className="text-data leading-4 font-medium">
          <span id="times-label">Production times</span>
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline" aria-labelledby="times-label" className="mt-0.5 flex h-9 w-44 justify-between px-2 font-normal">
                <span className={cn('truncate', noTimes && 'text-destructive')}>{timesText}</span>
                <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-48 p-1">
              {codes.map((t) => (
                <label key={t.value} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-nav hover:bg-muted/40">
                  <input type="checkbox" checked={!offCodes.has(t.value)} onChange={() => setOffCodes((s) => toggle(s, t.value))}
                    className="h-4 w-4 accent-primary" />
                  {t.label}
                </label>
              ))}
            </PopoverContent>
          </Popover>
        </div>
        <span className="mx-1 hidden h-9 w-px self-end bg-border sm:block" aria-hidden />
        <label className="text-data leading-4 font-medium">Estimate from
          <select className="mt-0.5 block h-9 w-52 rounded-md border border-input bg-background px-2 text-data"
            value={basis} onChange={(e) => setBasis(e.target.value as Basis)}>
            {(Object.keys(BASIS_LABEL) as Basis[]).map((b) => <option key={b} value={b}>{BASIS_LABEL[b].long}</option>)}
          </select>
        </label>
        <label className="text-data leading-4 font-medium">Percentage
          <div className="mt-0.5 flex items-center gap-1">
            <Input type="number" inputMode="decimal" min={1} max={500} step={5} className="h-9 w-20 text-right tabular-nums"
              aria-invalid={!pctOk} value={pct} onChange={(e) => setPct(e.target.value)} />
            <span className="text-nav text-muted-foreground">%</span>
          </div>
        </label>
        {isEstimate && (
          <p className="basis-full text-data leading-4 text-muted-foreground sm:ml-auto sm:basis-auto sm:self-center">
            Est. Dough is {BASIS_LABEL[basis].long} × {pctNum}% unless the baker types it.
          </p>
        )}
      </div>

      {error && <p role="alert" className="text-nav text-destructive">{error}</p>}

      {plan && (
        <div className="max-h-[calc(100dvh-16rem)] min-h-[8rem] overflow-auto rounded-lg border bg-card">
          <table className="w-full text-data">
            <thead className="sticky top-0 z-10 bg-muted/90 text-data leading-4 text-muted-foreground backdrop-blur">
              <tr className="[&>th]:px-3 [&>th]:py-1.5 [&>th]:text-center [&>th]:align-bottom [&>th]:font-medium">
                <th className="!text-left">Dough</th><th>Posting</th>
                <th title="Approved orders for this dough">Total Curr<br />Orders</th><th title="Pieces in orders waiting approval">Waiting<br />approval</th>
                <th title="Pieces ordered for this dough, approved orders (a dozen counts 12)">Ttl Item<br />Qty</th>
                <th title="Weight ordered (approved orders)">Ttl Wt<br />(lb)</th><th title="Ttl Wt minus the previous posting's">Delta Wt<br />(lb)</th>
                <th title="Estimate from × %, or typed by the baker: the dough needed">Est. Dough<br />(lb)</th>
                <th title="Dough made so far">Completed<br />(lb)</th><th title="Est. Dough minus Completed">To Make<br />(lb)</th>
              </tr>
            </thead>
            <tbody>
              {plan.groups.length === 0 && (
                <tr><td colSpan={10} className="px-3 py-3 text-muted-foreground">{pickedCount === 0 ? 'No doughs ticked.' : 'Nothing to produce for these dates and times.'}</td></tr>
              )}
              {rows.map((g) => {
                const key = g.dough_code || '~';
                const isOpen = open.has(g.dough_code);
                const done = g.now.make === 0;
                return (
                  <Fragment key={key}>
                    <tr className={cn('border-t font-medium [&>td]:px-3 [&>td]:py-1.5', done && 'text-muted-foreground opacity-60')}>
                      <td className="text-left">
                        {g.postings.length > 0 ? (
                          <button type="button" aria-expanded={isOpen} onClick={() => setOpen((s) => toggle(s, g.dough_code))}
                            className="inline-flex items-center gap-1 rounded text-left hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            title={isOpen ? 'Hide earlier postings' : `Show ${g.postings.length} earlier posting${g.postings.length === 1 ? '' : 's'}`}>
                            <ChevronRight className={cn('h-4 w-4 shrink-0 transition-transform', isOpen && 'rotate-90')} />
                            {g.dough_name}
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1"><span className="w-4 shrink-0" aria-hidden />{g.dough_name}</span>
                        )}
                      </td>
                      <td className="text-center">{g.postings.length > 0 ? 'Now' : <span className="text-data leading-4 font-normal text-muted-foreground">Not posted</span>}</td>
                      {counts(g.now)}
                      <td className="text-center">
                        {oneDayAllTimes ? (
                          <NowInput key={`est:${g.dough_code}:${g.now.estimated_lb}:${g.now.typed}`} value={g.now.estimated_lb} max={99999} step={0.01} empty={null}
                            label={`Estimated dough of ${g.dough_name}, lb`} onSave={(v) => saveEstimate(g.dough_code, v)}
                            className={cn('w-24', g.now.typed && 'border-primary font-semibold text-primary')} />
                        ) : (
                          <span className={cn(c, g.now.typed && 'font-semibold text-primary')} title="Pick a single production day and all times to type the estimate">{fmtWeight(g.now.estimated_lb)}</span>
                        )}
                        {g.now.typed && oneDayAllTimes && <span className="sr-only">typed by the baker; clear the box to go back to the estimate</span>}
                      </td>
                      <td className="text-center">
                        {from === to ? (
                          <NowInput key={`now:${g.dough_code}:${g.now.completed ?? ''}`} value={g.now.completed} max={99999} step={0.01} empty={0}
                            label={`Dough completed of ${g.dough_name}, lb`} onSave={(v) => saveCompleted(g.dough_code, v ?? 0)} className="w-24" />
                        ) : (
                          <span title="Pick a single production day to enter Completed">{g.now.completed === null ? '—' : fmtWeight(g.now.completed)}</span>
                        )}
                      </td>
                      <td className={cn(c, 'font-semibold', !done && 'text-primary')}>{fmtWeight(g.now.make)}</td>
                    </tr>
                    {isOpen && g.postings.map((p) => (
                      <tr key={p.posting_id} className="bg-muted/20 text-muted-foreground [&>td]:px-3 [&>td]:py-1"
                        title={`Posting ${p.posting_no}${p.posted_by_name ? ` by ${p.posted_by_name}` : ''}`}>
                        <td className="!pl-8 text-left text-data leading-4">{basisNote(p)}</td>
                        <td className={c}>{postedAt(p.posted_at)}</td>
                        {counts(p)}
                        <td className={c}>{fmtWeight(p.estimated_lb)}</td>
                        <td className={c} title="Completed by the time of this posting">{p.completed === null ? '—' : fmtWeight(p.completed)}</td>
                        <td className={c}>{fmtWeight(p.make)}</td>
                      </tr>
                    ))}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {!sidebarSlot && doughChecklist /* no sidebar at all; otherwise it lives in the docked sidebar or the slide-out */}

    </div>
  );
}
