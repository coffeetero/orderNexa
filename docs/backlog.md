# Backlog

## 1. Health Checks (daily consistency checker)

Status: first release built (see docs/Architecture/health-checks.md): two tables, 11 checks, runner, Health Checks page, heart icon, nightly function for pg_cron. Still to do: notifications (email/text by role) and the Troubleshooter roles, the Production Run block on open Errors, customer-side findings, the remaining checks (banking/credit card, invoice vs shipment lines, overlapping approved books, production codes without delivery days). The design below is the original; the new column names on fnd_roles were not added.

### Scheduling
- `pg_cron` 1.6.4 and `pg_net` are available in the Supabase database but not installed (`CREATE EXTENSION pg_cron`).
- One hourly job calls the runner. The runner picks companies where it is 00:xx in the company time zone and no scheduled run has happened that local day.
- Cloud: enable the extension and create the job there. Locally, test by calling the runner directly.

### Tables (2)
1. `fnd_health_checks`: one row per company per check, seeded from the check list.
   - `tenant_id`, `check_code`, `name`, `category` (Setup / Data), `description`, `runs_before_production`, `is_enabled`, `last_run_at`, `last_warnings`, `last_errors`.
2. `fnd_health_log`: one row per finding, `type` column = Information / Warning / Error.
   - `log_id`, `tenant_id`, `check_code`, `type`, `trigger` (Scheduled / Manual / Production Run), `found_at`, `findings` (what is wrong), `remediation` (how to fix), `record_type`, `record_id`, `customer_id` (nullable, for scope), `fixed_at`, `fixed_by`.
   - A re-run that no longer finds an item closes it (`fixed_at` set, `fixed_by` null = fixed automatically). A person can also mark it fixed.

### Roles and notification
- New roles: **Data Troubleshooter**, **Setup Troubleshooter**. Everyone holding the role is notified.
- Proposed new columns on `fnd_roles`: `notify_email`, `notify_sms` (the role decides the channels).
- New areas: `admin.health` (view, run, enable) and `portal.health` (customer users, own accounts only).
- Email and text need a sender, so the first release is in-app only; same role flags used later.

### Behavior
- Heart icon in the top bar: grey = never run, green = clean, yellow = warnings only, red blinking = errors.
- Click opens a Health card on the dashboard.
- Admin → Health Checks page: Enabled checkbox, Check, Last run, Warnings, Errors, Run button; Run all at top; grouped Setup / Data; badge on checks that run before a Production Run.
- Only an admin can disable a check (checker logic bug or slowness).
- Production Run reads the log: any open Error from a `runs_before_production` check blocks the run until fixed (re-run clears it). Warnings do not block.
- Customer users see findings for their own accounts.
- Computations in database functions, one per check; a new check is one function plus one catalog entry.

### Severity examples
- Information: shown on the dashboard, never changes the heart colour. A finding can be one summary row with a count and a link, e.g. "Found 3 Price Books not used in over 2 years" linking to the Pricing Books page (Stale filter).
- Error: order entered for a customer with no pricing book.
- Warning: customer with no contact information.

### Starter checks
- Orders: missing price, customer or delivery date.
- Pricing: no Default book assigned; overlapping approved books.
- Users: user with no role.
- Production: production codes without delivery days.
- Invoices: lines that do not match shipments.
- Payments: applied for more than the invoice.
- Customers: no account owner.
- Contacts: no contact information, no billing contact.
- Addresses: missing or incomplete bill-to or ship-to.
- Banking / credit card: payment method missing, expired or incomplete.

## 2. To be fixed log

### Pricing Books page (done except the health check)
- Title "Pricing Books" at the top of the list.
- Below it a checkbox "Include Disabled". Default shows active books only; disabled books are shown shaded when checked (so similar names can be compared).
- Track when and who disabled a book (proposed new columns `fnd_pricebooks.disabled_at`, `disabled_by`; need approval).
- Buttons: "+ New" always; "Copy As New" enabled only when a book is selected.
- Items grouped by category.

### Health check (links to item 1)
- Pricing: nightly, `fnd_pricebooks_last_used_refresh(tenant)` refreshes `fnd_pricebooks.last_used_date` (already built; call it from the health check), then an Information finding reports books not used in over N years (company setting) with a link to the Pricing Books page.

## 3. Migration from other systems (idea, not designed)
- Alpine Bakery: keep the current design (data pump from SQL Anywhere into the unprefixed legacy tables, then Python/SQL conversion; incremental pump with a state table and a re-check window). The legacy tables and the pump role are dropped before production.
- Other customers: no per-customer legacy tables in the database. Extract from their system into a SQLite staging file, convert there into one unified import package (canonical customers, items, prices, orders, lines, invoices, payments), then import through an API that validates, reports errors and upserts by external IDs.
- Open questions:
  1. Package format: the SQLite file itself, or a zip of JSON/CSV files per entity (SQLite is easy to inspect; JSON streams better into an API).
  2. Who runs the import: us, or customers through an upload page.
  3. Repeatable deltas like Alpine, or a one-time cutover.
  4. Entities in scope at launch: orders and invoices, or only setup data (customers, items, prices).
- Alpine incremental pump, open questions: modified-date columns in ordr, ordr_detail, ar, pmt_detail; re-check window (days) and how the old system cancels or deletes orders; conflict rule when a synced order is edited in the new app during UAT; whether conversion runs automatically after each pump or by a person.

## 4. Order-level shipping and migration follow-ups
- Decision: an order is one delivery (one method, shipped or not). `om_orders` carries `delivery_method_code`, `shipped_at/by`, `carrier`, `tracking_reference`, `delivery_cost`; `ar_transaction_lines.order_id` links an invoice line to its order. Items needing another method (frozen, UPS) go on their own order, so AR is not held back by a late shipment. Item default delivery method (`fnd_items`) and the order-entry split are still to build.
- Rework still pending because it reads the shipment tables: `om_production_run_process`, `om_shipment_confirm`, `om_shipments_get`, `om_report_delivery_get`, `om_invoices_get` (already references a dropped table), `ar_credit_memo_create` cap, the Deliveries page, their SQL tests. Then drop `om_shipments`, `om_shipment_lines` and `ar_transaction_lines.shipment_line_id`.
- Partial fulfilment (later): split the order line. Add a fulfilled column, mark the first row fulfilled and insert a new line for the unfulfilled quantity. No backorder table.
- Roles refactor: `fnd_roles.owner_customer_id` causes `TRUNCATE fnd_customers CASCADE` to wipe roles, role access and user roles. Move customer ownership into a table `fnd_customer_roles` and update the 7 functions, 5 policies, tests and the Roles page that use the column.
- Migration: seeds still truncate or delete. Split a one-time reset step from the migration, make every seed an upsert by legacy id, then run the incremental pump without truncates.
- Migration data to check: 106 invoices whose line total differs from the header (largest 567.08); 7 of 1,296 legacy payments not migrated; 16,193 invoices have no loaded orders (single total line).

### Migration reconciliation: items for the Alpine manager (found 2026-11-23, window 2025-01-01; recheck after the wider window)
- 9 invoices whose order detail lines differ from the order and AR amount: 523935, 525168, 525881, 525882 (looks swapped with 525881), 526310, 533169, 535715, 545814, and 523128 (AR is 65.00 above the order, explained by the -65.00 allowance). Also 524048: the AR row has no amount.
- 21 invoices over-applied in `pmt_detail` (a second payment applied to an invoice already paid, for example 532679 and 529782). The old balance ignores the excess. Decision pending: cap the application at the invoice's open amount, leave the excess as an unapplied payment (customer credit), and list the invoices.
- 4 AR invoices with money and no orders in the window: 523738 (65.00), 524235 (183.00), 526050 (allowance -171.60), 527555 (allowance -4.60). Check again with the earlier window.
- 7 payments dated 2031 and 2043 (customers 330, 183, 526, 226, 159, 311, 445, total 5,598.70) and one 2039 invoice (10262, 0.00) are skipped by the future-date cutoff. They have no application rows in the loaded data.
- 16,188 AR invoices with no orders and an amount of 0 or blank are not worth migrating (to filter out).
- Reconciled so far (old open balance vs new): AR&C Bakery Dist matches exactly. The Harvard Club differs by 86.86 (the swapped pair). Hoboken, Bel Pane, Healthy Bakery and Healthy Bakery NYC differ because of over-applied payments and window edges.

