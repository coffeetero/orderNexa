'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { localDateIso } from '@/lib/date';
import { useBreadcrumbRecord, useNav, useNavGuard, useTrackRecent } from '@/components/layout/nav-context';
import { useDeepLinkId } from '@/lib/use-deep-link';
import type { CurrentRecord } from '@/lib/nav-records';
import { useRouter } from 'next/navigation';
import { Eraser, Gift, Save, Trash2 } from 'lucide-react';
import { HoverTip } from '@/components/bps/HoverTip';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { createClient } from '@/lib/supabase/client';
import {
  OrderHeaderRow,
  type CustomerOption,
  type DepartmentEventOption,
} from './OrderHeaderRow';
import { ItemEntryRow, type ItemEntryHandle } from './ItemEntryRow';
import { OrderLineGrid } from './OrderLineGrid';
import { resolveItemUnitPrice, useOrderEntryState } from './useOrderEntryState';
import { calcPrepFee, linePrepFee, prepKey, unpricedPrep, withRequiredPrep } from '@/lib/orders/prep-fees';
import { useOrderFocus } from './useOrderFocus';
import type {
  OrderEntryDraft,
  OrderEntryItem,
  OrderEntryLine,
  OrderHeaderListRow,
  OrderSavePayload,
  OrderSaveResult,
  PrepOption,
  ProductionCode,
} from '@/lib/types';
import { OrderPickSheet } from './OrderPickSheet';
import { CallUpPanel, type CallUpOrder, type CallUpRow } from './CallUpPanel';
import { AccountsWithOrdersPanel, type AccountOrder, type AccountWithOrders } from '@/components/bps/AccountsWithOrdersPanel';
import { ImportsWaitingPanel } from './ImportsWaitingPanel';
import { CopyOrderSheet, type CopyPick } from './CopyOrderSheet';
import { MoveOrderSheet, type MoveResult } from './MoveOrderSheet';
import { CustomerCommandPopup, type CustomerCommand } from './CustomerCommands';

function normalizeOrderHeaderRow(raw: Record<string, unknown>): OrderHeaderListRow | null {
  const order_id = Number(raw.order_id);
  if (!Number.isFinite(order_id)) return null;
  return {
    order_id,
    order_number: String(raw.order_number ?? ''),
    po_number:
      raw.po_number !== undefined && raw.po_number !== null
        ? String(raw.po_number)
        : null,
    production_date: String(raw.production_date ?? ''),
    production_code: String(raw.production_code ?? ''),
    department_event:
      raw.department_event !== undefined && raw.department_event !== null
        ? String(raw.department_event)
        : undefined,
    amount: Number(raw.amount ?? 0),
    total_quantity: Number(raw.total_quantity ?? 0),
    customer_id: Number(raw.customer_id ?? 0),
    import_status: raw.import_status !== undefined && raw.import_status !== null ? String(raw.import_status) : null,
    invoice_number: raw.invoice_number !== undefined && raw.invoice_number !== null ? String(raw.invoice_number) : null,
    customer_number:
      raw.customer_number !== undefined && raw.customer_number !== null
        ? String(raw.customer_number)
        : undefined,
    customer_name:
      raw.customer_name !== undefined && raw.customer_name !== null
        ? String(raw.customer_name)
        : undefined,
    top_customer_id:
      raw.top_customer_id !== undefined && raw.top_customer_id !== null
        ? Number(raw.top_customer_id)
        : undefined,
    top_customer_name:
      raw.top_customer_name !== undefined && raw.top_customer_name !== null
        ? String(raw.top_customer_name)
        : undefined,
    order_date:
      raw.order_date !== undefined && raw.order_date !== null
        ? String(raw.order_date)
        : undefined,
  };
}

function getErrorMessage(error: unknown, fallback: string): string {
  return typeof error === 'string' && error.trim().length > 0 ? error : fallback;
}

type OrderPickMode = 'customer-scoped' | 'global-search' | 'find';

