# Backlog 23: Prep option fees and item + prep line key (design draft, 2026-12-01)

Status: approved by the owner 2026-12-01 (Wrapped = BG Bagged; old BAGGED FEE item inactive; open orders get fees on next save). Mockup: `docs/design/mockups/order-entry-prep-fees.html`. Built on branch claude/prep-option-fees-2ab24f, local database only.

## What exists today
- Prep options are ITEMPREP lookup values (SLICED, WRAPPED, COVERED). Items hold `allowed_prep_options` / `default_prep_options` as JSONB code lists; order and standing order lines hold `prep_options` as `[{value,label}]`.
- `om_standing_orders` is already unique on customer / day / code / item + `om_prep_key(prep_options)` (migration `standing_orders_prep_options.sql`). That gap is closed.
- Order Entry: entering an item already on the order replaces that line's quantity, matched on item only. Prep options can be set only in the grid, after the line exists.
- No order line has a duplicate item + prep key today, so a unique index on order lines can be added without cleanup.
- A Fees & Charges category (no baking, no packing) already holds SERVICE FEE and BAGGED FEE (20005-515, 3 lines since 2015).
- Orders carry no tax today.

## 1. Data model
- `inv_item_categories.is_prep_option boolean default false`. New category PREP "Prep Options" with `is_prep_option = true`, `requires_baking = false`, `requires_packing = false`.
  - `requires_baking` / `requires_packing` already keep items off Baker's and packing reports.
  - `is_prep_option` keeps them out of Order Entry item search, standing order item search and the portal, and marks them as prep options everywhere else. Item Management and Pricing Books still show them.
- A prep option is an ordinary item: item number = short code (SLCD, BG, CVRD), item name = label (Sliced), unit of sale = the fee's unit (DOZ, BAG, PCS). Its fee per customer is its price in pricing books (effective dates, approval, precedence as for any item).
- Tenants add a prep option by adding an item in the Prep Options category. No code change.
- Item allowed / default lists: new table `fnd_item_prep_options (tenant_id, item_id, prep_item_id, is_default, sort_order)`, FK to both items (lookup-vs-entity rule: code acts on it). The two JSONB columns are dropped after migration.
- Order and standing order lines keep `prep_options` JSONB, each entry gaining the prep item id: `[{item_id, value:'SLCD', label:'Sliced'}]`. Reports that print labels keep working. `om_prep_key` keys on item ids, so renaming a code never splits a line.
- `om_order_lines.prep_fee numeric(14,4) not null default 0` (line fee, kept apart from `extended_amount` so tax can exclude it). `om_orders.prep_fee_amount` (sum).
- Migration: create the PREP category and one item per ITEMPREP value (SLICED → SLCD, WRAPPED → ?, COVERED → CVRD); fill `fnd_item_prep_options` from the JSONB lists; rewrite `prep_options` on order lines and standing orders with item ids; retire ITEMPREP (lookup screen entry hidden). No prices are created: fees start once pricing books have them.

## 2. Fee calculation (database)
- `om_prep_fee_quote(tenant, customer, delivery_date, item_id, prep_item_ids[])` returns per option: fee price (from `fnd_item_prices_map`), fee unit, factor, applicable / unpriced. Order Entry calls it through an API route to show the fee while typing.
- Factor = item unit's base quantity ÷ fee unit's base quantity when both units share a base (PIECE, POUND): item in PCS, fee per DOZ → 1/12; item in DOZ, fee per DOZ → 1; item in 2DOZ → 2. Units with no base (BAG, BOX, TRAY) apply only when item unit = fee unit.
- Line Prep Fee = round(Σ price × factor × quantity, 2). Sample lines: 0.
- `om_orders_save` recomputes every line's fee on save (the screen's figure is display only), stores `prep_fee`, and sets `om_orders.prep_fee_amount`. Order total = goods + prep fees + delivery.
- Standing order posting computes fees with the posting date's prices.
- Invoices (`om_order_invoice_get`, `ar_invoice_document_get`, Print Invoices, Post Orders to AR): a Prep Fee column per line, a "Prep fees" total line, not taxable. Sales reports can list prep items as their own rows.

## 3. Line key: item + prep options
- One line per item + prep option set; never merged. 10 Brioche Bun sliced and 4 unsliced are two lines.
- Order Entry: the entry row gets a Prep field between Item and Qty, filled with the item's defaults. Committing an item + prep set already on the order replaces that line's quantity (today's behaviour, now keyed on item + prep) and says so.
- Changing a line's prep options in the grid to a set another line of the same item already has: popup, change refused.
- Database: `om_orders_save` refuses two lines with the same item + prep key; unique index `(order_id, item_id, om_prep_key(prep_options))` on `om_order_lines`.
- Standing orders: already allowed; Manage Standing Orders gets the same Prep field and duplicate check.
- Copy order, Import Orders and standing order posting match on item + prep key.

## 4. Build order (after approval)
1. Migration + `fnd_item_prep_options` + category flag → verify: database test migrates ITEMPREP items and lines.
2. `om_prep_fee_quote`, `om_orders_save`, posting, invoice functions → verify: `database/tests/prep_option_fees_test.sql` (PCS vs DOZ factor, BAG only on BAG items, unpriced = 0, sample = 0, duplicate key refused, totals).
3. Item search functions exclude `is_prep_option`; Item Management allowed/default pickers list prep items → verify: tests.
4. API route for the quote (calls the function only) → Order Entry entry row Prep field + Prep Fee column → verify: website tests, browser check at 1536 × 740 and 1280 × 600.
5. Invoices and Print Invoices → verify: PDF shows the column and total.