### AR: replace the negative payment application with textbook credit application (decided 2026-11-23)
- For the conversion, a payment that nets a credit is stored as a negative `ar_payment_applications.applied_amount` (check changed from `> 0` to `<> 0`, `relax_ar_payment_application_sign.sql`). Balances equal the old system, but this is not textbook accounting. Example: payment 45875 (1,508.47) applies 1,719.67 to invoices and nets credit invoice 532260 (-211.20) as a -211.20 application.
- Textbook: cash applies to invoices only; a credit memo applies to an invoice through a credit application, never as negative cash. The old data does not say which invoice the credit reduced, so history cannot be converted that way without guessing.
- To do: a credit application concept (credit memo to invoice, with amount and date), a rule to restore the check `applied_amount > 0`, and a one-time clean-up of the negative rows with Alpine's accountant. The negative rows are the only ones below zero today (1 row), so they are easy to find.
- Same section: the 21 over-applied invoices (second payment on an invoice already paid) stay as in the old data until the manager reviews them.

### Full-history reconciliation (pump since 2000-01-01, 2026-11-23): items for the Alpine manager
- Invoices: 530,305 migrated; amounts agree 100% with the old amount due (old amount + invoice discount + allowance + terms discount). Open balance agrees for 99.89%. The 592 that differ: 262 over-applied (payments applied above the invoice, net -103,857.77), 329 closed in the old system (balance 0) with no payment application (317 have none at all; 2000 to 2019, 56 customers, total about 33,500), 1 not shipped yet (405.90).
- AR for customers that are not in the customer table: 481 invoices (38,560.97) and 12 payments (customer 165 for 10 payments in 2001 and 2002, and customer 0 for a pair of 10.10 entries). Not migrated; the customers were probably deleted.
- Payments: 43,513 of 43,897 migrated. Amounts, application counts and applied amounts agree 100%. Skipped: 372 zero-amount and the 12 above.
- Pump: `index_legacy_tables.sql` now runs first in seed_all.py (legacy tables have no indexes). Migration of the full history runs in about 2 minutes.
- To check next: speed of the app's AR reports on 530,000 invoices (`ar_sales_report_get`, `ar_report_open_items`, `ar_customer_balance_get` call `ar_invoice_recognized_amount` per invoice).
  - Done 2026-11-25 for open items: `bps.ar_open_items` (migration/add_ar_open_items.sql) holds only documents with money open, kept by triggers. Dashboard AR call 0.45 s → 0.01 s; aging and statements for today use it too. Health check `ar_open_items_drift`. Still slow: `ar_sales_report_get`, `ar_customer_balance_get` (not yet checked).

### Returns and credits: where they live (decided 2026-11-25)
- Returns and credits are entered under **Financials** (Adjustments): Enter Credits (built; credit memo referencing the invoice line), Enter Returns (to design). The office that handles checks, credits and debits does this work, as in the old BPS. Orders › Returns & Credits placeholder removed.
- Every route ends in a credit memo in AR; applying a credit to an invoice is a credit application (Financials › Manage Payments), never negative cash.
- To design Enter Returns (mockup first): stales policy (credit up to a % of delivered?), entry by delivery date / customer / item quantities with BPS pricing them, whether returned goods are tracked for waste or production, and debit memos (charges) if Alpine needs them.

### Post Orders: rename Process Run, number invoices, post to AR (decided 2026-11-25, not built)
- Rename Production › Process Run to **Post Orders**. Posting locks the run for customers (firm cutoff), creates one invoice per bill-to customer per run, **gives it its number** (moved from the Packaging print) and posts it to AR. Packaging List and Print Invoices only print what is posted.
- No production table is needed: the Baker's Report already expands compound items on the fly (`om_run_item_quantities`).
- Application setting **"Lock invoices with Post"** (per company, Admin › Application Settings):
  - ON: posted orders cannot be edited; corrections go through Enter Credits (or a reopen by a privileged user, to decide).
  - OFF: staff may edit a posted order; the save re-syncs that customer's invoice for the run by invoice number (same number, lines and amount rebuilt from its orders) in the same transaction, so AR follows; the invoice is flagged "changed since printed". One database function builds invoices for both Post Orders and order save.
- **Once an invoice is paid (any payment applied), changes go only through Enter Credits**, whatever the setting. Probably the same for a confirmed delivery or a closed period (to confirm).
- Orders keep their own numbers per Department/Event (as in old BPS: easier to call about an order number); all of a customer's orders for a run share one invoice.
- Open: who may reopen a posted run; whether an order entered after posting joins the invoice automatically (setting OFF); gapless numbering vs "cancelled, number kept".

### Credits flow (decided 2026-11-25, Enter Credits screen in progress)
- A credit is a CM in AR linked to the invoice (and line) it is for. It is not applied to that invoice automatically: open credits are applied to the customer's **next issued invoice** and printed on it ("Less credit CM 1042 for INV-1000 (11/27), 20 rolls short"). If there is no next invoice it stays open on the account.
- Paid invoice: the credit stays open and is used on later invoices.
- Built 2026-11-25: `ar_transaction_lines.quantity_credited` (invoice lines; quantity only, no amount) kept by triggers from the credit memo lines and a credit memo's status (migration/add_quantity_credited.sql); Enter Credits shows it and `ar_credit_memo_create` limits new credits with it. To do: a health check comparing it with the credit memo lines (like `ar_open_items_drift`).
- Needs: `ar_credit_applications.ar_payment_id` optional (apply without a payment), apply-on-issue in the posting function, credits on the invoice print and reprint, customer portal shows the CM and balance.
- Statement: each invoice followed by its credit lines (number, date, reason), the invoice balance on its last line; leftover open credits as their own lines.

### Credit line vs credit memo: decide with Alpine (meeting Monday 2026-11-30)
- Alpine today: go back to the order and add a **CREDIT** line (an amount), then reprint the invoice. Simple for them; works while the invoice is unpaid, but changes a past invoice and has no answer once the invoice is paid.
- Built so far: Enter Credits creates a numbered **credit memo in AR** linked to the invoice lines (item quantities), dated the day it is given, so closed periods and paid invoices are untouched.
- Owner's proposal (2026-11-25, to confirm with Alpine): application setting **"Accounting Rules: Strict | Relaxed"**.
  - **Strict:** any change after posting creates an adjustment in AR (credit memo, or a debit for added items); the posted invoice never changes.
  - **Relaxed:** while the invoice is unpaid, staff may change the order, including adding items and a **CREDIT** line; the invoice is re-synced by invoice number (same number) and AR follows, as in the Post Orders design. Once paid, changes produce adjustments, as in Strict.
  - In both, a paid invoice is never edited. Replaces the separate "Lock invoices with Post" setting idea above (Strict = locked, Relaxed = editable until paid).
  - Open: under Strict, anything that raises the amount after posting (an added item, or a higher quantity on an existing item) needs a **debit memo** (charge) document type, which does not exist yet; lowering a quantity is a credit memo.
- Related parked item: a **Credit** amount line at the bottom of Enter Credits' Order Detail (no quantity; goes on the same credit memo with the reason). Open: cap at order total less earlier credits or at the invoice's open balance; reason required; keep CM- numbers or continue the old CR- numbers.
- Either way the invoice reprint and statement show the credit, so the customer sees it on the document they know.

