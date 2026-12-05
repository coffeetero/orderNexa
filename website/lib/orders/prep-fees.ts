import type { PrepOption } from '@/lib/types';

/*
 * Prep option fees on screen (backlog 23). A prep option is an item priced in pricing books; om_items_get_v2 gives each
 * allowed option its fee for the customer (null = no price), its unit and the factor (fee units in one unit of the item;
 * null = the option does not apply, e.g. a per-BAG fee on an item sold by the piece). These figures are for display while
 * typing: om_orders_save works the fee out again (om_line_prep_fee) and stores it.
 * Owner decisions 2026-12-01: options the customer's books price come first ($0.00 = free); staff also see the others,
 * under "Not in pricing book", and may type a line's fee (prep_fee_typed), which then replaces the calculated one.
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

/** False only when the customer's pricing books have no price for the option (fee null); unknown (no customer) counts as priced. */
export function prepPriced(option: PrepOption): boolean {
  return option.fee !== null;
}

/** The options that apply: priced ones first, then the ones not in the pricing book, each group in its own order. */
export function prepOptionsInOrder(options: PrepOption[]): { priced: PrepOption[]; notPriced: PrepOption[] } {
  const usable = options.filter(prepApplies);
  return { priced: usable.filter(prepPriced), notPriced: usable.filter((o) => !prepPriced(o)) };
}

/** The fee a line shows: the typed fee when staff typed one, otherwise the calculated fee; 0 on a sample. */
export function linePrepFee(calculated: number, line: { prep_fee?: number; prep_fee_typed?: boolean; is_sample?: boolean }): number {
  if (line.is_sample) return 0;
  return line.prep_fee_typed ? Number(line.prep_fee ?? 0) : calculated;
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

/** Chosen options that apply but have no price in the customer's pricing books (they add 0 unless staff type a fee). */
export function unpricedPrep(allowed: PrepOption[], selected: PrepOption[]): PrepOption[] {
  return withFees(allowed, selected).filter((o) => o.factor !== null && o.factor !== undefined && o.fee === null);
}

/** How an option's fee reads in the pick list: "$0.04/DOZ", "free", "type fee" (not in the pricing book), or "not for PCS".
 *  An Always option that isn't priced or doesn't fit reads "always, no fee". */
export function prepFeeText(option: PrepOption, itemUnit: string | null | undefined): string {
  if (option.required && (option.factor === null || option.fee === null)) return 'always, no fee';
  if (option.factor === null) return `not for ${itemUnit ?? 'this unit'}`;
  if (option.fee === null) return 'type fee';
  if (typeof option.fee !== 'number') return '';
  if (option.fee === 0) return 'free';
  return `$${option.fee.toFixed(2)}/${option.unit ?? ''}`;
}

/** True when the option is Always on the item (looked up in allowed: saved lines don't carry the flag). */
export function prepRequired(option: PrepOption, allowed: PrepOption[]): boolean {
  return Boolean(option.required ?? allowed.find((a) => a.value === option.value)?.required);
}

/** Can't be ticked or unticked: an Always option, or another option of an Always option's group (owner 2026-12-05). */
export function prepLocked(option: PrepOption, allowed: PrepOption[]): boolean {
  if (prepRequired(option, allowed)) return true;
  const group = option.group ?? allowed.find((a) => a.value === option.value)?.group ?? null;
  return Boolean(group && allowed.some((a) => a.required && a.group === group));
}

/** The options with the item's missing Always options added (om_orders_save adds them too). */
export function withRequiredPrep(selected: PrepOption[], allowed: PrepOption[]): PrepOption[] {
  return [...selected, ...allowed.filter((a) => a.required && !selected.some((s) => s.value === a.value))];
}

/**
 * Adds a prep option to a line's options. An option of the same prep group (e.g. Slicing) is replaced: the group's options
 * exclude each other (owner 2026-12-05). Groups come from the item's options (allowed), since saved lines don't carry them.
 */
export function addPrepOption(selected: PrepOption[], option: PrepOption, allowed: PrepOption[]): PrepOption[] {
  if (prepLocked(option, allowed)) return selected;
  const groupOf = (o: PrepOption) => o.group ?? allowed.find((a) => a.value === o.value)?.group ?? null;
  const group = groupOf(option);
  return [...selected.filter((s) => s.value !== option.value && !(group && groupOf(s) === group)), option];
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
