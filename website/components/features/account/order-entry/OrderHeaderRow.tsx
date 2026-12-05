'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { EntityComboBox } from '@/components/bps/EntityComboBox';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { CalendarArrowUp, Copy, Search } from 'lucide-react';
import { HoverTip } from '@/components/bps/HoverTip';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';
import type { OrderEntryDraft, ProductionCode } from '@/lib/types';

/** Slim customer shape used for the customer combobox. */
export interface CustomerOption {
  customer_id: number;
  customer_parent_id: number | null;
  top_customer_id?: number | null;
  customer_name: string;
  customer_number: string | null;
  customer_type?: string | null;
  level?: number;
  sort_path: string;
}

export interface DepartmentEventOption {
  id: string;
  order_id: number | null;
  order_number: string | null;
  department_event: string;
  total_quantity: number;
  amount: number;
  is_new: boolean;
  import_status?: string | null;
  invoice_number?: string | null;
}

/** Centred label for the read-only Invoice No. / Order Number boxes (same row height as the other labels). */
const HEADER_LABEL =
  'text-data font-semibold text-muted-foreground tracking-wide leading-none h-4 shrink-0 flex items-end pb-px';

interface OrderHeaderRowProps {
  draft: OrderEntryDraft;
  customers: CustomerOption[];
  isLoadingCustomers: boolean;
  productionCodes: { value: string; label: string }[];
  /** External ref for the customer search <input> (used by useOrderFocus, alwaysOpen mode). */
  customerInputRef: React.RefObject<HTMLInputElement | null>;
  departmentEventInputRef: React.RefObject<HTMLInputElement | null>;
  productionDateInputRef: React.RefObject<HTMLInputElement | null>;
  productionCodeTriggerRef: React.RefObject<HTMLButtonElement | null>;
  departmentEventOptions: DepartmentEventOption[];
  /** Customers that already have an order for the production date and code (coloured, and their account sorted to the top). */
  customerIdsWithOrders?: Set<number>;
  selectedDepartmentEventId: string | null;
  isLoadingDepartmentEvents: boolean;
  onCustomerChange: (customer: CustomerOption | null) => void;
  /** Optional — e.g. focus next control after pick (order entry defers to items-loaded focus). */
  onCustomerAfterSelect?: () => void;
  onSearchExistingOrders: () => void;
  /** Copy order (needs a customer and an order to copy into). */
  onCopyOrder: () => void;
  copyDisabled: boolean;
  /** Move order to another production date and time (saved orders only). */
  onMoveOrder: () => void;
  moveDisabled: boolean;
  onDepartmentEventInputChange: (value: string) => void;
  onDepartmentEventSelect: (option: DepartmentEventOption | null) => void;
  onDepartmentEventCommit: (value: string) => void;
  onDepartmentEventListRequest: () => void | Promise<void>;
  departmentEventListRequestKey: string;
  onProductionDateChange: (value: string) => void;
  onProductionCodeChange: (value: ProductionCode) => void;
  onProductionDateEnter: () => void;
  onProductionCodeEnter: () => void;
  onFieldChange: <K extends keyof OrderEntryDraft>(field: K, value: OrderEntryDraft[K]) => void;
  /** Read only, on the Customer line (owner 2026-12-01): the order number, and the invoice number or its state. */
  orderNumber: string;
  invoiceLabel: string;
  /** The "/" command popup, shown under the Customer box. */
  customerCommands?: ReactNode;
  invoiceIssued: boolean;
}

function addDays(dateValue: string, days: number): string {
  const [year, month, day] = dateValue.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  date.setDate(date.getDate() + days);
  const nextYear = date.getFullYear();
  const nextMonth = String(date.getMonth() + 1).padStart(2, '0');
  const nextDay = String(date.getDate()).padStart(2, '0');
  return `${nextYear}-${nextMonth}-${nextDay}`;
}

