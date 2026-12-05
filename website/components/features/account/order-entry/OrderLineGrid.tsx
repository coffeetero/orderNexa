'use client';

import { Fragment, useCallback, useState } from 'react';
import { ChevronDown, RotateCcw, Trash2 } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import type { OrderEntryItem, OrderEntryLine, PrepOption } from '@/lib/types';
import { addPrepOption, prepApplies, prepFeeText, prepLocked, prepOptionsInOrder } from '@/lib/orders/prep-fees';
import { HoverTip } from '@/components/bps/HoverTip';

interface OrderLineGridProps {
  lines: OrderEntryLine[];
  activeLineIndex: number | null;
  onLineUpdate: (tempId: string, updates: Partial<Omit<OrderEntryLine, 'tempId' | 'extended_amount'>>) => void;
  onLineRemove: (tempId: string) => void;
  /** A line's prep options change (Order Entry refuses a set the same item already has on another line). */
  onPrepChange?: (tempId: string, next: PrepOption[]) => void;
  /** Prep fee per line, in line order: the typed fee, or the one worked out on screen (the database works it out again on save). */
  lineFees?: number[];
  /** Calculated prep fee per line, in line order (shown in the typed fee's hover tip and ↺). */
  lineCalcFees?: number[];
  /** Per line, chosen prep options with no price in the customer's pricing books. */
  lineUnpriced?: string[][];
  /** Staff type a line's prep fee, or null to go back to the calculated one. */
  onPrepFeeType?: (tempId: string, fee: number | null) => void;
  /** The items, for each line's unit and its prep options with their fees. */
  itemById?: Map<number, OrderEntryItem>;
  registerGridCell: (tempId: string, col: 'qty' | 'price' | 'discount', el: HTMLInputElement | null) => void;
  /** Called when user presses Enter in the Discount cell — moves focus to Item Search. */
  onDiscountEnter: () => void;
  /** Sample checkbox: checked prices the line at 0, unchecked restores the item price. */
  onSampleToggle: (tempId: string, isSample: boolean) => void;
  /** Items on the customer's standing order for this slot: their lines cannot be deleted (set the quantity to 0). */
  standingOrderItemIds?: Set<number>;
  /** A click on a line: select it and copy it to the entry fields. inCell: the click was in an input, button or checkbox. */
  onLineSelect?: (index: number, inCell: boolean) => void;
}

/** Shared cell input used for Qty, Price, and Discount columns. */
function CellInput({
  value,
  decimals = 2,
  blankZero = true,
  onChange,
  onEnter,
  onTab,
  inputRef,
  align = 'right',
}: {
  value: number;
  decimals?: number;
  /** Money stays right-aligned; other numbers (Qty) are centered. */
  align?: 'right' | 'center';
  blankZero?: boolean;
  onChange: (n: number) => void;
  onEnter?: () => void;
  onTab?: () => void;
  inputRef?: (el: HTMLInputElement | null) => void;
}) {
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        onEnter?.();
      } else if (e.key === 'Tab') {
        // Allow natural tab but also call the callback
        onTab?.();
      }
    },
    [onEnter, onTab],
  );

  return (
    <input
      ref={inputRef}
      type="number"
      className={cn(
        'w-full rounded border border-transparent bg-transparent px-1 py-0.5',
        align === 'center' ? 'text-center' : 'text-right',
        'text-data tabular-nums font-medium text-foreground',
        'focus:border-primary focus:bg-background focus:outline-none focus:ring-0',
        'hover:border-border',
        '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none',
      )}
      value={blankZero && Number(value) === 0 ? '' : value}
      placeholder=""
      step={decimals === 0 ? 1 : 0.01}
      min={0}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        const v = parseFloat(e.target.value);
        onChange(isNaN(v) ? 0 : v);
      }}
      onKeyDown={handleKeyDown}
    />
  );
}