### AR troubleshooting and write-off screen (idea 2026-11-25, not designed)
- Built on `bps.ar_open_items`: list old documents that are still open (e.g. a 2022 invoice or a 2000 payment), show their history (invoice, applications, reversals, credits) so a user can see why the balance remains.
- Actions: write off an invoice remainder to an allowance, zero out an unapplied payment, or apply it to an invoice. Needs: approval rules, an allowance/write-off document type, audit, and how write-offs show on statements and in the sales report.
- Would clear most of the about -$191,000 of old negative items behind the negative Outstanding AR (see the reconciliation above).
- Likely cause of many of them (owner, 2026-11-25): Alpine sometimes accepted a settlement (the customer paid less, or a payment was taken as payment in full) and nobody went back to clear the remaining invoices or payment balances, because the old BPS simply left negative transactions out of its reports. BPS counts them, so they now show as open.
- So the screen needs a **settlement** action: pick an account's open items, record the settlement (date, reason, who approved) and close the remainders in one step, as a write-off/allowance document so statements and the sales report show it.
- Open question for the Alpine manager: clear the old remainders once at go-live (a migration cleanup with a cut-off date and their sign-off), or leave them and settle account by account with the screen.

## 5. Import Orders follow-ups (built 2026-11-24)
- Aggregator customers: the same import from the customer portal (an aggregator uploads hundreds of orders for its own customers). The import tables already hold the account; needs a portal page, a customer-side area and row security for portal users.
- Approve is blocked while any row has an error; the fix is to correct the file and upload again (it replaces the unapproved import). Consider "approve without the rows that have errors" if staff ask for it.
- `database/functions/om_items_get_v2.sql` is out of date: the deployed function takes production date and code and prices through `fnd_item_prices_map`. Refresh the file from the database.
- Excel files: accept `.xlsx` (not old `.xls`) besides CSV. Use ExcelJS loaded only when an `.xlsx` is picked; read the first sheet's first four columns as displayed text (keeps leading zeros) into the same rows as the CSV reader, so the database checks are unchanged. Unit tests with an in-memory workbook; test with a real customer file.
- Migration files old department orders under the account (department_event "ORDER #..."), while the old data has them under the department (e.g. 15702). Imports create them under the department, so the same customer's history and new orders are filed differently.

