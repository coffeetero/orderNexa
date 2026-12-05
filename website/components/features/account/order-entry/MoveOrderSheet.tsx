'use client';

import { useEffect, useMemo, useState } from 'react';
import { CalendarArrowUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';

interface MoveRow {
  order_id: number;
  order_number: string | null;
  department_event: string | null;
  total: number;
  invoice_number: string | null;
  is_current: boolean;
  reason: string | null;
}

interface MoveList {
  from: { production_date: string; production_code: string };
  delivery_date: string | null;
  orders: MoveRow[];
}

export interface MoveResult {
  moved: { order_id: number; order_number: string | null; department_event: string | null }[];
  skipped: { order_id: number; order_number: string | null; department_event: string | null; reason: string }[];
  delivery_date: string;
}

function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d + days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function dayLabel(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return `${new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short' })} ${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`;
}

const selectCls = 'h-9 w-full rounded-md border border-input bg-background px-2 text-data focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

interface MoveOrderSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tenantId: number | null;
  orderId: number | null;
  customerName: string;
  productionDate: string;
  productionCode: string;
  productionCodes: { value: string; label: string }[];
  onMoved: (result: MoveResult, date: string, code: string) => void;
}

/** Enter Orders › Move order: move this order, and any of the account's other orders on the same date and time, to another date and time. */
export function MoveOrderSheet({ open, onOpenChange, tenantId, orderId, customerName, productionDate, productionCode, productionCodes, onMoved }: MoveOrderSheetProps) {
  const [date, setDate] = useState('');
  const [code, setCode] = useState('');
  const [list, setList] = useState<MoveList | null>(null);
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);

  // Opens on the next day at the same time.
  useEffect(() => {
    if (!open || !productionDate) return;
    setDate(addDays(productionDate, 1));
    setCode(productionCode);
    setTicked(new Set(orderId ? [orderId] : []));
    setError(null);
  }, [open, productionDate, productionCode, orderId]);

  useEffect(() => {
    if (!open || !tenantId || !orderId) return;
    let live = true;
    const qs = new URLSearchParams({ tenant_id: String(tenantId), order_id: String(orderId) });
    if (date && code) { qs.set('production_date', date); qs.set('production_code', code); }
    fetch(`/api/orders/move?${qs}`)
      .then(async (r) => {
        const json = (await r.json()) as { data?: MoveList; error?: string };
        if (!r.ok || json.error || !json.data) throw new Error(json.error || 'Could not load the orders.');
        return json.data;
      })
      .then((d) => { if (live) { setList(d); setError(null); } })
      .catch((e: Error) => { if (live) { setList(null); setError(e.message); } });
    return () => { live = false; };
  }, [open, tenantId, orderId, date, code]);

  const same = !!list && date === list.from.production_date && code === list.from.production_code;
  const movable = useMemo(() => (same ? [] : (list?.orders ?? []).filter((o) => !o.reason)), [list, same]);
  const n = movable.filter((o) => ticked.has(o.order_id)).length;
  const codeLabel = (c: string) => productionCodes.find((p) => p.value === c)?.label ?? c;

  const setMany = (ids: number[], on: boolean) => setTicked((prev) => {
    const next = new Set(prev);
    for (const id of ids) { if (on) next.add(id); else next.delete(id); }
    return next;
  });

  const move = async () => {
    if (!tenantId || n === 0) return;
    setMoving(true);
    setError(null);
    try {
      const r = await fetch('/api/orders/move', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenant_id: tenantId, order_ids: movable.filter((o) => ticked.has(o.order_id)).map((o) => o.order_id), production_date: date, production_code: code }),
      });
      const json = (await r.json()) as { data?: MoveResult; error?: string };
      if (!r.ok || json.error || !json.data) throw new Error(json.error || 'Could not move the orders.');
      onMoved(json.data, date, code);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setMoving(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-[min(460px,100vw)] max-w-none sm:max-w-none flex-col gap-0 overflow-hidden p-0">
        <SheetHeader className="space-y-1 px-4 pb-3 pt-5 pr-10">
          <SheetTitle className="text-title">Move order</SheetTitle>
          <SheetDescription>
            {customerName}{list ? ` · from ${dayLabel(list.from.production_date)} ${codeLabel(list.from.production_code)}` : ''}
          </SheetDescription>
        </SheetHeader>

        <div className="flex flex-wrap items-end gap-2 px-4 pb-2 lg:px-3">
          <div className="w-36 space-y-1">
            <Label htmlFor="move-date" className="text-data font-semibold text-muted-foreground">Move to date</Label>
            <Input id="move-date" type="date" className="h-9" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="w-[7.5rem] space-y-1">
            <Label htmlFor="move-code" className="text-data font-semibold text-muted-foreground">Production Time</Label>
            <select id="move-code" className={selectCls} value={code} onChange={(e) => setCode(e.target.value)}>
              {productionCodes.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
          </div>
          {list?.delivery_date && <span className="pb-2 text-data text-muted-foreground">Delivers {dayLabel(list.delivery_date)}</span>}
        </div>

        <div className="min-h-0 flex-1 overflow-auto px-4 pb-2 lg:px-3">
          {error && <p role="alert" className="mb-2 text-nav text-destructive">{error}</p>}
          <div className="overflow-hidden rounded-md border border-border/80 bg-card">
            <div className="grid grid-cols-[1rem_minmax(0,1.4fr)_minmax(0,1fr)_5rem] items-center gap-2 bg-muted/50 px-3 py-1 text-data font-semibold text-muted-foreground">
              <Checkbox aria-label="Select all or none" disabled={movable.length === 0}
                checked={movable.length > 0 && n === movable.length ? true : n > 0 ? 'indeterminate' : false}
                onCheckedChange={(v) => setMany(movable.map((o) => o.order_id), v === true)} />
              <span>Order</span>
              <span>Dept/Event</span>
              <span className="text-right">Amount</span>
            </div>
            {!list && !error && <p className="px-3 py-3 text-nav text-muted-foreground">Loading…</p>}
            {list?.orders.map((o) => {
              const blocked = !same && !!o.reason;
              return (
                <label key={o.order_id}
                  className={cn('grid grid-cols-[1rem_minmax(0,1.4fr)_minmax(0,1fr)_5rem] items-start gap-2 border-t border-border/60 px-3 py-1 text-data',
                    blocked && 'text-muted-foreground')}>
                  <Checkbox className="mt-0.5" aria-label={`Move order ${o.order_number ?? o.order_id}`} disabled={blocked || same}
                    checked={!blocked && ticked.has(o.order_id)} onCheckedChange={(v) => setMany([o.order_id], v === true)} />
                  <span className="min-w-0 whitespace-nowrap">
                    <span className="tabular-nums">{o.order_number || `#${o.order_id}`}</span>
                    {o.is_current && <span className="ml-1.5 text-note font-bold uppercase text-primary">this order</span>}
                    {o.invoice_number && <span className="text-muted-foreground"> · inv {o.invoice_number}</span>}
                    {blocked && <span className="block whitespace-normal text-note text-destructive">{o.reason}</span>}
                  </span>
                  <span className="truncate uppercase">{o.department_event || 'ORDER'}</span>
                  <span className="text-right tabular-nums">${Number(o.total).toFixed(2)}</span>
                </label>
              );
            })}
          </div>
          <p className="pt-1 text-data text-muted-foreground">
            {same ? 'Choose another date or time.' : list ? `${n} of ${list.orders.length} orders ticked` : ''}
          </p>
        </div>

        <div className="flex justify-end gap-2 border-t border-border/60 px-4 py-3 lg:px-3">
          <Button variant="outline" className="text-foreground" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button className="gap-1" disabled={n === 0 || same || !date || moving} onClick={() => void move()}>
            <CalendarArrowUp className="h-4 w-4" />
            {n > 1 ? `Move ${n} orders` : 'Move'}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
