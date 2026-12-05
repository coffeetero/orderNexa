/**
 * Recent-record rules shared by the sidebar, the API routes and the pages that report a "current record".
 * Pure (no React / no Supabase) so it can be unit-tested.
 */
export const RECORD_TYPES = ['customer', 'order', 'item', 'production_run'] as const;
export type RecordType = (typeof RECORD_TYPES)[number];

export type CurrentRecord = {
  type: RecordType;
  /** Customer/order/item id, or 'YYYY-MM-DD|CODE' for a production run. */
  key: string;
  /** e.g. "10700 · HOBOKEN BREAD DIST" */
  label: string;
  sublabel?: string | null;
};

export type RecentRow = {
  record_type: RecordType;
  record_key: string;
  label: string;
  sublabel: string | null;
  last_accessed_at: string;
};

/** Which recent lists each module shows, in order. Keys are top-level menu labels in nav-config. */
export const MODULE_RECENTS: Record<string, { type: RecordType; title: string }[]> = {
  Customers: [{ type: 'customer', title: 'Recent customers' }],
  // Recent orders dropped 2026-11-27 (Enter Orders shows the Call Up List instead)
  Operations: [
    { type: 'customer', title: 'Recent customers' },
    { type: 'production_run', title: 'Recent production runs' },
  ],
  Inventory: [{ type: 'item', title: 'Recent items' }],
};

/**
 * Pages whose own list in the sidebar needs a wider docked sidebar (px; default 260), or that keep that list in the
 * drawer on narrow screens instead of on the page (inDrawer; only for users with `area` when given), or that hide the
 * Admin settings list so the page has the sidebar to itself (ownSidebar).
 */
export const PAGE_SIDEBAR: Record<string, { width?: number; inDrawer?: boolean; area?: string; ownSidebar?: boolean; compact?: boolean }> = {
  '/dashboard': { width: 312, inDrawer: true, area: 'admin.health' }, // Health Checks findings, 20% wider (owner approved 2026-11-28)
  '/production/health-checks': { width: 312, inDrawer: true }, // the same Health Checks list, picking a check (2026-11-28)
  '/financials/ar': { width: 340, inDrawer: true }, // customer list with number and balance (owner request 2026-11-27)
  '/financials/aging': { width: 340, inDrawer: true }, // same layout as AR Open Balances
  '/production/process': { inDrawer: true }, // Post Orders to Production dough checklist: slide-out on iPad (owner 2026-12-02)
  '/orders': { inDrawer: true, compact: true }, // Accounts w/Orders, Call Up List and Imports Waiting slide out below 1280px; without them the toggle vanished (2026-12-04); compact 4px padding (owner 2026-12-05)
  '/customers': { inDrawer: true }, // Accounts w/Orders slides out below 1280px (2026-12-04)
  '/orders/import': { width: 299, inDrawer: true }, // Email Orders / Upload Orders tabs, 15% wider (owner 2026-12-03); slide-out on iPad
  '/admin/themes': { width: 299, inDrawer: true, ownSidebar: true }, // Themes and its settings only, no Admin settings list (owner 2026-12-03)
  '/orders/standing-mgmt': { width: 299, inDrawer: true }, // standing order customers with their quantity, 15% wider (owner request 2026-12-03); slide-out below 1280px (2026-12-04)
  '/inventory/labels': { width: 286, inDrawer: true }, // Nutrition Labels item list, 10% wider (owner request 2026-11-30); slide-out below 1280px (2026-12-04)
};

/** Pages that choose their own recent lists (keyed by menu href). They win over the module's lists. */
export const PAGE_RECENTS: Record<string, { type: RecordType; title: string }[]> = {
  '/orders': [], // Accounts w/Orders replaces Recent customers (owner request 2026-12-04); the Call Up List sits below
  '/customers': [], // Accounts w/Orders replaces Recent customers (owner request 2026-12-04)
  '/orders/standing': [], // no recent lists on Post Standing Orders (owner request 2026-12-03)
  '/orders/standing-mgmt': [], // the day's standing order customers sit in the sidebar instead (owner request 2026-12-03)
  '/orders/import': [], // no recent lists on Import Orders (owner request 2026-12-01)
  '/inventory/recipes': [], // the recipe list sits in the sidebar instead
  '/inventory/item-profile': [], // so does the item list
  '/inventory/labels': [], // and the Nutrition Labels item list (owner request 2026-11-30)
  '/inventory/pricing': [], // and the pricing book list
  '/purchasing/vendors': [], // and the vendor list
  '/purchasing/items': [],
  '/production/health-checks': [], // the Health Checks list sits in the sidebar instead
  '/production/packaging': [], // the Production Reports picker sits in the sidebar instead (2026-11-29)
  '/production/process': [], // the day's estimates and postings sit in the sidebar instead (owner request 2026-12-02)
};

export function recentListsFor(page: string | null | undefined, module: string | null | undefined) {
  return (page && PAGE_RECENTS[page]) || (module ? MODULE_RECENTS[module] ?? [] : []);
}

export function recentTypesFor(module: string | null | undefined, page?: string | null): RecordType[] {
  return recentListsFor(page, module).map((r) => r.type);
}

const KEY_RE = /^[A-Za-z0-9|:_.-]{1,64}$/;

/** Normalizes untrusted input from the API; null when it is not acceptable. */
export function normalizeRecord(input: unknown): CurrentRecord | null {
  if (typeof input !== 'object' || input === null) return null;
  const o = input as Record<string, unknown>;
  const type = o.type;
  if (typeof type !== 'string' || !(RECORD_TYPES as readonly string[]).includes(type)) return null;
  const key = typeof o.key === 'string' || typeof o.key === 'number' ? String(o.key).trim() : '';
  if (!KEY_RE.test(key)) return null;
  const label = typeof o.label === 'string' ? o.label.trim().slice(0, 200) : '';
  if (!label) return null;
  const sub = typeof o.sublabel === 'string' ? o.sublabel.trim().slice(0, 200) : '';
  return { type: type as RecordType, key, label, sublabel: sub || null };
}

const ACTION_KEY_RE = /^\/[a-z0-9/_-]*$/;
export function isValidActionKey(key: unknown): key is string {
  return typeof key === 'string' && key.length <= 120 && ACTION_KEY_RE.test(key);
}

/**
 * One-click navigation target for a recent record, or null when its page does not exist yet.
 * `module` is the top-level menu the sidebar is showing (a recent customer opens Enter Orders under
 * Orders, and Customer Management under Customers).
 */
export function recordHref(type: RecordType, key: string, module: string | null | undefined): string | null {
  const k = encodeURIComponent(key);
  switch (type) {
    case 'customer':
      return module === 'Operations' ? `/orders?customer=${k}` : `/customers?customer=${k}`;
    case 'order':
      return /^\d+$/.test(key) ? `/orders/${key}/edit` : null;
    case 'item':
      return `/inventory/item-profile?item=${k}`;
    case 'production_run':
      return null; // no Production pages yet
  }
}

/** Parses a positive integer id from a URL parameter. */
export function parseIdParam(value: string | string[] | null | undefined): number | null {
  const v = Array.isArray(value) ? value[0] : value;
  if (!v || !/^\d{1,18}$/.test(v)) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}
