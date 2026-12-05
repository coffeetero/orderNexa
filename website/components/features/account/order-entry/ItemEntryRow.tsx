'use client';

import { useCallback, useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react';
import { EntityComboBox } from '@/components/bps/EntityComboBox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import type { OrderEntryItem, PrepOption } from '@/lib/types';
import { prepApplies, prepPriced } from '@/lib/orders/prep-fees';
import { PrepEntryField } from './PrepEntryField';

/** Shared label row height so control inputs align on one baseline (h-9). */
const CONTROL_LABEL =
  'text-data font-semibold text-muted-foreground tracking-wide leading-none h-4 shrink-0 flex items-end pb-px';

/** Fills the entry fields from an order line (Enter Orders: arrows or a click on a grid line). */
export interface ItemEntryHandle {
  /** focusQty: put the cursor in Qty with the quantity selected, once it shows. */
  fill: (item: OrderEntryItem, quantity: number, prep: PrepOption[], focusQty?: boolean) => void;
}

interface ItemEntryRowProps {
  handleRef?: Ref<ItemEntryHandle>;
  /** Up / Down in the item box while its list is closed, or in Qty (1 = down, -1 = up): walk the order lines.
   *  fromQty: the cursor stays in Qty. */
  onLineStep?: (direction: 1 | -1, fromQty?: boolean) => void;
  /** An item was picked from the list. Returns true when it picked an order line instead (the row was filled from it). */
  onItemPicked?: (item: OrderEntryItem) => boolean;
  items: OrderEntryItem[];
  isLoadingItems: boolean;
  disabled: boolean;
  /** External ref for the item search <input> (used by useOrderFocus). */
  itemInputRef: React.RefObject<HTMLInputElement | null>;
  /** External ref for the qty <input>. */
  qtyRef: React.RefObject<HTMLInputElement | null>;
  /** Called when Enter is pressed in the Qty field with a valid quantity, with the prep options chosen in the Prep field. */
  onCommit: (item: OrderEntryItem, quantity: number, prep: PrepOption[], direction?: 1 | -1) => void;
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
  handleRef,
  onLineStep,
  onItemPicked,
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

  // Qty is focused and selected after the filled quantity has rendered: selecting before React writes the value loses
  // the selection and the cursor doesn't show.
  const focusQtyAfterFillRef = useRef(false);
  /** The quantity a line filled the row with (null: not filled from a line), to tell whether Qty was changed. */
  const filledQtyRef = useRef<string | null>(null);
  const [fillCount, setFillCount] = useState(0);
  useEffect(() => {
    if (!focusQtyAfterFillRef.current) return;
    focusQtyAfterFillRef.current = false;
    qtyRef.current?.focus();
    qtyRef.current?.select();
  }, [fillCount, qtyRef]);

  useImperativeHandle(handleRef, () => ({
    fill: (item, quantity, linePrep, focusQty) => {
      focusQtyAfterFillRef.current = Boolean(focusQty);
      filledQtyRef.current = String(quantity);
      setFillCount((n) => n + 1);
      lastItemRef.current = item;
      setSelectedItem(item);
      setPrepItem(item);
      setQtyValue(String(quantity));
      setPrep(linePrep);
    },
  }), []);

  /** Reset the row so it's ready for the next item entry. */
  const resetRow = useCallback(() => {
    setSelectedItem(null);
    setQtyValue('');
    setPrep([]);
    setPrepItem(null);
    lastItemRef.current = null;
    filledQtyRef.current = null;
  }, []);

  const handleItemAfterSelect = useCallback(
    (item: OrderEntryItem) => {
      lastItemRef.current = item;
      filledQtyRef.current = null;
      if (onItemPicked?.(item)) return;   // already on the order: its first line was picked
      // Pre-fill qty input with 1 (or blank for user to type)
      setQtyValue('');
      // The item's default prep options are ticked; the cursor goes to Qty (Prep Options follows it)
      setPrepItem(item);
      // not one the customer's books don't price (owner 2026-12-01); Always options regardless (owner 2026-12-05)
      setPrep((item.default_prep_options ?? []).filter((o) => o.required || (prepApplies(o) && prepPriced(o))));
      requestAnimationFrame(() => {
        qtyRef.current?.focus();
        qtyRef.current?.select();
      });
    },
    [qtyRef, onItemPicked],
  );

  // Enter in Qty, or in Prep Options (with the options just chosen there); without a quantity the cursor goes back to Qty
  const commitEntry = useCallback((prepNow?: PrepOption[], direction?: 1 | -1) => {
    const item = lastItemRef.current ?? selectedItem;
    if (!item) return;
    const qty = parseFloat(qtyValue);
    if (!Number.isFinite(qty) || qty <= 0) { qtyRef.current?.focus(); qtyRef.current?.select(); return; }
    onCommit(item, qty, prepNow ?? prep, direction);
    resetRow();
  }, [selectedItem, qtyValue, prep, onCommit, resetRow, qtyRef]);

  const handleQtyKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commitEntry();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        // Up / Down go to the previous / next line, never bump the number (owner 2026-12-05). A changed quantity on a
        // line is saved first; a new entry in progress is left alone.
        e.preventDefault();
        const direction = e.key === 'ArrowDown' ? 1 : -1;
        if (filledQtyRef.current === null) {
          if (!qtyValue) onLineStep?.(direction, true);
        } else if (qtyValue !== filledQtyRef.current && parseFloat(qtyValue) > 0) {
          commitEntry(undefined, direction);
        } else {
          onLineStep?.(direction, true);
        }
      }
    },
    [commitEntry, onLineStep, qtyValue],
  );

  return (
    <div className="flex flex-wrap items-start gap-x-2 gap-y-1.5 px-3 py-2 border-b border-border/60 bg-header-section">
      {/* Item Search */}
      <div
        className="flex min-h-0 flex-[1.2_1_173px] min-w-[130px] flex-col gap-1"
        onKeyDown={(e) => {
          // Enter on an item already in the box (filled from a line) with the list closed: on to Qty (owner 2026-12-05)
          if (e.key !== 'Enter' || !lastItemRef.current || !selectedItem) return;   // (the list marks Enter handled even when closed)
          if (itemInputRef.current?.getAttribute('aria-expanded') !== 'false') return;
          e.preventDefault();
          qtyRef.current?.focus();
          qtyRef.current?.select();
        }}
      >
        <Label htmlFor="item-search" className={CONTROL_LABEL}>
          Item
        </Label>
        <EntityComboBox<OrderEntryItem>
          items={items}
          value={selectedItem?.item_id ?? null}
          onChange={(item) => setSelectedItem(item)}
          onAfterSelect={handleItemAfterSelect}
          onCollapsedArrow={onLineStep}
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
            'h-9 w-full rounded-md border border-input bg-background px-2 text-data',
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
            'h-9 w-full rounded-md border border-input bg-background px-2 text-data',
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
          className="h-9 text-right text-data tabular-nums"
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
            'block h-9 w-full rounded border px-2 text-right text-data font-bold tabular-nums',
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
