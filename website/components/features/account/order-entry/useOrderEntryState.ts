import { useCallback, useState } from 'react';
import type { OrderEntryDraft, OrderEntryItem, OrderEntryLine, PrepOption } from '@/lib/types';
import { prepApplies, prepKey, prepPriced, prepRequired, withRequiredPrep } from '@/lib/orders/prep-fees';

function calcExtended(qty: number, price: number, discount: number): number {
  return qty * (price - discount);
}

export function resolveItemUnitPrice(item: OrderEntryItem): number {
  const candidate = (item as OrderEntryItem & { item_price?: unknown; price?: unknown });
  const raw =
    item.unit_price ??
    (typeof candidate.item_price === 'number' ? candidate.item_price : null) ??
    (typeof candidate.price === 'number' ? candidate.price : null);
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : 0;
}

function calcTotal(lines: OrderEntryLine[]): number {
  return lines.reduce((sum, l) => sum + l.extended_amount, 0);
}

function normalizePrepOptions(options: PrepOption[] | null | undefined): PrepOption[] {
  if (!Array.isArray(options)) return [];
  return options
    .filter((option) => option && typeof option.value === 'string' && option.value.trim())
    .map((option) => ({
      ...option,
      value: option.value.trim(),
      label: option.label?.trim() || option.value.trim(),
    }));
}

/** The same item with the same prep options is the same line (no merging of different prep options). */
function sameLine(line: OrderEntryLine, itemId: number, prep: PrepOption[]): boolean {
  return line.item_id === itemId && prepKey(line.prep_options) === prepKey(prep);
}

