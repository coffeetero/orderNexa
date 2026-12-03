/**
 * Post Orders to Production by batches: the shapes om_production_plan_get returns, and display helpers.
 * Pure (no React / no Supabase) so it can be unit-tested. All figures are computed in the database.
 */
export type Basis = 'ORDERS' | 'LAST_WEEK';

export const BASIS_LABEL: Record<Basis, { long: string; short: string }> = {
  ORDERS: { long: 'Current Actual', short: 'Actual' },
  LAST_WEEK: { long: "Last Week's Orders", short: 'Last week' },
};

/** A dough in the sidebar checklist (all doughs in the range, never filtered). '' = items with no dough. */
export type DoughItem = {
  dough_code: string;
  dough_name: string;
  weight_lb: number;
  make: number;
};

/**
 * Figures shared by a posting row (as recorded then) and a dough's Now row. orders = Total Curr Orders, pieces = Ttl Pcs
 * (actual; a dozen counts 12), actual_lb = Ttl Wt, delta_lb = Delta Wt (Ttl Wt minus the previous posting's), estimated_lb = Est. Dough
 * (basis x %, or typed by the baker), completed = dough made (lb), make = To Make (lb). batches = from the estimate, NULL
 * for a dough with no recipe (not shown until doughs have recipes).
 */
type Figures = {
  orders: number;
  pieces: number;
  actual_lb: number;
  delta_lb: number;
  estimated_lb: number;
  batches: number | null;
  completed: number | null;
  make: number;
};

/** A posting of one dough: Completed as of its time; To Make = Est. Dough - Completed. */
export type GroupPosting = Figures & {
  posting_id: number;
  posting_no: number;
  posted_at: string;
  posted_by_name: string | null;
  basis: Basis;
  pct: number;
};

/** waiting = pieces in orders waiting approval; typed = Est. Dough was typed by the baker. */
export type NowRow = Figures & { waiting: number; typed: boolean };

export type DoughGroup = {
  dough_code: string;
  dough_name: string;
  postings: GroupPosting[];
  now: NowRow;
};

export type Plan = {
  from: string;
  to: string;
  production_codes: string[] | null;
  doughs_picked: string[] | null;
  basis: Basis;
  pct: number;
  date_label: string;
  last_week_label: string | null;
  doughs: DoughItem[];
  groups: DoughGroup[];
};

const nf = (max: number, min = 0) => new Intl.NumberFormat('en-US', { maximumFractionDigits: max, minimumFractionDigits: min });

/** Batches to one decimal (0.37 → "0.4"; 2 → "2.0"). */
export const fmtBatches = (n: number) => nf(1, 1).format(Number(n));
/** Quantities with thousands separators, at most one decimal (estimates can be fractional). */
export const fmtQty = (n: number) => nf(1).format(Number(n));
/** Weights in lb, 2 decimals by default (as the Baker's Report). */
export const fmtWeight = (n: number, decimals = 2) => nf(decimals, decimals).format(Number(n));

/** What a posting was based on, always shown on its row: "Current Actual 100%", "Last Week's Orders 50%". */
export const basisNote = (p: { basis: Basis; pct: number }) => `${BASIS_LABEL[p.basis].long} ${Number(p.pct)}%`;

/** The times button: "All times", "None", or the picked names in the list's order ("AM, PM"). */
export function timesLabel(all: { value: string; label: string }[], picked: ReadonlySet<string>): string {
  if (all.length > 0 && all.every((c) => picked.has(c.value))) return 'All times';
  const names = all.filter((c) => picked.has(c.value)).map((c) => c.label);
  return names.length === 0 ? 'None' : names.join(', ');
}

/**
 * What to send for a list the screen filters on: null when everything is picked (= all, also new entries), otherwise the
 * picked values (possibly none).
 */
export function pickedList(all: string[], excluded: ReadonlySet<string>): string[] | null {
  return excluded.size === 0 ? null : all.filter((v) => !excluded.has(v));
}
