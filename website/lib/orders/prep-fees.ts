import type { PrepOption } from '@/lib/types';

/*
 * Prep option fees on screen (backlog 23). A prep option is an item priced in pricing books; om_items_get_v2 gives each
 * allowed option its fee for the customer (null = no price), its unit and the factor (fee units in one unit of the item;
 * null = the option does not apply, e.g. a per-BAG fee on an item sold by the piece). These figures are for display while
 * typing: om_orders_save works the fee out again (om_line_prep_fee) and stores it.
 */

/** The same prep options in any order are the same line (bps.om_prep_key). Values are prep item numbers. */
export function prepKey(options: PrepOption[]): string {
  return options.map((o) => o.value.toUpperCase()).sort().join(',');
}

/** False when the option's unit cannot be converted to the item's (e.g. per BAG on a PCS item). */
export function prepApplies(option: PrepOption): boolean {
  return option.factor !== null;
}

/** The fee details of the chosen options, from the item's allowed options (which carry fee and factor). */
function withFees(allowed: PrepOption[], selected: PrepOption[]): PrepOption[] {
  return selected.map((s) => allowed.find((a) => a.value.toUpperCase() === s.value.toUpperCase()) ?? s);
}

/** Line prep fee: sum of fee x factor x quantity, rounded to cents; 0 on a sample. */
export function calcPrepFee(allowed: PrepOption[], selected: PrepOption[], quantity: number, isSample = false): number {
  if (isSample) return 0;
  const perUnit = withFees(allowed, selected).reduce(
    (sum, o) => sum + (typeof o.fee === 'number' && typeof o.factor === 'number' ? o.fee * o.factor : 0),
    0,
  );
  return Math.round(perUnit * quantity * 100) / 100;
}

/** Chosen options that apply but have no price in the customer's pricing books (they add 0). */
export function unpricedPrep(allowed: PrepOption[], selected: PrepOption[]): PrepOption[] {
  return withFees(allowed, selected).filter((o) => o.factor !== null && o.factor !== undefined && (o.fee === null || o.fee === undefined));
}

/** How an option's fee reads in the pick list: "$0.04/DOZ", "no price", or "not for PCS". */
export function prepFeeText(option: PrepOption, itemUnit: string | null | undefined): string {
  if (option.factor === null) return `not for ${itemUnit ?? 'this unit'}`;
  if (typeof option.fee !== 'number') return 'no price';
  return `$${option.fee.toFixed(2)}/${option.unit ?? ''}`;
}

/** Typed short codes (SLCD BG, any case, spaces or commas) matched to the item's options that apply. */
export function parsePrepCodes(text: string, allowed: PrepOption[]): { picked: PrepOption[]; unknown: string[] } {
  const picked: PrepOption[] = [];
  const unknown: string[] = [];
  for (const code of text.toUpperCase().split(/[\s,]+/).filter(Boolean)) {
    const option = allowed.find((a) => a.value.toUpperCase() === code && prepApplies(a));
    if (option) {
      if (!picked.some((p) => p.value === option.value)) picked.push(option);
    } else {
      unknown.push(code);
    }
  }
  return { picked, unknown };
}