/**
 * Prep Fee cell (owner approved 2026-12-01, mockup order-entry-prep-fee-override.html): staff type over the fee on any line.
 * A typed fee shows blue with ↺ back to the calculated one; a line with an option not in the pricing book and no typed fee
 * is outlined in the warning colour. Commits on Enter or leaving the cell; typing the calculated figure clears the typed fee.
 */
function PrepFeeCell({
  id,
  fee,
  calculated,
  typed,
  needsFee,
  disabled,
  onType,
}: {
  id: string;
  fee: number;
  calculated: number;
  typed: boolean;
  needsFee: boolean;
  disabled: boolean;
  /** A typed fee, or null to go back to the calculated fee. */
  onType: (fee: number | null) => void;
}) {
  // what is being typed; null shows the line's fee
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    if (text === null) return;
    const v = Math.round(parseFloat(text) * 100) / 100;
    setText(null);
    if (isNaN(v) || v < 0 || (!typed && v === calculated)) return;
    onType(v === calculated ? null : v);
  };
  return (
    <span className="inline-flex items-center justify-end gap-0.5">
      {typed && (
        <HoverTip label={`Back to the calculated fee, $${calculated.toFixed(2)}`}>
          <button
            type="button"
            tabIndex={-1}
            onClick={() => onType(null)}
            className="rounded p-0.5 text-info hover:bg-info-soft"
            aria-label={`Back to the calculated fee, $${calculated.toFixed(2)}`}
          >
            <RotateCcw className="h-3 w-3" />
          </button>
        </HoverTip>
      )}
      <input
        id={id}
        type="text"
        inputMode="decimal"
        disabled={disabled}
        value={disabled ? '' : text ?? fee.toFixed(2)}
        onChange={(e) => setText(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); (e.target as HTMLInputElement).blur(); } }}
        className={cn(
          'w-16 rounded border px-1 py-0.5 text-right text-data tabular-nums',
          'focus:border-primary focus:bg-background focus:outline-none',
          typed ? 'border-info/50 bg-info-soft font-semibold text-info'
            : needsFee ? 'border-warning bg-warning-soft text-foreground'
            : 'border-transparent bg-transparent text-foreground hover:border-border',
          disabled && 'cursor-not-allowed',
        )}
        title={disabled ? 'Samples pay no prep fee' : typed ? `Typed by staff. Calculated: $${calculated.toFixed(2)}` : 'Calculated from the pricing book; type to change it'}
        aria-label="Prep fee"
      />
    </span>
  );
}

