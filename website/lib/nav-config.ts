/**
 * Single source of truth for top navigation (desktop menubar + mobile drawer).
 *
 * `soon: true` marks entries whose page does not exist yet. They render greyed-out and are not
 * clickable (instead of linking to a bare 404). When you build a page, remove its `soon` flag —
 * lib/__tests__/nav-config.test.ts fails if a flag is stale in either direction.
 */
export type UserType = 'TENANCY_USER' | 'CUSTOMER_USER';
export type NavItem = {
  label: string;
  href: string;
  soon?: boolean;
  /** Restrict to these user types. Omit = every staff user. Hook for real permissions later. */
  requires?: UserType[];
  /** fnd_areas key the user must be able to read to see this entry in the sidebar section list. */
  area?: string;
  /** Sections of a long page, listed under it in the sidebar; the page shows the one in ?section=. */
  sections?: { key: string; label: string }[];
  /** Draw a thin line above this entry (splits a group into parts). */
  divider?: boolean;
  /** Show the entry in bold (the screen used most). */
  bold?: boolean;
  /** Leave the entry out of the top menu (it stays in the sidebar settings list). */
  menuHidden?: boolean;
};
export type NavGroup = {
  heading?: string;
  items: NavItem[];
  /** Top menu shows the group as one entry named after its heading, opening its first page; the sidebar lists every entry. */
  menuSingle?: boolean;
};
export type NavMenu = {
  label: string;
  /** Top-level link (no dropdown). */
  href?: string;
  /** Hide the whole menu unless the user may read at least one of these areas (fnd_areas keys). Omit = always shown. */
  requiresAnyArea?: string[];
  groups?: NavGroup[];
  /** Mega menu columns (default: 2 when there are 3+ groups, else 1). */
  columns?: 2 | 3;
};