function today(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function tomorrow(): string {
  const now = new Date();
  now.setDate(now.getDate() + 1);
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function emptyDraft(): OrderEntryDraft {
  return {
    order_number: '',
    po_number: '',
    order_ref: '',
    customer_id: null,
    customer_name: '',
    department_event: '',
    customer_credit: 0,
    order_date: today(),
    production_date: tomorrow(),
    production_code: '',
    delivery_amount: 0,
    total_amount: 0,
    lines: [],
  };
}

export function useOrderEntryState(initial?: OrderEntryDraft) {
  const [draft, setDraft] = useState<OrderEntryDraft>(initial ?? emptyDraft());

  // ── Header field setters ─────────────────────────────────────────────────

  const setCustomer = useCallback((id: number | null, name: string) => {
    setDraft((prev) => ({ ...prev, customer_id: id, customer_name: name }));
  }, []);

  const setField = useCallback(
    <K extends keyof OrderEntryDraft>(field: K, value: OrderEntryDraft[K]) => {
      setDraft((prev) =>
        // another order: its invoice is loaded with it, so never show the previous order's
        field === 'order_id' && prev.order_id !== value
          ? { ...prev, [field]: value, invoice_number: null, invoice_status: undefined }
          : { ...prev, [field]: value },
      );
    },
    [],
  );

  const reset = useCallback((options?: { preserveProductionSlot?: boolean }) => {
    setDraft((prev) => {
      const next = emptyDraft();
      if (!options?.preserveProductionSlot) return next;
      return {
        ...next,
        production_date: prev.production_date,
        production_code: prev.production_code,
      };
    });
  }, []);

  const loadOrder = useCallback((loaded: OrderEntryDraft) => setDraft(loaded), []);

  // ── Line management ──────────────────────────────────────────────────────

  /**
   * Adds a new line for the given item, prep options (the item's defaults when not given) and quantity,
   * or updates the quantity if the grid already has that item with those prep options.
   * Returns the tempId of the affected line.
   */
  const addOrUpdateLine = useCallback(
    (item: OrderEntryItem, quantity: number, prep?: PrepOption[]): string => {
      let affectedTempId = '';
      // the item's Always options are always on, even unpriced or not fitting the unit ($0; owner 2026-12-05)
      const allowed = item.allowed_prep_options ?? [];
      const prepOptions = withRequiredPrep(
        normalizePrepOptions(prep ?? (item.default_prep_options ?? []).filter((o) => o.required || prepPriced(o)))
          .filter((o) => prepApplies(o) || prepRequired(o, allowed)),
        allowed,
      );

      setDraft((prev) => {
        const existing = prev.lines.find((l) => sameLine(l, item.item_id, prepOptions));

        if (existing) {
          // Update quantity on existing line
          const newLines = prev.lines.map((l) => {
            if (l !== existing) return l;
            // Keep the line's snapshotted price from when it was first added.
            const extended = calcExtended(quantity, l.unit_price, l.unit_discount);
            affectedTempId = l.tempId;
            return { ...l, quantity, extended_amount: extended, copied: quantity === l.quantity ? l.copied : false,
                     standing: quantity === l.quantity ? l.standing : false };
          });
          return { ...prev, lines: newLines, total_amount: calcTotal(newLines) };
        }

        // New line
        const tempId = crypto.randomUUID();
        affectedTempId = tempId;
        const unitPrice = resolveItemUnitPrice(item);
        const extended = calcExtended(quantity, unitPrice, 0);
        const allowedPrepOptions = normalizePrepOptions(item.allowed_prep_options);
        const newLine: OrderEntryLine = {
          tempId,
          item_id: item.item_id,
          item_number: item.item_number,
          item_description: item.item_name,
          allowed_prep_options: allowedPrepOptions,
          prep_options: prepOptions,
          is_scored: item.default_scored,
          can_score: item.is_scoreable,
          quantity,
          unit_price: unitPrice,
          unit_discount: 0,
          extended_amount: extended,
        };
        const newLines = [...prev.lines, newLine];
        return { ...prev, lines: newLines, total_amount: calcTotal(newLines) };
      });

      return affectedTempId;
    },
    [],
  );

  /** Updates any field(s) on an existing line by tempId. Recalculates extended_amount. */
  const updateLine = useCallback(
    (tempId: string, updates: Partial<Omit<OrderEntryLine, 'tempId' | 'extended_amount'>>) => {
      setDraft((prev) => {
        const newLines = prev.lines.map((l) => {
          if (l.tempId !== tempId) return l;
          const merged = { ...l, ...updates };
          if (updates.quantity !== undefined && updates.quantity !== l.quantity) { merged.copied = false; merged.standing = false; }
          if (updates.prep_options !== undefined) merged.standing = false;
          merged.extended_amount = calcExtended(
            merged.quantity,
            merged.unit_price,
            merged.unit_discount,
          );
          return merged;
        });
        return { ...prev, lines: newLines, total_amount: calcTotal(newLines) };
      });
    },
    [],
  );

  /**
   * Copy order: adds each copied line in addition to the order. An item already on the order with the same prep options
   * gets the copied quantity added; a new one is priced from the current order's items. Prep options and scoring come from the copied line.
   */
  const addCopiedLines = useCallback(
    (copies: { item: OrderEntryItem; quantity: number; prep_options: PrepOption[]; is_scored: boolean }[], options?: { fromStandingOrder?: boolean }) => {
      const copied = !options?.fromStandingOrder;
      const standing = Boolean(options?.fromStandingOrder);
      setDraft((prev) => {
        let newLines = [...prev.lines];
        for (const { item, quantity, prep_options, is_scored } of copies) {
          const allowed = normalizePrepOptions(item.allowed_prep_options);
          // the item's Always options are added (owner 2026-12-05)
          const prep = withRequiredPrep(normalizePrepOptions(prep_options).flatMap((o) => allowed.filter((a) => a.value === o.value && (prepApplies(a) || a.required))), allowed);
          const existing = newLines.find((l) => sameLine(l, item.item_id, prep));
          if (existing) {
            newLines = newLines.map((l) => l === existing
              ? { ...l, quantity: l.quantity + quantity, extended_amount: calcExtended(l.quantity + quantity, l.unit_price, l.unit_discount), copied, standing }
              : l);
            continue;
          }
          const unitPrice = resolveItemUnitPrice(item);
          newLines.push({
            tempId: crypto.randomUUID(),
            item_id: item.item_id,
            item_number: item.item_number,
            item_description: item.item_name,
            allowed_prep_options: allowed,
            prep_options: prep,
            is_scored: item.is_scoreable ? is_scored : false,
            can_score: item.is_scoreable,
            quantity,
            unit_price: unitPrice,
            unit_discount: 0,
            extended_amount: calcExtended(quantity, unitPrice, 0),
            copied,
            standing,
          });
        }
        return { ...prev, lines: newLines, total_amount: calcTotal(newLines) };
      });
    },
    [],
  );

  const removeLine = useCallback((tempId: string) => {
    setDraft((prev) => {
      const newLines = prev.lines.filter((l) => l.tempId !== tempId);
      return { ...prev, lines: newLines, total_amount: calcTotal(newLines) };
    });
  }, []);

  const zeroLinePrices = useCallback(() => {
    setDraft((prev) => ({
      ...prev,
      lines: prev.lines.map((line) => ({
        ...line,
        unit_price: 0,
        unit_discount: 0,
        extended_amount: 0,
        is_sample: true,
      })),
      total_amount: 0,
    }));
  }, []);

  /**
   * Returns the current quantity for an item in the grid (for prefilling Qty SLE
   * when the user selects an item that already exists in the grid).
   */
  const getLineQty = useCallback(
    (itemId: number): number | null => {
      const line = draft.lines.find((l) => l.item_id === itemId);
      return line ? line.quantity : null;
    },
    [draft.lines],
  );

  return {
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
  };
}

export type OrderEntryStateReturn = ReturnType<typeof useOrderEntryState>;
