'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Copy, History, RotateCcw, Trash2, Wheat } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { EntityComboBox } from '@/components/bps/EntityComboBox';
import { cn } from '@/lib/utils';
import { useNav, useNavGuard } from '@/components/layout/nav-context';
import { SIDEBAR_DIVIDER, SIDEBAR_HEADER, SIDEBAR_ROW } from '@/lib/sidebar-styles';
import { PrepOptionsDropdown } from '@/components/features/account/order-entry/OrderLineGrid';
import { CopyOrderSheet, type CopyPick } from '@/components/features/account/order-entry/CopyOrderSheet';
import type { OrderEntryItem, OrderEntryLine, OrderHeaderListRow, PrepOption } from '@/lib/types';

// ── Constants ─────────────────────────────────────────────────────────────────

const DOW_OPTIONS = [
  { value: 'MON', label: 'Monday' },
  { value: 'TUE', label: 'Tuesday' },
  { value: 'WED', label: 'Wednesday' },
  { value: 'THU', label: 'Thursday' },
  { value: 'FRI', label: 'Friday' },
  { value: 'SAT', label: 'Saturday' },
  { value: 'SUN', label: 'Sunday' },
];

const CODE_OPTIONS_FALLBACK = [
  { value: 'MORNING',  label: 'AM'        },
  { value: 'LUNCH',    label: 'PM'        },
  { value: 'DINNER',   label: 'PM2'       },
  { value: 'SPECIAL1', label: 'Special 1' },
  { value: 'SPECIAL2', label: 'Special 2' },
];

const LABEL_CLASS = 'text-data leading-4 font-semibold text-muted-foreground tracking-wide';
const GRID_COLS = '110px 1fr 160px 80px 36px';

// ── Types ─────────────────────────────────────────────────────────────────────

interface Customer {
  customer_id: number;
  customer_name: string;
  customer_number: string | null;
  customer_type: string | null;
  customer_parent_id: number | null;
  sort_path: string;
}

interface SlimItem {
  item_id: number;
  item_number: string;
  item_name: string;
  /** Prep options the item allows / ticks by default ({value, label}). */
  allowed_prep_options?: PrepOption[] | null;
  default_prep_options?: PrepOption[] | null;
  /** A prep option item (backlog 23): never offered in item search. */
  is_prep_option?: boolean;
}

interface SOLine {
  tempId: string;
  standing_order_id: number | null;
  item_id: number;
  item_number: string;
  item_name: string;
  quantity: number;
  prep_options: PrepOption[];
  /** Added or changed by Copy from order / Suggest; cleared on save. */
  mark?: 'copied' | 'suggested';
}