/** Staff navigation. Hrefs are canonical tenant-host URLs (middleware rewrites them to /tenant/…). */
export const tenantNav: NavMenu[] = [
  { label: 'Dashboard', href: '/dashboard' },
  {
    // Orders, Production and Delivery in one mega menu (decided 2026-11-26).
    label: 'Operations',
    columns: 3,
    groups: [
      {
        // Order of the day's work (decided 2026-11-27)
        heading: 'Pre-Production', // was Orders (2026-11-29)
        items: [
          { label: 'Post Standing Orders', href: '/orders/standing' },
          { label: 'Enter Orders', href: '/orders', bold: true },
          { label: 'Import Orders', href: '/orders/import' },
          { label: 'Export Orders', href: '/orders/export', divider: true },
          { label: 'Manage Orders', href: '/manage-orders' },
          { label: 'Manage Standing Orders', href: '/orders/standing-mgmt' },
        ],
      },
      // Returns and credits live under Financials (decided 2026-11-25: the office that handles checks, credits and debits enters them)
      {
        heading: 'Production',
        items: [
          { label: 'Post Orders to Production', href: '/production/process' },
          { label: 'Order Analysis', href: '/production/analysis', soon: true },
          { label: 'Production Reports', href: '/production/packaging', divider: true }, // the reports hub: Baker's lists, packing reports, routing and invoicing (2026-11-29)
          { label: 'Post Orders to AR', href: '/production/post-to-ar', divider: true },
        ],
      },
      {
        // Fleet management, to be designed.
        heading: 'Post-Production', // was Delivery (2026-11-29)
        items: [
          { label: 'Confirm Deliveries', href: '/production/deliveries' },
          { label: 'Routes Maintenance', href: '/delivery/routes', area: 'delivery.routes' },
          { label: 'Vehicles', href: '/delivery/vehicles', soon: true },
          { label: 'Vehicle Maintenance', href: '/delivery/maintenance', soon: true },
          { label: 'Driver Checks', href: '/delivery/checks', soon: true },
          { label: 'Fuel & Costs', href: '/delivery/fuel', soon: true },
          { label: 'Renewals', href: '/delivery/renewals', soon: true },
          { label: 'Health Checks', href: '/production/health-checks', area: 'admin.health', divider: true }, // findings; the checks' settings stay in Admin › Health (2026-11-28; under Post-Production 2026-11-29)
        ],
      },
    ],
  },
  {
    label: 'Customers',
    groups: [
      {
        heading: 'Profiles',
        items: [
          { label: 'Customer Management', href: '/customers' },
        ],
      },
      {
        heading: 'Reporting',
        items: [
          { label: 'Reports', href: '/customers/reports', soon: true },
          { label: 'Import Customers', href: '/customers/import', area: 'customers.import' },
          { label: 'Export Customers', href: '/customers/export', area: 'customers.exports' },
        ],
      },
    ],
  },
  {
    label: 'Inventory',
    groups: [
      {
        heading: 'Items',
        items: [
          { label: 'Item Management', href: '/inventory/item-profile' },
          { label: 'Pricing Books', href: '/inventory/pricing' },
        ],
      },
      {
        heading: 'Costing',
        items: [
          { label: 'Recipes', href: '/inventory/recipes', area: 'inventory.recipes' },
          { label: 'Costing & COGS', href: '/inventory/costing', soon: true },
          { label: 'Waste Tracking', href: '/inventory/waste', soon: true },
        ],
      },
      {
        heading: 'Purchasing',
        items: [
          { label: 'Vendors', href: '/purchasing/vendors', area: 'purchasing.vendors' },
          { label: 'Vendor Items', href: '/purchasing/items', area: 'purchasing.vendors' },
          { label: 'Purchase Orders', href: '/purchasing/orders', soon: true },
          { label: 'Receiving', href: '/purchasing/receiving', soon: true },
        ],
      },
      {
        heading: 'Nutrition',
        items: [
          { label: 'Nutritional Analysis', href: '/inventory/nutrition', soon: true },
          { label: 'Nutrition Labels', href: '/inventory/labels' },
        ],
      },
      {
        heading: 'Insight',
        items: [
          { label: 'Reports', href: '/inventory/reports', soon: true },
          { label: 'Analysis', href: '/inventory/analysis', soon: true },
        ],
      },
    ],
  },
  {
    label: 'Financials',
    groups: [
      {
        heading: 'Receivables',
        items: [
          { label: 'AR Open Balances Report', href: '/financials/ar' },
          { label: 'AR Aging Report', href: '/financials/aging' },
          { label: 'Customer Statements', href: '/financials/statements' },
        ],
      },
      {
        heading: 'Cash',
        items: [
          { label: 'Enter Payments', href: '/financials/enter-payments' },
          { label: 'Payment History', href: '/financials/payments' },
          { label: 'Cash Reconciliation', href: '/financials/cash', soon: true },
        ],
      },
      {
        heading: 'Adjustments',
        items: [
          { label: 'Enter Credits', href: '/financials/credits' },
          { label: 'Enter Returns', href: '/financials/returns', soon: true },
        ],
      },
      {
        heading: 'Reporting',
        items: [
          { label: 'Sales Reports', href: '/financials/sales' },
          { label: 'Revenue Forecasting', href: '/financials/forecast' },
        ],
      },
    ],
  },
  {
    label: 'Organizer',
    requiresAnyArea: ['organizer.inbox', 'organizer.sheets', 'organizer.contacts', 'organizer.calendar', 'organizer.tasks'],
    groups: [
      {
        items: [
          { label: 'Inbox', href: '/organizer/inbox', area: 'organizer.inbox' },
          { label: 'Sheets', href: '/organizer/sheets', area: 'organizer.sheets' },
          { label: 'Documents', href: '/organizer/documents', soon: true },
          { label: 'Calendar', href: '/organizer/calendar', area: 'organizer.calendar' },
          { label: 'Contacts', href: '/organizer/contacts', area: 'organizer.contacts' },
          { label: 'Tasks', href: '/organizer/tasks', area: 'organizer.tasks' },
        ],
      },
    ],
  },
  // The whole menu (and every page under /admin) needs an admin area; see requiresAnyArea. Themes (admin.appearance) is here; everyone else picks themes from the moon menu.
  {
    label: 'Admin',
    requiresAnyArea: ['admin.roles', 'admin.customer-roles', 'admin.users', 'admin.groups', 'admin.channels', 'admin.production', 'admin.security', 'admin.appearance'],
    groups: [
      {
        heading: 'Application Settings',
        items: [
          {
            label: 'Application Settings',
            href: '/admin/production',
            area: 'admin.production',
            sections: [
              { key: 'codes', label: 'Production codes' },
              { key: 'methods', label: 'Delivery methods' },
              { key: 'numbering', label: 'Formats' },
              { key: 'pricing', label: 'Pricing' },
              { key: 'runs', label: 'Upcoming runs' },
            ],
          },
          { label: 'Security', href: '/admin/security', area: 'admin.security', menuHidden: true }, // sidebar only (owner 2026-12-03)
          { label: 'Health Checks', href: '/admin/health', area: 'admin.health', menuHidden: true },
          { label: 'Themes', href: '/admin/themes', area: 'admin.appearance' }, // theme editor and company themes (mockup theme-editor.html, 2026-12-03)
        ],
      },
      {
        heading: 'Company Settings',
        menuSingle: true, // one menu entry; its pages have their own sidebar (owner 2026-12-03)
        items: [
          { label: 'Roles', href: '/admin/roles', area: 'admin.roles' },
          { label: 'Users', href: '/admin/users', area: 'admin.users' },
          { label: 'Phone & Messaging', href: '/admin/channels', area: 'admin.channels' },
          { label: 'Email Orders', href: '/admin/email-orders', area: 'admin.channels' }, // order files emailed in (backlog 20)
          { label: 'Inbox Topics', href: '/admin/inbox-topics', area: 'admin.channels' }, // Contact us topics, who sees them, who is emailed
          { label: 'Lookup Codes', href: '/admin/lookup-codes', area: 'admin.production' }, // code lists for items, customers, orders (2026-11-29)
          {
            label: 'Item Setup', // item categories, units of measure and boxes: their own tables (owner decision 2026-11-29)
            href: '/admin/item-setup',
            area: 'admin.production',
            sections: [
              { key: 'categories', label: 'Item Categories' },
              { key: 'uoms', label: 'Units of Measure' },
              { key: 'boxes', label: 'Boxes' },
            ],
          },
        ],
      },
      {
        heading: 'Customer Settings',
        menuSingle: true,
        items: [
          { label: 'Customer Roles', href: '/admin/customer-roles', area: 'admin.customer-roles' },
          { label: 'Customer Users', href: '/admin/customer-users', area: 'admin.users' },
          { label: 'Customer Groups', href: '/admin/groups', area: 'admin.groups' },
        ],
      },
    ],
  },
];