## 6. Resellers and default events (agreed 2026-11-24, not built)
- `fnd_customers.is_reseller` (boolean, default false). Resellers (e.g. Featherstone 15700) send their own customer codes.
- Reseller import: every row goes to the account; the reseller's code becomes the order's event as sent (no counter). A code not seen in the last 2 months gets the warning "possible new customer"; no department is created. Non-resellers: the customer number must exist (as today).
- Warnings over the last 2 months, per account + event: item not normally ordered; quantity above 2x the average.
- Corrections: an order is keyed by account + production date + code + event; a new file replaces that order's lines. The latest wins over a phone order (warning "replaced a phone order"). A corrected order goes back to waiting for approval. Open: is a correction file the whole day (missing code = delete) or only changes? Ask the client.
- Default event per customer (account or department), e.g. "Customer-###": `###` is a counter for that customer within the production date/code, so the invoice separates the orders; staff can overwrite it. Must be unique within the customer hierarchy. A department without its own default falls back to its own name (not the account's default, which would repeat the counter). Replaces pseudo "ORDER" departments and dummy walk-in customers. Column: `fnd_customers.default_department_event` (approved).
- Migration: event = the department's real name/code without the "#order" suffix; when two departments share a name in one slot, name + department number (e.g. "BEO 15702"); departments named "ORDER" take the account's default event. Orders stay under the account, so AR and statements are unchanged. Old BPS check: a department never had two orders in one slot; 10,016 slots had different departments with the same name (7,718 "ORDER").
- No `external_customer_number` for now (maybe later, for reseller customers set up as departments).
- Done 2026-11-24 (migration events): departments named "ORDER" take the old order's own name (`ordr.cus_name`, e.g. Featherstone "R01 A1006502 0003"); other departments keep their name; same event in one slot → + department number, still the same → + " #order". Applied in place (`fix_om_orders_department_event.sql`, 137,688 orders) and in `seed_om_orders.sql`. Not a reload: truncating om_orders cascades to ar_transaction_lines.
- Build order: (1) `is_reseller` and the import changes; (2) default event in Order Entry; (3) migration fix, reload, check Featherstone's events; (4) the 2-month warnings (need the corrected history). Until the client answers, a correction replaces the lines of the orders in the file and leaves orders missing from it alone.

## 7. Organizer menu and Sheets (proof of concept built 2026-11-24)
- New top-level menu **Organizer**: Sheets first; later Word-style documents, Documents (files), Calendar, Contacts, Tasks.
- Sheets: create, edit, save, list/search, `.xlsx` import and export, print (PDF), send (email attachment via the coming email connector). Mostly lists with basic math (`=SUM(A1:A9)/B1`). One editor at a time (no co-editing); last save wins.
- Component: Univer (Apache 2.0), chosen because it supports custom (async) functions; load it only on the Sheets page (~1-2 MB).
- Storage: tenant-scoped table holding each workbook as JSON, behind API routes with RLS. Visibility per sheet: owner only, or shared with the tenant (other Alpine users). Table and column names to be shown for approval.
- BPS functions (proof of concept): `BPS.SALES(from, [to])`, `BPS.BALANCE(customer_no)`, `BPS.ITEM_PRICE(item_no, customer_no, [date])`, `BPS.QTY_ORDERED(item_no, date, [code])`, `BPS.AGING(customer_no, bucket)`. Each is a whitelisted database function called through one API route, batched per sheet, run as the signed-in user under RLS (no access → `#ACCESS`). Values recalculate on open; print/send show values at that moment; `.xlsx` export saves last values. Possible later: "freeze values".
- Formulas other than BPS functions run in the browser (accepted exception to computations-in-database: free-form sheets, not business rules).
- Built: `org_sheets` (sheet_id, tenant_id, owner_user_id, sheet_name, visibility, workbook, version, created/updated at/by), area `organizer.sheets`, functions `org_sheets_get`, `org_sheet_get`, `org_sheet_save`, `org_sheet_delete`, `org_sheet_bps_eval`; Organizer menu with Sheets (Documents, Calendar, Contacts, Tasks greyed out).
- Follow-ups: Send (needs the email connector; the button is disabled); the grid stays light in dark mode; check the editor signed in on an iPad; consider "freeze values" and more BPS functions once the client uses it.

## 8. Users, invites and UAT site (built locally 2026-11-24)
Built: Add user, invite / resend, accept page, forgot password, edit user (name, email until first sign-in, customer account), customer email sender panel, links built from `SITE_BASE_URL`. Emails go through Resend (ordernexa.com and alpinebakerynj.com verified). Customer emails never name OrderNexa.

### Before the first real invite
- Commit the work (nothing from 2026-11-24 evening is committed).
- Cloud database: apply `add_user_invites.sql`, `fnd_user_invites.sql`, `fnd_users_get.sql` (needs the owner's OK per write).
- Host the UAT site with `SITE_BASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, `ORDERNEXA_EMAIL_FROM`; decide the address (`alpine-bakery.ordernexa.com` or Alpine's `bps.alpinebakerynj.com`; a custom domain needs link support).
- Supabase dashboard (cloud): Email OTP Expiration = 86400 (emails promise 24 hours; local is 1 hour); confirm Auth › Hooks points at `bps.bps_access_token_hook`.
- Alpine's From and Reply-to addresses: type them in Admin › Customer Users › Change (owner to supply).
- maria@bps.com has no customer account: pick one on Customer Users.
- Read one real invite email end to end from the hosted site (link address, wording, lands in the right place).

### Circle back
- Last-administrator guard (built 2026-11-24): a user or role change that would leave nobody able to manage users is refused (`fnd_assert_user_admin`); the Users screen warns when only one person has that access. Still open: an OrderNexa recovery path other than SQL, and add `add_access_admin_functions.sql` to the cloud apply list.
- Change type (staff ↔ customer): a user's type is fixed and one email is one person, so today it is SQL only (change `user_type`, remove the customer link, swap roles for the other audience, add customer groups for staff). Add a "Change type" action; decide whether only before first sign-in or any time. Same email cannot be both staff and customer (needs a second address).
- No delete user: only "Active in this tenancy" off. Decide whether a delete (soft) is wanted, e.g. for a mistyped user who never signed in.
- From address: any tenancy admin can type any address, including another tenancy's verified domain. Lock it to OrderNexa before a second tenancy goes live (needs a platform-admin notion, also needed for trial signup).
- Forgot password: limited to one email per person per 2 minutes; no per-visitor limit (new table, or the hosting platform's rate limiting).
- Shared email across tenancies is refused; only a direct database session can attach a person to a second tenancy. Needs a proper OrderNexa screen when a second tenancy exists.
- Trial signup (prospect creates their own tenancy): deferred.
- "Designed by orderNexa.com" on the site, and the inquiries website (owner).
- Resend: each new bakery's domain is added in OrderNexa's Resend account (DNS records in the bakery's DNS). Free plan: 3,000 emails a month, 100 a day.

### From the 2026-11-24 review (not fixed)
- High: cloud 8-second limit vs AR Open Balances for all accounts (12.6 s) and Print Invoices for all accounts, one day (13-14 s); Next.js 13.5.1 is out of support; direct database logins (`bps_dev`, `bps_app`) are fully trusted.
- Rotate the cloud `postgres`, `bps_dev` and `bps_app` passwords (shown once in tool output).
- Medium: 23 staff pages have no per-area guard; a session token is committed in `.claude/worktrees/dazzling-heyrovsky-7d6ad1/.claude/settings.local.json` (untrack it); no security headers; lint is skipped in builds.
- Low: `fn_audit_log` and `handle_new_user` have no search_path; dead `handle_*` functions; 5 junk `v_*` tables in bps (also in cloud); the access-token hook ignores `deleted_at`; raw database errors reach the browser; about 6 redundant indexes (~100 MB).

## 9. Overnight build 2026-11-24 follow-ups (local only, not in the cloud)
Built and merged: Dashboard real data, Customers Import/Export, Inventory › Nutrition Labels, Financials › Manage Payments, Organizer › Contacts. Each has a migration in database/migration (add_customer_import_export, add_nutrition_labels, add_manage_payments, add_organizer_contacts) plus function files; apply them to the cloud with the user-invite files.
- Approve the new tables and columns (listed in the morning report).
- Outstanding AR shows negative on the dashboard (-$35k, -$192k over 90 days): legacy negative payment applications (section 4). Fix before Alpine sees it.
- Customer import can change a customer's type and parent: keep or restrict.
- Repo file database/functions/fnd_customers_save.sql inserts `fnd_contacts.contact_name` (column no longer exists); the live local function does not. Bring the file in line before it is reapplied anywhere.
- Nutrition Labels: test real printouts (page breaks); tabular and linear layouts are approximations; no version history; last save wins.
- Manage Payments: deposit batches, edit payment header, refunds of unapplied cash, payment number on the Admin numbering screen; tighten delete policies on ar_payments / ar_payment_applications; measure the AR report (0.8 → 1.1 s locally) on the cloud.
- Contacts: no PERSON contacts exist yet (migrated customer data has only ADDRESSES / OTHER_CONTACTS rows), so the address book starts empty; consider converting OTHER_CONTACTS into people. Not done: per-user favourites, structured address parts, picking related people from contacts, photos in export. Contacts users can edit customer person contacts in their scope without customer-profile write access.
- Tests failing before tonight and still failing: rls_test (legacy tables, order visibility), documents_reports_test (om_shipments.production_run_id).

## 10. Post Production (after go-live)

### Customer email templates and mass emails (idea 2026-11-24, not designed)
- Purpose: notices to many customers at once, e.g. "Dear {{customer_name}}, as always we truly appreciate your business. This Thanksgiving the cutoff time is 2 hours earlier."
- Editor: an email template editor (open-source rich text such as TipTap, MIT) with "Insert field", not a Word-style editor. Emails are HTML; Univer Docs targets page layout and .docx and has no free merge fields. Word-style documents stay a separate Organizer item.
- Fields filled by a database function (computations in the database), e.g. customer name, account number, cutoff time, delivery day.
- Audience: all active customers, a customer group, a route, a delivery day or a production code.
- Before sending: preview as a chosen customer; test send to yourself. After: a send log per customer (sent, failed, bounced) in the customer's history.
- Needs the email connector (provider such as Resend, Postmark or Amazon SES, plus the bakery's domain set up so mail is not marked as spam).
- Open questions: which contact receives notices (billing, ordering, or contacts flagged for notices); operational notices only or promotions too (unsubscribe rules); which fields; customers' country (CAN-SPAM or CASL); later the same template by text message (Phone & Messaging).

## 11. Security risks

### Second sign-in step (MFA) for Company Administrators (idea 2026-11-25, not built)
- An authenticator-app code after the password (Supabase Auth supports TOTP). Strongest protection against someone who knows a user's email and guesses or reuses a password.
- To decide: required for Company Administrators, or offered to anyone; how a user who lost their phone gets back in (recovery codes, or an admin reset).

### Security signals for customer administrators (agreed 2026-11-25, waits for the customer portal)
- Built for staff (2026-11-25): activity, IP and approximate place recorded for everyone (`fnd_user_access_log`, 180 days); Company Administrators get To-Dos for staff inactive N working days and staff using BPS from a new city, with Deactivate / Still with us / Expected; nobody can clear a signal about themselves.
- Done 2026-11-25: customer portal › Users (customer administrators add, invite, change role, deactivate their own people; role Customer Staff added). Email held by bakery staff is refused with a clear message and Alpine gets an EMAIL_REUSE To-Do (`fnd_security_events`); Alpine can deactivate and release the email (old record ended, kept for history; new account gets a new user number and password).
- Still to do: inactivity / new-place To-Dos for each customer's administrator about their own users. Needs a real portal home page (it shows sample data today).
- To test once the portal runs on a real domain (or locally): a customer administrator adds an email held by Alpine staff; confirm the message they see and that Alpine's Dashboard gets the EMAIL_REUSE To-Do.
- Reverse case, not built: a customer's employee joins the bakery as staff. Today the add says only "A user with this email already exists". Mirror the staff case: active customer user → "belongs to <name>, an active user of <customer>; deactivate them on Customer Users first"; inactive → "Release email and add" (fnd_user_release_email accepts deactivated customer users; their record ends, kept for the customer's history, old sign-in retired; new staff account with a new user number and password). Later, tell the customer's administrator when the bakery deactivates one of their users.
- Possibly later: an alert when a deactivated person tries to sign in; a monthly access review email.

### Usernames as an optional sign-in name (idea 2026-11-25, parked)
- Owner's reasons: an account name is less known than an email; one person could have e.g. moraglen-alpine and moraglen-tomcat.
- Findings: Supabase allows one account per email, so two usernames on one email share one password; the company is already chosen at sign-in (or by the company web address). The real uses are privacy and, later, staff without email.
- If built: new column `fnd_users.username` (unique across BPS), sign-in accepts email or username (resolved on the server, without revealing whether a name exists, with a limit on failed tries).

### Account recovery codes stored in the project folder (found 2026-11-25)
- `docs/vercel/` holds the Vercel account's recovery codes in a plain text file. Anyone with the file can take over the Vercel account (and so the hosted site and its environment variables).
- Done: `docs/vercel/` is in `.gitignore`, so it cannot be committed.
- To do (owner): move the file into a password manager and delete it from the project folder; check it was never copied elsewhere (cloud sync, backups, other machines).
- 2026-11-25: both cloud database passwords in `supabase setup/supabase initial setup.txt` (the `postgres` user and the pooler user `bps_dev`) were printed into a Claude Code session transcript by mistake. Change both in the Supabase dashboard (Project Settings > Database), then update the file.
- Same rule for `supabase setup/` (cloud database passwords, `uat.env` with the Resend API key): gitignored, but still plain files on disk. Move them to a password manager or an encrypted vault before go-live, and rotate any key that was ever shared.

## 12. Overnight build 2026-11-25 follow-ups (merged 2026-11-26, local only, not in the cloud)
Built and merged: Organizer › Calendar, Organizer › Tasks, Inventory › Recipes. Migrations add_organizer_calendar, add_organizer_tasks, add_recipes plus function files; apply to the cloud only with the owner's OK. Hand-over notes (column lists) are in the session notes folder.
- Owner to confirm: Calendar privacy per calendar (not per event), colours from status tokens, company time zone only, any Calendar writer may edit any shared event; another user's private task list hidden even from Company Administrators; recipe ingredients as their own catalog; °F only.
- Not tested: Ledger and Graphite themes; Calendar "this and following" and one-occurrence delete in the browser; Tasks drag and drop in the browser; Recipes print preview, iPad, delete buttons.
- `npm run build` fails when `website/.env.local` is a symlink (worktrees need a copy).
- Recipes demo data in the local database (8 ingredients; Poolish, Ciabatta, Light Rye); removal SQL in recipes-handover.md.

### Calendar
- Reminders/notifications and invitations/attendees; Google / Apple sync, .ics export/import.
- Drag to move or resize events; multi-day all-day events as one bar; Year view.
- Hidden calendars stored per user in the database (per browser today); week start day as a company setting (Sunday now).
- Link events to customers/orders and Contacts; show Closed & holidays days on Order Entry / production planning.
- Categorical colour tokens for calendars; Day/Week opens at 5 AM, consider scrolling to the first event or now.

### Tasks
- Reminders / notifications, notify the assignee; dated tasks in Calendar.
- Show health-check findings and `fnd_security_events` To-Dos as a read-only "System" view, or let a finding create a task.
- Purge soft-deleted tasks after 30 days; "every X from completion" repeats; search; reorder lists; link a task to a customer or order.

### Recipes
- Replace native selects (ingredients, 1,000+ items) with EntityComboBox-style search.
- Friendly units per line from the database (g under 1 kg, oz under 1 lb); °C option; volume units and "each".
- Restore and compare versions; water content of milk, eggs, butter for hydration.
- Nutrition from recipes into Nutrition Labels; production batch sheets from order quantities via dough_code.
- Costing & COGS screen, ingredient price history, bake loss; items as ingredients (optional item_id on inv_ingredients).

## 13. UI redesign follow-ups (branch ui-redesign, 2026-11-26)
- Quick Buttons list by role: today it hides menus and screens the user's areas don't allow, but screens without an access area (most Operations screens) show to every staff user. Give each screen an area, or check roles, so the list shows only what the user's roles allow.
- Global search for records (customers, orders, invoices, items) beside screen search: one database search function behind one API route, respecting access.
- Per-screen sidebars (each screen chooses its own panel or none).

### Routes Maintenance (built 2026-11-26, local only)
- Map and route optimisation (no coordinates yet: 0 of 2,196 addresses are geocoded; see the separate research note). Geocoding first.
- Drag-and-drop reordering of stops (buttons and keyboard work now; drag was optional).
- Per-site stops, if sites really get separate drops. That needs shipments per site, which is an order/shipment model change.
- Driver assignment per day (today there is only a default driver per route), and a driver/route field on the printed Route Delivery Report header.
- Show route + stop on Confirm Deliveries and the packing labels.
- Bulk move: select several stops and move them to another route.
- Check the delivery-day vs production-day meaning of legacy route_dow with the owner (decision 1).
- Before the cloud: run add_routes.sql, the function files in the order listed in the migration header (om_production_run_process.sql and om_report_delivery_get.sql with `-U supabase_admin`), then seed_om_routes.sql. The seed needs the legacy tables, so run it before they are dropped (or at cutover after the legacy reload).
- Maps research (phased plan, costs, approvals): routes-maps-research.md in the session notes folder.

## 14. Standing orders: inactive-customer purge, item prep defaults, estimates (agreed 2026-11-29, not built)

Suggest from history was built the same day (Manage Standing Orders › Suggest; om_standing_order_suggest).

### Purge for inactive customers
- When a customer is made inactive: its standing orders, call-up settings (om_standing_order_calls) and standing-order posting log are switched off at once; reactivating the customer within 90 days brings them back.
- A nightly job deletes them permanently 90 days after the customer was made inactive. Only data that takes space; pricing books and their assignments are kept for historical analysis; orders, invoices, AR, contacts, notes and the audit log are never touched.
- A health check lists anything still switched on for an inactive customer.

### Item default prep options (90% rule), on hold
- Proposed: an item's default prep options = an option on 90%+ of its order lines in the last 2 years; allowed options also include any option actually ordered (3 items). On hold: Suggest from history fills standing orders with each customer's prep habits, so item defaults matter only for orders typed by hand.

### Estimate Production (old BPS concept)
- Its own function, not part of Baker's Report. One saved estimate per day and production code (a new estimate replaces it): from the same weekday last week ± %, or orders so far + %.
- Report columns as in old BPS: Estimated, Completed, Actual, Delta, at the recipe level. Needs a table (owner approval) and a mockup.

## 15. Company Organization: internal departments for bigger tenants (idea 2026-11-29, not built)

- A setup screen, Admin › Company Settings › **Company Organization**, for the company's own departments (Packing, Accounting, Cakes, …). Build it when the first feature needs it; Alpine doesn't yet.
- Its own table (departments will drive reports and access, so not a lookup list). Use a distinct name in code, e.g. `fnd_org_units`: "department" already means a customer's department (Department/Event on orders).
- First field to convert: `inv_boxes.packing_department` (free text today: "None" or blank), which the Packing Manager's List groups by.
- Likely links later: item categories → the department that makes or packs them (per-department Baker's and packing lists); users → departments (the division data scope in the security model); default reports and printers per department.
- Open: flat list or a hierarchy (Division › Department)? Can a user belong to several? What is one entry called on screen?

## 16. Customisable menu per tenant (owner wish 2026-11-29, not built)

- Long-term: each tenant can arrange its own menu (move screens and reports between columns, hide what it doesn't use, give a report its own menu entry). Today the menu is fixed in website/lib/nav-config.ts.
- First step already agreed: reports live in hubs (Production Reports first) and can be moved out to their own entry if a customer asks.
- Menus personalised per role and per user (owner 2026-11-29). Example: a packer in the Packing role, on a shop-floor iPad, sees only the Packing menu, and within Production Reports only the packing reports their role allows. Needs per-report access keys (each report in the hub registered with its own key) on top of the role's menu.

## 17. Report catalog and tenant-defined reports (agreed 2026-11-29, not built)

**Step 1, the catalog (built 2026-11-29, local):** `fnd_reports` (core table, so fnd_), seeded reports can't be changed, only copied (copying comes with step 2); one access area per report, granted through roles (Admin › Company Roles); groups are display only. Each report's inputs are rows in `fnd_report_parameters` (types today: date range, production code, customer list by orders or invoices; required; default such as tomorrow, worked out in the database); the screen draws them in order. New input types (one customer, item, category, route…) are added to the type list and the screen together, as reports need them. `rpt_reports`, one row per report (code, name, description, group, order, active, kind SYSTEM or CUSTOM, inputs needed: dates / production time / customers, access key). System reports are shared rows; a tenant can rename, regroup, reorder or hide them through its own settings. Groups in a small table if access is granted by group. The Production Reports hub, its filter and the role screen read the catalog instead of hard-coded lists.

**Step 2, tenant-defined reports:** the tenant describes a report ("like the Item Packing Summary, but items down the page with quantity sold") or uploads a sketch. The AI returns a declarative definition (dataset, fields, grouping, totals, sort, layout), never SQL; the database checks and runs it inside the tenant; our renderer draws the PDF. It is saved in the catalog as a CUSTOM report. The AI sees only dataset names and field descriptions, never data.

**Report writer design (owner 2026-11-29):** one generic banded report renderer does the loops: report header, page header, up to 3 group headers, detail, group footers with totals (sum, count, average, min, max, percent of parent / grand total), summary, page footer; sort by a field or a group total, optional top N + "All others". The AI only supplies the definition: the data part (dataset, inputs, filters, groups, totals; turned into one query by the engine using declared fields only, totals computed in the database) and the layout part (where each field sits in each band, widths, alignment, formats, page orientation), which can come from a tenant's sketch. Two AIs: one writes the definition, a second checks it against the request; the database's own validation of the definition stays the real safety check. AI-written code is not run; sandboxed layout code is only a possible later step for what bands can't express (cross-tabs, charts).

**Missing dataset → request to OrderNexa:** when the fields aren't in the dataset catalog, the app says: "We have everything to build your report but need OrderNexa to add a dataset. Would you like to make the request?" On yes, the request (tenant, user, description, sketch, what is missing, status) goes from the tenant to us (`rpt_dataset_requests`, email + an OrderNexa admin list). We add a database function for the dataset (always filtered by tenant) and its catalog entry; the one generic report endpoint runs it, so no new API per report. The tenant is told when it is ready and re-runs the request. Datasets added for one tenant serve every tenant, so adding one is free (owner decision 2026-11-29). Requests that need data nobody captures yet (waste, labour) become feature requests.

## 18. Custom fields per tenant (agreed 2026-11-29, not built)

- Each company defines its own extra fields for customers, items, orders, vendors… without schema changes. Definitions in `fnd_custom_fields` (tenant, record type, field name, label, type: text / number / date / yes-no / list, list choices, required, order), managed on a setup screen.
- Values in one jsonb column per table (e.g. `fnd_customers.custom`), checked against the tenant's definitions on save; a JSON index keeps filters fast. Forms show the fields in a "More" section drawn from the definitions; report datasets expose them by name so tenant reports can group and filter by them.
- Custom fields are data the system stores and shows but does not act on. A field that code starts deciding with (pricing, routing, rules) is promoted to a real column (lookup-vs-entity rule).
- Multi-tenant: definitions and values are per company and never shared. Anything meant to be compared across companies (e.g. purchasing items for shared buying, backlog idea) stays in real columns, not custom fields.

## 19. Label printing versions (owner 2026-11-29)

- Packing Labels now print on Avery 5163 laser sheets (4" x 2", 10 per Letter sheet). More label stocks will be needed: add each as a layout (sheet size, columns, rows, label size, margins, gaps; lib/pdf/labels.ts AVERY_5163) and let the report pick the stock, likely as a report input (a new parameter type) or a company setting.
- Okidata dot-matrix printers (must be supported: continuous 3½" x 15/16" labels, about 0.5¢ each vs 2.4¢ for Avery 5163; the printers last decades). The old BPS printed DataWindows through the Windows driver with a custom 15/16" paper size, one label per page, so a PDF with one label per page should print the same way. Test file for Alpine: docs/printing/okidata-label-test-3.5x0.94.pdf (print at Actual size with the custom paper size). If it works, add that stock to Packing Labels and Box Labels; if not, fallback is a small print helper on the shop PC that gets the PDF through our API and prints it silently (or with printer codes).
- Laser options priced 2026-11-29: Avery 5163 4" x 2" (5000 for $120, 2.4¢); Avery 5162 4" x 1⅓" (1400 for $13.92, ~1¢) for Box Labels after tightening the layout; Avery 5159 4" x 1½" (Box Labels' current size).
- Done 2026-11-29: Packing Labels print the bag labels on Avery 5160 (default), 5162, 5163 or the dot-matrix continuous stock (one label per page); Box Labels were folded into Packing Labels. Still open: the stock default per company (today the report's default, 5160) and Alpine's Okidata test print.
- Volume (owner 2026-11-29): about 5,000 labels a week at peak (a little over a week per 5,000 now). Per year that is roughly $1,400 on dot-matrix continuous, $2,600 on Avery 5162, $6,200 on Avery 5163. Agreed direction: choose the stock per label: Box Labels (most of the volume) on dot-matrix if Alpine's test works, otherwise Avery 5162; Packing Labels stay on Avery 5163 (4" x 2").

## 20. Email orders (designed 2026-12-01 with the owner, build session started)

- **Intake:** an inbound email service (Postmark, about $15/month once there is more than one customer; free test plan of 100/month). The `orders.ordernexa.com` subdomain's MX points to Postmark, so any address there arrives with no mailboxes to create (`alpinebakerynj@orders.ordernexa.com`); `ordernexa.com` stays free for real mailboxes. Postmark posts each email to our webhook (Basic Auth secret in the URL) and retries for hours if we are down. A tenant setting holds the orders address(es) and the address the mail was sent to decides the tenant. Testing: moraglen@gmail.com auto-forwards to Postmark's test address. A tenant's own mailbox (orders@alpinebakerynj.com) auto-forwards to us; we never store mailbox logins or passwords.
- **Storage:** each email in its own table, attachments in Storage, message id unique (no double imports on retries).
- **Senders:** only addresses on a customer flagged as approved for sending. Anything else goes to a hold list with no reply; staff can approve the address from there.
- **Subject:** the customer comes from the sender, not the subject; a date in the subject is only a check (owner 2026-12-01: production date and time are required on every line).
- **Reading the file:** CSV, Excel, PDF or a table pasted in the body. The standard layout or a layout saved for that customer is read directly; otherwise the AI returns the column mapping (for PDF/text, the rows), which is saved as the customer's layout once staff approve the first import. The AI maps only; items, prices and rules stay in database functions.
- **Standard layout:** `Cus no | Customer | Dept/Event | Production date | Production time | PO Number | Item no | Item description | Qty | Prep Options | Notes`, plus an optional last row `Total, <qty>` (a mismatch is a warning; staff can still approve). Production date and production time are required on every line, a blank is an error (owner 2026-12-01); time names such as MORNING map to our production codes. No Sample column: samples are only started by staff. Prep Options are the full words separated by commas (`sliced,bagged`), matched to the item's prep option names and the customer's pricing books as in Order Entry. Different POs for the same customer, Dept/Event, date and time become separate orders. Notes go to a new `om_order_lines.notes` (the import row keeps the raw text). Template downloadable from Import Orders. A real Featherstone file (2018: date, MORNING, a code, a number, their customer/job code, A-prefixed item number, description, qty, unit) is a test case for the saved-layout / AI mapping.
- **Orders:** rows go through `om_order_import_upload` (extended for delivery date, production code, PO, prep options, notes, and a system path, since today it requires a logged-in staff user). A file may cover several dates and times: one import per date + time (existing table), grouped by file; a later email for the same customer, date and time fully replaces the pending import. Every email import must be approved by a user before it is part of production. Emails after the cutoff are flagged "After cutoff" for staff to decide.
- **Reply:** from the orders address, "Processed" with total quantities and any issues found (no prices). Later maybe the order as we read it, in case a number was misread. Needs SPF/DKIM for the subdomain.
- **Later (owner 2026-12-01):** the Enter Orders sidebar lists every customer with import orders waiting for approval (Enter Orders is protected: mockup and approval first).
- **Phases:** 1 standard layout and template; 2 intake (webhook, email table, tenant setting, approved senders, hold list, Email view in Import Orders after a mockup); 3 saved layouts per customer and AI mapping; 4 reply emails.
- **Business idea (owner):** a low tier for small bakeries just for email orders (and nutrition facts); they download the orders in a layout their current system imports, so they need not switch right away (Export Orders with saved layouts per tenant, later).
- **Files read (2026-12-01):** CSV/text, the first sheet of .xlsx, and PDFs whose text has the standard header row (columns found from the header's positions; wrapped lines join the row above; repeated page headers skipped). Scanned PDFs and old .xls are not read. Upload Orders reads .xlsx/.pdf through `/api/orders/import/read`.
- **Local instances (2026-12-01, owner):** Postmark cannot post to a machine without a public address and its API does not return attachment contents, so a local instance's **Get Emails** button (`/api/email/pull`) pulls what the cloud received from `/api/email/export` and processes each new email exactly as the webhook would. Cloud env: `EMAIL_RELAY_SECRET` (32+ chars) and `EMAIL_RELAY_TENANT_ID` (only that tenant's emails go out); local env: `EMAIL_RELAY_URL` and the same secret. The tenant's given address is added to the recipients so the local database finds the same tenant.

## 21. Baker's production screen with batch tracking (Alpine meeting 2026-11-30, not designed)

- A screen for the baker showing the Baker's Production Report where each dough / batch can be marked done (who, when).
- Late orders: customers often call after the cutoff to add items. When the dough an item needs is already finished, Order Entry warns ("This dough is already finished") or refuses the item. Rule to decide with the owner.
- Related: Estimate Production (Estimated / Completed / Actual / Delta at recipe level), memory estimate-production-direction.
- Decided 2026-12-01 (Alpine meeting feature 4, same screen): the baker starts around 1pm from the orders so far; at the 3pm cutoff staff run Post Orders to Production. The baker records on the iPad the batches actually made per dough (told 3 batches, made 2: records 2). The Delta to make after posting = what posting requires minus what is already made (Completed), not minus what was planned at 1pm. Columns at dough/recipe level: Started with (1pm), Completed (recorded batches), Required (posted), Delta. If Completed is more than Required, the extra feeds the leftover stock of item 22; orders added after posting raise the Delta again.
- Decided 2026-12-01: a batch = the recipe's base batch; tracked per production time (AM / PM …); only the baker records, on an iPad screen with big numbers (test on a real iPad). Friday's production covers Saturday, Sunday and Monday.
- Post Orders to Production becomes a page showing all the orders for the run, where staff can apply a percentage (an estimate) that is recorded. Some tenants work continuously and run several estimates a day, so every estimate is kept (this replaces the 2026-11-29 "one estimate per day/code" rule); the Delta always works from what the baker has Completed.
- Why it matters (Alpine, 2026-11-30): the bake area has no PC, so today the baker walks to the office for printouts. With the iPad he sees orders arrive live and talks to the office. Ideas: the screen refreshes as orders come in (Supabase realtime), and simple messages between the baker and the office (e.g. "short 1 batch of brioche"), possibly reusing Organizer › Tasks. Owner's picture: a kitchen display like fast-food restaurants, where orders appear on a screen and the crew keeps making them (new orders highlighted, done batches cleared).
- Decided 2026-12-01, the estimate: usually a percentage of the same weekday last week (e.g. last Tuesday's quantities x 70% to get started while orders come in). The page offers bases to choose from: same weekday last week, or orders entered so far, and shows what is still missing (e.g. "10 customers who usually order on Tuesday have not ordered yet", from their history or standing orders).
- Open: ~~record batches or weight~~ batches (owner 2026-12-02); percentage overall or per dough. Decided: the estimate works on item quantities, which roll up to dough (items >> dough), never on dollars.
- Built locally 2026-12-02 (owner, several rounds): Post Orders to Production is the baker's screen. The baker ticks doughs in the sidebar (all by default) and production times (multi-select), and posts them (om_production_postings with dough_codes, lines per date/time/dough, orders per dough); the grid groups by dough: each posting (time; Cust., Orders, Item Qty and Dough lb since the previous posting, Batches Needed, Batches Completed typed by the baker, Make = ceil(Needed - completed before)) and a Now row. Estimate from orders so far or the same weekday last week × %. Shipments and draft invoices no longer come from posting; om_production_prepare_shipments does them but has no button yet (owner removed it from this page): needed before Packing / Print Invoices / Post Orders to AR, so decide where it goes. A batch = the dough's active DOUGH recipe base batch after loss; doughs with no recipe show weight only (locally only Light Rye and Ciabatta have recipes). Not in the cloud yet.
- Owner 2026-12-02: Make = Batches Needed - Batches Completed - leftover stock; subtract stock once backlog 22 tracks it.
- Owner 2026-12-02: Batches Completed is entered only on the Now row, per production day and dough (om_production_batches keeps every entry; the latest counts), even before posting; posting rows show Completed as of their time.
- Owner 2026-12-02: the baker can override Estimated Qty per dough and production day (om_production_estimates, under the basis and % in use; history kept). Dough lb and batches follow the estimate (spread over the day's items in the estimate's mix). Postings record actual and estimated qty and count the current orders (also on a last-week basis). Owner: a typed estimate below Total Item Qty is used as typed (no floor at the actual orders).
- Owner 2026-12-02 (later): the screen works in pieces and weight, not batches: Ttl Item Qty in pcs, Ttl Wt, Est. Dough (lb, typed over), Completed (lb, om_production_made) and To Make (lb). Batches come back once Alpine enters dough recipes (batches made = lb / batch weight, so nothing typed is lost).
- Still open: the baker's iPad screen (Completed entry there, realtime); per-dough percentage; Alpine's doughs need recipes for batches; who may Prepare Packing & Invoices vs post (permissions).

## 22. Over-production as short-life inventory (Alpine meeting 2026-11-30, not designed)

- The baker makes dough for, say, 10 doz but orders total 8 doz: the 2 doz extra go into finished-goods inventory with a short shelf life (1–2 days).
- A later order for the same item is filled from that stock first: the Baker's Report leaves it out of the recipe quantities but shows that 2 doz come from inventory, and so do the packing reports.
- Stock that expires unsold is recorded as waste (feeds the waste reports; the Inventory › Waste Tracking area already exists).
- Decided 2026-12-01: the extra is computed (dough batch made vs quantity ordered) and the baker can override it. Shelf life is per item (toppings and finishing such as slicing change it), possibly per recipe: owner to check.
- To settle: the spec sheet's shelf life (`fnd_items.shelf_life_days` + storage, e.g. 90 days frozen) is not the fresh shelf life of leftovers (1–2 days), so leftovers likely need their own field. Leftover stock is probably kept unfinished, since prep options (sliced, wrapped) are applied per order line.

## 23. Prep option fees and item + prep uniqueness (Alpine meeting 2026-11-30; designed and built 2026-12-01, local only)

- Prep options (Sliced, Wrapped, Covered, tenant-added) get a fee. Order Entry gets a "Prep Fees" column; the database computes the fee into the line and order totals (and invoices).
- Lookup-vs-entity rule: a fee is something the code acts on, so prep options move from the ITEMPREP lookup list to their own table (e.g. `inv_prep_options`: code, name, fee, fee basis, active, order), like boxes and units did. Existing ITEMPREP codes and the item allowed/default lists carry over.
- An order line is unique by item + its prep options: the same item may appear twice with different options; the same item with the same options merges or warns. Today the item search finds the first matching line, so the prep options must move onto the entry line (Order Entry is a protected screen: mockup and approval first).
- Known gap to close at the same time: `om_standing_orders` is unique per customer/day/code/item, so a standing order can't hold the same item twice with different prep options.
- Decided 2026-12-01:
  - Fees are per unit: e.g. $0.04 per dozen for slicing; for items sold in bags, per bag.
  - Owner's idea: each prep option is an item in a "Prep Options" category and gets its price from the pricing books (per customer, effective dates, approval: no new pricing machinery). Then prep options need no table of their own: the item's allowed/default lists point at those items. The category needs flags so these items never appear in item search, Baker's or packing reports.
  - Order Entry: one Prep Fee column per line = (sum of the chosen options' fees) x quantity, converted to the fee's unit; the line total includes it. Invoices the same.
  - No merging: 10 rolls bagged and 12 rolls sliced are different lines; the line key is item + options. The same item with the same options entered again goes to the existing line (or warns).
- Open: unit conversion (fee per DOZ on an item sold in PCS = pieces / 12; a fee per BAG only on items sold in bags?), a customer whose pricing book has no price for the option (free, or flagged unpriced like items).
- Decided 2026-12-01: prep fees are not taxable. The entry line shows the item's allowed prep items as a dropdown of checkboxes (built from the items, so still customisable), and the prep items' short item numbers (e.g. BG, SLCD, CVRD) can be typed instead, for fast keyboard entry.
- Approved 2026-12-01 (docs/design/prep-option-fees-plan.md, mockup docs/design/mockups/order-entry-prep-fees.html): fee units convert only between units with the same base (PCS item, DOZ fee = 1/12); a per-BAG fee applies only to items sold by the bag; an option with no price adds $0.00 and shows "no price"; samples pay no prep fee; Wrapped = BG Bagged; the old BAGGED FEE item made inactive; orders get fees when next saved (no recompute).
- Built 2026-12-01 on branch claude/prep-option-fees-2ab24f (local database only): migration/add_prep_option_fees.sql (Prep Options category with is_prep_option, SLCD/BG/CVRD items, fnd_item_prep_options, om_order_lines.prep_fee, om_orders.prep_fee_amount, PREP invoice lines, one order line per item + prep options), functions om_prep_fee and the order, standing order, invoice, item profile and import functions; Order Entry Prep field and Prep Fee column; Print Invoices Prep Fee column and Prep fees total. Import Orders: a later row repeating an item for the same customer and event is an error row. Tests: database/tests/prep_option_fees_test.sql.
- Decided 2026-12-01 (replaces "an option with no price adds $0.00"): a prep option is available to a customer only when the customer's pricing books price it on the delivery date; the bakery either adds the prep items to its usual book or keeps a separate prep options book assigned beside it (precedence decides). $0.00 in a book = available and free. Samples follow the same rule (fee 0). Existing standing orders and open orders with an option no longer priced are kept (fee 0), the line shows "not in pricing book", saving asks to remove it, and a Health Check lists them. Staff (not customers) may still add an unpriced option and type its prep fee, and may override the prep fee on any line. A typed fee is for the whole line and stays when the quantity changes; Manage Standing Orders gets the same Prep list order but no typed fees (owner approved both, 2026-12-01). Built 2026-12-01, local only (mockup docs/design/mockups/order-entry-prep-fee-override.html): migration/add_prep_fee_typed.sql, om_orders_save, om_orders_get_v2, health check fnd_hc_prep_not_priced; Order Entry Prep list (priced first, "Not in pricing book · staff only"), editable Prep Fee cell with ↺, "not in pricing book" tag, save check (Remove and save / Keep at $0.00); Manage Standing Orders loads the customer's prices for its Prep lists. Not tested: the customer-side refusal (no portal ordering yet).
- Idea 2026-12-01: with price and weight, a size could become a prep option. Caution: sizes change dough quantities on the Baker's report, recipes, nutrition and spec sheets, which "finishing only" options never do (decision of 2026-11-29: sizes stay separate items). If wanted, it needs an explicit "changes production" kind of option, decided separately.

## 24. Screen review for 1920 x 1080 (owner, next up 2026-12-02)

- At the Alpine demo the screens left space unused at 1920 x 1080. Go through every screen at 1920 x 1080 (owner switches his high-resolution monitor to it) and make them use the width: start with the shared content cap (guidelines §12: main content capped at 1440px) and page caps such as Nutrition Labels' 1800px.
- Each screen's layout change still needs a mockup / approval per the two-phase rule; shared caps and shell widths are one change.
- Check against the guidelines' targets too: a 13" 1920 x 1080 laptop at 125–150% scaling is about 1536 x 740 to 1280 x 600 CSS px; iPad for the baker's screen (backlog 21).

## 25. Cutover Differences and nightly transactions refresh (owner 2026-12-01, needed by ~2026-12-16)

- Design in docs/Architecture/cutover-plan.md › Phases (parallel run). Guide for Alpine: "New BPS Testing and Parallel Run Guide" (Claude Docs).
- Nightly job: datapump the old BPS into staging tables in the cloud, convert new/changed orders, payments and AR for every customer except the five parallel ones, then run the cutover checks.
- Cutover checks: Health Checks with category Cutover, shown in a new Dashboard section "Cutover Differences", closing by themselves when fixed: master differences (missing customer / item, category, unit, price, route, standing orders) and, for the five customers, missing or different orders by day.
- Staging tables and cutover checks are migration tooling, dropped at go-live.
- Open: where the nightly datapump runs (a PC at Alpine with access to the old BPS), the five customers' invoices and payments, expected-differences list.

## 26. Selling units and prices per unit (owner 2026-12-05, before go-live, not designed)
- Wholesale bakeries price the same item by the piece, dozen or case (and Alpine already has DOZ, 2DOZ, 5DOZ units). Must be supported before going live, for prospects even if Alpine doesn't use it at first.
- Owner direction: Unit of Sale on the item becomes a multi-select (the units the item can be sold in). The pricing books show one price column per selected unit, e.g. Each | Dozen | Case, so a dozen or case price can be lower than 12 or 60 times the piece price (quantity breaks are covered by this).
- An item with one unit looks exactly like today, so Alpine is not affected until it picks more units.
- Existing pieces to reuse: fnd_pricebook_items.uom_id (unused, empty) and fnd_uom base_unit / base_qty (the PCS↔DOZ conversion prep fees already use). fnd_pricebook_items.min_quantity is also unused.
- To design: the order line picks a unit (default the item's first unit) or the unit is typed ("5cs"); production, packing and Baker's lists convert quantities to the base unit; invoices show the unit sold; imports and standing orders carry a unit; a price health check compares prices per base unit (would have caught 10101 at 4.50 vs 0.45 in HOBDIST24); data conversion of old per-piece prices on DOZ items.

## 27. Application review 2026-12-05: open items (PR coffeetero/orderNexa#10, owner to decide each)
The review's small fixes are in that PR. These eight were left for the owner. Not designed, not built.

1. **Apply the hardening migration.** `database/migration/review_hardening_2026_12_05.sql` (pins `fn_audit_log` search path; revokes PUBLIC / anon execute on 20 functions) was **applied to local on 2026-12-05** (as `supabase_admin`; verified: anon can execute only `fnd_link_email_get`, signed-in users lost nothing, the audit trigger still fires). **Not applied to UAT**: that needs the owner's approval for this file, and a role that owns the functions (as a non-owner it only gives warnings).
2. **Customer portal shows mock data.** The portal home, Orders and Invoicing pages (`website/app/[account_slug]/page.tsx`, `orders/page.tsx`, `invoicing/page.tsx`) render `website/lib/mock-data.ts` for a hardcoded customer `c1`. Decide: build them for real (mockup first) or hide them until then.
3. **No PWA support.** The project rule says the application must be progressive, but there is no manifest, service worker or icons. Needs a name, icons and a decision on offline scope.
4. **Five accidental tables in local `bps`:** `v_result`, `v_tenant_id`, `v_app_user_id`, `v_allowed_tenant_ids`, `v_restricted_tenant_ids` (4 rows in total, owner `bps_dev`, row security on, no policies). They look like a function body run as plain SQL. Decide: drop them. UAT was not checked.
5. **Dead function `bps.handle_new_user`.** It inserts into `public.fnd_users`, which does not exist, and no trigger uses it. It also has no fixed search path. Decide: drop it (old migrations still grant on it).
6. **`bps.fnd_user_admin_ids(p_tenant_id)` has no tenant check.** Any signed-in user can list the admin user ids (numbers only) of any tenant. Fix: add the usual guard (`fnd_is_trusted() OR p_tenant_id = fnd_active_tenant_id()`); check its callers first (`fnd_users_get`, `fnd_hc_single_user_admin`, the user-admin functions in `add_access_admin_functions.sql` and `add_user_activity_signals.sql`).
7. **Remaining npm advisories and unused files.** `zod` (high) and `@hookform/resolvers` are not imported anywhere; removing them clears the last high advisory. The rest come through `exceljs` (glob, minimatch, uuid) with no non-breaking fix. Leftovers from Bolt / Netlify to delete: `website/query-customers.js` (reads a table directly), `website/lib/supabase.ts`, `website/netlify.toml`, `website/.bolt/`, `@netlify/plugin-nextjs`.
8. **82 foreign keys have no supporting index**, among them `om_order_lines.item_id`, `om_orders.customer_id`, `ar_transactions.customer_id`, `ar_payments.customer_id`, `om_shipment_lines.shipment_id`, `fnd_pricebook_items.item_id`. Fine at Alpine's volume today; decide whether to add an index migration for the hot ones.

Also noted: the 12 legacy tables without row security are reachable only by `bps_app` and go away before production; the security headers added in the PR were not checked in a running browser.