function localTomorrow(): string {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function OrderHeaderRow({
  draft,
  customers,
  isLoadingCustomers,
  productionCodes,
  customerInputRef,
  departmentEventInputRef,
  productionDateInputRef,
  productionCodeTriggerRef,
  departmentEventOptions,
  customerIdsWithOrders,
  selectedDepartmentEventId,
  isLoadingDepartmentEvents,
  onCustomerChange,
  onCustomerAfterSelect,
  onSearchExistingOrders,
  onCopyOrder,
  copyDisabled,
  onMoveOrder,
  moveDisabled,
  onDepartmentEventInputChange,
  onDepartmentEventSelect,
  onDepartmentEventCommit,
  onDepartmentEventListRequest,
  departmentEventListRequestKey,
  onProductionDateChange,
  onProductionCodeChange,
  onProductionDateEnter,
  onProductionCodeEnter,
  onFieldChange,
  orderNumber,
  invoiceLabel,
  customerCommands,
  invoiceIssued,
}: OrderHeaderRowProps) {
  const maxProductionDate = addDays(draft.order_date || draft.production_date, 7);
  const [productionCodeOpen, setProductionCodeOpen] = useState(false);
  const isTomorrow = draft.production_date === localTomorrow();

  const customerById = useMemo(() => {
    return new Map(customers.map((customer) => [customer.customer_id, customer]));
  }, [customers]);

  // Accounts (top of the hierarchy) with an order anywhere in their group: sorted first, so the clerk sees them at the top.
  const topIdsWithOrders = useMemo(() => {
    const out = new Set<number>();
    customerIdsWithOrders?.forEach((id) => {
      let cur = customerById.get(id);
      while (cur?.customer_parent_id && customerById.has(cur.customer_parent_id)) cur = customerById.get(cur.customer_parent_id);
      if (cur) out.add(cur.customer_id);
    });
    return out;
  }, [customerIdsWithOrders, customerById]);
  const topIdOf = (c: CustomerOption) => {
    let cur = c;
    while (cur.customer_parent_id && customerById.has(cur.customer_parent_id)) cur = customerById.get(cur.customer_parent_id)!;
    return cur.customer_id;
  };

  const getCustomerLabel = (customer: CustomerOption) =>
    customer.customer_number
      ? `${customer.customer_number} - ${customer.customer_name}`
      : customer.customer_name;

  const formatMoney = (amount: number) =>
    new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);

  // Existing orders: invoice no. (once issued) and amount.
  const getDepartmentEventAmount = (option: DepartmentEventOption) =>
    option.is_new || option.order_id === null
      ? undefined
      : `${option.invoice_number ? `Inv ${option.invoice_number}   ` : ''}${formatMoney(option.amount)}`;

  return (
    <div className="border-b border-border/60 bg-header-section px-3 py-2">
      {/* Single row: Customer + production slot (+ optional toolbar) */}
        <div className="flex flex-wrap items-end gap-2">
        {/* Customer */}
        <div className="relative flex flex-col gap-1 flex-[1.2_1_173px] min-w-[130px]">
          <Label htmlFor="customer-select" className="text-data font-semibold text-muted-foreground tracking-wide">
            Customer
          </Label>
          <EntityComboBox<CustomerOption>
            items={customers}
            value={draft.customer_id}
            onChange={onCustomerChange}
            onAfterSelect={onCustomerAfterSelect}
            getId={(c) => c.customer_id}
            getLabel={getCustomerLabel}
            getItemWeight={(c) => {
              const t = (c.customer_type ?? '').trim().toUpperCase();
              if (t === 'ACCOUNT')    return 'bold';
              if (t === 'SITE')       return 'regular';
              if (t === 'DEPARTMENT') return 'muted';
              return undefined;
            }}
            getSearchText={(c) =>
              `${c.customer_number ?? ''} ${c.customer_name}`
            }
            getParentId={(c) => c.customer_parent_id}
            includeParentFamily
            getSortKey={(c) => `${topIdsWithOrders.has(topIdOf(c)) ? '0' : '1'}|${c.sort_path}`}
            getItemLabelClassName={(c) =>
              customerIdsWithOrders?.has(c.customer_id) || (topIdsWithOrders.has(c.customer_id) && !c.customer_parent_id)
                ? 'text-info'
                : undefined}
            placeholder="Search number or name… (/ for commands)"
            disabled={isLoadingCustomers}
            loading={isLoadingCustomers}
            autoFocus
            emptyText="No customers found."
            clearable
            alwaysOpen
            collapseOnSelect
            clearSearchOnFocus
            inputRef={customerInputRef}
            triggerId="customer-select"
          />
          {customerCommands}
        </div>

        {/* Department/Event */}
        <div className="flex flex-col gap-1 flex-[0.9_1_0%] min-w-[99px]">
          <Label htmlFor="department-event" className="text-data font-semibold text-muted-foreground tracking-wide">
            Dept/Event
          </Label>
          <EntityComboBox<DepartmentEventOption>
            items={departmentEventOptions}
            value={selectedDepartmentEventId}
            inputValue={draft.department_event}
            onInputValueChange={onDepartmentEventInputChange}
            onInputCommit={onDepartmentEventCommit}
            enterCommitsText
            onChange={onDepartmentEventSelect}
            onListOpenRequest={onDepartmentEventListRequest}
            listRequestKey={departmentEventListRequestKey}
            getId={(option) => option.id}
            getLabel={(option) => option.department_event}
            getItemTrailing={getDepartmentEventAmount}
            getInputLabel={(option) => option.department_event}
            getSearchText={(option) =>
              `${option.order_number ?? ''} ${option.department_event} ${option.total_quantity} ${option.amount}`
            }
            getParentId={() => null}
            getSortKey={(option) => `${option.is_new ? '1' : '0'}|${option.department_event}`}
            contentClassName="right-auto w-max min-w-full max-w-[480px]"
            placeholder="Dept/Event"
            disabled={!draft.customer_id}
            loading={isLoadingDepartmentEvents}
            emptyText={draft.customer_id ? 'No departments/events in the last 8 days.' : 'Select a customer first.'}
            clearable
            alwaysOpen
            collapseOnSelect
            clearSearchOnFocus={false}
            initialListCollapsed={departmentEventOptions.length === 0}
            inputRef={departmentEventInputRef}
            triggerId="department-event"
          />
        </div>

        {/* Production Date */}
        <div className="flex flex-col gap-1 w-[122px] shrink-0">
          <Label htmlFor="production-date" className="text-data font-semibold text-muted-foreground tracking-wide">
            Production Date
          </Label>
          <input
            id="production-date"
            ref={productionDateInputRef}
            type="date"
            className={cn(
              'h-9 w-full rounded-md border border-input px-2 text-data',
              isTomorrow ? 'bg-background text-foreground' : 'bg-destructive/25 font-semibold text-destructive',
              'focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary',
            )}
            value={draft.production_date}
            max={maxProductionDate}
            onChange={(e) => onProductionDateChange(e.target.value)}
            onFocus={(e) => e.target.select()}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              event.preventDefault();
              onProductionDateEnter();
            }}
          />
        </div>

        {/* Production Time */}
        <div className="flex flex-col gap-1 w-28 shrink-0">
          <Label className="text-data font-semibold text-muted-foreground tracking-wide">
            Production Time
          </Label>
          <Select
            value={draft.production_code}
            onValueChange={(v) => onProductionCodeChange(v as ProductionCode)}
            onOpenChange={setProductionCodeOpen}
          >
            <SelectTrigger
              ref={productionCodeTriggerRef}
              className="h-9 text-data"
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || productionCodeOpen) return;
                event.preventDefault();
                onProductionCodeEnter();
              }}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {productionCodes.map((c) => (
                <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <HoverTip label="Search existing orders">
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="mb-0 h-9 w-9 shrink-0"
            onClick={onSearchExistingOrders}
            aria-label="Search existing orders"
          >
            <Search className="h-4 w-4" />
          </Button>
        </HoverTip>
        <HoverTip label={copyDisabled ? 'Copy a previous order (enter the customer first)' : 'Copy a previous order'}>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="mb-0 h-9 w-9 shrink-0"
            onClick={onCopyOrder}
            disabled={copyDisabled}
            aria-label="Copy a previous order"
          >
            <Copy className="h-4 w-4" />
          </Button>
        </HoverTip>
        <HoverTip label={moveDisabled ? 'Move this order to another production date or time (save the order first)' : 'Move this order to another production date or time'}>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="mb-0 h-9 w-9 shrink-0"
            onClick={onMoveOrder}
            disabled={moveDisabled}
            aria-label="Move this order to another date or time"
          >
            <CalendarArrowUp className="h-4 w-4" />
          </Button>
        </HoverTip>

        {/* Invoice No. and Order Number, read only, on the Customer line (owner 2026-12-01) */}
        <div className="flex w-24 min-w-0 shrink-0 flex-col gap-1">
          <span className={cn(HEADER_LABEL, 'w-full justify-center text-center !items-center')}>
            Invoice No.
          </span>
          <div
            className={cn(
              'flex h-9 w-full items-center justify-center rounded-md border border-input bg-background px-3 text-center text-data text-foreground',
              !invoiceIssued && 'text-muted-foreground',
            )}
            aria-label="Invoice number"
          >
            <span className="truncate">{invoiceLabel}</span>
          </div>
        </div>
        <div className="flex w-[102px] min-w-0 shrink-0 flex-col gap-1">
          <Label
            htmlFor="order-number-display"
            className={cn(HEADER_LABEL, 'w-full justify-center text-center !items-center')}
          >
            Order Number
          </Label>
          <div
            id="order-number-display"
            className={cn(
              'flex h-9 w-full items-center justify-center rounded-md border border-input bg-background px-3 text-center text-data text-foreground',
              !orderNumber && 'text-muted-foreground',
            )}
            aria-label="Order number"
          >
            <span className="truncate">{orderNumber || 'New Order'}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