function localToday(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function daysAfterToday(dateValue: string): number | null {
  const [year, month, day] = dateValue.split('-').map(Number);
  if (!year || !month || !day) return null;
  const today = localToday().split('-').map(Number);
  const targetDate = new Date(year, month - 1, day);
  const todayDate = new Date(today[0], today[1] - 1, today[2]);
  return Math.round((targetDate.getTime() - todayDate.getTime()) / 86_400_000);
}

function isDepartmentEventCustomer(customer: CustomerOption): boolean {
  const type = customer.customer_type?.trim().toUpperCase();
  return type === 'DEPARTMENT' || type === 'LOCATION';
}

function normalizeDepartmentEventText(value: string): string {
  return value.trim().toUpperCase();
}

function normalizePrepOptions(raw: unknown): PrepOption[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((option): option is Record<string, unknown> => (
      option !== null
      && typeof option === 'object'
      && typeof (option as Record<string, unknown>).value === 'string'
    ))
    .map((option) => {
      const value = String(option.value).trim();
      const label = typeof option.label === 'string' && option.label.trim()
        ? option.label.trim()
        : value;
      return typeof option.item_id === 'number' ? { item_id: option.item_id, value, label } : { value, label };
    })
    .filter((option) => option.value.length > 0);
}

/**
 * Stable fingerprint of what the user has actually entered. Compared with the fingerprint taken when an
 * order was loaded, it tells the navigation guard whether leaving would discard work.
 */
function draftSignature(d: OrderEntryDraft): string {
  return JSON.stringify([
    d.customer_id,
    d.department_event,
    d.po_number,
    d.production_date,
    d.production_code,
    d.delivery_amount,
    d.lines.map((l) => [l.item_id, l.quantity, l.unit_price, l.unit_discount, l.is_scored, Boolean(l.is_sample), (l.prep_options ?? []).map((o) => o.value)]),
  ]);
}

interface OrderEntryFormProps {
  mode: 'new' | 'edit';
  /** Provided in edit mode — the form fetches the order on mount. */
  orderId?: number;
  /** Pre-loaded initial draft — can be supplied by a server component to skip the first fetch. */
  initialData?: OrderEntryDraft;
  /** Tenant id pre-resolved server-side via fnd_tenants_get. */
  serverTenantId?: number;
  /** Customer list pre-loaded server-side. When non-empty, the client-side customer fetch is skipped. */
  serverCustomers?: CustomerOption[];
}

export function OrderEntryForm({
  mode,
  orderId,
  initialData,
  serverTenantId,
  serverCustomers,
}: OrderEntryFormProps) {
  const router = useRouter();
  const { touch: touchNav, sidebarSlot, confirmLeave } = useNav();

  // ── Session / tenant ───────────────────────────────────────────────────
  // Initialise directly from the server-passed value when available.
  const [tenantId, setTenantId] = useState<number | null>(serverTenantId ?? null);

  useEffect(() => {
    // Only run the client-side resolution if the server didn't supply a tenantId.
    if (serverTenantId !== undefined) return;
    const supabase = createClient();
    supabase.auth.getSession().then(({ data }) => {
      const tid = data.session?.user?.app_metadata?.tenant_id;
      if (typeof tid === 'number') {
        setTenantId(tid);
      } else if (typeof tid === 'string') {
        const parsed = parseInt(tid, 10);
        if (!isNaN(parsed)) setTenantId(parsed);
      }
    });
  }, [serverTenantId]);

  // ── Data loading ───────────────────────────────────────────────────────
  // Initialise customers directly when pre-loaded by the server.
  const [customers, setCustomers] = useState<CustomerOption[]>(serverCustomers ?? []);
  const [items, setItems] = useState<OrderEntryItem[]>([]);
  const [orderPickOpen, setOrderPickOpen] = useState(false);
  const [orderPickMode, setOrderPickMode] = useState<OrderPickMode>('customer-scoped');
  const [orderPickCandidates, setOrderPickCandidates] = useState<OrderHeaderListRow[]>([]);
  const [isLoadingOrderPickCandidates, setIsLoadingOrderPickCandidates] = useState(false);
  const [departmentEventOptions, setDepartmentEventOptions] = useState<DepartmentEventOption[]>([]);
  // Customers with an order in the selected production date + code (coloured and sorted first in the customer list)
  const [customerIdsWithOrders, setCustomerIdsWithOrders] = useState<Set<number>>(new Set());
  const [slotRefresh, setSlotRefresh] = useState(0);
  // Import status of the order on screen (imported orders wait for approval in Import Orders)
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [selectedDepartmentEventId, setSelectedDepartmentEventId] = useState<string | null>(null);
  const [isLoadingDepartmentEvents, setIsLoadingDepartmentEvents] = useState(false);
  const [productionCodes, setProductionCodes] = useState<{ value: string; label: string }[]>([]);
  const [isLoadingCustomers, setIsLoadingCustomers] = useState(false);
  const [isLoadingItems, setIsLoadingItems] = useState(false);
  const [itemsError, setItemsError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [productionDateBlockedOpen, setProductionDateBlockedOpen] = useState(false);
  const [shouldFocusItemWhenReady, setShouldFocusItemWhenReady] = useState(false);
  const productionDateBlockedOkRef = useRef<HTMLButtonElement | null>(null);

  const showStatusMessage = useCallback(
    (message: { text: string; type: 'success' | 'error' } | null) => {
      if (!message) {
        toast.dismiss();
        return;
      }

      if (message.type === 'success') {
        toast.success(message.text);
      } else {
        toast.error(message.text);
      }
    },
    [],
  );

  // ── State & focus ──────────────────────────────────────────────────────
  const {
    draft,
    setCustomer,
    setField,
    reset,
    loadOrder,
    addOrUpdateLine,
    addCopiedLines,
    updateLine,
    removeLine,
    zeroLinePrices,
    getLineQty,
  } = useOrderEntryState(initialData);

  // Unsaved-changes tracking for the navigation guard: fingerprint of the draft as last loaded/saved.
  const cleanSigRef = useRef<string | null>(initialData ? draftSignature(initialData) : null);
  const loadOrderClean = useCallback(
    (loaded: OrderEntryDraft) => {
      cleanSigRef.current = draftSignature(loaded);
      loadOrder(loaded);
    },
    [loadOrder],
  );

  const {
    customerInputRef,
    departmentEventInputRef,
    productionDateInputRef,
    productionCodeTriggerRef,
    itemInputRef,
    qtyRef,
    focusCustomer,
    focusDepartmentEvent,
    focusProductionCode,
    focusItem,
    focusQty,
    focusGridCell,
    registerGridCell,
  } = useOrderFocus();

  const [activeLineIndex, setActiveLineIndex] = useState<number | null>(null);

  useEffect(() => {
    focusCustomer();
  }, [focusCustomer]);

  const mapOrderToDraft = useCallback((data: Record<string, unknown>): OrderEntryDraft => {
    const lines = (Array.isArray(data.lines) ? data.lines : []).map((l: Record<string, unknown>) => ({
      tempId: String(l.order_line_id ?? crypto.randomUUID()),
      order_id: l.order_id as number,
      order_line_id: l.order_line_id as number,
      item_id: l.item_id as number,
      item_number: (l.item_number as string) ?? '',
      item_description: (l.item_description as string) ?? '',
      allowed_prep_options: normalizePrepOptions(l.allowed_prep_options),
      prep_options: normalizePrepOptions(l.prep_options),
      is_scored: Boolean(l.is_scored),
      can_score: Boolean(l.can_score),
      quantity: Number(l.quantity ?? 0),
      unit_price: Number(l.unit_price ?? 0),
      unit_discount: Number(l.unit_discount ?? 0),
      extended_amount: Number(l.extended_amount ?? 0),
      prep_fee: Number(l.prep_fee ?? 0),
      prep_fee_typed: Boolean(l.prep_fee_typed),
      is_sample: Boolean(l.is_sample),
    }));
    const totalAmount = lines.reduce(
      (s: number, l: { extended_amount: number }) => s + l.extended_amount,
      0,
    );
    return {
      order_id: data.order_id as number,
      order_number: (data.order_number as string) ?? '',
      po_number: (data.po_number as string) ?? '',
      customer_id: (data.customer_id as number) ?? null,
      customer_name: (data.customer_name as string) ?? '',
      department_event: (data.department_event as string) ?? '',
      customer_credit: 0,
      order_date: (data.order_date as string) ?? localDateIso(),
      production_date: (data.production_date as string) ?? localDateIso(),
      production_code: (data.production_code as string) ?? '',
      delivery_amount: Number(data.delivery_amount ?? 0),
      total_amount: totalAmount,
      invoice_number: (data.invoice_number as string | null) ?? null,
      invoice_status: (data.invoice_status as string | undefined) ?? undefined,
      lines,
    };
  }, []);

  /** Serializes slot lookups so rapid header changes don't apply stale results. */
  const slotLookupGenerationRef = useRef(0);
  const orderPickLookupGenerationRef = useRef(0);
  const suppressNextSlotLookupRef = useRef(false);

  const getDefaultDepartmentEvent = useCallback(
    (customerId: number | null): string => {
      if (customerId == null) return '';
      const customer = customers.find((candidate) => candidate.customer_id === customerId);
      if (!customer) return '';

      return isDepartmentEventCustomer(customer) ? customer.customer_name.toUpperCase() : 'ORDER';
    },
    [customers],
  );

  const departmentEventListRequestKey = [
    draft.customer_id ?? 'none',
    draft.production_date,
    draft.production_code,
  ].join('|');

  const loadOrderById = useCallback(
    async (
      targetOrderId: number,
      opts?: { generation?: number; preserveSelectedCustomer?: boolean },
    ) => {
      if (!tenantId || !targetOrderId) return;
      const gen = opts?.generation;
      const selectedCustomerId = draft.customer_id;
      const selectedCustomerName = draft.customer_name;
      showStatusMessage(null);
      let response: Response;
      try {
        response = await fetch(
          `/api/orders?tenant_id=${tenantId}&order_id=${targetOrderId}&headers_only=false`,
        );
      } catch {
        showStatusMessage({ text: 'Could not load order lines. Network request failed.', type: 'error' });
        return;
      }

      const json = (await response.json().catch(() => ({}))) as {
        data?: Record<string, unknown> | null;
        error?: unknown;
      };
      if (!response.ok || json.error) {
        showStatusMessage({
          text: getErrorMessage(json.error, 'Could not load order lines.'),
          type: 'error',
        });
        return;
      }
      if (!json.data || typeof json.data !== 'object') {
        showStatusMessage({ text: 'Order detail was empty; no lines were loaded.', type: 'error' });
        return;
      }
      if (gen !== undefined && gen !== slotLookupGenerationRef.current) return;
      const loadedDraft = mapOrderToDraft(json.data);
      setImportStatus(typeof json.data.import_status === 'string' ? json.data.import_status : null);
      if (opts?.preserveSelectedCustomer && selectedCustomerId !== null) {
        loadedDraft.customer_id = selectedCustomerId;
        loadedDraft.customer_name = selectedCustomerName;
      }
      loadOrderClean(loadedDraft);
      setActiveLineIndex(null);
      setShouldFocusItemWhenReady(true);
    },
    [tenantId, draft.customer_id, draft.customer_name, loadOrderClean, mapOrderToDraft, showStatusMessage],
  );

  // ── Load production codes (om_production_codes), default draft.production_code ───────────
  useEffect(() => {
    if (tenantId === null) return;
    fetch(`/api/production-codes?tenant_id=${tenantId}`)
      .then((r) => r.json())
      .then(({ data }: { data?: { value: string; label: string }[] }) => {
        const codes = data ?? [];
        setProductionCodes(codes);
        if (codes.length > 0) {
          setField('production_code', codes[0].value);
        }
      })
      .catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);

  // ── Fetch customers when tenantId is ready ─────────────────────────────
  // Skip only if the server already returned a non-empty list; an empty array may mean the RSC
  // fetch failed (e.g. host/cookie) and the browser can still call the same API with session cookies.
  useEffect(() => {
    if (serverCustomers !== undefined && serverCustomers.length > 0) return;
    if (tenantId === null) return;
    setIsLoadingCustomers(true);
    fetch(`/api/customers?tenant_id=${tenantId}&hierarchy=true&active=true`)
      .then((r) => r.json())
      .then(({ data }) => {
        if (Array.isArray(data)) setCustomers(data as CustomerOption[]);
      })
      .finally(() => setIsLoadingCustomers(false));
  }, [tenantId, serverCustomers]);

  // ── Fetch items when customer changes ──────────────────────────────────
  useEffect(() => {
    if (tenantId === null) return;
    const customerIdForRequest = draft.customer_id;
    setIsLoadingItems(true);
    setItemsError(null);
    const params = new URLSearchParams({ tenant_id: String(tenantId) });
    if (customerIdForRequest) params.set('customer_id', String(customerIdForRequest));
    // Prices follow the delivery date, which comes from the production date and code.
    if (draft.production_date) params.set('production_date', draft.production_date);
    if (draft.production_code) params.set('production_code', draft.production_code);
    // Only the latest request counts: an earlier one (e.g. before the customer was chosen, with no prices) may answer last.
    let stale = false;
    fetch(`/api/items?${params}`)
      .then((r) => r.json())
      .then(({ data, error }) => {
        if (stale) return;
        if (error) {
          setItemsError(error as string);
          return;
        }
        if (Array.isArray(data)) setItems(data as OrderEntryItem[]);
      })
      .finally(() => {
        if (!stale) setIsLoadingItems(false);
      });
    return () => { stale = true; };
  }, [tenantId, draft.customer_id, draft.production_date, draft.production_code]);

  // ── Prep fees on screen: each option's fee and unit factor come with the items; the database works the fee out
  // again when the order is saved. Prep option items themselves are never offered in item search.
  const itemById = useMemo(() => new Map(items.map((i) => [i.item_id, i])), [items]);
  const searchItems = useMemo(() => items.filter((i) => !i.is_prep_option), [items]);
  const lineCalcFees = useMemo(() => draft.lines.map((l) => {
    const item = itemById.get(l.item_id);
    return item ? calcPrepFee(item.allowed_prep_options, l.prep_options, l.quantity, l.is_sample) : (l.prep_fee ?? 0);
  }), [draft.lines, itemById]);
  // a fee staff typed replaces the calculated one (owner 2026-12-01)
  const lineFees = useMemo(() => draft.lines.map((l, i) => linePrepFee(lineCalcFees[i], l)), [draft.lines, lineCalcFees]);
  const lineUnpriced = useMemo(() => draft.lines.map((l) => {
    const item = itemById.get(l.item_id);
    return item ? unpricedPrep(item.allowed_prep_options, l.prep_options).map((o) => o.label) : [];   // names: codes may be plain numbers
  }), [draft.lines, itemById]);
  const prepTotal = lineFees.reduce((sum, fee) => sum + fee, 0);

  // Staff type a line's prep fee (null = back to the calculated one).
  const handlePrepFeeType = useCallback((tempId: string, fee: number | null) => {
    updateLine(tempId, fee === null ? { prep_fee_typed: false } : { prep_fee: fee, prep_fee_typed: true });
  }, [updateLine]);

  // An option not in the pricing book was just chosen: put the cursor in that line's Prep Fee to type the fee.
  const [focusFee, setFocusFee] = useState<{ tempId?: string; itemId?: number; key?: string; labels: string } | null>(null);
  useEffect(() => {
    if (!focusFee) return;
    const line = focusFee.tempId
      ? draft.lines.find((l) => l.tempId === focusFee.tempId)
      : draft.lines.find((l) => l.item_id === focusFee.itemId && prepKey(l.prep_options) === focusFee.key);
    if (!line) return;
    requestAnimationFrame(() => {
      setFocusFee(null);
      const el = document.getElementById(`prep-fee-${line.tempId}`) as HTMLInputElement | null;
      el?.focus();
      el?.select();
    });
    const id = `prep-fee-${line.tempId}`;
    toast.warning(`${focusFee.labels} is not in this customer's pricing book: type the fee for the line.`, { id });   // one toast per line
  }, [focusFee, draft.lines]);

  // A line's prep options change: refused when the same item already has a line with those options
  const [prepConflict, setPrepConflict] = useState<string | null>(null);
  const handlePrepChange = useCallback((tempId: string, next: PrepOption[]) => {
    const line = draft.lines.find((l) => l.tempId === tempId);
    if (!line) return;
    const dup = draft.lines.find((l) => l.tempId !== tempId && l.item_id === line.item_id && prepKey(l.prep_options) === prepKey(next));
    if (dup) {
      setPrepConflict(`${line.item_description} with ${next.length ? next.map((o) => o.label).join(', ') : 'no prep'} is already on the order (quantity ${dup.quantity}). Change that line's quantity instead.`);
      return;
    }
    updateLine(tempId, { prep_options: next });
    const item = itemById.get(line.item_id);
    const added = item ? unpricedPrep(item.allowed_prep_options, next).filter((o) => !line.prep_options.some((p) => p.value === o.value)) : [];
    if (added.length > 0 && !line.prep_fee_typed) setFocusFee({ tempId, labels: added.map((o) => o.label).join(', ') });
  }, [draft.lines, updateLine, itemById]);

  useEffect(() => {
    if (!shouldFocusItemWhenReady || isLoadingItems || orderPickOpen) return;
    if (draft.customer_id == null || !draft.order_number) return;
    setShouldFocusItemWhenReady(false);
    requestAnimationFrame(() => focusItem());
  }, [
    shouldFocusItemWhenReady,
    isLoadingItems,
    orderPickOpen,
    draft.customer_id,
    draft.order_number,
    focusItem,
  ]);

  const fetchOrderHeaders = useCallback(
    async (customerId: number | null, productionCode?: string, accountFamily = false): Promise<OrderHeaderListRow[]> => {
      if (!tenantId || !draft.production_date) return [];

      const qs = new URLSearchParams({
        tenant_id: String(tenantId),
        production_date: draft.production_date,
        headers_only: 'true',
      });
      // Only filter by production_code when explicitly provided (omit for broad searches)
      const code = productionCode ?? draft.production_code;
      if (code) qs.set('production_code', code);
      if (customerId !== null) {
        qs.set('customer_id', String(customerId));
        if (accountFamily) qs.set('account_family', 'true');
      }

      const response = await fetch(`/api/orders?${qs}`);
      const ordJson = (await response.json()) as { data: unknown; error?: string };
      if (!response.ok || ordJson.error) {
        throw new Error(getErrorMessage(ordJson.error, 'Could not find existing orders.'));
      }

      const rawRows = Array.isArray(ordJson.data) ? ordJson.data : [];
      const rows: OrderHeaderListRow[] = [];
      for (const item of rawRows) {
        if (item && typeof item === 'object') {
          const row = normalizeOrderHeaderRow(item as Record<string, unknown>);
          if (row) rows.push(row);
        }
      }
      return rows;
    },
    [tenantId, draft.production_date, draft.production_code],
  );

  // ── Customers with orders in the selected slot (refreshed when the slot changes and after each save) ──
  useEffect(() => {
    if (!tenantId || !draft.production_date || !draft.production_code) { setCustomerIdsWithOrders(new Set()); return; }
    let cancelled = false;
    fetchOrderHeaders(null, draft.production_code)
      .then((rows) => { if (!cancelled) setCustomerIdsWithOrders(new Set(rows.map((r) => r.customer_id))); })
      .catch(() => { if (!cancelled) setCustomerIdsWithOrders(new Set()); });
    return () => { cancelled = true; };
  }, [tenantId, draft.production_date, draft.production_code, slotRefresh, fetchOrderHeaders]);

  useEffect(() => { if (!draft.order_id) setImportStatus(null); }, [draft.order_id]);


  const handleDepartmentEventListRequest = useCallback(async () => {
    if (!tenantId || !draft.customer_id || !draft.production_date) {
      setDepartmentEventOptions([]);
      setSelectedDepartmentEventId(null);
      return;
    }
    if (mode === 'edit' && orderId != null) return;
    if (suppressNextSlotLookupRef.current) {
      suppressNextSlotLookupRef.current = false;
      return;
    }

    const generation = ++slotLookupGenerationRef.current;
    setIsLoadingDepartmentEvents(true);
    showStatusMessage(null);

    // Clear the slot while the list loads.
    setDepartmentEventOptions([]);
    setSelectedDepartmentEventId(null);
    setField('order_number', 'New Order');
    setField('po_number', '');
    setField('order_ref', 'New Order');
    setField('order_id', undefined);
    setField('lines', []);
    setField('total_amount', 0);
    setOrderPickOpen(false);

    // One sorted list: every department/event this customer ordered under in the last 8 days (any production time),
    // plus today's orders for this production time, which show their amount and open the order when picked.
    try {
      const recentQs = new URLSearchParams({
        tenant_id: String(tenantId),
        customer_id: String(draft.customer_id),
        production_date: draft.production_date,
        department_events_only: 'true',
      });
      const [existingRows, recentJson] = await Promise.all([
        fetchOrderHeaders(draft.customer_id),
        fetch(`/api/orders?${recentQs}`).then((r) => r.json() as Promise<{ data?: { department_event: string | null }[] }>),
      ]);
      if (generation !== slotLookupGenerationRef.current) return;
      const existingOptions: DepartmentEventOption[] = existingRows.map((r) => ({
        id: String(r.order_id),
        order_id: r.order_id,
        order_number: r.order_number ?? null,
        department_event: (r.department_event || getDefaultDepartmentEvent(draft.customer_id)).toUpperCase(),
        total_quantity: r.total_quantity ?? 0,
        amount: r.amount ?? 0,
        is_new: false,
        import_status: r.import_status ?? null,
        invoice_number: r.invoice_number ?? null,
      }));
      const withOrders = new Set(existingOptions.map((o) => o.department_event));
      const recentOptions: DepartmentEventOption[] = Array.from(new Set(
        (recentJson.data ?? []).map((r) => (r.department_event ?? '').trim().toUpperCase()).filter(Boolean),
      ))
        .filter((dept) => !withOrders.has(dept))
        .map((dept) => ({ id: `new:${dept}`, order_id: null, order_number: null, department_event: dept, total_quantity: 0, amount: 0, is_new: true }));
      // The departments set up as customers are always offered: for an account or site, the departments under it; for a
      // department, all of its parent's departments (itself included, already filled in as the default).
      const selected = customers.find((c) => c.customer_id === draft.customer_id);
      const familyParentId = selected
        ? (isDepartmentEventCustomer(selected) ? selected.customer_parent_id : selected.customer_id)
        : null;
      const departmentNames = customers
        .filter((c) => familyParentId !== null && c.customer_parent_id === familyParentId && isDepartmentEventCustomer(c))
        .map((c) => normalizeDepartmentEventText(c.customer_name));
      if (selected && isDepartmentEventCustomer(selected)) departmentNames.push(normalizeDepartmentEventText(selected.customer_name));
      for (const name of departmentNames) {
        if (!name || withOrders.has(name) || recentOptions.some((o) => o.department_event === name)) continue;
        recentOptions.push({ id: `new:${name}`, order_id: null, order_number: null, department_event: name, total_quantity: 0, amount: 0, is_new: true });
      }
      // The day's existing orders first, then the other departments/events, each alphabetically.
      setDepartmentEventOptions([...existingOptions, ...recentOptions].sort((a, b) => Number(a.is_new) - Number(b.is_new) || a.department_event.localeCompare(b.department_event)));
    } catch {
      // silently ignore — the field still takes typed text
    } finally {
      if (generation === slotLookupGenerationRef.current) {
        setIsLoadingDepartmentEvents(false);
      }
    }
  }, [
    tenantId,
    draft.customer_id,
    draft.production_date,
    customers,
    getDefaultDepartmentEvent,
    fetchOrderHeaders,
    mode,
    orderId,
    setField,
    showStatusMessage,
  ]);

  // ── Load existing order in edit mode ──────────────────────────────────
  useEffect(() => {
    if (mode !== 'edit' || !orderId || !tenantId || initialData) return;
    fetch(`/api/orders?tenant_id=${tenantId}&order_id=${orderId}&headers_only=false`)
      .then((r) => r.json())
      .then(({ data, error }) => {
        if (error) {
          showStatusMessage({
            text: getErrorMessage(error, 'Could not load order lines.'),
            type: 'error',
          });
          return;
        }
        if (!data || typeof data !== 'object') {
          showStatusMessage({ text: 'Order detail was empty; no lines were loaded.', type: 'error' });
          return;
        }
        loadOrderClean(mapOrderToDraft(data as Record<string, unknown>));
      })
      .catch(() => {
        showStatusMessage({ text: 'Could not load order lines. Network request failed.', type: 'error' });
      });
  }, [mode, orderId, tenantId, initialData, loadOrderClean, mapOrderToDraft, showStatusMessage]);

  // ── Focus on initial load ──────────────────────────────────────────────
  useEffect(() => {
    if (mode === 'new') {
      focusCustomer();
    } else {
      focusItem();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!productionDateBlockedOpen) return;
    requestAnimationFrame(() => productionDateBlockedOkRef.current?.focus());
  }, [productionDateBlockedOpen]);

  // ── Event handlers ─────────────────────────────────────────────────────

  const handleSearchExistingOrders = useCallback(async () => {
    if (!tenantId || !draft.production_date) return;
    const generation = ++orderPickLookupGenerationRef.current;
    showStatusMessage(null);
    setOrderPickCandidates([]);
    setOrderPickMode('global-search');
    setOrderPickOpen(true);
    setIsLoadingOrderPickCandidates(true);
    try {
      // Search uses the selected production slot: date + production code; with a customer entered (account,
      // department or site), only that account's orders (account, departments and sites).
      const rows = await fetchOrderHeaders(draft.customer_id ?? null, undefined, true);
      if (generation !== orderPickLookupGenerationRef.current) return;
      if (rows.length === 0) {
        setOrderPickCandidates([]);
        return;
      }

      setOrderPickMode('global-search');
      setOrderPickCandidates(rows);
      setOrderPickOpen(true);
    } catch (error) {
      if (generation !== orderPickLookupGenerationRef.current) return;
      showStatusMessage({
        text: error instanceof Error ? error.message : 'Could not find existing orders.',
        type: 'error',
      });
    } finally {
      if (generation === orderPickLookupGenerationRef.current) {
        setIsLoadingOrderPickCandidates(false);
      }
    }
  }, [tenantId, draft.production_date, draft.customer_id, fetchOrderHeaders, showStatusMessage]);

  const handleOrderPickOpenChange = useCallback((nextOpen: boolean) => {
    if (!nextOpen) {
      orderPickLookupGenerationRef.current += 1;
      setIsLoadingOrderPickCandidates(false);
      requestAnimationFrame(() => focusCustomer());
    }
    setOrderPickOpen(nextOpen);
  }, [focusCustomer]);

  const handleCustomerChange = useCallback(
    (customer: CustomerOption | null) => {
      setShouldFocusItemWhenReady(false);
      setCustomer(customer?.customer_id ?? null, customer?.customer_name ?? '');
      // A department fills in its own name (Enter then opens its order for the slot, or starts one); otherwise left empty
      // for the clerk to type. Enter on a blank field uses the default event.
      setField('department_event', customer && isDepartmentEventCustomer(customer) ? normalizeDepartmentEventText(customer.customer_name) : '');
      setDepartmentEventOptions([]);
      setSelectedDepartmentEventId(null);
      setIsLoadingDepartmentEvents(false);
      setField('order_number', '');
      setField('po_number', '');
      setField('order_ref', '');
      setField('order_id', undefined);
      setField('lines', []);
      setField('total_amount', 0);
    },
    [setCustomer, setField],
  );

  // ── Sidebar / breadcrumb integration ───────────────────────────────────
  const customerRecord = useMemo<CurrentRecord | null>(() => {
    if (!draft.customer_id || !draft.customer_name) return null;
    const number = customers.find((c) => c.customer_id === draft.customer_id)?.customer_number;
    return {
      type: 'customer',
      key: String(draft.customer_id),
      label: number ? `${number} · ${draft.customer_name}` : draft.customer_name,
    };
  }, [customers, draft.customer_id, draft.customer_name]);

  const orderRecord = useMemo<CurrentRecord | null>(
    () =>
      draft.order_id && draft.order_number
        ? {
            type: 'order',
            key: String(draft.order_id),
            label: [draft.order_number, draft.customer_name].filter(Boolean).join(' · '),
          }
        : null,
    [draft.order_id, draft.order_number, draft.customer_name],
  );

  useBreadcrumbRecord(orderRecord ?? customerRecord);
  useTrackRecent(customerRecord);
  useTrackRecent(orderRecord);
  useNavGuard(draft.lines.length > 0 && draftSignature(draft) !== cleanSigRef.current);

  // /orders?customer=ID (from the sidebar): select that customer exactly as if it was picked in the combobox.
  useDeepLinkId('customer', mode === 'new' && tenantId !== null && customers.length > 0, (id) => {
    const customer = customers.find((c) => c.customer_id === id);
    if (!customer) return;
    handleCustomerChange(customer);
    focusDepartmentEvent();
  });

  const warnIfExistingOrderLoaded = useCallback(() => {
    if (!draft.order_id) return false;
    window.alert('Save any changes before changing production date or production code.');
    return true;
  }, [draft.order_id]);

  const handleProductionDateChange = useCallback(
    (value: string) => {
      const daysAhead = daysAfterToday(value);
      if (daysAhead !== null && daysAhead > 7) {
        setProductionDateBlockedOpen(true);
        return;
      }
      if (warnIfExistingOrderLoaded()) return;
      setDepartmentEventOptions([]);
      setSelectedDepartmentEventId(null);
      setIsLoadingDepartmentEvents(false);
      setField('production_date', value);
    },
    [setField, warnIfExistingOrderLoaded],
  );

  const handleProductionCodeChange = useCallback(
    (value: ProductionCode) => {
      if (warnIfExistingOrderLoaded()) return;
      setDepartmentEventOptions([]);
      setSelectedDepartmentEventId(null);
      setIsLoadingDepartmentEvents(false);
      setField('production_code', value);
    },
    [setField, warnIfExistingOrderLoaded],
  );

  const handleDepartmentEventInputChange = useCallback(
    (value: string) => {
      setSelectedDepartmentEventId(null);
      setField('department_event', value.toUpperCase());
    },
    [setField],
  );

  // Department/Event + Enter: the typed text is looked up in this customer's orders for the production date and code.
  // Exact event (ignoring case and spaces) → that order; else one order containing the text → that order; several → list
  // them with "new order" first; none → a new order with the text. Blank → a new order with the default event.
  const startNewOrderWithEvent = useCallback(
    (value: string) => {
      setSelectedDepartmentEventId(null);
      setField('department_event', value.toUpperCase());
      setField('order_id', undefined);
      setField('order_number', 'New Order');
      setField('po_number', '');
      setField('order_ref', 'New Order');
      setImportStatus(null);
      setShouldFocusItemWhenReady(true);
    },
    [setField],
  );

  const handleDepartmentEventCommit = useCallback(
    async (value: string) => {
      const norm = (v: string) => v.toUpperCase().replace(/\s+/g, ' ').trim();
      // Blank → the default event; either way an existing order with that event for the slot is opened.
      const text = norm(value) || norm(getDefaultDepartmentEvent(draft.customer_id));
      if (!text || !draft.customer_id) { startNewOrderWithEvent(text); return; }
      let rows: OrderHeaderListRow[] = [];
      try { rows = (await fetchOrderHeaders(draft.customer_id)).filter((r) => r.department_event); }
      catch { startNewOrderWithEvent(text); return; }
      const toOption = (r: OrderHeaderListRow): DepartmentEventOption => ({
        id: String(r.order_id), order_id: r.order_id, order_number: r.order_number ?? null,
        department_event: (r.department_event ?? '').toUpperCase(), total_quantity: r.total_quantity ?? 0,
        amount: r.amount ?? 0, is_new: false, import_status: r.import_status ?? null,
      });
      const exact = rows.find((r) => norm(r.department_event ?? '') === text);
      const contains = exact ? [exact] : rows.filter((r) => norm(r.department_event ?? '').includes(text));
      if (contains.length === 1) { handleDepartmentEventSelectRef.current?.(toOption(contains[0])); return; }
      if (contains.length === 0) { startNewOrderWithEvent(text); return; }
      const newOption: DepartmentEventOption = {
        id: `new:${text}`, order_id: null, order_number: null, department_event: text, total_quantity: 0, amount: 0, is_new: true,
      };
      // nothing from a previously opened order stays on screen while the clerk picks
      startNewOrderWithEvent(text);
      setShouldFocusItemWhenReady(false);
      setField('lines', []);
      setField('total_amount', 0);
      setDepartmentEventOptions([newOption, ...contains.map(toOption)]);
      showStatusMessage({ text: `${contains.length} orders match "${text}". Pick one with the arrow keys, or the first line for a new order.`, type: 'success' });
    },
    [draft.customer_id, fetchOrderHeaders, getDefaultDepartmentEvent, setField, showStatusMessage, startNewOrderWithEvent],
  );

  const handleDepartmentEventSelect = useCallback(
    (option: DepartmentEventOption | null) => {
      if (!option) {
        setSelectedDepartmentEventId(null);
        setField('department_event', '');
        setField('order_id', undefined);
        setField('order_number', 'New Order');
        setField('po_number', '');
        setField('order_ref', 'New Order');
        setField('lines', []);
        setField('total_amount', 0);
        return;
      }

      setSelectedDepartmentEventId(option.id);
      setField('department_event', option.department_event.toUpperCase());

      if (option.is_new || option.order_id === null) {
        setField('order_id', undefined);
        setField('order_number', 'New Order');
        setField('po_number', '');
        setField('order_ref', 'New Order');
        setField('lines', []);
        setField('total_amount', 0);
        setShouldFocusItemWhenReady(true);
        return;
      }

      suppressNextSlotLookupRef.current = true;
      setField('order_id', option.order_id);
      setField('order_number', option.order_number ?? '');
      setField('po_number', '');
      setField('order_ref', option.order_number ?? '');
      void loadOrderById(option.order_id, {
        preserveSelectedCustomer: true,
      });
    },
    [loadOrderById, setField],
  );

  const handleDepartmentEventSelectRef = useRef<((option: DepartmentEventOption | null) => void) | null>(null);
  handleDepartmentEventSelectRef.current = handleDepartmentEventSelect;

  // An item no pricing book prices on the delivery date: ask before adding it (the price can then be typed, or left at 0).
  const [unpricedPrompt, setUnpricedPrompt] = useState<{ item: OrderEntryItem; quantity: number; prep: PrepOption[] } | null>(null);

  const addItemLine = useCallback(
    (item: OrderEntryItem, quantity: number, prep: PrepOption[]) => {
      const tempId = addOrUpdateLine(item, quantity, prep);
      // one line per item and prep options: the same item with the same prep options is that line
      const lineIndex = draft.lines.findIndex((l) => l.item_id === item.item_id && prepKey(l.prep_options) === prepKey(prep));
      if (lineIndex >= 0 && draft.lines[lineIndex].quantity !== quantity) {
        const prepText = prep.length ? prep.map((o) => o.label).join(', ') : 'no prep';
        showStatusMessage({
          text: `${item.item_name} · ${prepText} was already on the order: quantity changed from ${draft.lines[lineIndex].quantity} to ${quantity}.`,
          type: 'success',
        });
      }
      const nextIndex = lineIndex >= 0 ? lineIndex : draft.lines.length;
      setActiveLineIndex(nextIndex);
      // Return focus to item search for the next entry
      focusItem();
      // Small delay to let state update first
      requestAnimationFrame(() => {
        const updatedIndex = nextIndex;
        // If new line, it's appended; highlight it for a moment
        setActiveLineIndex(updatedIndex);
      });
    },
    [addOrUpdateLine, draft.lines, focusItem, showStatusMessage],
  );

  // ── Line picked into the entry fields (owner 2026-12-05): Up / Down in an empty-list item box, or a click on a line.
  // Enter then changes that line (quantity and prep options) instead of adding one.
  const entryRef = useRef<ItemEntryHandle>(null);
  const [editingTempId, setEditingTempId] = useState<string | null>(null);
  const selectLine = useCallback((index: number, focusQty = false) => {
    const line = draft.lines[index];
    const item = line ? itemById.get(line.item_id) : undefined;
    if (!line || !item) return;
    setActiveLineIndex(index);
    setEditingTempId(line.tempId);
    entryRef.current?.fill(item, line.quantity, line.prep_options, focusQty);
    document.querySelector(`[data-line-index="${index}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [draft.lines, itemById]);
  const handleLineStep = useCallback((direction: 1 | -1, fromQty = false) => {
    const n = draft.lines.length;
    if (n === 0) return;
    const next = activeLineIndex === null ? (direction > 0 ? 0 : n - 1) : Math.min(Math.max(activeLineIndex + direction, 0), n - 1);
    selectLine(next, fromQty);
  }, [draft.lines.length, activeLineIndex, selectLine]);
  const handleLineClick = useCallback((index: number, inCell: boolean) => {
    selectLine(index);
    if (!inCell) focusItem();   // a click in a cell keeps editing there
  }, [selectLine, focusItem]);

  // An item picked from the list that is already on the order picks its first line (owner 2026-12-05); the arrows in
  // Item reach its other lines. Returns true when a line was picked (the entry row then takes that line's values).
  const handleItemPicked = useCallback((item: OrderEntryItem): boolean => {
    const index = draft.lines.findIndex((l) => l.item_id === item.item_id);
    if (index < 0) { setEditingTempId(null); return false; }
    selectLine(index, true);
    return true;
  }, [draft.lines, selectLine]);

  /** Changes a picked line's quantity and prep options, then picks the next line (Up in Qty: the previous one), cursor in its Qty. */
  const changeLine = useCallback(
    (tempId: string, item: OrderEntryItem, quantity: number, nextPrep: PrepOption[], direction: 1 | -1 = 1) => {
      const editing = draft.lines.find((l) => l.tempId === tempId);
      if (!editing) return;
      {
        if (prepKey(nextPrep) !== prepKey(editing.prep_options)) {
          const dup = draft.lines.find((l) => l.tempId !== editing.tempId && l.item_id === item.item_id && prepKey(l.prep_options) === prepKey(nextPrep));
          if (dup) {
            setPrepConflict(`${item.item_name} with ${nextPrep.length ? nextPrep.map((o) => o.label).join(', ') : 'no prep'} is already on the order (quantity ${dup.quantity}). Change that line's quantity instead.`);
            focusItem();
            return;
          }
          handlePrepChange(editing.tempId, nextPrep);
        }
        updateLine(editing.tempId, { quantity });
        // on to the next line, cursor in its Qty (owner 2026-12-05); after the last line, back to Item for a new entry.
        // After a frame: the entry row clears itself once this returns.
        const index = draft.lines.findIndex((l) => l.tempId === editing.tempId);
        const target = index + direction;
        if (index >= 0 && target >= 0 && target < draft.lines.length) {
          requestAnimationFrame(() => selectLine(target, true));
        } else if (direction < 0) {
          requestAnimationFrame(() => selectLine(index, true));   // first line: stay on it
        } else {
          focusItem();
        }
      }
    },
    [draft.lines, handlePrepChange, updateLine, focusItem, selectLine],
  );

  /** Adds a line for the item (or updates the line with the same item and prep options). */
  const addNewLine = useCallback(
    (item: OrderEntryItem, quantity: number, prep: PrepOption[]) => {
      const alreadyOnOrder = draft.lines.some((l) => l.item_id === item.item_id);
      if (draft.customer_id !== null && item.in_pricebook === false && !alreadyOnOrder) {
        setUnpricedPrompt({ item, quantity, prep });
        return;
      }
      addItemLine(item, quantity, prep);
      const notInBook = unpricedPrep(item.allowed_prep_options, prep);
      const existing = draft.lines.find((l) => l.item_id === item.item_id && prepKey(l.prep_options) === prepKey(prep));
      if (notInBook.length > 0 && !existing?.prep_fee_typed) {
        setFocusFee({ itemId: item.item_id, key: prepKey(prep), labels: notInBook.map((o) => o.label).join(', ') });
      }
    },
    [addItemLine, draft.customer_id, draft.lines],
  );

  // Prep options changed on a picked line: change that line, or add a new one (owner 2026-12-05)?
  const [lineOrNew, setLineOrNew] = useState<{ tempId: string; item: OrderEntryItem; quantity: number; prep: PrepOption[]; nextPrep: PrepOption[]; direction: 1 | -1 } | null>(null);

  const handleItemCommit = useCallback(
    (item: OrderEntryItem, quantity: number, prep: PrepOption[], direction: 1 | -1 = 1) => {
      const editing = editingTempId ? draft.lines.find((l) => l.tempId === editingTempId && l.item_id === item.item_id) : undefined;
      setEditingTempId(null);
      if (!editing) { addNewLine(item, quantity, prep); return; }
      const nextPrep = withRequiredPrep(prep, item.allowed_prep_options ?? []);
      if (prepKey(nextPrep) !== prepKey(editing.prep_options)) {
        setLineOrNew({ tempId: editing.tempId, item, quantity, prep, nextPrep, direction });
        return;
      }
      changeLine(editing.tempId, item, quantity, nextPrep, direction);
    },
    [draft.lines, editingTempId, addNewLine, changeLine],
  );

  // ── Copy order: this customer's past orders; checked lines are added to this order ──
  const [copyOpen, setCopyOpen] = useState(false);

  const loadCopyHeaders = useCallback(
    async (productionDate: string, productionCode: string): Promise<OrderHeaderListRow[]> => {
      if (!tenantId || draft.customer_id === null) return [];
      const qs = new URLSearchParams({
        tenant_id: String(tenantId),
        production_date: productionDate,
        customer_id: String(draft.customer_id),
        headers_only: 'true',
      });
      if (productionCode) qs.set('production_code', productionCode);
      const response = await fetch(`/api/orders?${qs}`);
      const json = (await response.json()) as { data: unknown; error?: string };
      if (!response.ok || json.error) throw new Error(getErrorMessage(json.error, 'Could not load past orders.'));
      // A department's orders are stored under its parent with the department as Department/Event: keep only those.
      const selected = customers.find((c) => c.customer_id === draft.customer_id);
      const department = selected && isDepartmentEventCustomer(selected) ? normalizeDepartmentEventText(selected.customer_name) : null;
      return (Array.isArray(json.data) ? json.data : [])
        .map((r) => (r && typeof r === 'object' ? normalizeOrderHeaderRow(r as Record<string, unknown>) : null))
        .filter((r): r is OrderHeaderListRow => r !== null && r.order_id !== draft.order_id
          && (!department || normalizeDepartmentEventText(r.department_event ?? '').startsWith(department)));
    },
    [tenantId, draft.customer_id, draft.order_id, customers],
  );

  const loadCopyLines = useCallback(
    async (orderId: number): Promise<OrderEntryLine[]> => {
      const response = await fetch(`/api/orders?tenant_id=${tenantId}&order_id=${orderId}&headers_only=false`);
      const json = (await response.json()) as { data: unknown; error?: string };
      if (!response.ok || json.error || !json.data || typeof json.data !== 'object') {
        throw new Error(getErrorMessage(json.error, 'Could not load that order.'));
      }
      return mapOrderToDraft(json.data as Record<string, unknown>).lines;
    },
    [tenantId, mapOrderToDraft],
  );

  const handleCopy = useCallback(
    (picks: CopyPick[], sources: OrderHeaderListRow[]) => {
      // Only a customer so far: start a new order with the copied order's department/event.
      if (!draft.order_number) startNewOrderWithEvent(sources[0]?.department_event || getDefaultDepartmentEvent(draft.customer_id));
      addCopiedLines(picks.map(({ item, line }) => ({ item, quantity: line.quantity, prep_options: line.prep_options, is_scored: line.is_scored })));
      setCopyOpen(false);
      const unpriced = picks.filter((p) => p.item.in_pricebook === false).map((p) => p.item.item_name);
      showStatusMessage({
        text: `Copied ${picks.length} line${picks.length === 1 ? '' : 's'} from ${sources.map((r) => r.order_number).join(', ')}.${unpriced.length ? ` No price: ${unpriced.join(', ')}.` : ''}`,
        type: 'success',
      });
      requestAnimationFrame(() => focusItem());
    },
    [addCopiedLines, showStatusMessage, focusItem, draft.order_number, draft.customer_id, startNewOrderWithEvent, getDefaultDepartmentEvent],
  );

  const handleDiscountEnter = useCallback(() => {
    focusItem();
  }, [focusItem]);

  const handleClear = useCallback(() => {
    reset({ preserveProductionSlot: true });
    setDepartmentEventOptions([]);
    setSelectedDepartmentEventId(null);
    focusCustomer();
  }, [reset, focusCustomer]);

  const handleRefreshOrder = useCallback(() => {
    setActiveLineIndex(null);
    setField('lines', []);
    setField('total_amount', 0);

    if (draft.order_id) {
      void loadOrderById(draft.order_id, {
        preserveSelectedCustomer: true,
      });
      return;
    }

    requestAnimationFrame(() => focusItem());
  }, [draft.order_id, focusItem, loadOrderById, setField]);

  const handleSample = useCallback(() => {
    zeroLinePrices();
  }, [zeroLinePrices]);

  // Sample checkbox on a line: checked = priced at 0; unchecked = back to the item's price.
  const handleSampleToggle = useCallback(
    (tempId: string, isSample: boolean) => {
      if (isSample) { updateLine(tempId, { is_sample: true, unit_price: 0, unit_discount: 0 }); return; }
      const line = draft.lines.find((l) => l.tempId === tempId);
      const item = line ? items.find((i) => i.item_id === line.item_id) : undefined;
      updateLine(tempId, { is_sample: false, unit_price: item ? resolveItemUnitPrice(item) : line?.unit_price ?? 0 });
    },
    [draft.lines, items, updateLine],
  );

  // ── Standing order for the customer + production day + time ─────────────
  // Its items cannot be deleted from the order (set the quantity to 0: posting would add a deleted item back), and a new
  // order for a future date starts filled in with it (the clerk changes quantities and adds extras).
  const [standingOrderLines, setStandingOrderLines] = useState<{ item_id: number; quantity: number; prep_options: string[] | null }[]>([]);
  const standingOrderFilledKeyRef = useRef<string | null>(null);
  // Set when a not-posted customer is opened from the Call Up List: fill the new order from the standing order even today.
  const callUpFillRef = useRef(false);
  // Whose standing order: a saved department order is stored under its parent, so the department under this customer
  // whose name is the department/event owns it; otherwise the customer itself.
  const standingOrderCustomerId = useMemo(() => {
    if (!draft.customer_id) return null;
    const event = draft.department_event.trim().toUpperCase();
    const dept = event
      ? customers.find((c) => c.customer_parent_id === draft.customer_id && isDepartmentEventCustomer(c)
          && c.customer_name.trim().toUpperCase() === event)
      : undefined;
    return dept?.customer_id ?? draft.customer_id;
  }, [customers, draft.customer_id, draft.department_event]);
  useEffect(() => {
    setStandingOrderLines([]);
    if (!tenantId || !standingOrderCustomerId || !draft.production_date || !draft.production_code) return;
    const dow = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][new Date(`${draft.production_date}T00:00:00`).getDay()];
    let cancelled = false;
    const params = new URLSearchParams({
      tenant_id: String(tenantId), customer_id: String(standingOrderCustomerId), production_dow: dow, production_code: draft.production_code,
    });
    fetch(`/api/standing-orders?${params}`)
      .then((r) => r.json())
      .then((j: { data?: { item_id: number; quantity: number; prep_options: string[] | null }[] }) => {
        if (!cancelled) setStandingOrderLines(Array.isArray(j.data) ? j.data : []);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [tenantId, standingOrderCustomerId, draft.production_date, draft.production_code]);

  const standingOrderItemIds = useMemo(() => new Set(standingOrderLines.map((l) => l.item_id)), [standingOrderLines]);

  useEffect(() => {
    // Only a brand-new, still empty order for a future date (or any date when opened from the Call Up List), under the
    // customer's own department/event.
    if (draft.order_id || draft.order_number !== 'New Order' || draft.lines.length > 0) return;
    if (!draft.customer_id || standingOrderLines.length === 0 || items.length === 0 || isLoadingItems) return;
    if (!draft.production_date || (draft.production_date <= localDateIso() && !callUpFillRef.current)) return;
    const customer = customers.find((c) => c.customer_id === draft.customer_id);
    const ownEvents = [getDefaultDepartmentEvent(draft.customer_id), customer?.customer_name?.trim().toUpperCase()];
    if (!ownEvents.includes(draft.department_event.trim().toUpperCase())) return;
    const key = `${draft.customer_id}|${draft.production_date}|${draft.production_code}|${draft.department_event}`;
    if (standingOrderFilledKeyRef.current === key) return;
    standingOrderFilledKeyRef.current = key;
    const picks = standingOrderLines.flatMap((l) => {
      const item = items.find((i) => i.item_id === l.item_id);
      if (!item) return [];
      return [{ item, quantity: Number(l.quantity ?? 0), prep_options: normalizePrepOptions(l.prep_options), is_scored: false }];
    });
    if (picks.length === 0) return;
    addCopiedLines(picks, { fromStandingOrder: true });
    callUpFillRef.current = false;
    setShouldFocusItemWhenReady(true);
    showStatusMessage({ text: `Filled in from the standing order (${picks.length} item${picks.length === 1 ? '' : 's'}). Change the quantities and add extras.`, type: 'success' });
  }, [draft.order_id, draft.order_number, draft.lines.length, draft.customer_id, draft.production_date, draft.production_code,
      draft.department_event, standingOrderLines, items, isLoadingItems, customers, getDefaultDepartmentEvent, addCopiedLines, showStatusMessage]);

  // Call Up List (side panel): clicking a customer opens their order for the day; when nothing is posted yet it starts
  // their order for the ticked production time, filled in from the standing order.
  const handleCallUpOpen = useCallback(
    (row: CallUpRow, order: CallUpOrder | null) => {
      const open = () => {
      if (order) {
        suppressNextSlotLookupRef.current = true;
        setField('order_id', order.order_id);
        setField('order_number', order.order_number);
        setField('order_ref', order.order_number);
        void loadOrderById(order.order_id, { preserveSelectedCustomer: false });
        setShouldFocusItemWhenReady(true);
        return;
      }
      const customer = customers.find((c) => c.customer_id === row.customer_id) ?? null;
      if (!customer) return;
      handleCustomerChange(customer);
      if (row.codes?.[0]) setField('production_code', row.codes[0]);
      callUpFillRef.current = true;
      startNewOrderWithEvent(normalizeDepartmentEventText(customer.customer_name));
      };
      if (confirmLeave(open)) open();
    },
    [confirmLeave, customers, handleCustomerChange, loadOrderById, setField, startNewOrderWithEvent],
  );

  // Orders For <Production Date> (side panel, owner request 2026-12-04): opens the account, with its orders for the day.
  const handleAccountOpen = useCallback(
    (account: AccountWithOrders) => {
      const open = () => {
        const customer = customers.find((c) => c.customer_id === account.customer_id) ?? null;
        if (customer) handleCustomerChange(customer);
      };
      if (confirmLeave(open)) open();
    },
    [confirmLeave, customers, handleCustomerChange],
  );

  // Orders For: double-clicking an order under an expanded account opens it (owner request 2026-12-05).
  const handleAccountOrderOpen = useCallback(
    (order: AccountOrder) => {
      const open = () => {
        suppressNextSlotLookupRef.current = true;
        setField('order_id', order.order_id);
        setField('order_number', order.order_number);
        setField('order_ref', order.order_number);
        void loadOrderById(order.order_id, { preserveSelectedCustomer: false });
        setShouldFocusItemWhenReady(true);
      };
      if (confirmLeave(open)) open();
    },
    [confirmLeave, loadOrderById, setField],
  );

  const handleOrderPickNew = useCallback(() => {
    setOrderPickOpen(false);
    setField('order_id', undefined);
    setField('order_number', 'New Order');
    setField('po_number', '');
    setField('order_ref', 'New Order');
    setField('department_event', getDefaultDepartmentEvent(draft.customer_id));
    setField('lines', []);
    setField('total_amount', 0);
    setShouldFocusItemWhenReady(true);
  }, [draft.customer_id, getDefaultDepartmentEvent, setField]);

  const handleOrderPickSelect = useCallback(
    (row: OrderHeaderListRow) => {
      setOrderPickOpen(false);
      suppressNextSlotLookupRef.current = true;
      setField('order_id', row.order_id);
      setField('order_number', row.order_number);
      setField('po_number', row.po_number ?? '');
      setField('order_ref', row.order_number);
      void loadOrderById(row.order_id, {
        preserveSelectedCustomer: orderPickMode === 'customer-scoped',
      });
    },
    [loadOrderById, orderPickMode, setField],
  );

  // ── Save ───────────────────────────────────────────────────────────────

  const canSave = Boolean(tenantId) && draft.lines.length > 0;

  // Save check (owner 2026-12-01): options not in the pricing book with no typed fee are removed or kept at $0.00.
  const [prepSaveCheck, setPrepSaveCheck] = useState<{ tempId: string; name: string; labels: string; values: string[] }[] | null>(null);
  const prepPendingOf = useCallback((lines: OrderEntryLine[]) => lines.flatMap((l) => {
    const item = itemById.get(l.item_id);
    const missing = item && !l.is_sample && !l.prep_fee_typed ? unpricedPrep(item.allowed_prep_options, l.prep_options) : [];
    return missing.length ? [{ tempId: l.tempId, name: l.item_description, labels: missing.map((o) => o.label).join(', '), values: missing.map((o) => o.value) }] : [];
  }), [itemById]);

  const handleSave = useCallback(async (opts?: { lines?: OrderEntryLine[]; prepChecked?: boolean }) => {
    if (!canSave || !tenantId || isSaving) return;
    const lines = opts?.lines ?? draft.lines;
    if (!opts?.prepChecked) {
      const pending = prepPendingOf(lines);
      if (pending.length > 0) { setPrepSaveCheck(pending); return; }
    }

    const isExistingOrder = !!draft.order_id;
    const visibleOrderNumber = draft.order_number.trim();
    const orderNumber =
      visibleOrderNumber === 'New Order'
        ? (!isExistingOrder ? 'New Order' : '')
        : visibleOrderNumber || (!isExistingOrder ? 'New Order' : '');
    if (!orderNumber.trim()) {
      showStatusMessage({ text: 'Order number is missing for this order.', type: 'error' });
      return;
    }

    setIsSaving(true);
    showStatusMessage(null);
    try {
      const payload: OrderSavePayload = {
        customer_id: draft.customer_id,
        order_number: orderNumber,
        po_number: draft.po_number,
        order_date: draft.order_date,
        production_date: draft.production_date,
        production_code: draft.production_code,
        department_event: draft.department_event,
        delivery_amount: draft.delivery_amount,
        lines: lines.map((l) => ({
          client_temp_id: l.tempId,
          order_line_id: l.order_line_id,
          item_id: l.item_id,
          item_description: l.item_description,
          quantity: l.quantity,
          unit_price: l.unit_price,
          unit_discount: l.unit_discount,
          prep_options: l.prep_options,
          is_scored: l.is_scored,
          is_sample: Boolean(l.is_sample),
          ...(l.prep_fee_typed && !l.is_sample ? { prep_fee_typed: true, prep_fee: Number(l.prep_fee ?? 0) } : {}),
        })),
        // A new order filled in from the standing order (same customer, slot and department/event as the fill-in).
        ...(!draft.order_id && standingOrderFilledKeyRef.current ===
          `${draft.customer_id}|${draft.production_date}|${draft.production_code}|${draft.department_event}` ? { from_standing_order: true } : {}),
      };

      const res = await fetch('/api/orders/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          p_tenant_id: tenantId,
          p_order_id: draft.order_id ?? null,
          p_payload: payload,
        }),
      });

      const json = (await res.json()) as { data?: OrderSaveResult; error?: string };
      if (!res.ok || json.error) {
        showStatusMessage({ text: json.error ?? 'Save failed.', type: 'error' });
        return;
      }
      const resolvedOrderId = json.data?.order_id;
      if (!resolvedOrderId) {
        showStatusMessage({ text: 'Order saved but order id was not returned.', type: 'error' });
        return;
      }

      const refs =
        json.data && Array.isArray(json.data.line_refs) ? json.data.line_refs : [];
      if (refs.length > 0) {
        const refMap = new Map<string, number>();
        const refByTemp = new Map<string, (typeof refs)[number]>();
        for (const ref of refs) {
          if (ref.client_temp_id && typeof ref.order_line_id === 'number') {
            refMap.set(ref.client_temp_id, ref.order_line_id);
            refByTemp.set(ref.client_temp_id, ref);
          }
        }
        const updatedLines = lines.map((line) => ({
          ...line,
          order_id: resolvedOrderId,
          order_line_id: refMap.get(line.tempId) ?? line.order_line_id,
          tempId: refMap.get(line.tempId) ? String(refMap.get(line.tempId)) : line.tempId,
          // as stored: prep options with their prep item ids, and the fee the database worked out
          prep_options: normalizePrepOptions(refByTemp.get(line.tempId)?.prep_options ?? line.prep_options),
          prep_fee: Number(refByTemp.get(line.tempId)?.prep_fee ?? line.prep_fee ?? 0),
          prep_fee_typed: Boolean(refByTemp.get(line.tempId)?.prep_fee_typed ?? line.prep_fee_typed),
          standing: false,   // saved: no longer just the standing order's fill-in
        }));
        setField('lines', updatedLines);
      }

      showStatusMessage({
        text: json.data?.message ?? 'Order saved.',
        type: 'success',
      });
      const savedNumber = json.data?.order_number ?? draft.order_number ?? String(resolvedOrderId);
      touchNav({
        record: {
          type: 'order',
          key: String(resolvedOrderId),
          label: [savedNumber, draft.customer_name].filter(Boolean).join(' · '),
        },
      });
      reset({ preserveProductionSlot: true });
      setDepartmentEventOptions([]);
      setSelectedDepartmentEventId(null);
      setSlotRefresh((n) => n + 1);
      requestAnimationFrame(() => focusCustomer());
      return resolvedOrderId as number;
    } finally {
      setIsSaving(false);
    }
  }, [canSave, tenantId, isSaving, draft, reset, setField, focusCustomer, showStatusMessage, touchNav, prepPendingOf]);

  // ── Move order: to another production date and time, with any of the account's other orders on this one ──
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveSaveAsk, setMoveSaveAsk] = useState(false);
  const handleMoveClick = useCallback(() => {
    if (draftSignature(draft) !== cleanSigRef.current) setMoveSaveAsk(true);
    else setMoveOpen(true);
  }, [draft]);
  const saveThenMove = useCallback(async () => {
    setMoveSaveAsk(false);
    const id = await handleSave();
    if (!id) return;
    await loadOrderById(id, { preserveSelectedCustomer: true });
    setMoveOpen(true);
  }, [handleSave, loadOrderById]);
  const handleMoved = useCallback((r: MoveResult, date: string, code: string) => {
    setMoveOpen(false);
    const when = `${date.slice(5, 7)}/${date.slice(8, 10)}/${date.slice(0, 4)} ${productionCodes.find((c) => c.value === code)?.label ?? code}`;
    const names = (rows: { order_number: string | null; department_event: string | null }[]) =>
      rows.map((o) => `${o.order_number ?? ''} ${o.department_event || 'ORDER'}`.trim()).join(', ');
    const skipped = r.skipped.length ? ` Not moved: ${r.skipped.map((o) => `${names([o])} (${o.reason})`).join(', ')}.` : '';
    showStatusMessage({
      text: r.moved.length
        ? `Moved ${r.moved.length} order${r.moved.length === 1 ? '' : 's'} (${names(r.moved)}) to ${when}. Prices taken again from the pricing books; typed prices kept.${skipped}`
        : `Nothing moved.${skipped}`,
      type: r.moved.length ? 'success' : 'error',
    });
    if (draft.order_id) void loadOrderById(draft.order_id, { preserveSelectedCustomer: true });
    setSlotRefresh((n) => n + 1);
  }, [draft.order_id, loadOrderById, productionCodes, showStatusMessage]);

  const handlePrepSaveRemove = useCallback(() => {
    const check = prepSaveCheck ?? [];
    setPrepSaveCheck(null);
    const drop = new Map(check.map((c) => [c.tempId, new Set(c.values)]));
    const lines = draft.lines.map((l) => (drop.has(l.tempId) ? { ...l, prep_options: l.prep_options.filter((o) => !drop.get(l.tempId)!.has(o.value)) } : l));
    setField('lines', lines);
    void handleSave({ lines, prepChecked: true });
  }, [prepSaveCheck, draft.lines, setField, handleSave]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isSaving) return;

      if (event.code === 'NumpadSubtract') {
        event.preventDefault();
        handleClear();
        return;
      }

      if (event.code === 'NumpadDivide') {
        event.preventDefault();
        void handleSearchExistingOrders();
        return;
      }

      if (event.code !== 'NumpadMultiply') return;
      event.preventDefault();
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      void handleSave();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleClear, handleSave, handleSearchExistingOrders, isSaving]);

  // ── Customer box "/" commands ─────────────────────────────────────────
  const handleCustomerCommand = useCallback(async (cmd: CustomerCommand) => {
    if (cmd.kind === 'search') { void handleSearchExistingOrders(); return; }
    if (cmd.kind === 'clear') { handleClear(); return; }
    if (cmd.kind === 'slot') {
      if (warnIfExistingOrderLoaded()) return;
      if (cmd.date) {
        const daysAhead = daysAfterToday(cmd.date);
        handleProductionDateChange(cmd.date);
        if (daysAhead !== null && daysAhead > 7) return; // the "too far ahead" popup is showing
      }
      if (cmd.code) handleProductionCodeChange(cmd.code as ProductionCode);
      return;
    }
    if (!tenantId) return;
    const open = async () => {
      const qs = new URLSearchParams({ tenant_id: String(tenantId), kind: cmd.find, number: cmd.number });
      const json = (await fetch(`/api/orders/find?${qs}`).then((r) => r.json()).catch(() => ({}))) as { data?: unknown; error?: string };
      const rows = (Array.isArray(json.data) ? json.data : [])
        .map((r) => normalizeOrderHeaderRow(r as Record<string, unknown>))
        .filter((r): r is OrderHeaderListRow => r !== null);
      if (json.error || rows.length === 0) {
        showStatusMessage({ text: json.error ?? `No order found for ${cmd.number.toUpperCase()}.`, type: 'error' });
        return;
      }
      if (rows.length === 1) {
        suppressNextSlotLookupRef.current = true;
        void loadOrderById(rows[0].order_id, { preserveSelectedCustomer: false });
        return;
      }
      setOrderPickMode('find');
      setOrderPickCandidates(rows);
      setOrderPickOpen(true);
    };
    if (confirmLeave(() => void open())) void open();
  }, [confirmLeave, handleClear, handleProductionCodeChange, handleProductionDateChange, handleSearchExistingOrders, loadOrderById, showStatusMessage, tenantId, warnIfExistingOrderLoaded]);

  // ── Delete ─────────────────────────────────────────────────────────────

  const handleDelete = useCallback(async () => {
    if (!tenantId || !draft.order_id) return;
    if (!window.confirm(`Delete order ${draft.order_number}?`)) return;

    setIsSaving(true);
    try {
      const res = await fetch('/api/orders/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          p_tenant_id: tenantId,
          p_action: 'delete',
          p_order_id: draft.order_id,
        }),
      });
      const json = await res.json();
      if (!res.ok || json.error) {
        showStatusMessage({ text: json.error ?? 'Delete failed.', type: 'error' });
        return;
      }
      router.push('/manage-orders');
    } finally {
      setIsSaving(false);
    }
  }, [tenantId, draft.order_id, draft.order_number, router, showStatusMessage]);

  // Invoiced orders are changed at the item level only: no Copy, Sample or Clear Order.
  const invoiceIssued = Boolean(draft.order_id && draft.invoice_status === 'ISSUED' && draft.invoice_number);

  return (
    <div className="flex h-full bg-background overflow-hidden">
      {/* Imports waiting approval, the day's Call Up List, then Orders For the Production Date, in the docked sidebar */}
      {sidebarSlot && tenantId && createPortal(
        <>
          <ImportsWaitingPanel
            tenantId={tenantId}
            refreshKey={`${draft.order_id ?? ''}|${isSaving}`}
            codeLabel={(code) => productionCodes.find((c) => c.value === code)?.label ?? code}
          />
          <CallUpPanel
            tenantId={tenantId}
            date={draft.production_date}
            refreshKey={`${draft.order_id ?? ''}|${isSaving}`}
            codeLabel={(code) => productionCodes.find((c) => c.value === code)?.label ?? code}
            onOpen={handleCallUpOpen}
          />
          <AccountsWithOrdersPanel
            tenantId={tenantId}
            date={draft.production_date}
            selectedId={draft.customer_id}
            refreshKey={`${draft.order_id ?? ''}|${isSaving}`}
            onOpen={handleAccountOpen}
            selectedOrderId={draft.order_id}
            onOrderOpen={handleAccountOrderOpen}
            small
          />
        </>,
        sidebarSlot,
      )}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* ── Title bar ─────────────────────────────────────────────────── */}
        <div className="flex items-center justify-between px-3 py-2 border-b border-border/60 bg-header-section shrink-0">
          <div>
            <h2 className="text-title font-semibold text-foreground">
              {mode === 'edit'
                ? 'Edit Order'
                : `Enter Orders - ${draft.customer_name || ''}`}
            </h2>
          </div>
          {/* Header action buttons: Cancel then Save */}
          <div className="flex items-center gap-1.5 shrink-0">
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-nav"
              onClick={handleClear}
              disabled={isSaving}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-7 text-nav gap-1"
              onClick={() => void handleSave()}
              disabled={isSaving || !canSave}
            >
              <Save className="h-3 w-3" />
              {isSaving ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </div>

        {/* ── ROW 1: Order Header ───────────────────────────────────────── */}
        <div className="shrink-0">
          <OrderHeaderRow
            draft={draft}
            customers={customers}
            isLoadingCustomers={isLoadingCustomers}
            productionCodes={productionCodes}
            customerInputRef={customerInputRef}
            departmentEventInputRef={departmentEventInputRef}
            productionDateInputRef={productionDateInputRef}
            productionCodeTriggerRef={productionCodeTriggerRef}
            departmentEventOptions={departmentEventOptions}
            customerIdsWithOrders={customerIdsWithOrders}
            selectedDepartmentEventId={selectedDepartmentEventId}
            isLoadingDepartmentEvents={isLoadingDepartmentEvents}
            onCustomerChange={handleCustomerChange}
            onCustomerAfterSelect={focusDepartmentEvent}
            onSearchExistingOrders={handleSearchExistingOrders}
            onCopyOrder={() => setCopyOpen(true)}
            copyDisabled={!draft.customer_id || orderPickOpen || invoiceIssued}
            onMoveOrder={handleMoveClick}
            moveDisabled={!draft.order_id || orderPickOpen}
            onDepartmentEventInputChange={handleDepartmentEventInputChange}
            onDepartmentEventSelect={handleDepartmentEventSelect}
            onDepartmentEventCommit={handleDepartmentEventCommit}
            onDepartmentEventListRequest={handleDepartmentEventListRequest}
            departmentEventListRequestKey={departmentEventListRequestKey}
            onProductionDateChange={handleProductionDateChange}
            onProductionCodeChange={handleProductionCodeChange}
            onProductionDateEnter={focusProductionCode}
            onProductionCodeEnter={focusCustomer}
            onFieldChange={setField}
            orderNumber={draft.order_number}
            invoiceIssued={invoiceIssued}
            customerCommands={
              <CustomerCommandPopup
                inputRef={customerInputRef}
                screenDate={draft.production_date}
                codes={productionCodes}
                onRun={handleCustomerCommand}
              />
            }
            invoiceLabel={
              !draft.order_id ? 'New'
                : draft.invoice_status === 'ISSUED' && draft.invoice_number ? draft.invoice_number
                  : draft.invoice_status === 'DRAFT' ? 'Draft' : 'Not invoiced'
            }
          />
        </div>

        {draft.order_id && (importStatus === 'IMPORTED' || importStatus === 'ISSUES') && (
          <p role="status" className="mt-1 rounded bg-warning-soft px-2 py-1 text-nav font-medium text-foreground">
            Imported order — waiting for approval in Orders › Import Orders. Uploading that file again replaces this order and any changes made here.
          </p>
        )}

        {/* ── ROW 2: Item Entry Loop ────────────────────────────────────── */}
        <div className="shrink-0 mt-2">
          <ItemEntryRow
            handleRef={entryRef}
            onLineStep={handleLineStep}
            onItemPicked={handleItemPicked}
            items={searchItems}
            isLoadingItems={isLoadingItems}
            disabled={(!draft.customer_id && customers.length > 0) || orderPickOpen || !draft.order_number}
            itemInputRef={itemInputRef}
            qtyRef={qtyRef}
            onCommit={handleItemCommit}
            onPrepUnknown={(text) => showStatusMessage({ text, type: 'error' })}
            poNumber={draft.po_number}
            onPoNumberChange={(value) => setField('po_number', value)}
            deliveryAmount={draft.delivery_amount}
            onDeliveryAmountChange={(value) => setField('delivery_amount', value)}
            orderTotal={draft.total_amount + prepTotal + draft.delivery_amount}
            entryToolbar={
              <>
                <HoverTip label="Sample: zero line prices for a sample order">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-9 w-9 p-0"
                    onClick={handleSample}
                    disabled={isSaving || draft.lines.length === 0 || invoiceIssued}
                    aria-label="Sample: zero line prices"
                  >
                    <Gift className="h-4 w-4" />
                  </Button>
                </HoverTip>
                <HoverTip label="Clear Order">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-9 w-9 p-0"
                    onClick={handleRefreshOrder}
                    disabled={invoiceIssued}
                    aria-label="Clear Order"
                  >
                    <Eraser className="h-4 w-4" />
                  </Button>
                </HoverTip>
              </>
            }
          />
          {itemsError && (
            <p className="px-3 pb-1 text-nav text-destructive">
              Item search error: {itemsError}
            </p>
          )}
        </div>

        {/* ── ROW 3: Order Lines Grid ───────────────────────────────────── */}
        <div className="flex-1 overflow-auto px-2 py-2 min-h-0">
          <OrderLineGrid
            lines={draft.lines}
            activeLineIndex={activeLineIndex}
            onLineUpdate={updateLine}
            onPrepChange={handlePrepChange}
            lineFees={lineFees}
            lineCalcFees={lineCalcFees}
            lineUnpriced={lineUnpriced}
            onPrepFeeType={handlePrepFeeType}
            itemById={itemById}
            onLineRemove={removeLine}
            registerGridCell={registerGridCell}
            onDiscountEnter={handleDiscountEnter}
            onSampleToggle={handleSampleToggle}
            standingOrderItemIds={standingOrderItemIds}
            onLineSelect={handleLineClick}
          />
        </div>

        {/* ── Footer: Delete (edit) ──────────────────────────────────────── */}
        <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-2 border-t border-border/60 bg-card">
          <div />

          {mode === 'edit' && draft.order_id && (
            <Button
              variant="destructive"
              size="sm"
              className="h-7 text-nav gap-1"
              onClick={handleDelete}
              disabled={isSaving}
            >
              <Trash2 className="h-3 w-3" />
              Delete
            </Button>
          )}
        </div>
      </div>

      <OrderPickSheet
        open={orderPickOpen}
        onOpenChange={handleOrderPickOpenChange}
        candidates={orderPickCandidates}
        loading={isLoadingOrderPickCandidates}
        onNewOrder={handleOrderPickNew}
        onSelect={handleOrderPickSelect}
        showRowDates={orderPickMode === 'find'}
        codeLabel={(code) => productionCodes.find((c) => c.value === code)?.label ?? code}
        productionDate={draft.production_date}
        productionTime={productionCodes.find((c) => c.value === draft.production_code)?.label ?? draft.production_code}
      />
      <CopyOrderSheet
        open={copyOpen}
        onOpenChange={(open) => { setCopyOpen(open); if (!open) requestAnimationFrame(() => focusItem()); }}
        customerName={draft.customer_name}
        productionDate={draft.production_date}
        productionCodes={productionCodes}
        items={items}
        loadHeaders={loadCopyHeaders}
        loadLines={loadCopyLines}
        onCopy={handleCopy}
      />
      <MoveOrderSheet
        open={moveOpen}
        onOpenChange={(open) => { setMoveOpen(open); if (!open) requestAnimationFrame(() => focusItem()); }}
        tenantId={tenantId}
        orderId={draft.order_id ?? null}
        customerName={draft.customer_name}
        productionDate={draft.production_date}
        productionCode={draft.production_code}
        productionCodes={productionCodes}
        onMoved={handleMoved}
      />
      <AlertDialog open={moveSaveAsk} onOpenChange={setMoveSaveAsk}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Save changes first?</AlertDialogTitle>
            <AlertDialogDescription>This order has changes that are not saved. Save them, then move the order.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void saveThenMove()}>Save and move</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={prepSaveCheck !== null} onOpenChange={(open) => { if (!open) setPrepSaveCheck(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Prep options not in the pricing book</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-nav text-muted-foreground">
                <p>These lines have prep options that are not in the customer&apos;s pricing books and no typed fee:</p>
                <ul className="list-disc space-y-0.5 pl-5 text-foreground">
                  {(prepSaveCheck ?? []).map((c) => <li key={c.tempId}>{c.name}: {c.labels}</li>)}
                </ul>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button variant="outline" onClick={() => { setPrepSaveCheck(null); void handleSave({ prepChecked: true }); }}>Keep at $0.00</Button>
            <AlertDialogAction onClick={handlePrepSaveRemove}>Remove and save</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={productionDateBlockedOpen} onOpenChange={setProductionDateBlockedOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Production Date</AlertDialogTitle>
            <AlertDialogDescription>
              Future orders are limited to a 7-day window
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction ref={productionDateBlockedOkRef}>OK</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={prepConflict !== null} onOpenChange={(open) => { if (!open) setPrepConflict(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Line already on the order</AlertDialogTitle>
            <AlertDialogDescription>{prepConflict}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction>OK</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={lineOrNew !== null} onOpenChange={(open) => { if (!open) { setLineOrNew(null); focusItem(); } }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Change this line or add a new one?</AlertDialogTitle>
            <AlertDialogDescription>
              {lineOrNew ? `${lineOrNew.item.item_number} ${lineOrNew.item.item_name}: prep options ${lineOrNew.nextPrep.length ? lineOrNew.nextPrep.map((o) => o.label).join(', ') : 'none'}.` : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={`${buttonVariants({ variant: 'outline' })} text-foreground`}
              onClick={() => {
                if (lineOrNew) { addNewLine(lineOrNew.item, lineOrNew.quantity, lineOrNew.prep); focusItem(); }
                setLineOrNew(null);
              }}
            >
              Add a new line
            </AlertDialogAction>
            <AlertDialogAction
              autoFocus
              onClick={() => {
                if (lineOrNew) changeLine(lineOrNew.tempId, lineOrNew.item, lineOrNew.quantity, lineOrNew.nextPrep, lineOrNew.direction);
                setLineOrNew(null);
              }}
            >
              Change this line
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={unpricedPrompt !== null} onOpenChange={(open) => { if (!open) { setUnpricedPrompt(null); focusItem(); } }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Item does not exist</AlertDialogTitle>
            <AlertDialogDescription>
              {unpricedPrompt ? `${unpricedPrompt.item.item_number} ${unpricedPrompt.item.item_name} is not in this customer's pricing books for the delivery date. ` : ''}
              Add it to the order anyway? You can then type a price, or leave it at 0 for a sample.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>No</AlertDialogCancel>
            <AlertDialogAction
              autoFocus
              onClick={() => {
                if (unpricedPrompt) addItemLine(unpricedPrompt.item, unpricedPrompt.quantity, unpricedPrompt.prep);
                setUnpricedPrompt(null);
              }}
            >
              Yes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