interface StandingOrderMgtPageProps {
  tenants: { tenant_id: number; tenant_name: string }[];
  initialTenantId: number | null;
  /** Day of the week to open at (MON…SUN), from ?dow=; Monday when missing or unknown. */
  initialDow?: string;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

let _tc = 0;
const nextTempId = () => `tmp-${++_tc}`;

/** Prep options are stored as [{value, label}]; plain codes are accepted too. */
function toPrepOptions(raw: unknown): PrepOption[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((o) => {
    const value = String(typeof o === 'object' && o !== null ? (o as { value?: unknown }).value ?? '' : o ?? '').trim();
    if (!value) return [];
    const label = typeof o === 'object' && o !== null && typeof (o as { label?: unknown }).label === 'string'
      ? String((o as { label: string }).label) : value;
    return [{ value, label }];
  });
}

/** One line per item and prep options: the same codes in any order are the same line (bps.om_prep_key). */
const prepKey = (itemId: number, prep: PrepOption[]) => `${itemId}|${prep.map((p) => p.value.toUpperCase()).sort().join(',')}`;

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ── Component ─────────────────────────────────────────────────────────────────

export function StandingOrderMgtPage({ tenants, initialTenantId, initialDow }: StandingOrderMgtPageProps) {
  const tenantId = initialTenantId ?? tenants[0]?.tenant_id ?? null;
  const startDow = DOW_OPTIONS.some((o) => o.value === initialDow) ? initialDow! : 'MON';

  // Data
  const [customers,        setCustomers]        = useState<Customer[]>([]);
  const [items,            setItems]            = useState<SlimItem[]>([]);
  const [isLoadingCustomers, setIsLoadingCustomers] = useState(false);
  const [isLoadingItems,   setIsLoadingItems]   = useState(false);

  // Selectors
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [codeOptions,  setCodeOptions]  = useState(CODE_OPTIONS_FALLBACK);
  const [selectedDow,  setSelectedDow]  = useState<string>(startDow);
  const [selectedCode, setSelectedCode] = useState<string>('');
  // Pills: days to save to — always includes selectedDow
  const [targetDows, setTargetDows] = useState<Set<string>>(() => new Set([startDow]));

  // Grid lines
  const [lines,      setLines]      = useState<SOLine[]>([]);
  const [savedLines, setSavedLines] = useState<SOLine[]>([]);
  const [isLoading,  setIsLoading]  = useState(false);
  const [isSaving,   setIsSaving]   = useState(false);

  // Entry row
  const [pendingItem, setPendingItem] = useState<SlimItem | null>(null);
  const [pendingQty,  setPendingQty]  = useState<string>('');
  const [pendingPrep, setPendingPrep] = useState<PrepOption[]>([]);

  // Copy from order
  const [copyOpen, setCopyOpen] = useState(false);

  // Refs — direct inputRef pattern (matching Enter Orders)
  const customerInputRef = useRef<HTMLInputElement>(null);
  const itemInputRef     = useRef<HTMLInputElement>(null);
  const qtyInputRef      = useRef<HTMLInputElement>(null);

  // Call Up List: call this customer for this day and time, and who calls (blank = anyone)
  const [isCall, setIsCall] = useState(false);
  const [assignedUserId, setAssignedUserId] = useState<string>('');
  const [savedCall, setSavedCall] = useState('false|');
  const [callUsers, setCallUsers] = useState<{ user_id: number; user_name: string }[]>([]);
  const callDirty = `${isCall}|${assignedUserId}` !== savedCall;
  const isDirty = JSON.stringify(lines) !== JSON.stringify(savedLines) || callDirty;

  // Focus helpers using requestAnimationFrame (matching Enter Orders)
  const focusItemSearch = useCallback(() => {
    requestAnimationFrame(() => { itemInputRef.current?.focus(); });
  }, []);

  const focusQty = useCallback(() => {
    requestAnimationFrame(() => {
      if (qtyInputRef.current) { qtyInputRef.current.focus(); qtyInputRef.current.select(); }
    });
  }, []);

  // Sidebar: customers with a standing order for the chosen day and time (active account and parents only)
  const { sidebarSlot, confirmLeave } = useNav();
  const [soCustomerIds, setSoCustomerIds] = useState<Map<number, number> | null>(null); // customer → total quantity
  const [soListKey, setSoListKey] = useState(0); // bumped after a save so a new or emptied standing order shows
  useEffect(() => {
    if (!tenantId || !selectedDow || !selectedCode) return;
    let stale = false;
    fetch(`/api/standing-orders/customers?tenant_id=${tenantId}&production_dow=${selectedDow}&production_code=${selectedCode}`)
      .then(r => r.json())
      .then((j: { data?: { customer_id: number; total_qty: number }[] }) => {
        if (!stale) setSoCustomerIds(new Map((j.data ?? []).map(r => [Number(r.customer_id), Number(r.total_qty) || 0])));
      })
      .catch(() => { if (!stale) setSoCustomerIds(new Map()); });
    return () => { stale = true; };
  }, [tenantId, selectedDow, selectedCode, soListKey]);

  // Listed customers in tree order, with their parents as headings (from the active customer list)
  const soRows = useMemo(() => {
    if (!soCustomerIds) return [];
    const byId = new Map(customers.map(c => [c.customer_id, c]));
    const rows = new Map<number, { customer: Customer; heading: boolean }>();
    for (const id of soCustomerIds.keys()) {
      const c = byId.get(id);
      if (!c) continue;
      rows.set(id, { customer: c, heading: false });
      for (let p = byId.get(c.customer_parent_id ?? -1); p && !rows.has(p.customer_id); p = byId.get(p.customer_parent_id ?? -1)) {
        rows.set(p.customer_id, { customer: p, heading: true });
      }
    }
    const level = (c: Customer) => { let n = 0; for (let p = byId.get(c.customer_parent_id ?? -1); p; p = byId.get(p.customer_parent_id ?? -1)) n++; return n; };
    return [...rows.values()]
      .sort((a, b) => a.customer.sort_path.localeCompare(b.customer.sort_path))
      .map(r => ({ ...r, level: level(r.customer) }));
  }, [soCustomerIds, customers]);

  // Load production codes on mount
  useEffect(() => {
    if (!tenantId) return;
    fetch(`/api/production-codes?tenant_id=${tenantId}`)
      .then(r => r.json())
      .then((j: { data?: { value: string; label: string }[] }) => {
        const codes = j.data ?? [];
        if (codes.length > 0) {
          setCodeOptions(codes);
          setSelectedCode(codes[0].value);
        }
      })
      .catch(() => {});
  }, [tenantId]);

  // Load customers and items on mount
  useEffect(() => {
    if (!tenantId) return;

    setIsLoadingCustomers(true);
    fetch(`/api/customers?tenant_id=${tenantId}&hierarchy=true&active=true`)
      .then(r => r.json())
      .then((j: { data?: Record<string, unknown>[] }) => {
        setCustomers((j.data ?? []).flatMap(r => {
          const id = Number(r.customer_id);
          return Number.isFinite(id) ? [{
            customer_id:        id,
            customer_name:      String(r.customer_name ?? ''),
            customer_number:    r.customer_number != null ? String(r.customer_number) : null,
            customer_type:      r.customer_type != null ? String(r.customer_type) : null,
            customer_parent_id: r.customer_parent_id != null ? Number(r.customer_parent_id) : null,
            sort_path:          String(r.sort_path ?? ''),
          }] : [];
        }));
      })
      .catch(() => {})
      .finally(() => setIsLoadingCustomers(false));

    setIsLoadingItems(true);
    // active items with their prep options (the Order Entry list, without a customer)
    fetch(`/api/items?tenant_id=${tenantId}`)
      .then(r => r.json())
      .then((j: { data?: SlimItem[] }) => setItems((j.data ?? []).filter((i) => !i.is_prep_option)))
      .catch(() => {})
      .finally(() => setIsLoadingItems(false));
  }, [tenantId]);

  // With a customer: the items again with each prep option's price in the customer's pricing books today, so the Prep
  // lists show the priced options first and the others under "Not in pricing book" (owner 2026-12-01).
  const pricedFor = selectedCustomer?.customer_id ?? null;
  useEffect(() => {
    if (!tenantId || pricedFor === null) return;
    let stale = false;
    fetch(`/api/items?tenant_id=${tenantId}&customer_id=${pricedFor}`)
      .then(r => r.json())
      .then((j: { data?: SlimItem[] }) => { if (!stale && j.data) setItems(j.data.filter((i) => !i.is_prep_option)); })
      .catch(() => {});
    return () => { stale = true; };
  }, [tenantId, pricedFor]);

  // the item's prep options with their fee and unit factor (fee null = not in the customer's pricing books)
  const allowedFor = useCallback((itemId: number): PrepOption[] => {
    const raw = items.find(i => i.item_id === itemId)?.allowed_prep_options ?? [];
    return raw.filter((o) => o && String(o.value ?? '').trim()).map((o) => ({ ...o, value: String(o.value).trim(), label: o.label || String(o.value) }));
  }, [items]);

  // Load standing order when selectors change
  const load = useCallback(async (customerId: number, dow: string, code: string) => {
    if (!tenantId) return;
    setLines([]);          // clear immediately — no grid jump
    setIsLoading(true);
    try {
      const res  = await fetch(`/api/standing-orders?tenant_id=${tenantId}&customer_id=${customerId}&production_dow=${dow}&production_code=${code}`);
      const json = await res.json() as { data?: { standing_order_id: number; item_id: number; item_number: string; item_name: string; quantity: number; prep_options: unknown }[]; error?: string };
      if (!res.ok || json.error) { toast.error(json.error ?? 'Could not load.'); return; }
      const loaded: SOLine[] = (json.data ?? []).map(r => ({
        tempId: nextTempId(), standing_order_id: r.standing_order_id,
        item_id: r.item_id, item_number: r.item_number,
        item_name: r.item_name, quantity: r.quantity,
        prep_options: toPrepOptions(r.prep_options),
      }));
      setLines(loaded);
      setSavedLines(loaded.map(l => ({ ...l })));
      const callRes = await fetch(`/api/standing-orders/call?tenant_id=${tenantId}&customer_id=${customerId}&production_dow=${dow}&production_code=${code}`);
      const callJson = await callRes.json() as { data?: { is_call: boolean; assigned_user_id: number | null; users: { user_id: number; user_name: string }[] } };
      const c = callJson.data;
      setIsCall(Boolean(c?.is_call));
      setAssignedUserId(c?.assigned_user_id ? String(c.assigned_user_id) : '');
      setSavedCall(`${Boolean(c?.is_call)}|${c?.assigned_user_id ? String(c.assigned_user_id) : ''}`);
      setCallUsers(c?.users ?? []);
    } finally { setIsLoading(false); }
  }, [tenantId]);

  useEffect(() => {
    if (selectedCustomer && selectedDow && selectedCode) {
      void load(selectedCustomer.customer_id, selectedDow, selectedCode);
    } else {
      setLines([]); setSavedLines([]);
    }
  }, [selectedCustomer, selectedDow, selectedCode, load]);

  // Refresh: discard unsaved changes and reload from current Row 1 selections
  const refresh = useCallback(() => {
    if (!selectedCustomer) return;
    setTargetDows(new Set([selectedDow]));
    void load(selectedCustomer.customer_id, selectedDow, selectedCode);
  }, [selectedCustomer, selectedDow, selectedCode, load]);

  // Save
  const save = async (): Promise<boolean> => {
    if (!selectedCustomer || !tenantId) return false;
    setIsSaving(true);
    try {
      const res  = await fetch('/api/standing-orders', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenant_id: tenantId, customer_id: selectedCustomer.customer_id,
          production_dows: Array.from(targetDows), production_code: selectedCode,
          lines: lines.map(l => ({ item_id: l.item_id, quantity: l.quantity, prep_options: l.prep_options })),
        }),
      });
      const json = await res.json() as { error?: string };
      if (!res.ok || json.error) { toast.error(json.error ?? 'Could not save.'); return false; }
      const callRes = await fetch('/api/standing-orders/call', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenant_id: tenantId, customer_id: selectedCustomer.customer_id,
          production_dows: Array.from(targetDows), production_code: selectedCode,
          is_call: isCall, assigned_user_id: assignedUserId ? Number(assignedUserId) : null,
        }),
      });
      const callJson = await callRes.json() as { error?: string };
      if (!callRes.ok || callJson.error) { toast.error(callJson.error ?? 'Could not save the call setting.'); return false; }
      toast.success('Standing order saved.');
      setSoListKey(k => k + 1);
      await load(selectedCustomer.customer_id, selectedDow, selectedCode);
      return true;
    } finally { setIsSaving(false); }
  };
  // Delete: removes every line of the standing order for this time on each selected Save To day (after a confirmation)
  const [deleteOpen, setDeleteOpen] = useState(false);
  const deleteDays = DOW_OPTIONS.filter(o => targetDows.has(o.value)).map(o => o.label);
  const deleteStandingOrder = async () => {
    if (!selectedCustomer || !tenantId) return;
    setIsSaving(true);
    try {
      const res  = await fetch('/api/standing-orders', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenant_id: tenantId, customer_id: selectedCustomer.customer_id,
          production_dows: Array.from(targetDows), production_code: selectedCode, lines: [],
        }),
      });
      const json = await res.json() as { error?: string };
      if (!res.ok || json.error) { toast.error(json.error ?? 'Could not delete.'); return; }
      toast.success(`Standing order deleted for ${deleteDays.join(', ')}.`);
      setSoListKey(k => k + 1);
      await load(selectedCustomer.customer_id, selectedDow, selectedCode);
    } finally { setIsSaving(false); setDeleteOpen(false); }
  };

  // Leaving with unsaved changes asks Cancel / Leave without saving / Save
  useNavGuard(Boolean(selectedCustomer) && isDirty, save);

  // Commit entry row → update existing line or append
  const commitEntry = useCallback(() => {
    if (!pendingItem) return;
    const qty = parseFloat(pendingQty);
    const safeQty = Number.isFinite(qty) ? qty : 0;
    // the same item with the same prep options updates that line; other prep options make a new line
    const k = prepKey(pendingItem.item_id, pendingPrep);
    const existingIdx = lines.findIndex(l => prepKey(l.item_id, l.prep_options) === k);
    if (existingIdx >= 0) {
      setLines(prev => prev.map((l, i) => i === existingIdx ? { ...l, quantity: safeQty } : l));
    } else {
      setLines(prev => [...prev, {
        tempId: nextTempId(), standing_order_id: null,
        item_id: pendingItem.item_id, item_number: pendingItem.item_number,
        item_name: pendingItem.item_name, quantity: safeQty, prep_options: pendingPrep,
      }]);
    }
    setPendingItem(null);
    setPendingQty('');
    setPendingPrep([]);
    focusItemSearch();
  }, [pendingItem, pendingQty, pendingPrep, lines, focusItemSearch]);

  // A line's prep options change; refused when the item already has a line with those options
  const changeLinePrep = (tempId: string, itemId: number, prep: PrepOption[]) => {
    const k = prepKey(itemId, prep);
    if (lines.some(l => l.tempId !== tempId && prepKey(l.item_id, l.prep_options) === k)) {
      toast.error(`That item already has a line with ${prep.length ? prep.map(p => p.label).join(', ') : 'no prep options'}. Change that line instead.`);
      return;
    }
    setLines(prev => prev.map(l => l.tempId === tempId ? { ...l, prep_options: prep } : l));
  };

  // ── Copy from order: this customer's orders for a date; ticked lines are added (same item + prep options update the line) ──
  const copyItems: OrderEntryItem[] = items.map(i => ({
    item_id: i.item_id, item_number: i.item_number, item_name: i.item_name, category: null, unit_of_sale: '', is_scoreable: false,
    allowed_prep_options: toPrepOptions(i.allowed_prep_options ?? []), default_prep_options: [], default_scored: false, unit_price: null,
  }));

  const loadCopyHeaders = useCallback(async (productionDate: string, productionCode: string): Promise<OrderHeaderListRow[]> => {
    if (!tenantId || !selectedCustomer) return [];
    const qs = new URLSearchParams({ tenant_id: String(tenantId), production_date: productionDate, customer_id: String(selectedCustomer.customer_id), headers_only: 'true' });
    if (productionCode) qs.set('production_code', productionCode);
    const res = await fetch(`/api/orders?${qs}`);
    const json = await res.json() as { data?: Record<string, unknown>[]; error?: string };
    if (!res.ok || json.error) throw new Error(json.error || 'Could not load the orders.');
    // A department's orders are stored under its parent with the department as Department/Event: keep only those.
    const type = (selectedCustomer.customer_type ?? '').trim().toUpperCase();
    const dept = type === 'DEPARTMENT' || type === 'LOCATION' ? selectedCustomer.customer_name.trim().toUpperCase() : null;
    return (Array.isArray(json.data) ? json.data : []).flatMap(r => {
      const order_id = Number(r.order_id);
      if (!Number.isFinite(order_id)) return [];
      const row: OrderHeaderListRow = {
        order_id, order_number: String(r.order_number ?? ''), production_date: String(r.production_date ?? ''),
        production_code: String(r.production_code ?? ''), amount: Number(r.amount ?? 0), customer_id: Number(r.customer_id ?? 0),
        department_event: r.department_event != null ? String(r.department_event) : undefined,
        invoice_number: r.invoice_number != null ? String(r.invoice_number) : null,
      };
      return !dept || (row.department_event ?? '').trim().toUpperCase().startsWith(dept) ? [row] : [];
    });
  }, [tenantId, selectedCustomer]);

  const loadCopyLines = useCallback(async (orderId: number): Promise<OrderEntryLine[]> => {
    const res = await fetch(`/api/orders?tenant_id=${tenantId}&order_id=${orderId}&headers_only=false`);
    const json = await res.json() as { data?: { lines?: Record<string, unknown>[] }; error?: string };
    if (!res.ok || json.error || !json.data) throw new Error(json.error || 'Could not load that order.');
    return (json.data.lines ?? []).map(l => ({
      tempId: String(l.order_line_id ?? nextTempId()), item_id: Number(l.item_id), item_number: String(l.item_number ?? ''),
      item_description: String(l.item_description ?? ''), allowed_prep_options: [], prep_options: toPrepOptions(l.prep_options),
      is_scored: false, can_score: false, quantity: Number(l.quantity ?? 0), unit_price: 0, unit_discount: 0, extended_amount: 0,
    }));
  }, [tenantId]);

  const handleCopy = (picks: CopyPick[], sources: OrderHeaderListRow[]) => {
    let added = 0, updated = 0;
    setLines(prev => {
      const next = [...prev];
      for (const { item, line } of picks) {
        const k = prepKey(item.item_id, line.prep_options);
        const i = next.findIndex(l => prepKey(l.item_id, l.prep_options) === k);
        if (i >= 0) { next[i] = { ...next[i], quantity: line.quantity, mark: 'copied' }; updated++; }
        else {
          next.push({ tempId: nextTempId(), standing_order_id: null, item_id: item.item_id, item_number: item.item_number,
            item_name: item.item_name, quantity: line.quantity, prep_options: line.prep_options, mark: 'copied' });
          added++;
        }
      }
      return next;
    });
    setCopyOpen(false);
    toast.success(`Copied from ${sources.map(r => r.order_number).join(', ')}: ${added} line${added === 1 ? '' : 's'} added${updated ? `, ${updated} updated` : ''}. Press Save to keep them.`);
  };

  // ── Suggest from history: the last 12 weeks of this day and time (om_standing_order_suggest) ──
  const [isSuggesting, setIsSuggesting] = useState(false);
  const suggest = async () => {
    if (!tenantId || !selectedCustomer) return;
    setIsSuggesting(true);
    try {
      const qs = new URLSearchParams({ tenant_id: String(tenantId), customer_id: String(selectedCustomer.customer_id), production_dow: selectedDow, production_code: selectedCode });
      const res = await fetch(`/api/standing-orders/suggest?${qs}`);
      const json = await res.json() as { data?: { orders: number; lines: { item_id: number; item_number: string; item_name: string; quantity: number; prep_options: unknown; regular: boolean }[] }; error?: string };
      if (!res.ok || json.error || !json.data) { toast.error(json.error ?? 'Could not suggest a standing order.'); return; }
      const { orders, lines: sug } = json.data;
      const day = DOW_OPTIONS.find(o => o.value === selectedDow)?.label ?? selectedDow;
      const time = codeOptions.find(o => o.value === selectedCode)?.label ?? selectedCode;
      if (orders === 0) { toast.info(`No ${time} orders on ${day}s in the last 12 weeks.`); return; }
      let added = 0, updated = 0;
      const next = [...lines];
      for (const l of sug) {
        const prep = toPrepOptions(l.prep_options);
        const i = next.findIndex(x => prepKey(x.item_id, x.prep_options) === prepKey(l.item_id, prep));
        if (i >= 0) {
          // a regular item takes its usual quantity; a reminder (0) never lowers a line already there
          if (l.regular && next[i].quantity !== Number(l.quantity)) { next[i] = { ...next[i], quantity: Number(l.quantity), mark: 'suggested' }; updated++; }
        } else {
          next.push({ tempId: nextTempId(), standing_order_id: null, item_id: l.item_id, item_number: l.item_number,
            item_name: l.item_name, quantity: Number(l.quantity), prep_options: prep, mark: 'suggested' });
          added++;
        }
      }
      setLines(next);
      const regular = sug.filter(l => l.regular).length;
      toast.success(`From ${orders} ${day} order${orders === 1 ? '' : 's'}: ${regular} regular item${regular === 1 ? '' : 's'}, ${sug.length - regular} reminder${sug.length - regular === 1 ? '' : 's'} at 0. ${added} added, ${updated} updated. Press Save to keep them.`);
    } finally { setIsSuggesting(false); }
  };

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <div className="flex flex-col gap-0">

      {/* Combined header + grid — centered, width-constrained */}
      <div className="mx-auto w-fit">

      {/* Header: Customer row above Item row, single bordered section */}
      <div className="border-b border-border/60 bg-card px-3 py-2 space-y-2">

        {/* Row 1: Customer | DOW | Code | Refresh */}
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex w-[346px] min-w-[346px] max-w-[346px] shrink-0 flex-col gap-1">
            <Label htmlFor="customer-search" className={LABEL_CLASS}>Customer</Label>
            <EntityComboBox<Customer>
              items={customers}
              value={selectedCustomer?.customer_id ?? null}
              onChange={setSelectedCustomer}
              onAfterSelect={() => focusItemSearch()}
              getId={c => c.customer_id}
              getLabel={c => c.customer_number ? `${c.customer_number} - ${c.customer_name}` : c.customer_name}
              getSearchText={c => `${c.customer_number ?? ''} ${c.customer_name}`}
              getParentId={c => c.customer_parent_id}
              getSortKey={c => c.sort_path}
              getItemWeight={(c) => {
                const t = (c.customer_type ?? '').trim().toUpperCase();
                if (t === 'ACCOUNT')    return 'bold';
                if (t === 'SITE')       return 'regular';
                if (t === 'DEPARTMENT') return 'muted';
                return undefined;
              }}
              placeholder="Search number or name…"
              disabled={isLoadingCustomers}
              loading={isLoadingCustomers}
              emptyText="No customers found."
              clearable
              alwaysOpen
              collapseOnSelect
              clearSearchOnFocus
              autoFocus
              inputRef={customerInputRef}
              triggerId="customer-search"
            />
          </div>

          <div className="flex w-36 shrink-0 flex-col gap-1">
            <Label className={LABEL_CLASS}>Production Day</Label>
            <Select value={selectedDow} onValueChange={(v) => { setSelectedDow(v); setTargetDows(new Set([v])); }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {DOW_OPTIONS.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>

          <div className="flex w-32 shrink-0 flex-col gap-1">
            <Label className={LABEL_CLASS}>Production Time</Label>
            <Select value={selectedCode} onValueChange={setSelectedCode}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {codeOptions.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>

          {/* Call Up List: call this customer for this day and time (one call covers all of the day's times) */}
          <div className="flex shrink-0 flex-col items-center gap-1">
            <Label htmlFor="so-call" className={LABEL_CLASS}>Call</Label>
            <div className="flex h-9 items-center">
              <Checkbox id="so-call" checked={isCall} disabled={!selectedCustomer}
                onCheckedChange={(v) => setIsCall(v === true)} aria-label="Call this customer on this day" />
            </div>
          </div>

          <div className="flex w-36 shrink-0 flex-col gap-1">
            <Label htmlFor="so-assigned" className={LABEL_CLASS}>Assigned to</Label>
            <select
              id="so-assigned"
              className="h-9 rounded-md border border-input bg-background px-2 text-data disabled:opacity-50"
              value={assignedUserId}
              disabled={!selectedCustomer || !isCall}
              onChange={(e) => setAssignedUserId(e.target.value)}
            >
              <option value="">Anyone</option>
              {callUsers.map(u => <option key={u.user_id} value={String(u.user_id)}>{u.user_name}</option>)}
            </select>
          </div>

          <div className="flex shrink-0 flex-col gap-1">
            <span className={cn(LABEL_CLASS, 'invisible')}>x</span>
            <Button
              variant="outline" size="icon"
              className="h-9 w-9"
              title="Discard changes and reload"
              disabled={!selectedCustomer}
              onClick={refresh}
            >
              <RotateCcw className="h-4 w-4" />
            </Button>
          </div>

          <div className="flex shrink-0 flex-col gap-1">
            <span className={cn(LABEL_CLASS, 'invisible')}>x</span>
            <Button
              variant="outline" size="icon"
              className="h-9 w-9"
              title="Copy from order"
              aria-label="Copy from order"
              disabled={!selectedCustomer}
              onClick={() => setCopyOpen(true)}
            >
              <Copy className="h-4 w-4" />
            </Button>
          </div>

          <div className="flex shrink-0 flex-col gap-1">
            <span className={cn(LABEL_CLASS, 'invisible')}>x</span>
            <Button
              variant="outline" size="icon"
              className="h-9 w-9"
              title="Suggest from the last 12 weeks of orders"
              aria-label="Suggest from history"
              disabled={!selectedCustomer || isSuggesting}
              onClick={() => void suggest()}
            >
              <History className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {/* Row 2: Item search + Qty + Save To */}
        <div className="flex flex-wrap items-end gap-2">
        <div className="flex w-[280px] min-w-[280px] max-w-[280px] xl:w-[311px] xl:min-w-[311px] xl:max-w-[311px] shrink-0 flex-col gap-1">
          <Label htmlFor="item-search" className={LABEL_CLASS}>Item</Label>
          <EntityComboBox<SlimItem>
            items={items}
            value={pendingItem?.item_id ?? null}
            onChange={(item) => { setPendingItem(item); setPendingPrep(item ? toPrepOptions(item.default_prep_options ?? []) : []); }}
            onAfterSelect={(item) => { setPendingItem(item); setPendingPrep(toPrepOptions(item.default_prep_options ?? [])); setPendingQty(''); focusQty(); }}
            getId={i => i.item_id}
            getLabel={i => `${i.item_number} ${i.item_name}`}
            getSearchText={i => `${i.item_number} ${i.item_name}`}
            getParentId={() => null}
            getSortKey={i => i.item_number}
            placeholder={selectedCustomer ? 'Search items…' : 'Select a customer first'}
            disabled={!selectedCustomer || isLoadingItems}
            loading={isLoadingItems}
            emptyText="No items found."
            clearable
            alwaysOpen
            collapseOnSelect
            clearSearchOnFocus
            inputRef={itemInputRef}
            triggerId="item-search"
          />
        </div>

        <div className="flex w-[77px] xl:w-[86px] shrink-0 flex-col gap-1">
          <Label htmlFor="entry-qty" className={cn(LABEL_CLASS, 'text-center')}>Quantity</Label>
          <input
            id="entry-qty"
            ref={qtyInputRef}
            type="number"
            min={0}
            placeholder="0"
            value={pendingQty}
            disabled={!pendingItem}
            onChange={e => setPendingQty(e.target.value)}
            onFocus={e => e.target.select()}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commitEntry(); } }}
            className={cn(
              'h-9 w-full rounded-md border border-input bg-background px-2 text-right text-data font-bold tabular-nums',
              'focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary',
              'disabled:opacity-50 disabled:cursor-not-allowed',
              '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none',
            )}
          />
        </div>

        <div className="flex shrink-0 flex-col gap-1">
          <span className={LABEL_CLASS}>Prep Options</span>
          <div className="flex h-9 items-center">
            <PrepOptionsDropdown
              idBase="so-entry-prep"
              allowedOptions={pendingItem ? allowedFor(pendingItem.item_id) : []}
              selectedOptions={pendingPrep}
              onChange={setPendingPrep}
              canTypeFee={false}
            />
          </div>
        </div>

        {/* Save To fieldset: pills + Save */}
        <fieldset className="flex shrink-0 flex-col justify-between rounded border border-border/60 px-2 pb-1.5 pt-0.5">
          <legend className="px-1 text-center text-data leading-4 font-medium text-muted-foreground">Save To</legend>
          <div className="flex items-center gap-1">
            {DOW_OPTIONS.map(o => {
              const isSource   = o.value === selectedDow;
              const isSelected = targetDows.has(o.value);
              return (
                <button
                  key={o.value}
                  type="button"
                  title={isSource ? `${o.label} (production day — always saved)` : o.label}
                  onClick={() => {
                    if (isSource) return;
                    setTargetDows(prev => {
                      const next = new Set(prev);
                      if (next.has(o.value)) next.delete(o.value);
                      else next.add(o.value);
                      return next;
                    });
                  }}
                  className={cn(
                    'h-7 rounded px-1.5 text-data leading-4 font-medium transition-colors',
                    isSelected
                      ? isSource
                        ? 'bg-primary text-primary-foreground cursor-default'
                        : 'bg-primary text-primary-foreground'
                      : 'bg-muted text-muted-foreground hover:bg-muted/70',
                  )}
                >
                  {o.label.slice(0, 3)}
                </button>
              );
            })}
            <Button size="sm" variant="outline" onClick={() => setDeleteOpen(true)}
              className="ml-1 text-destructive hover:text-destructive"
              disabled={isSaving || !selectedCustomer || (savedLines.length === 0 && targetDows.size === 1)}>
              Delete
            </Button>
            <Button size="sm" onClick={save}
              disabled={isSaving || !isDirty || !selectedCustomer}>
              {isSaving ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </fieldset>
      </div>
      </div> {/* end combined header */}

      {/* Grid */}
      <div className="flex-1">
        {!selectedCustomer ? (
          <div className="py-16 text-center text-nav text-muted-foreground">
            Select a customer to manage their standing order.
          </div>
        ) : (
          <>
            <div className="grid border-b border-border/60 bg-muted/40 px-3 py-2 text-data font-semibold text-muted-foreground"
              style={{ gridTemplateColumns: GRID_COLS }}>
              <span>Item No</span>
              <span>Item Description</span>
              <span>Prep Options</span>
              <span className="text-right">Qty</span>
              <span />
            </div>

            {isLoading && (
              <div className="flex items-center justify-center py-6">
                <Wheat className="h-5 w-5 animate-spin text-muted-foreground" />
              </div>
            )}
            {!isLoading && lines.length === 0 && (
              <p className="px-3 py-4 text-nav text-muted-foreground">
                No standing order yet — search an item above to add lines.
              </p>
            )}

            {lines.map(line => (
              <div key={line.tempId}
                className={cn('grid items-center border-b border-border/40 px-3 py-1.5 hover:bg-muted/20 transition-colors', line.mark && 'bg-info/10')}
                style={{ gridTemplateColumns: GRID_COLS }}>
                <span className="font-mono text-data text-muted-foreground">{line.item_number}</span>
                <span className="truncate pr-2 text-data">
                  {line.item_name}
                  {line.mark && <span className="ml-1.5 rounded-full border border-info/40 px-1.5 text-note font-semibold text-info">{line.mark}</span>}
                </span>
                {/* the shared dropdown (also on Enter Orders) stays 12px there; 10pt in this grid */}
                <div className="[&_button]:!text-data">
                <PrepOptionsDropdown
                  idBase={`so-prep-${line.tempId}`}
                  allowedOptions={allowedFor(line.item_id)}
                  selectedOptions={line.prep_options}
                  onChange={(prep) => changeLinePrep(line.tempId, line.item_id, prep)}
                  canTypeFee={false}
                />
                </div>
                <input
                  type="number" min={0}
                  value={line.quantity === 0 ? '' : line.quantity}
                  placeholder="0"
                  onChange={e => setLines(prev => prev.map(l => l.tempId === line.tempId ? { ...l, quantity: e.target.value === '' ? 0 : Number(e.target.value) } : l))}
                  onFocus={e => e.target.select()}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); focusItemSearch(); } }}
                  className={cn(
                    'w-full rounded border border-transparent bg-transparent px-1 py-0.5 text-right text-data tabular-nums font-medium',
                    'focus:border-primary focus:bg-background focus:outline-none hover:border-border',
                    '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none',
                  )}
                />
                <button type="button"
                  onClick={() => setLines(prev => prev.filter(l => l.tempId !== line.tempId))}
                  className="flex items-center justify-center rounded p-1 text-muted-foreground/40 hover:text-destructive transition-colors">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </>
        )}
      </div>

      </div> {/* end w-fit wrapper */}

      <CopyOrderSheet
        open={copyOpen}
        onOpenChange={setCopyOpen}
        title="Copy from order"
        customerName={selectedCustomer?.customer_name ?? ''}
        productionDate={todayIso()}
        startDate={todayIso()}
        startCode={selectedCode}
        productionCodes={codeOptions}
        items={copyItems}
        loadHeaders={loadCopyHeaders}
        loadLines={loadCopyLines}
        onCopy={handleCopy}
      />

      <AlertDialog open={deleteOpen} onOpenChange={(open) => { if (!isSaving) setDeleteOpen(open); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete standing order</AlertDialogTitle>
            <AlertDialogDescription>
              All lines of {selectedCustomer?.customer_name}&apos;s {codeOptions.find(o => o.value === selectedCode)?.label ?? selectedCode} standing
              order will be deleted for {deleteDays.join(', ')}. This cannot be undone. Orders already posted are not changed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isSaving}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={isSaving}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(e) => { e.preventDefault(); void deleteStandingOrder(); }}>
              {isSaving ? 'Deleting…' : 'Delete standing order'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {sidebarSlot && createPortal(
        <section aria-label="Customers with a standing order" className={SIDEBAR_DIVIDER}>
          <h2 className={cn('px-1', SIDEBAR_HEADER)}>
            {DOW_OPTIONS.find(o => o.value === selectedDow)?.label ?? selectedDow} {codeOptions.find(o => o.value === selectedCode)?.label ?? selectedCode}
          </h2>
          <div className="mt-1">
            {soCustomerIds && soRows.length === 0 && (
              <p className="px-1 text-data text-muted-foreground">No standing orders for this day and time.</p>
            )}
            {soRows.map(({ customer: c, heading, level }, i) => {
              const gap = level === 0 && i > 0 && 'mt-[6px]'; // a little space before each account (owner request 2026-12-03)
              const label = c.customer_number ? `${c.customer_number} - ${c.customer_name}` : c.customer_name;
              const isOpen = selectedCustomer?.customer_id === c.customer_id;
              return heading ? (
                <div key={c.customer_id} title={label}
                  className={cn('flex items-center truncate pr-1 leading-none text-muted-foreground', SIDEBAR_ROW, gap)}
                  style={{ paddingLeft: 4 + level * 12 }}>
                  <span className="truncate">{label}</span>
                </div>
              ) : (
                <button key={c.customer_id} type="button" title={label}
                  onClick={() => {
                    // unsaved changes ask Cancel / Leave without saving / Save first, as leaving the page does
                    if (isOpen) return;
                    const open = () => setSelectedCustomer(c);
                    if (confirmLeave(open)) open();
                  }}
                  aria-current={isOpen ? 'true' : undefined}
                  className={cn('flex w-full items-center gap-2 pr-1 text-left leading-none hover:bg-muted hover:text-primary', SIDEBAR_ROW, gap,
                    isOpen ? 'bg-muted font-semibold text-primary' : (c.customer_type ?? '').toUpperCase() === 'DEPARTMENT' ? 'text-foreground/70' : 'text-foreground')}
                  style={{ paddingLeft: 4 + level * 12 }}>
                  <span className="min-w-0 flex-1 truncate">{label}</span>
                  <span className="shrink-0 tabular-nums">{soCustomerIds?.get(c.customer_id) ?? 0}</span>
                </button>
              );
            })}
          </div>
        </section>,
        sidebarSlot,
      )}
    </div>
  );
}
