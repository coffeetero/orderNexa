'use client';

import { Fragment, useState, type KeyboardEvent, type RefObject } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { addPrepOption, parsePrepCodes, prepApplies, prepFeeText, prepLocked, prepOptionsInOrder } from '@/lib/orders/prep-fees';
import type { PrepOption } from '@/lib/types';

/**
 * Order Entry › Prep field (backlog 23, mockup order-entry-prep-fees.html): the chosen prep options of the item being
 * entered, as short-code chips. Type codes (SLCD BG; space or comma takes each), or press ↓ for the checkbox list (Space
 * ticks, ↑ ↓ move). Backspace on an empty field drops the last chip. Enter or Tab goes on to Qty.
 */
export function PrepEntryField({
  options,
  value,
  onChange,
  itemUnit,
  disabled,
  inputRef,
  onDone,
  onUnknown,
}: {
  /** The item's prep options, with fee and unit factor. */
  options: PrepOption[];
  value: PrepOption[];
  onChange: (next: PrepOption[]) => void;
  itemUnit?: string | null;
  disabled: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  /** Enter: done with prep options, with the options as they now are (including codes just typed). */
  onDone: (next: PrepOption[]) => void;
  /** Codes typed that are not prep options of this item. */
  onUnknown: (codes: string[]) => void;
}) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const off = disabled || !options.some((o) => prepApplies(o) || o.required);   // greyed when no option applies to the item
  // Owner 2026-12-01: options the customer's pricing books price first; the others (staff only) under their own heading.
  const { priced, notPriced } = prepOptionsInOrder(options);
  const ordered = [...priced, ...options.filter((o) => !prepApplies(o)), ...notPriced];

  const toggle = (option: PrepOption) => {
    if (!prepApplies(option) || prepLocked(option, options)) return;   // Always options and their group are locked
    onChange(value.some((v) => v.value === option.value) ? value.filter((v) => v.value !== option.value) : addPrepOption(value, option, options));
  };

  const applyTyped = (typed: string): PrepOption[] => {
    const { picked, unknown } = parsePrepCodes(typed, options);
    let next = [...value];
    for (const option of picked) next = addPrepOption(next, option, options);   // typing 1/2 replaces 1/4 (same group)
    if (picked.length > 0) onChange(next);
    if (unknown.length > 0) onUnknown(unknown);
    setText('');
    return next;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) { setOpen(true); setHi(0); } else setHi((h) => Math.min(h + 1, ordered.length - 1));
    } else if (e.key === 'ArrowUp' && open) {
      e.preventDefault();
      setHi((h) => Math.max(h - 1, 0));
    } else if (e.key === ' ' && open && !text) {
      e.preventDefault();
      if (ordered[hi]) toggle(ordered[hi]);
    } else if (e.key === 'Backspace' && !text && value.length > 0) {
      const last = value.findLastIndex((v) => !prepLocked(v, options));
      if (last >= 0) onChange(value.filter((_, i) => i !== last));
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      const next = text.trim() ? applyTyped(text) : value;
      setOpen(false);
      if (e.key === 'Enter') { e.preventDefault(); onDone(next); }
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div className="relative w-full">
      <div
        className={cn(
          'flex h-9 w-full items-center gap-1 rounded-md border border-input bg-background pl-1.5 pr-0.5',
          'focus-within:border-primary focus-within:ring-2 focus-within:ring-primary',
          off && 'cursor-not-allowed bg-muted/40 opacity-60',
        )}
      >
        {value.map((option) => {
          const notInBook = notPriced.some((o) => o.value === option.value);
          return (
            <span
              key={option.value}
              className={cn('shrink-0 rounded-full px-1.5 text-note font-bold leading-4', notInBook ? 'bg-warning-soft text-warning' : 'bg-accent text-accent-foreground')}
              title={notInBook ? `${option.label}: not in the pricing book, type the fee on the line` : option.label}
            >
              {option.value}
            </span>
          );
        })}
        <input
          id="item-prep"
          ref={inputRef}
          type="text"
          autoComplete="off"
          className="h-full min-w-0 flex-1 bg-transparent text-data uppercase text-foreground outline-none placeholder:normal-case placeholder:text-muted-foreground"
          placeholder={off ? '—' : value.length ? '' : priced.map((o) => o.value).join(' ')}
          value={text}
          disabled={off}
          onChange={(e) => {
            const typed = e.target.value;
            if (/[\s,]$/.test(typed)) applyTyped(typed);
            else setText(typed);
          }}
          onKeyDown={onKeyDown}
          onBlur={() => { if (text.trim()) applyTyped(text); setOpen(false); }}
          aria-label="Prep options: type the short codes, or press Down for the list"
        />
        <button
          type="button"
          tabIndex={-1}
          disabled={off}
          className="grid h-7 w-6 shrink-0 place-items-center rounded text-muted-foreground hover:bg-muted/60"
          onMouseDown={(e) => { e.preventDefault(); setOpen((o) => !o); setHi(0); inputRef.current?.focus(); }}
          aria-label="Show prep options"
        >
          <ChevronDown className="h-3.5 w-3.5" />
        </button>
      </div>
      {open && !off && (
        <div className="absolute left-0 top-10 z-30 w-64 rounded-md border border-border bg-popover p-1.5 text-popover-foreground shadow-md" role="listbox" aria-multiselectable>
          {ordered.map((option, idx) => {
            const checked = value.some((v) => v.value === option.value);
            return (
              <Fragment key={option.value}>
              {notPriced.length > 0 && option === notPriced[0] && (
                <div className="mt-1 border-t border-border px-1.5 pb-0.5 pt-1.5 text-note font-semibold uppercase tracking-wide text-warning">
                  Not in pricing book · staff only
                </div>
              )}
              <div
                role="option"
                aria-selected={checked}
                aria-disabled={!prepApplies(option) || prepLocked(option, options)}
                className={cn(
                  'grid cursor-pointer grid-cols-[16px_44px_minmax(0,1fr)_auto] items-center gap-1.5 rounded px-1.5 py-1 text-data',
                  idx === hi && 'bg-muted/60',
                  (!prepApplies(option) || prepLocked(option, options)) && 'cursor-not-allowed',
                  !prepApplies(option) && !checked && 'text-muted-foreground',
                )}
                onMouseDown={(e) => { e.preventDefault(); toggle(option); }}
                onMouseEnter={() => setHi(idx)}
              >
                <input type="checkbox" readOnly tabIndex={-1} checked={checked} disabled={!prepApplies(option) || prepLocked(option, options)} className="h-3.5 w-3.5 accent-primary" aria-hidden />
                <span className="font-bold">{option.value}</span>
                <span className="truncate">{option.label}</span>
                <span className={cn('text-data tabular-nums', option.fee === 0 && prepApplies(option) ? 'font-semibold text-success' : 'text-muted-foreground')}>{prepFeeText(option, itemUnit)}</span>
              </div>
              </Fragment>
            );
          })}
          <div className="mt-1 border-t border-border px-1.5 pt-1 text-note text-muted-foreground">Type codes · Space ticks · Enter or Tab to Qty</div>
        </div>
      )}
    </div>
  );
}
