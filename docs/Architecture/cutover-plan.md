# Cutover plan: old BPS to the cloud (agreed 2026-11-29)

Target go-live: end of January 2027, on a Saturday. The cloud project used for UAT becomes production. Its data is wiped one last time at the final cutover.

## Phases (owner decision 2026-12-01)

1. **Play (from Wednesday 2026-12-02, about two weeks).** Alpine tries the cloud freely. Everything they enter or change is test data and is wiped at the end. Tell them so up front.
2. **Full refresh (about 2026-12-16).** Datapump, conversion and a full copy to the cloud, as below. This is the last time master and setup data are loaded from the old BPS.
3. **Parallel run (from the full refresh to go-live, end of January 2027).**
   - Setup and master changes (customers, items, pricing books, routes, standing orders…) made in the old BPS must also be made by Alpine in the cloud. The cloud's master data is never reloaded again.
   - Orders are entered in both systems, especially the uploaded ones (Import Orders), and compared day by day.
   - **Five parallel customers** (owner 2026-12-01), chosen to cover the whole operation; only their orders are entered in both systems and compared. Proposal from the order data of Oct-Nov 2026, Alpine to confirm which send uploads:
     - uploads (aggregators, many departments): 15700 Featherstone Baking, 28300000 Healthy Bakery NYC (or 27700000 Fifth Ave Foods);
     - entered by hand with standing orders: 13000 Tom Cat Bakery, 11700 Bel Pane;
     - a direct end customer ordering daily: 24100000 The Harvard Club.
   - **Transactions refresh** for every other customer, at least weekly, ideally nightly and automated: the old BPS's new and changed orders (and AR) since the last run are pumped and converted into the cloud. The five parallel customers are left out, since Alpine enters their orders.
   - **Cutover Differences** (owner 2026-12-01): health-check style checks (category Cutover) that run after each refresh and show in a new dashboard section, closing by themselves once fixed. Examples: "New customer 15930 was not entered in the new BPS", "Item 11674 category differs (old: Rolls, new: Brioche)", "Price differs on pricing book X", "Orders for Tom Cat Bakery on 12/18 were not entered in the new BPS", "Quantity differs: Bel Pane 12/18 Kaiser Roll 12 doz vs 10 doz".
   - **Automation (design):** the datapump loads the old BPS tables into staging tables in the cloud (today they stay local); the conversion SQL (`seed_om_orders.sql` and friends) runs there for every customer except the five, and the cutover checks compare staging with the real tables. Staging tables and cutover checks are migration tooling, dropped at go-live (they read the legacy tables, which normal database logic never does).
   - Also needed: a check that every customer and item created in both systems is linked (the cloud copy has no `legacy_id`; link by customer or item number before the final load).
   - Open: the five customers' invoices and payments (posted in the cloud from their orders, or refreshed from the old BPS); where the datapump runs every night (a PC at Alpine with access to the old BPS); refresh time.
4. **Final cutover (a Saturday, end of January).** Master and setup stay as they are in the cloud. Transactions (order history, open AR, payments, invoice and order numbers) are loaded from the final datapump, matched to the cloud's customers and items by `legacy_id` (or number for records created during the parallel run). Open: are the parallel-run orders in the cloud kept or replaced by the old BPS's?

## Before production (every UAT round, and the final cutover)

1. **Datapump**: extract the old BPS (SQL Anywhere) into the local legacy staging tables.
2. **Conversion**: `database/migration/seed_all.py`, ending with `after_seed.sql`.
   - Lookup codes are not reseeded: they are setup, kept in Admin › Lookup Codes.
   - Item categories, units of measure and boxes are setup too (Admin › Item Setup). The item seed only adds a code the old data uses that the tables don't have yet; an item with no category goes to Fees & Charges (name has FEE) or Non Baked Goods, and old blank item rows are skipped.
3. **Local UAT holds everything**: data and setup (users, roles, Application Settings, Lookup Codes, health checks). Users are set up in local.
4. **Copy all data to the cloud**, in this order:
   1. Check the cloud has every migration and function the repository has (`database/cloud-applied.log`).
   2. Turn the triggers off (audit log, updated-at), copy, turn them back on.
   3. Leave out the legacy staging tables (`item`, `ordr`, `customer`, …), test tenants, test users and test data.
   4. Reset the ID sequence (`fnd_entity_id_seq`) and the company number sequences (order numbers, gapless invoice numbers) to follow the copied data.
   5. Logins: Alpine's people already have accounts in the cloud's Supabase Auth before the final UAT. The copy links each `fnd_users` row to the cloud account with the same email; local login IDs are never copied.
   6. Things outside the tables, each its own step: Storage files, scheduled jobs (`pg_cron`, nightly health checks), secrets and Vercel environment variables.

## Item setup tables (2026-11-29): order for the cloud

Item categories, units of measure and production code names moved out of the lookup codes into their own tables. Apply in this order, after `fix_item_units.sql` and `add_inv_boxes.sql` / `add_inv_boxes_packing_department.sql`:

1. `migration/add_inv_item_categories.sql` (inv_item_categories, fnd_items.category_id; drops fnd_items.category and the ITEMCATEGORY list)
2. `migration/add_fnd_uom.sql` (fnd_uom, fnd_items.uom_id; drops fnd_items.unit_of_sale and the ITEMUNIT list)
3. `migration/production_codes_own_labels.sql` (om_production_codes.label / display_order; drops the PRODUCTIONCODE list)
4. Functions, at once: ar_invoices_print_get, fnd_items_profile_get, fnd_items_profile_save, fnd_lookup_codes, fnd_pricebook_detail_get, inv_item_nutrition_get, inv_item_nutrition_list_get, inv_item_setup, inv_recipe_get, om_customer_routes_get, om_items_get_v2, om_orders_manage_get, om_production_codes_get, om_production_codes_save, om_report_bakers_get, om_report_category_packing_get, om_report_defaults_get, om_report_item_packing_get, om_report_labels_get, om_report_packing_manager_get, om_route_sheet_get, om_routes_get.
5. The website deploy that goes with them (it reads /api/production-codes and the new item setup tables).

Steps 1 to 4 must go together: between them, the old functions read columns that no longer exist.

Report catalog (same round, after the above): `migration/add_fnd_reports.sql` (fnd_reports, one access area per report; roles with the old production.report / packaging / labels areas get the new ones, then the old areas are removed), then functions fnd_reports_get, om_report_bakers_get, om_report_labels_get, om_report_packaging_issue, om_report_item_packing_get, om_report_packing_manager_get, om_report_category_packing_get, om_report_box_labels_get (now with label ranges; checks reports.packing-labels), om_report_label_customers_get, om_report_customers_get (Packing List also lists issued invoices, 2026-11-29), ar_invoices_print_get (checks reports.print-invoices) (each checks its report's area).

Bill of Lading (2026-11-29, Production Reports › Packing): re-run `migration/add_fnd_reports.sql` (adds the report, its area reports.bill-of-lading, given once to roles that have the Packing List), then functions `om_pack_boxes_build` (the bag split, now shared), `om_report_box_labels_get` (uses it) and `om_report_bill_of_lading_get`.

Routing group (2026-11-30): the same `migration/add_fnd_reports.sql` re-run moves Packing Labels into Packing (the Labels group is gone) and adds the Route Delivery Report under Routing (area reports.delivery-report, given once to every company role, as every staff user could print it); then function `om_report_delivery_get` (now checks that area). The website deploy removes the Post-Production › Route Delivery Reports menu entry and page.

Prep options from the pricing book, staff typed prep fee (2026-12-01, after the prep option fees round): `migration/add_prep_fee_typed.sql` (om_order_lines.prep_fee_typed), then functions `om_orders_save` (keeps a staff typed fee; refuses an option the customer's books don't price for anyone but staff), `om_orders_get_v2` (returns prep_fee_typed) and `fnd_hc_prep_not_priced` (health check "Prep options not in the pricing book", re-creates fnd_health_catalog; run it as the function owner). Load before the website deploy that sends prep_fee_typed. Same round: function `om_prep_fee` (adds om_prep_options_current), then `om_orders_get_v2`, `om_standing_orders_get` and `om_standing_order_suggest` (return each prep option with its item's current number and name, so renumbered prep options still show; run as the function owner).

API → function clean-up (same round): new functions fnd_valueset_values_get, om_standing_order_codes_get, fnd_user_name_get, fnd_user_access_get, fnd_user_profile (get / save), fnd_customer_by_slug_get, ar_customer_payments_get, and inv_item_setup (now returns box_code); load them before the website deploy that calls them. Roles other than Company Administrator only see reports the old areas gave them.

## Final cutover

- **On a Saturday.** The old BPS stops taking orders at the freeze time; the final datapump runs after it.
- **Reconciliation scripts** compare the old BPS and the cloud:
  - AR total and aging;
  - open invoices and customer balances;
  - last invoice and order numbers;
  - a Baker's Report and packing lists for one day.
- **Users re-enter Monday's orders** in the cloud and confirm everything is correct.
- **No rollback plan** (owner decision).

## After production

- **No more datapumps or conversions from the old BPS.** Schema changes and back-fills for new features still go through migrations (`database/apply-to-cloud.sh`).
- **Local is the source of code, not data.**
- **A new UAT project** (a second Supabase project with its own Vercel deployment) is opened where users test new changes before they reach production; the current cloud project stays production. Set it up before go-live and test that users can sign in to both:
  - separate logins per project (accounts created in each);
  - separate web addresses, sign-in redirect URLs and email templates;
  - API keys allowed for both addresses;
  - a clear UAT banner so nobody enters real orders there;
  - UAT data refreshed from production.
- **After the first week, production is the source of data.** Nothing pushes local data or setup to production again. Conversion and order issues should have shown up during UAT; anything found after go-live is fixed in production.

## Still to build (end of the week of 2026-11-30, before the next refresh with new production data)

- **Copy script** (`database/copy-to-cloud.sh`):
  1. Check the cloud has every migration and function.
  2. Dump the `bps` tables as data only, leaving out legacy staging tables and test data.
  3. In the cloud, in one transaction: triggers off, empty the tables, load, triggers on.
  4. Reset sequences.
  5. Link logins by email and list users with no cloud account.
  6. Log row counts, local against cloud.
- **Reconciliation report** (`database/reconcile/`), read only, old against new with ✔/✘ per line:
  - AR total and aging;
  - open invoices and customer balances;
  - last invoice and order numbers;
  - Baker's Report and packing list counts for one date.
- **Open questions:**
  1. Compare against the datapumped staging tables, or against reports printed from the old BPS?
  2. Is disabling triggers table by table acceptable if the cloud refuses `session_replication_role`?
  3. Which test data to leave out (names starting with ZZ/zz and the ui-check user, or more)?