/** Menus the user may see, given the areas they can read (null = unknown, show everything). */
export function visibleMenus(menus: NavMenu[], areas: string[] | null): NavMenu[] {
  if (areas === null) return menus;
  return menus.filter((m) => !m.requiresAnyArea || m.requiresAnyArea.some((a) => areas.includes(a)));
}

/** Customer-portal navigation under `/<account_slug>`. */
export function customerNav(basePath: string): NavMenu[] {
  return [
    { label: 'Dashboard', href: basePath },
    {
      label: 'Orders',
      groups: [
        {
          items: [
            { label: 'Manage Orders', href: `${basePath}/orders` },
            { label: 'Order History', href: `${basePath}/orders/history` },
            { label: 'Spec Sheets', href: `${basePath}/orders/spec-sheets` },
          ],
        },
      ],
    },
    {
      label: 'Invoicing',
      groups: [
        {
          items: [
            { label: 'Statements', href: `${basePath}/invoicing` },
            { label: 'Invoice History', href: `${basePath}/invoicing/history` },
            { label: 'Documents', href: `${basePath}/invoicing/documents` },
          ],
        },
      ],
    },
    {
      label: 'Payments',
      groups: [
        {
          items: [
            { label: 'Manage Payments', href: `${basePath}/payments` },
            { label: 'Payment History', href: `${basePath}/payments/history` },
          ],
        },
      ],
    },
    // customer administrators: their own people (who may sign in for their business)
    { label: 'Users', href: `${basePath}/users`, requiresAnyArea: ['portal.users'] },
  ];
}