/** Prep options picker for one line (also used by Manage Standing Orders). */
export function PrepOptionsDropdown({
  idBase,
  allowedOptions,
  selectedOptions,
  onChange,
  itemUnit,
  canTypeFee = true,
}: {
  idBase: string;
  allowedOptions: PrepOption[];
  selectedOptions: PrepOption[];
  onChange: (next: PrepOption[]) => void;
  /** The item's unit of sale, shown when an option's fee does not apply to it. */
  itemUnit?: string | null;
  /** False on Manage Standing Orders (fees are not typed there): an option not in the pricing book reads "no fee". */
  canTypeFee?: boolean;
}) {
  const disabled = allowedOptions.length === 0;
  const selectedValues = new Set(selectedOptions.map((option) => option.value));
  // Owner 2026-12-01: options the customer's pricing books price first; the others (staff only) under their own heading.
  const { priced, notPriced } = prepOptionsInOrder(allowedOptions);
  const ordered = [...priced, ...allowedOptions.filter((o) => !prepApplies(o)), ...notPriced];
  // closed: the codes (e.g. 11 12), like the Prep Options field; the names show in the hover tip and the open list (owner 2026-12-01)
  const summary = selectedOptions.length > 0
    ? selectedOptions.map((option) => option.value).join(' ')
    : 'None';
  const names = selectedOptions.length > 0 ? selectedOptions.map((option) => option.label).join(', ') : 'No prep options';

  const toggleOption = (option: PrepOption, checked: boolean) => {
    if (prepLocked(option, allowedOptions)) return;   // Always options and their group are locked (owner 2026-12-05)
    if (checked) {
      onChange(addPrepOption(selectedOptions, option, allowedOptions));   // replaces another option of the same group
      return;
    }
    onChange(selectedOptions.filter((selected) => selected.value !== option.value));
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            'flex h-7 w-36 max-w-36 min-w-36 items-center justify-between gap-1 rounded border border-input bg-background px-2',
            'text-left text-data text-foreground shadow-sm transition-colors hover:bg-muted/40',
            'focus:outline-none focus:ring-1 focus:ring-primary',
            disabled && 'cursor-not-allowed bg-muted/40 text-muted-foreground opacity-60 hover:bg-muted/40',
          )}
          disabled={disabled}
          title={names}
        >
          <span className="min-w-0 truncate">{summary}</span>
          <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-56 p-2">
        <div className="space-y-1">
          {allowedOptions.length === 0 ? (
            <div className="px-1.5 py-1 text-data text-muted-foreground">
              No prep options
            </div>
          ) : (
            ordered.map((option) => (
              <Fragment key={option.value}>
              {notPriced.length > 0 && option === notPriced[0] && (
                <div className="mt-1 border-t border-border px-1.5 pb-0.5 pt-1.5 text-note font-semibold uppercase tracking-wide text-warning">
                  Not in pricing book · staff only
                </div>
              )}
              <div
                className={cn('flex items-center gap-2 rounded px-1.5 py-1 text-data hover:bg-muted/50', !prepApplies(option) && !selectedValues.has(option.value) && 'text-muted-foreground')}
              >
                <Checkbox
                  id={`${idBase}-${option.value}`}
                  checked={selectedValues.has(option.value)}
                  onCheckedChange={(checked) => toggleOption(option, Boolean(checked))}
                  disabled={prepLocked(option, allowedOptions) || (!prepApplies(option) && !selectedValues.has(option.value))}
                  className="h-3.5 w-3.5"
                  aria-label={option.label}
                />
                <label htmlFor={`${idBase}-${option.value}`} className="min-w-0 flex-1 truncate">
                  {option.label}
                </label>
                {option.fee !== undefined && (
                  <span className={cn('shrink-0 text-data tabular-nums', option.fee === 0 && prepApplies(option) ? 'font-semibold text-success' : 'text-muted-foreground')}>
                    {option.fee === null && prepApplies(option) && !canTypeFee && !option.required ? 'no fee' : prepFeeText(option, itemUnit)}
                  </span>
                )}
              </div>
              </Fragment>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function OrderLineGrid({
  lines,
  activeLineIndex,
  onLineUpdate,
  onLineRemove,
  onPrepChange,
  lineFees,
  lineCalcFees,
  lineUnpriced,
  onPrepFeeType,
  itemById,
  registerGridCell,
  onDiscountEnter,
  onSampleToggle,
  standingOrderItemIds,
  onLineSelect,
}: OrderLineGridProps) {
  const feeOf = (idx: number) => lineFees?.[idx] ?? 0;
  const totals = lines.reduce(
    (acc, l, idx) => ({
      qty: acc.qty + l.quantity,
      price: acc.price + l.unit_price,
      prep: acc.prep + feeOf(idx),
      amount: acc.amount + l.extended_amount + feeOf(idx),
    }),
    { qty: 0, price: 0, prep: 0, amount: 0 },
  );

  return (
    <div className="flex-1 overflow-auto rounded-lg border border-border/60">
      <table data-rows-free className="w-full border-collapse text-data">
        <thead>
          <tr className="bg-muted/50 border-b border-border/60">
            <th className="px-2 py-1.5 text-left font-semibold text-muted-foreground whitespace-nowrap w-20">Item No.</th>
            <th className="px-2 py-1.5 text-left font-semibold text-muted-foreground">Item Description</th>
            <th className="px-2 py-1.5 text-left font-semibold text-muted-foreground w-40 min-w-40 max-w-40">Prep Options</th>
            <th className="px-2 py-1.5 text-center font-semibold text-muted-foreground w-20">Qty</th>
            <th className="px-2 py-1.5 text-center font-semibold text-muted-foreground w-14">UOM</th>
            <th className="px-2 py-1.5 !text-right font-semibold text-muted-foreground w-20">Unit<br />Price</th>
            <th className="px-2 py-1.5 !text-right font-semibold text-muted-foreground w-20">Discnt</th>
            <th className="px-2 py-1.5 !text-right font-semibold text-muted-foreground w-24">Prep Fee</th>
            <th className="px-2 py-1.5 !text-right font-semibold text-muted-foreground w-24">Total</th>
            <th className="w-7" aria-label="Remove" />
            <th className="px-1 py-1.5 text-center font-semibold text-muted-foreground w-12">Sample</th>
          </tr>
        </thead>
        <tbody>
          {lines.length === 0 && (
            <tr>
              <td
                colSpan={11}
                className="py-8 text-center text-data text-muted-foreground italic"
              >
                No items added yet. Use the search above to add items.
              </td>
            </tr>
          )}
          {lines.map((line, idx) => {
            const isActive = idx === activeLineIndex;
            const item = itemById?.get(line.item_id);
            const fee = feeOf(idx);
            const unpriced = lineUnpriced?.[idx] ?? [];
            return (
              <tr
                key={line.tempId}
                data-line-index={idx}
                onClick={(e) => {
                  // only clicks in the row itself, not in a popup opened from it (prep options list)
                  if (!onLineSelect || !e.currentTarget.contains(e.target as Node)) return;
                  onLineSelect(idx, Boolean((e.target as HTMLElement).closest('input, button, label, [role="checkbox"]')));
                }}
                className={cn(
                  'border-b border-border/40 transition-colors',
                  isActive
                    ? 'bg-primary/10 border-l-2 border-l-primary'
                    : line.copied ? 'bg-info-soft hover:bg-info/20' : 'hover:bg-muted/20',
                )}
              >
                <td className="px-2 py-1 text-center font-mono text-muted-foreground whitespace-nowrap">
                  {line.item_number}
                </td>

                <td className="px-2 py-1 font-medium text-foreground">
                  {line.item_description}
                  {line.copied && (
                    <span className="ml-1.5 text-data font-semibold uppercase tracking-wide text-info" title="Copied from a previous order; changing the quantity clears this">
                      copied
                    </span>
                  )}
                  {line.standing && (
                    <span className="ml-1 text-[7pt] font-semibold text-muted-foreground" title="Filled in from the standing order; saving or changing the quantity or prep options clears this">
                      (SO)
                    </span>
                  )}
                </td>

                <td className="w-40 min-w-40 max-w-40 px-1 py-0.5">
                  <PrepOptionsDropdown
                    idBase={`prep-${line.tempId}`}
                    allowedOptions={item?.allowed_prep_options ?? line.allowed_prep_options}
                    selectedOptions={line.prep_options}
                    itemUnit={item?.unit_of_sale}
                    onChange={(prep_options) => (onPrepChange ? onPrepChange(line.tempId, prep_options) : onLineUpdate(line.tempId, { prep_options }))}
                  />
                  {unpriced.length > 0 && (
                    <div
                      className="mt-0.5 flex items-center gap-1 text-data font-semibold leading-4 text-warning"
                      title={`${unpriced.join(', ')}: not in this customer's pricing books`}
                    >
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warning" aria-hidden />
                      <span className="truncate">{unpriced.join(', ')} not in pricing book</span>
                    </div>
                  )}
                </td>

                <td className="px-1 py-0.5">
                  <CellInput
                    value={line.quantity}
                    decimals={0}
                    align="center"
                    inputRef={(el) => registerGridCell(line.tempId, 'qty', el)}
                    onChange={(v) => onLineUpdate(line.tempId, { quantity: v })}
                    onEnter={() => {
                      // Tab to Price
                    }}
                    onTab={() => {
                      // handled by browser tab naturally
                    }}
                  />
                </td>

                <td className="px-2 py-1 text-center text-muted-foreground whitespace-nowrap">
                  {item?.unit_of_sale ?? ''}
                </td>

                <td className="px-1 py-0.5">
                  <CellInput
                    value={line.unit_price}
                    inputRef={(el) => registerGridCell(line.tempId, 'price', el)}
                    onChange={(v) => onLineUpdate(line.tempId, { unit_price: v })}
                  />
                </td>

                <td className="px-1 py-0.5">
                  <CellInput
                    value={line.unit_discount}
                    inputRef={(el) => registerGridCell(line.tempId, 'discount', el)}
                    onChange={(v) => onLineUpdate(line.tempId, { unit_discount: v })}
                    onEnter={onDiscountEnter}
                  />
                </td>

                <td className="px-1 py-0.5 text-right whitespace-nowrap">
                  {onPrepFeeType ? (
                    <PrepFeeCell
                      id={`prep-fee-${line.tempId}`}
                      fee={fee}
                      calculated={lineCalcFees?.[idx] ?? fee}
                      typed={Boolean(line.prep_fee_typed) && !line.is_sample}
                      needsFee={unpriced.length > 0 && !line.prep_fee_typed && !line.is_sample}
                      disabled={Boolean(line.is_sample)}
                      onType={(v) => onPrepFeeType(line.tempId, v)}
                    />
                  ) : (
                    <span className="px-1 tabular-nums text-foreground">{fee === 0 ? <span className="text-muted-foreground">-</span> : fee.toFixed(2)}</span>
                  )}
                </td>
                <td className="px-2 py-1 text-right tabular-nums font-semibold text-foreground">
                  {line.extended_amount + fee === 0 ? (
                    <span className="text-muted-foreground">-</span>
                  ) : (
                    (line.extended_amount + fee).toFixed(2)
                  )}
                </td>

                <td className="px-1 py-1 text-center">
                  {standingOrderItemIds?.has(line.item_id) ? (
                    <span
                      className="inline-flex rounded p-0.5 text-muted-foreground/25 cursor-not-allowed"
                      title="On the standing order: set the quantity to 0 instead of deleting"
                      aria-label="On the standing order: set the quantity to 0 instead of deleting"
                    >
                      <Trash2 className="h-3 w-3" />
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onLineRemove(line.tempId)}
                      className="rounded p-0.5 text-muted-foreground/50 hover:bg-destructive/10 hover:text-destructive transition-colors"
                      aria-label="Remove line"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </td>

                <td className="px-1 py-1 text-center">
                  <Checkbox
                    checked={Boolean(line.is_sample)}
                    onCheckedChange={(v) => onSampleToggle(line.tempId, v === true)}
                    aria-label={`Sample: ${line.item_description}`}
                    title="Sample (prospects only): priced at 0"
                  />
                </td>
              </tr>
            );
          })}
        </tbody>

        {lines.length > 0 && (
          <tfoot>
            <tr className="border-t border-border/60 bg-muted/30 font-semibold">
              <td colSpan={3} className="px-2 py-1.5 text-muted-foreground">
                {lines.length} {lines.length === 1 ? 'item' : 'items'}
              </td>
              <td className="px-2 py-1.5 text-center tabular-nums">{totals.qty}</td>
              <td className="px-2 py-1.5" />
              <td className="px-2 py-1.5" />
              <td className="px-2 py-1.5" />
              <td className="px-2 py-1.5 text-right tabular-nums">${totals.prep.toFixed(2)}</td>
              <td className="px-2 py-1.5 text-right tabular-nums font-bold text-foreground">
                ${totals.amount.toFixed(2)}
              </td>
              <td />
              <td />
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
