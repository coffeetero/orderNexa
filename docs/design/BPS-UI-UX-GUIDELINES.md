# BPS UI/UX Guidelines

The living design standard for the BPS website (`website/`). Update this file whenever a design decision is approved, and add a line to the decision log at the end. Coding agents: the `bps-ui-design` skill (`.claude/skills/bps-ui-design/SKILL.md`) points here; read this file before changing any screen.

## 1. Philosophy and users

BPS is a data-heavy business application used all day by office staff, production teams, managers and owners. The goal is the polish of a modern SaaS product with the information density of professional desktop software.

- Modern does not mean large type, big cards, wide whitespace or extra scrolling.
- Every screen should show as much useful information as it can while staying easy to read.
- One coherent look across the whole application matters more than any single attractive screen.
- Existing business logic, calculations, permissions, database queries and workflows are never changed by design work.

## 2. The four layers and the two-phase rule

Every UI change belongs to one of four layers. Say which layer a change is in before making it.

| Layer | What it covers | Who may change it |
|---|---|---|
| 1. Theme and visual identity | Colors, semantic tokens, fonts, light/dark, theme switching | Phase 1. Through tokens only. |
| 2. Shared component styling | Borders, backgrounds, shadows, states of buttons, inputs, tables, cards, status indicators | Phase 1. Must not change a component's size. |
| 3. Screen layout and density | Where things sit, sizes, spacing, row heights, columns, what is shown | Phase 2. One screen at a time, each approved first. |
| 4. Workflows and interactions | Steps, field order, keyboard flow, navigation structure | Phase 2. Explicit approval, never bundled with cosmetics. |

**Phase 1 (design system and themes)** may change layers 1 and 2 only. It must not change screen layouts, field positions, navigation structure, workflows, component dimensions or information density. Any typography change must be checked for wrapping, clipping and layout shift.

**Phase 2 (screen by screen)**. For each screen, in this order:

1. Analyze the existing layout, function and user workflow.
2. Identify improvements to looks, density and productivity.
3. Present a visual mockup in the approved BPS theme.
4. Label each change as cosmetic, layout or workflow.
5. Explain benefits and tradeoffs.
6. Wait for explicit approval before implementing.

**Protected screens.** Some layouts were deliberately tuned for operations and must not be reorganized without explicit approval, even for a change that looks harmless:

- **Order Entry** (`/orders/new`, `/orders/[id]/edit`): optimized for heads-down, high-speed data entry.
- Treat any other entry or production-floor screen as protected until the owner says otherwise.

**Screens approved for layout change so far:** Dashboard (2026-11-25), AR Open Balances (2026-11-25), Admin › Company/Customer Users (Show inactive, Last activity; 2026-11-25), Customer portal › Users (new, 2026-11-25), Orders › Manage Orders (2026-11-25), Order Entry › Invoice No. box and order search fields only (2026-11-25), Order Entry › Prep field, Unit and Prep Fee columns only (2026-12-01), Financials › Enter Credits (2026-11-25), Inventory › Item Management › Details (Specification Sheet section only, 2026-11-30), Customer portal › Orders › Spec Sheets (new, 2026-11-30).

## 3. Target screens

- Primary: a 13-inch laptop with a 1920 × 1080 display. With normal display scaling (125–150%) and browser chrome, the usable viewport is roughly **1536 × 740** to **1280 × 600** CSS pixels. Design for that, not for 1920 × 1080.
- Also check: 1366 × 768, 1280 × 800, a large desktop, iPad (touch), and a phone.
- Large screens should use the extra space. Small screens reorganize (stack, fold the sidebar, scroll tables inside their own panel); they do not just shrink and do not drop essential functions.
- The sidebar docks at 1280px and wider; below that it opens as a sheet.

## 4. Themes and tokens

Architecture (`website/lib/theme/`): a theme is data only, 11 hex seed colors per mode (`themes.ts`). `derive.ts` turns seeds into a full token set and corrects anything that fails contrast; `tokens.ts` maps that onto the shadcn/Tailwind tokens; `apply.ts` writes them on `:root[data-bps-theme]`. The server paints the saved theme into the first HTML, so there is no flash. Users choose a theme and Light / Dark / Follow system under Profile › Appearance, and can build their own.

**BPS identity themes (built in):**

| Theme | Character | Accent |
|---|---|---|
| **Ledger** | Cool slate, white work surfaces | Ink blue |
| **Hearth** (default) | Warm grey, white panels | Copper |
| **Graphite** | Green-grey, dark top bar in both modes | Teal |
| **BPS Classic** | The old BPS window: Windows gray, blue top bar, yellow headers, cyan entry fields; light only | Windows blue |

Bakery (the original look), Clay, Sepia, High contrast and the curated catalog remain available. **Printing** still uses Bakery's fixed light colours. The **customer portal** shows the default theme (Hearth) whatever a device last chose; customers cannot pick a theme.

**Semantic tokens** (use these Tailwind names, never raw palette colors):

| Purpose | Token classes |
|---|---|
| Page / panels / sidebar | `bg-background`, `bg-card`, `bg-muted` |
| Text / secondary text | `text-foreground`, `text-muted-foreground` |
| Brand accent: primary buttons, links, selection | `bg-primary`, `text-primary`, `ring-ring` |
| Hover and selected rows | `bg-accent`, `bg-muted/40` |
| Lines | `border-border`, `border-input` |
| Good / money in | `text-success`, `bg-success-soft` |
| Caution | `text-warning`, `bg-warning-soft` |
| Information | `text-info`, `bg-info-soft` |
| Error / overdue / money out | `text-destructive` |

Rules:

- No hex colors and no raw Tailwind palette classes (`text-amber-600`, `bg-orange-500`, …) in screens. They do not follow themes or dark mode.
- The accent is for actions and selection. Green, amber, red and blue are for status only.
- New themes are added in `themes.ts` (built in) or `catalog.ts` (curated); `npm test` checks every theme for contrast.
- A color need that the tokens do not cover is a design-system change: propose a token, do not hard-code.
- Graphite's dark top bar is defined in `app/globals.css` (`.bps-topnav`).

## 5. Typography

- **Inter** is the one application font, for text and for numbers. No per-theme fonts: a font change shifts every layout.
- Playfair Display belongs to the public marketing pages only. It is being removed from staff screens as each screen is reviewed. Never set a figure in a serif.
- Sizes in use: `text-xs` (12px) for labels, table headers and secondary lines; `text-sm` (14px) for body, tables and controls; `text-lg` (18px) for a page title; `text-2xl` (24px) for a headline figure. Avoid one-off pixel sizes.
- Weights: 400 body, 500 labels and links, 600 headings and totals.
- Hierarchy comes from weight and color (`text-muted-foreground`) before size.
- Numbers in columns use tabular figures (already applied to every `th` and `td`; add `tabular-nums` elsewhere).

## 6. Spacing and density

Phase 1 does not change sizes. Current shared sizes: buttons and inputs 40px (`default`) and 36px (`sm`); top bar 56px; sidebar 260px.

Any density change is Phase 2 and screen-specific. The dashboard, as the first approved screen, uses: 12px gaps between panels, 40px panel headers, table rows with `py-1.5`, 16px horizontal cell padding. Use it as the reference when proposing other screens.

