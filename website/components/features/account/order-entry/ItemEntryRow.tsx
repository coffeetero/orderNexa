'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { EntityComboBox } from '@/components/bps/EntityComboBox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import type { OrderEntryItem, PrepOption } from '@/lib/types';
import { prepApplies, prepPriced } from '@/lib/orders/prep-fees';
import { PrepEntryField } from './PrepEntryField';

/** Shared label row height so control inputs align on one baseline (h-9). */
const CONTROL_LABEL =
  'text-[10pt] font-semibold text-muted-foreground tracking-wide leading-none h-4 shrink-0 flex items-end pb-px';

interface ItemEntryRowProps {
  items: OrderEntryItem[];
  isLoadingItems: boolean;
  disabled: boolean;
  /** External ref for the item search <input> (used by useOrderFocus). */
  itemInputRef: React.RefObject<HTMLInputElement | null>;
  /** External ref for the qty <input>. */
  qtyRef: React.RefObject<HTMLInputElement | null>;
  /** Called when Enter is pressed in the Qty field with a valid quantity, with the prep options chosen in the Prep field. */
  onCommit: (item: OrderEntryItem, quantity: number, prep: PrepOption[]) => void;
  /** Prep codes typed that the item does not have. */
  onPrepUnknown?: (text: string) => void;
  /** Customer purchase order number for this order. */
  poNumber: string;
  onPoNumberChange: (value: string) => void;
  /** Delivery charge billed with this order (entered by the clerk; defaults to 0). */
  deliveryAmount: number;
  onDeliveryAmountChange: (value: number) => void;
  /** Header total (lines + delivery). */
  orderTotal: number;
  /** Placed to the right of Total Order (e.g. Sample, Clear). */
  entryToolbar?: ReactNode;
}

