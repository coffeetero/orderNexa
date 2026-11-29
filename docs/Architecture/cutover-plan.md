# Cutover plan: old BPS to the cloud (agreed 2026-11-29)

Target go-live: end of January 2027, on a Saturday. The cloud project used for UAT becomes production. Its data is wiped one last time at the final cutover.

## Before production (every UAT round, and the final cutover)

1. **Datapump**: extract the old BPS (SQL Anywhere) into the local legacy staging tables.
2. **Conversion**: `database/migration/seed_all.py`, ending with `after_seed.sql`.
   - Lookup codes are not reseeded: they are setup, kept in Admin › Lookup Codes.
3. **Local UAT holds everything**: data and setup (users, roles, Application Settings, Lookup Codes, health checks). Users are set up in local.
4. **Copy all data to the cloud**, in this order:
   1. Check the cloud has every migration and function the repository has (`database/cloud-applied.log`).
   2. Turn the triggers off (audit log, updated-at), copy, turn them back on.
   3. Leave out the legacy staging tables (`item`, `ordr`, `customer`, …), test tenants, test users and test data.
   4. Reset the ID sequence (`fnd_entity_id_seq`) and the company number sequences (order numbers, gapless invoice numbers) to follow the copied data.
   5. Logins: Alpine's people already have accounts in the cloud's Supabase Auth before the final UAT. The copy links each `fnd_users` row to the cloud account with the same email; local login IDs are never copied.
   6. Things outside the tables, each its own step: Storage files, scheduled jobs (`pg_cron`, nightly health checks), secrets and Vercel environment variables.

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