A user-selectable compact / comfortable density setting has been proposed but is **not approved**.

## 7. Components

Use the shared components in `website/components/ui/` and `website/components/bps/`. Change a look in the shared component, not per screen.

- **Navigation.** Top menubar for modules, context sidebar for quick access and recent records. The breadcrumb bar ends with a screen search (Ctrl+K) and 4 icon quick buttons each user assigns from the avatar menu (default Enter Orders, Enter Payments, Customers, Items). Structure is layer 4.
- **Panels and cards.** One border, `bg-card`, small radius, at most `shadow-sm`. A title row with an optional sub-line and one link. Do not put a card around every number; group related figures in one panel with hairline dividers.
- **Tables.** Left-align text, right-align numbers and money. Header in `text-xs`, muted, on `bg-muted/50`. Headers are always centered over their column, whatever the column's alignment. When a header is too wide for its column, break it onto two lines rather than widening the column or abbreviating it; headers are bottom-aligned (`align-bottom`), so single-line headers sit on the same baseline as the second line of two-line ones. Row hover `bg-muted/40`. Totals in a distinct final row. Wide tables scroll inside their own container.
- **Reordering rows.** Wherever the user sets an order (lookup codes, item categories, units, boxes, route stops, task lists), rows are reordered by **drag and drop**, not ↑ ↓ buttons:
  - each row starts with a grip handle (`⋮⋮`, `text-muted-foreground`, `cursor-grab`); a row is dragged by its handle only, so the rest stays clickable and editable;
  - while dragging, the row fades and a 2px `bg-primary` line shows where it will land (above or below the row under the pointer, by its middle);
  - rows moved but not yet saved keep the changed-row highlight until Save; Cancel puts them back;
  - keyboard: focus the handle and press Alt+↑ / Alt+↓ (Option on a Mac) to move one row; focus stays on the moved row;
  - the handle has an accessible label ("Drag to reorder, or Alt+Up / Alt+Down") and a hover tip; on iPad the handle is the touch target (at least 40px tall row).
  The order itself is saved by the database as before (display or sort order); dragging only changes the list on screen.
- **New / Add buttons.** The button sits with the list it adds to:
  - when it adds an entry to the **sidebar list** (a customer, recipe, vendor, pricing book), "+ New" is the first thing at the top of the sidebar;
  - when it adds a **row to the grid on the page** (a category, unit, box, code), "+ <Thing>" sits at the **right end of the toolbar above that grid**, named for what it adds ("+ Category", never a bare "+ Add").
- **Delete / Remove.** Always the **trash can** icon (lucide `Trash2`, 16px, muted, red on hover), never an "×" or other icon; in text and tips it is called the trash can. In a grid it sits at the end of the row. When the row can't be deleted (it is in use), the trash can stays in place, greyed, and its hover tip says why ("In use on 12 items: clear Active instead"), so every row looks the same.
- **Selecting rows in a list.** The selection checkbox is the **last column** of the grid. "Select all" is the checkbox in that column's header, with no title (it shows checked, part-checked or empty). 
- **Forms.** Label above the field, required fields marked with `*`. Field order and tab order are layer 4.
- **Dialogs.** Title says the action; primary button on the right names the action ("Save payment", not "OK"). Destructive actions use the destructive style and say what will be lost.
- **Button order.** In every form, panel and dialog: Cancel (outline) on the left, the main action (primary) on its right. An action the person came to do, such as Send invite, uses the primary style too.
- **Save and Cancel on a page.** On a page where the person edits and then saves (maintenance screens, settings, setup grids), Cancel and Save sit at the **top right of the page, on the title row**, so they are always in the same place and never scroll out of view below a long list. An "n unsaved changes" note may sit just left of them. One Save covers everything changed on the page. Dialogs and drawers keep their buttons at the bottom right.
- **Messages.** A warning or refusal the person must read (a rule broken, a value missing, "discard your changes?") opens a popup (alert dialog) with OK, or Cancel and the action. Toasts are only for notifications that need no answer, such as Saved.
- **Reports and print.** Print colors are fixed (Bakery light) regardless of the screen theme.
- **Icons.** `lucide-react` only, 16px in text rows, with an accessible label when the icon is the whole control.

## 8. Status, money, dates and numbers

- **Status** is shown with a colored dot or soft-background pill plus a word. Never color alone.
- **Money**: `$1,234.56`, two decimals, right-aligned. The sign goes before the `$`. Whole dollars only in headline figures.
- **Quantities**: thousands separators, right-aligned.
- **Dates**: computed in the database in the tenant's time zone. Show one format per screen.
- **Change vs a prior period**: ▲ or ▼, the percentage, and what it is compared to. Green up, red down.
- Totals, dates and business rules are computed in database functions, never in the website.

## 9. Accessibility and keyboard

- Text contrast at least 4.5:1, controls and focus rings 3:1 (enforced for themes by the tests).
- Every control is reachable by keyboard and shows a visible focus ring (`focus-visible:ring-2 ring-ring`).
- Touch targets at least 40px on iPad.
- Data-entry screens keep their existing tab order and shortcuts.
- Respect reduced-motion; keep transitions short.

## 10. Patterns to avoid

- Raw palette colors or hex values in a screen.
- Serif or decorative fonts in the application; oversized headings.
- A card, icon tile and shadow around every figure.
- Large padding that forces scrolling on a 1280 × 600 viewport.
- Capping content width so wide screens sit half empty.
- Formatting money or dates differently on different screens.
- Mixing a layout or workflow change into a cosmetic change.
- Reorganizing a protected screen.

## 11. Review checklist

Before calling UI work done:

- [ ] The change is labeled with its layer; layers 3 and 4 have explicit approval for this screen.
- [ ] Only tokens are used for color; it reads correctly in Hearth, Ledger and Graphite, light and dark.
- [ ] Checked at about 1536 × 740 and 1280 × 600, and on iPad width; no clipping, unwanted wrapping or sideways page scroll.
- [ ] Numbers are right-aligned with tabular figures; money and dates follow section 8.
- [ ] Keyboard path and focus rings work; tab order unchanged on entry screens.
- [ ] Permissions, queries, calculations and workflows are unchanged.
- [ ] `npm test` and the type check pass.
- [ ] This document is updated if a new decision was approved.

## 12. Known gaps

- About 150 uses of raw Tailwind palette colors (amber, orange, sky, red, green) remain across screens and need moving to tokens.
- Playfair Display is still set inline on several staff and portal screens.
- Money and dates are formatted in place in many files; there is no shared formatter yet.
- Four control heights (28, 32, 36, 40px) are mixed across screens.
- Main content is capped at 1440px wide.

## 13. Decision log