export function ItemEntryRow({
  items,
  isLoadingItems,
  disabled,
  itemInputRef,
  qtyRef,
  onCommit,
  onPrepUnknown,
  poNumber,
  onPoNumberChange,
  deliveryAmount,
  onDeliveryAmountChange,
  orderTotal,
  entryToolbar,
}: ItemEntryRowProps) {
  // Local text so partial input like "12." survives; re-synced when the order changes underneath it.
  const [deliveryText, setDeliveryText] = useState(deliveryAmount ? String(deliveryAmount) : '');
  useEffect(() => {
    setDeliveryText((text) => (Number(text || 0) === deliveryAmount ? text : deliveryAmount ? String(deliveryAmount) : ''));
  }, [deliveryAmount]);
  const [selectedItem, setSelectedItem] = useState<OrderEntryItem | null>(null);
  const [qtyValue, setQtyValue] = useState<string>('');
  const [prep, setPrep] = useState<PrepOption[]>([]);
  const lastItemRef = useRef<OrderEntryItem | null>(null);
  const prepRef = useRef<HTMLInputElement | null>(null);
  /** The item whose prep options the Prep field offers (the one picked last). */
  const [prepItem, setPrepItem] = useState<OrderEntryItem | null>(null);

  /** Reset the row so it's ready for the next item entry. */
  const resetRow = useCallback(() => {
    setSelectedItem(null);
    setQtyValue('');
    setPrep([]);
    setPrepItem(null);
    lastItemRef.current = null;
  }, []);

  const handleItemAfterSelect = useCallback(
    (item: OrderEntryItem) => {
      lastItemRef.current = item;
      // Pre-fill qty input with 1 (or blank for user to type)
      setQtyValue('');
      // The item's default prep options are ticked; the cursor goes to Qty (Prep Options follows it)
      setPrepItem(item);
      setPrep((item.default_prep_options ?? []).filter((o) => prepApplies(o) && prepPriced(o)));   // not one the customer's books don't price (owner 2026-12-01)
      requestAnimationFrame(() => {
        qtyRef.current?.focus();
        qtyRef.current?.select();
      });
    },
    [qtyRef],
  );

  // Enter in Qty, or in Prep Options (with the options just chosen there); without a quantity the cursor goes back to Qty
  const commitEntry = useCallback((prepNow?: PrepOption[]) => {
    const item = lastItemRef.current ?? selectedItem;
    if (!item) return;
    const qty = parseFloat(qtyValue);
    if (!Number.isFinite(qty) || qty <= 0) { qtyRef.current?.focus(); qtyRef.current?.select(); return; }
    onCommit(item, qty, prepNow ?? prep);
    resetRow();
  }, [selectedItem, qtyValue, prep, onCommit, resetRow, qtyRef]);

  const handleQtyKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commitEntry();
      }
    },
    [commitEntry],
  );

  return (
    <div className="flex flex-wrap items-start gap-x-2 gap-y-1.5 px-3 py-2 border-b border-border/60 bg-muted/20">
      {/* Item Search */}
      <div className="flex min-h-0 flex-[1.2_1_173px] min-w-[130px] flex-col gap-1">
        <Label htmlFor="item-search" className={CONTROL_LABEL}>
          Item
        </Label>
        <EntityComboBox<OrderEntryItem>
          items={items}
          value={selectedItem?.item_id ?? null}
          onChange={(item) => setSelectedItem(item)}
          onAfterSelect={handleItemAfterSelect}
          getId={(item) => item.item_id}
          getLabel={(item) => `${item.item_number} ${item.item_name}`}
          getSearchText={(item) => `${item.item_number} ${item.item_name} ${item.category ?? ''}`}
          getParentId={() => null}
          getSortKey={(item) => item.item_number}
          // priced for the customer: bold; in none of the customer's pricing books: dimmed (owner 2026-12-01)
          getItemLabelClassName={(item) => (item.in_pricebook === false ? 'text-muted-foreground' : item.in_pricebook ? 'font-bold' : undefined)}
          placeholder="Search items…"
          disabled={disabled || isLoadingItems}
          loading={isLoadingItems}
          emptyText="No items found."
          clearable
          alwaysOpen
          collapseOnSelect
          clearSearchOnFocus
          inputRef={itemInputRef}
          triggerId="item-search"
          className="!flex-none min-h-0 w-full min-w-0 self-start"
        />
      </div>

      {/* Qty */}
      <div className="flex w-[60px] shrink-0 flex-col gap-1">
        <Label
          htmlFor="item-qty"
          className={cn(
            CONTROL_LABEL,
            'w-full justify-center text-center !items-center',
          )}
        >
          QTY
        </Label>
        <input
          id="item-qty"
          ref={qtyRef}
          type="number"
          className={[
            'h-9 w-full rounded-md border border-input bg-background px-2 text-[10pt]',
            'text-right font-bold tabular-nums text-foreground leading-none',
            'focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary',
            '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none',
            '[&::-webkit-inner-spin-button]:appearance-none',
            disabled ? 'opacity-50 cursor-not-allowed' : '',
          ].join(' ')}
          placeholder="0"
          min={0}
          step={1}
          value={qtyValue}
          disabled={disabled}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setQtyValue(e.target.value)}
          onKeyDown={handleQtyKeyDown}
          aria-label="Quantity"
        />
      </div>

      {/* Prep Options after QTY (owner 2026-12-01: most lines need only item and quantity; Tab or the mouse for prep) */}
      <div className="flex w-[145px] shrink-0 flex-col gap-1">
        <Label htmlFor="item-prep" className={cn(CONTROL_LABEL, 'w-full justify-center text-center !items-center')}>
          Prep Options
        </Label>
        <PrepEntryField
          options={prepItem?.allowed_prep_options ?? []}
          value={prep}
          onChange={setPrep}
          itemUnit={prepItem?.unit_of_sale}
          disabled={disabled || !prepItem}
          inputRef={prepRef}
          onDone={(next) => commitEntry(next)}
          onUnknown={(codes) => onPrepUnknown?.(`${codes.join(', ')} ${codes.length === 1 ? 'is not a prep option' : 'are not prep options'} for ${prepItem?.item_name ?? 'this item'}.`)}
        />
      </div>

      {/* PO Number */}
      <div className="flex w-24 shrink-0 flex-col gap-1">
        <Label
          htmlFor="po-number"
          className={cn(CONTROL_LABEL, 'w-full justify-center text-center !items-center')}
        >
          PO Number
        </Label>
        <input
          id="po-number"
          type="text"
          className={[
            'h-9 w-full rounded-md border border-input bg-background px-2 text-[10pt]',
            'text-foreground leading-none',
            'focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary',
            disabled ? 'opacity-50 cursor-not-allowed' : '',
          ].join(' ')}
          value={poNumber}
          disabled={disabled}
          onChange={(e) => onPoNumberChange(e.target.value)}
          aria-label="PO Number"
        />
      </div>

      {/* Delivery charge */}
      <div className="flex w-24 shrink-0 flex-col gap-1">
        <Label
          htmlFor="delivery-amount"
          className={cn(CONTROL_LABEL, 'w-full justify-center text-center !items-center')}
        >
          Delivery
        </Label>
        <Input
          id="delivery-amount"
          type="number"
          inputMode="decimal"
          min={0}
          step="0.01"
          placeholder="0.00"
          disabled={disabled}
          value={deliveryText}
          onChange={(e) => {
            setDeliveryText(e.target.value);
            const n = Number(e.target.value);
            onDeliveryAmountChange(Number.isFinite(n) && n >= 0 ? n : 0);
          }}
          className="h-9 text-right text-[10pt] tabular-nums"
        />
      </div>

      {/* Total Order */}
      <div className="flex w-24 shrink-0 flex-col gap-1">
        <span
          className={cn(
            CONTROL_LABEL,
            'w-full justify-center text-center !items-center',
          )}
        >
          Total Order
        </span>
        <span
          className={cn(
            'block h-9 w-full rounded border px-2 text-right text-[10pt] font-bold tabular-nums',
            'leading-9',
            'bg-warning-soft',
            'border-warning/40',
            'text-warning',
          )}
          tabIndex={-1}
          aria-label="Total Order"
        >
          ${orderTotal.toFixed(2)}
        </span>
      </div>

      {entryToolbar != null && (
        <div className="flex shrink-0 flex-col gap-1">
          <span className={cn(CONTROL_LABEL, 'invisible select-none')} aria-hidden>
            &nbsp;
          </span>
          <div className="flex h-9 items-center gap-1.5">{entryToolbar}</div>
        </div>
      )}
    </div>
  );
}