/**
 * Groups as the top menu shows them: menuHidden entries dropped, and each run of menuSingle groups merged into one
 * unheaded group of single entries (named after the heading, opening the group's first built page).
 */
export function topMenuGroups(menu: NavMenu): NavGroup[] {
  const out: NavGroup[] = [];
  for (const g of menu.groups ?? []) {
    if (g.menuSingle) {
      const first = g.items.find((i) => !i.soon && !i.menuHidden);
      if (!first || !g.heading) continue;
      const entry: NavItem = { label: g.heading, href: first.href };
      const last = out[out.length - 1];
      if (last && last.menuSingle) last.items.push(entry);
      else out.push({ items: [{ ...entry, divider: out.length > 0 }], menuSingle: true });
      continue;
    }
    const items = g.items.filter((i) => !i.menuHidden);
    if (items.length) out.push({ heading: g.heading, items });
  }
  return out;
}

/**
 * Groups the sidebar lists on a page of this menu: a menuSingle group's pages list only their own group (Company
 * Settings, Customer Settings); every other page lists the groups that are not menuSingle.
 */
export function sidebarGroups(menu: NavMenu, activeHref: string | null): NavGroup[] {
  const groups = menu.groups ?? [];
  const own = groups.find((g) => g.items.some((i) => i.href === activeHref));
  return own?.menuSingle ? [own] : groups.filter((g) => !g.menuSingle);
}

export function menuItems(menu: NavMenu): NavItem[] {
  if (menu.href) return [{ label: menu.label, href: menu.href }];
  return (menu.groups ?? []).flatMap((g) => g.items);
}

/** Canonical path: strips the internal `/tenant` prefix and any trailing slash. */
export function normalizePath(pathname: string): string {
  let p = pathname.replace(/\/+$/, '') || '/';
  if (p === '/tenant') return '/dashboard';
  if (p.startsWith('/tenant/')) p = p.slice('/tenant'.length);
  return p;
}

/**
 * The single nav href that matches the current page: the longest href that equals the path or is a
 * path-segment prefix of it (so /orders/standing wins over /orders, and /orders/12/edit maps to /orders).
 */
export function findActiveHref(pathname: string, menus: NavMenu[]): string | null {
  const path = normalizePath(pathname);
  let best: string | null = null;
  for (const menu of menus) {
    for (const item of menuItems(menu)) {
      if (item.soon) continue;
      const matches = path === item.href || path.startsWith(item.href + '/');
      if (matches && (best === null || item.href.length > best.length)) best = item.href;
    }
  }
  return best;
}

/** The menu (top-level entry) containing the active href, for highlighting the parent. */
export function findActiveMenu(pathname: string, menus: NavMenu[]): NavMenu | null {
  const active = findActiveHref(pathname, menus);
  if (!active) return null;
  return menus.find((m) => menuItems(m).some((i) => i.href === active)) ?? null;
}

/** Top-level menu label + item for every built (non-"soon") entry the user may open. */
export type BuiltAction = { href: string; label: string; module: string };

export function isAuthorized(item: NavItem, userType: UserType | null | undefined): boolean {
  return !item.requires || (!!userType && item.requires.includes(userType));
}

export function builtActions(menus: NavMenu[], userType: UserType | null | undefined = 'TENANCY_USER'): BuiltAction[] {
  const out: BuiltAction[] = [];
  for (const menu of menus) {
    for (const item of menuItems(menu)) {
      if (item.soon || !isAuthorized(item, userType)) continue;
      out.push({ href: item.href, label: item.label, module: menu.label });
    }
  }
  return out;
}

/** First built entry of a menu (where a "Module" breadcrumb leads). */
export function firstBuiltHref(menu: NavMenu): string | null {
  return menuItems(menu).find((i) => !i.soon)?.href ?? null;
}