| Date | Decision |
|---|---|
| 2026-11-25 | Two-phase approach adopted: design system and themes first, then screen-by-screen layout with approval per screen. |
| 2026-11-25 | Ledger, Hearth and Graphite approved as BPS themes. Hearth chosen by the owner as the default. |
| 2026-11-25 | Inter stays the single application font; no per-theme fonts. |
| 2026-11-25 | Dashboard layout redesign approved and implemented. |
| 2026-11-25 | Order Entry declared a protected screen. |
| 2026-11-25 | Hearth is the default for everyone until they choose another theme; the customer portal shows Hearth too (it was fixed to Bakery). Printing stays Bakery light. |
| 2026-11-25 | Admin › Users: Show inactive users checkbox (off by default, says how many are hidden), Last activity column (time and approximate place), "Active in this company" wording; ended accounts labeled Ended. |
| 2026-11-25 | Customer portal › Users for customer administrators (list, add, role, invite, deactivate; never their own access), styled like the approved Dashboard panels. |
| 2026-11-25 | Privacy line for customer users: the bakery (second-level support) sees their name, email, role, account and status and can deactivate them; their activity times, IP addresses and places are visible only to their own customer administrator. Customer Users has no Last activity column. |
| 2026-11-25 | Button order everywhere: Cancel on the left, main action (primary) on the right; Send invite is primary. Applied to Admin › Users and portal › Users. |
| 2026-11-25 | Manage Orders redesign (docs/design/mockups/manage-orders.html): real orders; Day dropdown (Yesterday, Today, Tomorrow, This week; Today by default) with From / To dates always shown, Shift and Group dropdowns (All shifts, Group by Shift by default); compact one-line summary strip, centered, status figures filter the list; search right above the list; 50 per page with group subtotals over all pages; no header buttons (New order and Export Orders are in Quick access); shift names from the company's production codes (AM, PM, PM2, …). |
| 2026-11-25 | AR Open Balances: list only customers with an open balance (with the balance), click a name for its open items below (each with the payments and credits applied and what else they covered), collapsible first section that folds when a customer is opened. |
| 2026-11-25 | Financials › Cash › Enter Payments (docs/design/mockups/enter-payments.html), modeled on old BPS AR - Payments: Customer picker as in Enter Orders (accounts only), Received, Check no. (CASH for cash), Amount, live Check balance; cursor waits in Invoice #, ↑ ↓ / typing / click picks, Enter or Tab to Payment (defaults to what is open), Enter applies and moves to the next open one; Tab to Allowance and Allowance reason (why and which items, stored on the invoice); credits taken whole; read-only list with one live Balance column (Returns column kept); Cancel and Save payment top right; over-applying blocks Save, money left over is kept as unapplied cash only after asking. Manage Payments renamed Payment History. |
| 2026-11-25 | Enter Payments: earlier payments with unapplied cash show in the list as PMT rows and are taken whole like credits (oldest money is applied first); a new payment needs its check no. or CASH (reapplying earlier cash alone does not); money left over gets a gentle confirm. |
| 2026-11-25 | New built-in theme BPS Classic (docs/design/mockups/bps-classic-theme.html): old BPS window colours, softened to pass contrast, light only. Windows gray and blue, blue top bar, yellow table headers and grid lines everywhere; screens opt in to yellow field labels (bps-label), cyan fields you type in (bps-entry), yellow highlighted amounts (bps-hi) and a blue selected row (bps-sel). These styles exist only under data-bps-theme='bps-classic', so other themes are unchanged. Enter Payments uses all four. |
| 2026-11-25 | Order Entry (protected; this change only, docs/design/mockups/order-entry-invoice-no.html): read-only Invoice No. box in the item row, left of the read-only Order Number, not in the tab order. Shows the invoice number once the Packaging List has issued it, otherwise Draft (run processed), Not invoiced, or New. Search existing orders also matches invoice no., PO and customer number, and each row shows the invoice no. and PO. |
| 2026-11-25 | Order Entry (owner request): PO Number 20% narrower (115px); Invoice No. and Order Number the same width as PO Number. The cutoff line is removed from staff Enter Orders: cutoffs apply to customers only (the save function still enforces them for customers). |
| 2026-11-25 | Order Entry (owner request, no mockup): Quantity label shortened to QTY and its box 25% narrower (60px). |
| 2026-11-25 | Order Entry (owner request): PO Number, Total Order, Invoice No. and Order Number are the same width as Delivery (96px). |
| 2026-11-25 | Financials › Enter Credits redesign (docs/design/mockups/enter-credits.html): filters Customer (Enter Orders customer search, account customers only; its departments' and sites' orders are included), Production Date (today by default) and Production Time; orders list (Order No., Dept/Event, Amount, Invoice, Status) capped at about 8 rows with its own scroll; picking an order shows Item name, Qty, Price, Extended, Credit Qty, Credit Amt; Reason, then Cancel and Save under the grid. One credit memo per order. Orders not on an issued invoice are greyed out. Credit Amt is a screen preview; the saved amount and the limits come from the database. |
| 2026-11-25 | Enter Credits (owner request): Find by dropdown (Order No. default, Invoice No., PO No.) and a Number box left of the customer search; Enter finds the order and opens its account, date and time with the order selected, several matches show a list to click, blank + Enter moves to the customer search. Production Date and Time are disabled until a customer is chosen. |
| 2026-11-25 | Enter Credits (owner request): Orders grid gains PO Number, Order No. and Invoice No. (renamed) centered; the items grid is titled Order Detail with Qty centered; Cancel and Save move to the right of the Orders bar; Reason fills in from the credit lines ("Credit 3 Whole Wheat, Credit 2 Brioche") until the user types their own. |
| 2026-11-25 | Enter Credits (owner request): while a number is in the Find box, Customer, Production Date and Production Time are disabled (clear the number to change them); the Orders bar reads "Orders for <customer> · <date> <time>". |
| 2026-11-25 | Enter Credits: a Credit Qty above what is left (ordered less earlier credits) turns the box red, shows "Only N left" in Credit Amt, is left out of the total and keeps Save off; the database refuses it too. |
| 2026-11-25 | Enter Credits: an order found by number whose account is inactive still shows the account in the Customer box and the Orders heading (the picker lists active accounts only). |
| 2026-11-25 | Enter Credits: Order Detail shows Credited Qty (earlier credits on the line, from the stored ar_transaction_lines.quantity_credited) before Credit Qty; quantity only, no credited amount column, by owner decision. |
| 2026-11-25 | Enter Credits: Clear button left of Cancel on the Orders bar (Clear, Cancel, Save). Clear starts over (number, customer, lists cleared, date back to today, cursor in Number); Cancel only drops the typed credit quantities and reason. |
| 2026-11-25 | Enter Credits: Orders grid starts with Date (the order date, MM/DD/YYYY, centered) before Order No. |
| 2026-11-25 | Organizer › Calendar: Day / Week / Month / Agenda with a left rail (Create, mini month, calendars with show/hide, production-run overlay); event dialog with repeat; Google-style keyboard shortcuts. |
| 2026-11-25 | Calendar colours come from theme tokens (accent, info, success, warning, destructive, muted); read-only items from BPS (production runs) are drawn with a dashed outline. Bends the status-colour rule; owner to confirm or ask for categorical tokens. |
| 2026-11-25 | Organizer › Tasks: three panes (views + lists rail, task list, details pane that saves per field); Google Tasks model (lists, star, date and optional time, one level of subtasks, Completed section, My order / Date / Starred sort) plus company-shared lists, assign to staff, Upcoming / Starred / Assigned to me views; delete with Undo instead of a confirm. |
| 2026-11-25 | Repeating tasks: the next occurrence is created in the database on completion; a late completion skips to today or later; repeats may carry subtasks. |
| 2026-11-25 | Inventory › Recipes (new screen): two panes like Contacts; recipe = base-batch weights, baker's % of total flour incl. pre-ferment flour (BBGA overall formula), all figures from inv_recipe_calc; summary column beside the formula only at 1700px+, below it otherwise. |
| 2026-11-25 | Recipe ingredients are a per-tenant catalog (inv_ingredients) with role, price and allergens, not fnd_items; recipes link to items through dough_code = fnd_items.dough_type and an optional finished item. |
| 2026-11-25 | Batch sheets print in fixed black on white, like nutrition labels. |
| 2026-11-26 | Grid headers always centered; a header too wide for its column goes onto two lines, and all headers are bottom-aligned so single-line ones line up with the second line. Applies to every grid through one rule in globals.css (thead th), which overrides per-column alignment classes; cells keep their own alignment. |
| 2026-11-26 | Menu: Orders and Production merged into one Operations mega menu with three columns, Orders, Production and Delivery (planned: Routes Maintenance, Vehicles, Maintenance, Driver Checks, Fuel & Costs, Renewals). Branch ui-redesign. |
| 2026-11-26 | Breadcrumb bar: screen search (Ctrl+K, jumps to a screen) then 4 icon quick buttons at the right end; each user assigns them from Quick Buttons in the avatar menu (under Appearance), saved as their Quick access pins; the list shows only screens the user may open; defaults Enter Orders, Enter Payments, Customers, Items. The dead search icon in the top bar was removed. Bar 42px, breadcrumb text 14px, buttons and search 32px, icons 20px (touch friendly on iPad). |
| 2026-11-26 | Keyboard: Alt+Shift+1 to 4 (Option+Shift on a Mac) open the 4 quick buttons (plain Alt+digit switches tabs in Brave and Linux browsers); Ctrl+K (⌘K on a Mac) focuses screen search; labels and tooltips show the key for the user's computer. Browser keys (F5, F1, F3, F6, F11, F12, Ctrl+R/F/P/W/T) are never taken over, even where old BPS used them. |
| 2026-11-26 | Operations › Delivery › Routes Maintenance (docs/design/mockups/routes-maintenance.html): day of week buttons and production time in the title row; routes on the left with stop counts for all 7 days of that time, unassigned ship-to locations under them (Ordering only by default); the selected route's stops on the right (window and driver notes edited in place, ↑ ↓ buttons, Alt+↑/↓, Delete); Copy day, Date changes and Edit route dialogs; route sheet print in fixed black on white. |
| 2026-11-26 | Routes: stops are per ship-to (account or department; sites ride with their parent), one route per ship-to per day + production time; a department without its own stop follows its account's stop. Process run stamps each own-fleet shipment's route and stop from the delivery date's day of week and code with date changes applied; the Route Delivery Report prints in route order and stop number. |
| 2026-11-26 | Dense grids at 1280px: secondary columns fold into the main cell (customer number below 1440px, address below 1700px) instead of scrolling sideways; panel action buttons may show icons only below 1600px, with a tooltip and accessible label. |
| 2026-11-26 | Customer Management › Profile shows a read-only "Delivery routes" summary; routes are changed only in Routes Maintenance. |
| 2026-11-26 | Order Entry › Copy order (docs/design/mockups/order-entry-copy.html): a Copy button beside Search (needs only a customer) opens a drawer of that customer's past orders for one date (Last <weekday> default, Yesterday, or a date) and production code, grouped by Department/Event; each line has a checkbox (all checked; a group checkbox checks or clears its lines; inactive items cannot be checked; "no price" items copy when checked). With no order started yet, Copy starts a new one with the copied order's department/event. Copied lines are added to the order, priced for the current order, and show a "copied" tag until their quantity changes (on screen only). Search is unchanged. |
| 2026-11-26 | Order Entry › Department/Event list: one sorted list of the department/events this customer ordered under in the last 8 days (production date and the 7 days before, any production time); those with an order for the same day and time show its amount as a right-aligned bold column and open that order. No order numbers or Qty. Clicking the arrow loads the list like ↓. Order Number box widened from 96 to 120px. |
| 2026-11-27 | Order Entry line grid: a Sample checkbox as the last column (no mockup, approved to adjust later): checked prices the line at 0, unchecked restores the item price; the Sample button marks every line. Lines whose item is on the customer's standing order for that day and time cannot be deleted (greyed bin, "set the quantity to 0"). A new order for a future date under the customer's own department/event starts filled in from the standing order. |
| 2026-11-27 | Post Standing Orders: a To date beside Production Date (post several days at once); rows grouped by day and time; status column shows Posted / Posted to AR / Posted, order deleted; already-posted rows can be checked again (adds only missing items). Production: Process Run renamed Post Orders to Production; new screen Post Orders to AR (only step that numbers invoices). Admin › Application Settings › Numbering: Debit memo numbers and Accounting rules (Strict/Relaxed). |
| 2026-11-27 | Operations menu follows the day's work. Orders: Post Standing Orders, Call Up List, Enter Orders, Import Orders, Export Orders, then Manage Orders, Manage Standing Orders. Production: Post Orders to Production, Order Analysis, Baker's Reports, then Print Invoices, Packing Labels, Packing Lists, then Post Orders to AR. Delivery: Route Delivery Reports, Confirm Deliveries, Routes Maintenance, then the fleet screens. Estimate Production and Mixing Sheets dropped. A nav entry may set `divider` (thin line above it); a screen on one of the user's quick buttons shows its key (Alt+Shift+n) at the right. |
| 2026-11-27 | Call Up List (no mockup, approved): Manage Standing Orders gets Call (checkbox) and Assigned to (staff, blank = Anyone) after Production Time, saved per customer + day + time to the Save To days. Enter Orders' docked sidebar shows "Call Up List" ("n of m called", "hide already called") in place of Recent orders (also dropped from the other Operations pages): one row per customer per day with a Called checkbox, the day's orders by time and amount (click opens the order; the name opens the first), "not posted", the phone as a tel: link and the assigned clerks. Called rows go to the bottom, greyed. |
| 2026-11-27 | Icon-only buttons use the shared HoverTip (components/bps/HoverTip.tsx): a hover label after 200 ms (the browser `title` takes ~1 s and cannot be shortened), shown on disabled buttons too, plus an aria-label. Order Entry: Search, Copy, Sample (gift icon) and Clear Order (eraser icon, was Refresh). |
| 2026-11-27 | Inventory › Pricing Books (owner request, no mockup): Recent items dropped from the sidebar; the book list (New, Copy As New, filters, list) moves into the docked sidebar like Recipes and Vendors, and stays on the page below 1280px. List rows in 12px (text-xs) with 20% less vertical padding (6.4px instead of 8px). Branch next16-upgrade. |
| 2026-11-27 | Narrow screens: the sidebar button is shown only when the drawer has something in it (recent lists, Admin sections, or a page list kept in the drawer); pages whose list stays on the page no longer open a blank drawer. |
| 2026-11-27 | Financials › AR Open Balances (owner request, no mockup): the customer search and list (checkbox, name, number, balance, select-all) move to the sidebar in 12px; the sidebar is 340px wide on this screen only (PAGE_SIDEBAR in lib/nav-records.ts, default 260px). Below 1280px the list lives in the sidebar drawer, not on the page. Opening a customer no longer folds the Customers panel. Then (owner request): As of date and Run sit at the top of the sidebar above the search; the checkboxes (rows and select-all) are at the right; the body uses the full width (no centred 5xl cap, 8px padding) and the Customers summary panel is removed. Below the title two tabs, Transactions (the opened customer's open items) and PDF Report (the report with Download, Print, Save to documents); clicking a customer name switches to Transactions, Run switches to PDF Report. Transactions has an Excel button (open-items-<customer no>-<date>.xlsx: the on-screen columns and the Balance, no applied-payment detail). Help line: "Click the customer name to show the transactions. Select the customers to include in the PDF report." The PDF preview fits the page width (Chrome #view=FitH, thumbnails closed) and its window reaches the bottom of the screen. Branch next16-upgrade. |
| 2026-11-27 | Financials › AR Aging Report (owner request): same layout as AR Open Balances Report (sidebar with As of date and Run, customers with an open balance and their balance, checkboxes right, 340px, drawer on iPad; full-width body; Transactions and PDF Report tabs; Excel). Its Transactions header also shows the customer's aging buckets (Current, 1-30, 31-60, 61-90, Over 90, Total from ar_aging_get). The Aging PDF is portrait. Branch next16-upgrade. |
| 2026-11-27 | Dashboard (owner request): the six key-figure tiles center their label, figure and comparison line; size and spacing unchanged. Panels keep the table alignment rules (text left, money right). |
| 2026-11-27 | Dashboard sales charts (docs: mockup artifact "Dashboard sales charts"): below the key figures, "Sales, year to date" (Jan 1 to today vs the same days last year, invoiced less credits, from ar_sales_dashboard_get) with three cards: By account (vertical bars by month, last year soft gold then this year emerald, account picker, totals and change above), By segment and By item (pies of this year's shares, top 7 items + All others, gray for Unassigned / All others; legend with amount, share and change vs last year). Chart colours are tokens in globals.css (--chart-this, --chart-last, --chart-cat-1..7, --chart-other), validated for colour-blind separation in light and dark. Three columns from 1536px, two from 768px. Shown to users with financials.aging. |
| 2026-11-27 | Customers › Profile: Segment (accounts only) next to Customer Type, from the company's CUSTOMERSEGMENT list (Aggregators, Caterers, Corporations, Hotels, Restaurants, Retail, Other); blank = Unassigned. Sites and departments count under their account. |
| 2026-11-27 | Dashboard (owner request): AR Aging becomes a vertical bar chart (Current, 1-30, 31-60, 61-90, Over 90, each bar labelled with its amount, status colours kept, Total AR in the header) and moves into the sales chart grid to the right of By item; the grid is two columns (2 x 2). Customer Accounts takes the full width of its row. |
| 2026-11-27 | Dashboard (owner request): Customer Accounts is half width (left column) and shows Over 60 days (61-90 plus over 90, d60_plus from ar_dashboard_get) instead of Over 90 days; By account bars up to 24px each and AR Aging bars up to 88px (twice as wide). |
| 2026-11-27 | Dashboard (owner request): Production report and New order buttons removed from the header (both are in the menu and quick buttons). |
| 2026-11-27 | Dashboard AR Aging (owner request): Current bar removed; four separate buckets labelled 1–30 Days, 30 Days + (31–60), 60 Days + (61–90), 90 Days + (over 90). Total AR in the header still includes current amounts. |
| 2026-11-27 | Dashboard (owner request): Customer Accounts card removed (balances by account are on AR Open Balances Report). The Dashboard now ends with Today's Orders and Production Summary. |
| 2026-11-27 | Operations › Delivery › Routes Maintenance (owner request): a Google map under the selected route's stops: the bakery's address as start (when it has one), a numbered pin per stop in stop order joined by straight lines, click a pin for the customer and address; stops not yet on the map are listed under it. Addresses are geocoded on the server (Google Geocoding, key GOOGLE_GEOCODING_KEY) into fnd_contact_points latitude / longitude: on first view of a route, and for all addresses through /api/geocode/run; the browser key (NEXT_PUBLIC_GOOGLE_MAPS_KEY) only draws the map. Without keys the panel says what to set. |
| 2026-11-27 | Customers › Contacts (owner approved mockup docs/design/mockups/customer-contacts.html, v5): one list-and-card view. Left, under + New (Address, Note, Contact Person), the Contact Record list: addresses named by role (Billing & Shipping, Billing, Shipping, Address) with a Validated / Google suggests / Not found tag, then notes (the customer's notes, also on the Notes tab), old-system notes and contact persons. Right, the record's card with Remove / Cancel / Save. Address card: one box holding the address (name lines, street, city line) and its Instructions; to its right Billing Address, Shipping Address (not for pickup customers) and Validated checkboxes and a Map link; Google's suggestion under it with Accept / Reject. Billing and Shipping each belong to one address (ticking moves them; the only Billing can't be unticked). The Shipping address's instructions print in the box left of the invoice totals. Departments show the same view on Profile, using their account's addresses read-only until they get their own. Dashboard: a warning bar under the key figures counts addresses needing review and opens Customer Management listing only those customers. |
| 2026-11-27 | Messages (owner request): warnings and refusals open a popup, not a toast; toasts stay for notifications such as Saved. First applied on Customers › Contacts. Contact Person card: first and last name on one line, Role / title on the next; the phone/email value field is half the card width. |
| 2026-11-27 | Customers › Contacts (owner request): on wide screens (1280px and up) the record card takes half the tab width (the list keeps 280px beside it); narrower screens keep the full width. |
| 2026-11-28 | Dashboard Health Checks (owner approved mockup docs/design/mockups/dashboard-health-checks.html): the docked sidebar shows "Health Checks" (Open link to Admin › Health, last run and open count) with the open findings grouped by type (Errors, Warnings, Information; icon and count, foldable; "None open" for an empty type; Information folded when there are errors), then by check with its count, the first 5 findings per check and "n more" to Admin › Health. A finding opens its record. All clear and Not run yet states. Only for users with admin.health; below 1280px it sits in the sidebar drawer (PAGE_SIDEBAR inDrawer with area), which now closes when a link in it goes to another page. |
| 2026-11-28 | Dashboard Health Checks (owner request): the type icon sits to the right of Errors / Warnings / Information; type headings 12px; findings indented 16px with more space between them (4px above and below, 18px line height); account findings start with the customer name ("MRS BAKING has no address."), also in Admin › Health. |
| 2026-11-28 | Dashboard Health Checks (owner request): type headings 15px bold; findings 14px with 20px line height and 11px between them (5.5px above and below). |
| 2026-11-28 | Dashboard Health Checks (owner request): a 1px border-token line between findings of a check; "n more" 13.5px. |
| 2026-11-28 | Dashboard (owner request): the docked sidebar is 312px (20% wider than the default 260px) for users who see Health Checks; others keep 260px. |
| 2026-11-28 | Dashboard Health Checks (owner request): each check shows its first 3 records by name only (record_name from fnd_health_findings_get, the customer's current name; the sentence for non-customer checks), then "n more" to Admin › Health?check=<code>. |
| 2026-11-28 | Admin › Health (owner approved mockup docs/design/mockups/admin-health-checks.html): clicking a check (its row or name) filters Findings to it, shown as a removable chip; /admin/health?check=<code> (the Dashboard's "n more") opens it filtered. Findings are grouped by check: a group row with the type, check name, count and What to do, then one line per record (customer name, or the sentence for non-customer checks), Found, Open and Mark fixed. |
| 2026-11-28 | Dashboard Health Checks (owner request): no records in the sidebar; under each type, one 14px line per check with its count (lines between), opening Admin › Health filtered to that check. Records are on Admin › Health only. |
| 2026-11-28 | Dashboard Health Checks (owner request): no count on the Errors / Warnings / Information headings (each check keeps its count); 3px more space between the type groups. |
| 2026-11-28 | Dashboard Health Checks (owner request): no lines between the checks. |
| 2026-11-28 | Breadcrumb bar (owner request, every page): the "Search screens" box is removed; Ctrl+K (⌘K) still shows it, focused, in the same place, and it hides again on Escape, after choosing a screen or when focus leaves it. |
| 2026-11-28 | Dashboard (owner request): the "customer addresses need review" bar is removed; the address review is now health checks (Addresses Google corrects, Addresses Google can't confirm, Customers with no Billing address, Delivered customers with no Shipping address), listed per customer in Admin › Health. Health Checks findings name a customer as "number · name". |
| 2026-11-28 | Dashboard sales charts (owner request): By account becomes a line chart (last year soft gold, this year emerald, 2px lines, 8px dots, hover a month for both amounts; legend shows line swatches); AR Aging moves to the first card of the grid (AR Aging, By account / By segment, By item). |
| 2026-11-28 | Dashboard By account (owner request): back to vertical bars, now overlapping instead of side by side: each month both years share one bar position (up to 28px), the taller behind and the shorter in front with a 2px card-colour ring; colours, legend squares and hover amounts as before. Replaces the line chart tried the same day. |
| 2026-11-28 | Dashboard sales charts (owner request): the "Sales, year to date" line above the charts is removed; the cards are titled YTD Sales By Account, YTD Sales By Segment and YTD Sales By Item. |
| 2026-11-28 | Health Checks findings (owner request): moved to their own page, Operations › Health Checks (/production/health-checks, end of the Production column; admin.health readers). It keeps the grouped findings, type filters and Show fixed, and a Check dropdown replaces clicking a check; ?check=<code> opens it filtered (Dashboard sidebar checks, Admin check names). Admin › Health keeps only the checks table (enable, run, counts); each check name links to its findings. |
| 2026-11-28 | Operations › Health Checks (owner request): no recent lists in the sidebar; it shows the same Health Checks list as the Dashboard (312px, in the drawer on iPad). Picking a check there highlights it and shows only its records ("<check> (n)" with Show all); clicking it again shows all. The Check dropdown is removed. |
| 2026-11-28 | Operations › Health Checks (owner request): the Error / Warning / Information checkboxes are removed (the sidebar already groups by type); Show fixed (30 days) stays. |
| 2026-11-28 | Operations › Health Checks (owner request): no Mark fixed; a finding is fixed on its record and the next run clears it (any future "ignore" would be a checkbox on the record itself). Address checks follow the owner's rules: only accounts need a Billing address (Accounts with no Billing address); accounts and sites that are not pickup need a Shipping address of their own; departments need neither. |
| 2026-11-28 | Customers › Contacts (owner rules): the "no Shipping address" warning is not shown for departments; the missing-Billing flag applies to accounts only. |
| 2026-11-28 | Operations › Health Checks (owner request): the sidebar's first check is picked on opening and one check is always picked; the heading shows its name, count and What to do, and the table has no group rows or Show all. Items not ordered and Pricing books not used list one row per record with checkboxes and Inactivate / Disable (confirmed in a dialog), for people who may change items / pricing books. Run Health Checks (all enabled checks) at the top right for Health Checks writers. |
| 2026-11-28 | Health heart (owner request): red with open errors (blinking), orange with warnings only, blue with information only, green when nothing is open, grey before the first run; it counts open findings and opens Operations › Health Checks. |
| 2026-11-29 | Operations › Manage Standing Orders (mockup standing-orders-prep-copy.html approved): Prep Options column on the lines and a Prep Options picker on the item row (the Order Entry control; the item's defaults for a new line); the same item may be on the standing order again with other prep options. A Copy button beside Refresh opens Copy from order (the Order Entry drawer, opening on today and the screen's production time); ticked lines are added and marked copied until saved, and a line with the same item and prep options updates that line's quantity. Menu: the Operations headings are Pre-Production, Production and Post-Production; Health Checks sits at the end of Post-Production and Print Invoices at the end of Production. |
| 2026-11-29 | Operations › Manage Standing Orders (owner request, built without a mockup to test the same day): a Suggest button beside Copy fills the grid from the customer's last 12 weeks of orders for the selected day and time. Items on half the orders or more get the quantity ordered most often and their usual prep options; rarer items are added at 0 as call reminders. Suggested lines are marked "suggested" until saved; a reminder never lowers a quantity already on the line. |
| 2026-11-29 | Admin › Company Settings › Lookup Codes (mockup lookup-codes.html approved): code categories on the left (loaded from the old BPS codes table), the codes of the one picked on the right with Order, Code, Name, Used by, Default, Active and Delete (unused codes only). Codes are typed only when added; fixed categories are view only; production codes stay in Application Settings. Editing needs Application Settings write access. |
| 2026-11-29 | Customers › Customer Management › Profile (owner request, placement given by the owner): Billing Type and Billing Period dropdowns below Invoice Copy Count, fed by the BLNGTYPE / BLNGPRD lookup codes; disabled for departments (they bill to their account), like Invoice Copy Count. |
| 2026-11-29 | Inventory › Item Management › Details (owner request): a Box dropdown in Dimensions, before Qty / Box, from the new boxes table (inv_boxes, filled from the old BPS box table); the Box Types lookup list was removed. |
| 2026-11-29 | Operations › Baker's Reports (owner request): the sidebar lists the reports to pick (Baker's Production List #1, #2) instead of Recent customers / Recent production runs; the page heading and description follow the report picked. The PDFs follow the old BPS lists: #1 two columns by dough, shape and weight; #2 one column by dough, production time, shape and weight with machine settings; both show pieces for counted units. |
| 2026-11-29 | Operations › Packing Reports (owner request) replaces Packing Lists: the sidebar picks Packing List (the per-customer list that numbers invoices) or Item Packing Summary (the old BPS cards, 4 per page: recipes at 1 lb of dough each, full trays at the item's box capacity and items left, with Scooper / Mixer lines). Plain arithmetic for trays (12 sold at 2 per tray = 6 trays). |
| 2026-11-29 | Operations › Packing Reports: third report Packing Manager's List (the old BPS layout): bags and cake boxes to prepare by box department, route and stop, one line per order and box (quantity ÷ box capacity, rounded up). Stop numbers come from Routes Maintenance. Boxes gain a packing department (from the old box table). |
| 2026-11-29 | Operations › Packing Reports: fourth report Item Category Packing by Customer (the old BPS layout): one page per customer in route stop order, items by number with the total ordered (orders and departments together); items with no category left out. |
| 2026-11-29 | Reordering rows (owner request, section 7): drag and drop by a ⋮⋮ grip handle, with a 2px accent line showing where the row will land, moved rows highlighted until saved, and Alt+↑ / Alt+↓ on the focused handle for the keyboard. Replaces ↑ ↓ buttons everywhere an order is set; first used on the Item Setup mockup (docs/design/mockups/item-setup.html). Organizer › Tasks already works this way. |
| 2026-11-29 | Save and Cancel on a page (owner request, section 7): at the top right of the page on the title row, with an optional "n unsaved changes" note beside them; one Save for the whole page. Dialogs and drawers keep them at the bottom. First used on the Item Setup mockup; Enter Payments already works this way. |
| 2026-11-29 | New / Add buttons and delete (owner request, section 7): "+ New" at the top of the sidebar when it adds a sidebar entry; "+ <Thing>" (e.g. "+ Category") at the right end of the toolbar above a grid when it adds a grid row. Delete / remove is always the trash can icon (not ×), enabled only when the record isn't in use; a row in use keeps a greyed trash can whose tip says why. First used on the Item Setup mockup. |
| 2026-11-29 | Admin › Company Settings › Item Setup (mockup item-setup.html approved): Item Categories (code, name, Requires Baking, Requires Packing, items, Active), Units of Measure (code, name, Base: Piece / Pound / Not counted, Holds, items, Active; units not set yet are highlighted "Needs setting") and Boxes (name, packing department, items, Active), each its own table. The Admin sidebar lists the three as sections of the page (like Application Settings), so leaving a section with unsaved changes asks to save. Drag to reorder, Cancel / Save top right, "+ Category" right of the toolbar, trash can only on rows no item uses. Item Categories and Item Units left Lookup Codes; Item Management marks Category required (*). |
| 2026-11-29 | Operations › Packing Reports (owner request, no mockup): full page width with small margins (8px, no centred 5xl cap), the report panel padding cut to 8px, and the PDF preview opens fitted to the width with the thumbnail panel closed (#view=FitH&navpanes=0), as tall as the window allows. ReportRunner's fullWidth option. Baker's Reports got the same layout the same day (owner request). |
| 2026-11-29 | Operations menu (owner request): Packing Labels leaves the Production column; it is the fifth report on Packing Reports (same labels, customers picked from the day's orders). The divider now sits above Packing Reports. The old /production/labels page is removed. |
| 2026-11-29 | Operations › Production Reports (owner request): Packing Reports is renamed Production Reports and becomes the reports hub; Baker's Production List #1 and #2 move into it (first in the sidebar), and the Baker's Reports menu entry and page are removed. The Production column is now Post Orders to Production, Order Analysis | Production Reports | Post Orders to AR, Print Invoices. Reports only report (a print stamp aside). |
| 2026-11-29 | Production Reports reads its reports from the report catalog (fnd_reports): the sidebar shows a Filter reports box, then the reports grouped (Baker's, Packing, Labels) with small group headings; only reports the user's roles allow are listed (each report is its own checkbox under Production Reports in Admin › Company Roles); a role with none sees a short message. ?report=<code> opens a report first, for quick buttons. |
| 2026-11-29 | Production Reports: each report's inputs come from the catalog (fnd_report_parameters), drawn in order: production dates (From / To, tomorrow by default), production code (All codes by default), and for the Packing List and Packing Labels a customer list (by invoices / by orders) behind Find customers. A report shows only the inputs it declares. |
| 2026-11-29 | Production Reports › Packing › Box Labels (the old BPS "4 line, big dark letters" label): one 4" x 1.5" label per box with the department or event and customer, up to 4 item lines (quantity bold, prep letter and unit), a "…" label when a box has more, and a footer with the box, its number for the customer (3/26), the date and time, the route in big letters (shrunk to fit, not cut) and the stop. |
| 2026-11-29 | Production Reports › Labels › Packing Labels (owner request): printed on Avery 5163 laser sheets (Letter, 10 labels of 4" x 2", 2 across and 5 down, filled across then down), same label content; the delivery date shows only when there is one. Customers are picked from the list with checkboxes (one, several or Select all). Print at actual size. |
| 2026-11-29 | Production Reports › Packing Labels (owner decisions): Packing Labels are now the bag labels (one per bag or box, split by item capacity, numbered per customer, the old BPS labels); Box Labels and the one-label-per-order-line version are retired. A Label stock picker (Avery 5160 1" x 2⅝" by default, Avery 5162, Avery 5163, dot-matrix 15/16" x 3½"). Label: "(DEPARTMENT)CUSTOMER" bold capitals, up to 4 items, bottom line bag type | bag # / total (big) | date (time) | route (small) | stop (big), sized as approved on the 1" label and scaled up on bigger stocks. Customer grid: Customer No, Customer Name, Route Name, Stop, Labels, Print (checkbox), First Label (1), Last Label (9999), in stop order, with Select all; First / Last reprint some labels, numbered out of the full total. |
| 2026-11-29 | Production Reports (owner request): customer lists put the selection checkbox in the last column with Select all as the untitled header checkbox (rule added to section 7, as AR Open Balances already does); "n of m selected" above the list; Run renamed **Preview**; Find customers is a small refresh icon button (with a hover tip) at the end of the inputs row. |
| 2026-11-29 | Production Reports (owner request): the customer list stays after Preview and folds with its "Customers (n) · n selected" heading; the PDF opens fitted to the page (#view=Fit); PDFs are named "<report name> - <date>.pdf" (also their PDF title), with a Download link that saves under that name. |
| 2026-11-29 | Packing List (owner request): an invoice with no number yet (a draft printed in an early batch, before Post Orders to AR) carries a big pale "DRAFT" diagonally across every page, behind the text, besides "DRAFT" where the number goes. Numbered invoices print without it. |
| 2026-11-29 | Production Reports (owner request): changing the From production date sets the To date to the same day; for a range, pick the To date afterwards. |
| 2026-11-29 | Production Reports (owner request): changing a date or the production code clears the preview shown (and the customer list), so an old PDF is never mistaken for the new selection. |
| 2026-11-29 | Production Reports (owner approved): one panel holds the inputs (dates, production code, label stock, Find customers icon), the Preview button at its top right, and below them the folding customer list; the PDF follows directly underneath. |
| 2026-11-29 | Reports everywhere (owner request): Print Invoices and the Route Delivery Report take the Production Reports layout (one panel with Preview top right and the folding customer list, full width, PDF fitted to the page, file "<report> - <date>.pdf", To follows From, a date change clears the preview). The financial reports (AR Open Balances, Aging, Statements, Sales, Forecast) keep their approved sidebar layout but get Preview (was Run), fit to page, "<report> - <date>.pdf" file names, and a date change clears the preview; Sales keeps independent From / To since it is a period. |
| 2026-11-29 | Report screens (owner request): the customer lists (Packing List, Print Invoices) start with Customer No, then Customer, the count and the checkbox; in the report panel Enter moves to the next field like Tab (buttons and checkboxes keep their own Enter / Space). |
| 2026-11-29 | Report screens (owner request): the customer list's fold heading reads just "Customers" (no counts). |
| 2026-11-29 | Production Reports (owner request): Print Invoices moves into the hub as its own group, Invoicing, at the bottom (own role checkbox; its menu entry and page removed). Group headings in the report sidebar are bigger than the report names (15px semibold) with more space above each group. |
| 2026-11-29 | Production Reports sidebar (owner request): styled like the Health Checks sidebar: a thin line above each group, group names 15px bold, report names indented in foreground text, hover in the accent colour, the picked report on the accent background. |
| 2026-11-29 | Report screens (owner request): Preview folds the customer list so the PDF gets the room; its selections are kept and the Customers heading unfolds it; Find customers opens it again. |
| 2026-11-29 | Report screens with a customer list (all Production Reports, including Print Invoices): Find customers closes the preview and opens the list. |
| 2026-11-30 | Avatar menu (owner request, no mockup): About under Help opens a small dialog with the application name (OrderNexa BPS) and Version YYMM.DD.nn (lib/version.ts, bumped on every commit-all) and OK. |
| 2026-11-30 | BPS Classic (owner report): dropdown buttons (button[role=combobox], e.g. Enter Orders' Production Time) get the white field background like inputs and native selects; before, they showed the gray window colour. Theme rule only, other themes unchanged. |
| 2026-11-30 | Item Management › Details (docs/design/mockups/item-spec-sheet.html): new Specification Sheet section under Production: item picture (JPG/PNG up to 5 MB, uploads at once, drop or click), product and case L × W × H in inches, net and gross case weight in lb, shelf life days + Frozen / Refrigerated / Room temperature, Show spec sheet to customers; Unit Weight and Case Pack shown read-only from Weight and Qty / Box; nutrition label status pill; Preview / Print / Email… on the section's title row, waiting for Save while there are unsaved changes. The PDF (lib/pdf/spec-sheet.ts) follows Alpine's sheet in black on white with the approved Nutrition Label. Portal: Orders › Spec Sheets lists shown items the customer can order, each opening the PDF. |
| 2026-11-30 | Weight units live in fnd_uom with category WEIGHT (G Grams, KG Kilograms, OZ Ounces, LB Lb), not a second table. Item Management's Weight Unit is a dropdown of weight units only ("LB – Lb"); Unit of Sale still lists every unit. In Item Setup › Units the weight rows keep their place but Base, Holds, Active and the trash can are greyed ("Weight unit: fixed"); only name and order change. |
| 2026-11-30 | All measuring units are fnd_uom rows: fixed WEIGHT (base Gram), VOLUME (base Millilitre) and COUNT (EA) units next to each company's selling units; recipes, ingredients and vendor packs link to them. Item Setup › Units Base offers Piece, Pound, Gram, Millilitre, Not counted. Recipe and Purchasing screens are unchanged (same unit codes). |
| 2026-11-30 | Item Management (owner request): the item picture moves to the Profile tab, upper left (180px column beside Item Description and Classification). Spec Sheet numbers are typed with no up/down spinners. Unit Weight (one piece, with its weight unit) and Case Pack (pieces in the bulk shipping case) are the sheet's own fields: Weight and Qty / Box describe the packing box and can't be used. |
| 2026-11-30 | Inventory › Nutrition Labels (owner request): the item list (search, status filter, Print, select all, items with status pills) moves into the docked sidebar like Item Management, and the page shows no recent items; below 1280px it stays on the page beside the editor. |
| 2026-11-30 | Nutrition Labels sidebar (owner request): 10% wider (286px); the item search is the Enter Orders item search (EntityComboBox: type to find, status shown at the end of each row) above the status filter and the item list; the sidebar Print button and the print checkboxes are removed (each label still prints from its own Print button). |
| 2026-12-01 | Item Management › Details (owner request): the item's Nutrition Facts label, read-only, sits left of the Specification Sheet (side by side from 1024px, stacked below), with its status pill (No label / Draft / Approved) and an "Edit in Nutrition Labels" link. |
| 2026-12-01 | Item Management item list (owner request, no mockup): the Category filter and the grouped result list are removed; under + New and the Active / Inactive / Compound / Unpriced / Stale checkboxes sits the Enter Orders item search (EntityComboBox) in a new mode whose list stays open under the field and fills the sidebar, listing only items the checkboxes allow (plus the open item), with Compound / Inactive at the end of the row. While the search is in use (focused or typing) the list widens over the editor to fit the longest row (up to 560px) and narrows back after a pick, Escape or a click elsewhere. Picking a row opens the item. List rows and the search box text are 10px (one-off below the 12px floor, owner request); the search box has no magnifier icon with no check column; the open item's row is shaded. A Prep Options checkbox (beside Stale) shows only prep option items (is_prep_option category). Same on the page below 1280px. |
| 2026-12-01 | Item Management (owner request, no mockup, to use space better): the sidebar's filter checkboxes become one Show dropdown, single choice: Active (default), Inactive, All, Compound, Unpriced, Stale (n Years), Prep Options; the last four list active items only. Cancel and Save move from their own bar to the right end of the tabs row, which stays pinned at the top; below 1280px the hide/show list button sits at the left of the tabs row and + Item beside Cancel when the list is hidden. |
| 2026-12-01 | Item Management › Details (owner request, no mockup): Preparation, Dimensions and Production become one framed section, Production Details, with small sub-headings for the three groups; clicking its title folds or opens it, and it starts the way the user last left it (saved in the browser, open the first time). |
| 2026-12-01 | Specification Sheet (owner request): the fields are one column in the printed sheet's order (Product Code read-only, Product Dimensions, Unit Weight, Net Case Weight, Gross Case Weight, Case Pack, Case Dimensions, Shelf Life, then Customer portal), label left and field right. Preview, Print and Email include the item's Nutrition Facts whether Draft or Approved; the customer portal shows only Approved labels. |
| 2026-12-01 | Spec sheet PDF: a nutrition label that is not approved prints with a large light-grey diagonal DRAFT across the panel and "DRAFT - nutrition label not yet approved" above it; approved labels print clean. |
| 2026-12-01 | Order Entry (protected; this change only, docs/design/mockups/order-entry-prep-fees.html, owner approved): a Prep field between Item and Qty, filled with the item's default prep options as short-code chips; type codes (SLCD BG) or press Down for the checkbox list (each option with its fee per unit, "no price", or "not for PCS"); Tab skips it for items without prep options. Lines are keyed on item + prep options: the same item and prep options replace that line's quantity (with a message), other prep options add a line; changing a line's prep options to a set another line of the item has opens a popup. The grid gets a Unit column after Item Description and a Prep Fee column before Total (with a "no price" dot); Total and Total Order include prep fees. Print Invoices: Prep Fee column before Total and a Prep fees total in the footer (not taxable). |
