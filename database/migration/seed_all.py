#!/usr/bin/env python3
"""
Run all seed_*.sql scripts in FK-safe order.

Prerequisites (same as the individual seeds):
  • Alpine Bakery tenant (newTables/seed_fnd_tenants.sql runs first from this script)
  • Legacy staging tables: customer, item, item_price (or item_prices), ordr, citem, ar, pmt_detail, box

Order:
  1. seed_fnd_pricebooks            — distinct cus_price_cd -> books; truncate pricebooks CASCADE
  2. seed_fnd_customers             — truncate customers + orders/lines; legacy customer
  3. seed_fnd_contacts              — BILLING/SHIPPING contacts + billing/shipping address points
  4. seed_fnd_customer_pricebooks   — PRIMARY price book per customer (cus_price_cd)
  5. seed_fnd_items                 — truncate items + cascaded dependents; includes bakery-specific columns
  (lookup codes are not reseeded: they are configuration, copied when the database is cloned)
  8. seed_fnd_item_bom
  9. seed_fnd_pricebook_items       — item_price rows -> fnd_pricebook_items
  10. seed_om_orders
  11. seed_fnd_tenant_sequences     — Alpine order_number sequence from max(ordr_no)
  12. seed_om_order_lines           — ordr_detail -> om_order_lines (after orders)
  13. seed_om_order_shipments       — optional qty events from ordr_detail
  14. seed_ar_transactions          — om_orders + legacy ordr -> ar_transactions (INVOICE)
  15. seed_ar_transaction_lines     — INVOICE/DISCOUNT from shipments + legacy allowance
  16. seed_ar_payments              — legacy public.ar (PMT) -> ar_payments
  17. seed_ar_payment_applications  — pmt_detail -> ar_payment_applications (payment + invoice links)
  17b. seed_ar_legacy_settlements  — settle documents the old system shows as closed (ar.ar_trn_bal = 0)
  18. after_seed                    — system roles, user roles, All Customers scope (emptied by the customer truncate);
                                      item last_ordered_date refresh

Usage (from repo root):
  python dataMigration/seed_all.py

Requires SUPABASE_* vars in .env (same as _run_sql.py).
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

import psycopg2
from dotenv import load_dotenv

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent

load_dotenv(ROOT / ".env", override=True)

# Bootstrap tenant + sample people (requires tables from newTables/fnd_users … fnd_contact_points).
BOOTSTRAP_SQL = ROOT / "newTables" / "seed_fnd_tenants.sql"

SEEDS: list[str] = [
    "seed_fnd_customers.sql",
    "seed_fnd_contacts.sql",
    "seed_fnd_pricebooks.sql",
    "seed_fnd_customer_pricebooks.sql",
    "seed_fnd_items.sql",
    "seed_om_standing_orders.sql",
    # Lookup codes (fnd_valuesets / fnd_valueset_values) are configuration kept in Admin › Lookup Codes, not migration data:
    # a reload never touches them; they are copied with the rest of the setup when the database is cloned (owner, 2026-11-29).
    # The one-off seeds seed_fnd_valuesets_item_lookups.sql, seed_item_prep_options.sql and seed_fnd_valueset_production_codes.sql
    # are kept only for building an empty database from scratch.
    "seed_fnd_item_bom.sql",
    "seed_fnd_pricebook_items.sql",
    "seed_om_orders.sql",
    "seed_fnd_tenant_sequences.sql",
    "seed_om_order_lines.sql",
    "seed_ar_transactions.sql",
    "seed_ar_transaction_lines.sql",
    "seed_ar_payments.sql",
    "seed_ar_payment_applications.sql",
    # the old payment detail applies some payments twice: close what the old system shows as closed
    "seed_ar_legacy_settlements.sql",
    # the customer reload empties roles and user access by cascade, and items lose last_ordered_date: put them back
    "after_seed.sql",
]


def main() -> int:
    host = os.getenv("SUPABASE_HOST")
    password = os.getenv("SUPABASE_PASSWORD")
    if not host or not password:
        print("Missing SUPABASE_HOST or SUPABASE_PASSWORD in .env", file=sys.stderr)
        return 1

    conn = psycopg2.connect(
        host=host,
        port=int(os.getenv("SUPABASE_PORT", "5432")),
        dbname=os.getenv("SUPABASE_DB"),
        user=os.getenv("SUPABASE_USER"),
        password=password,
        sslmode=os.getenv("SUPABASE_SSLMODE", "require"),
        connect_timeout=30,
        options="-c search_path=bps",
    )
    conn.autocommit = False

    try:
        with conn.cursor() as cur:
            cur.execute("SELECT set_config('app.audit_enabled', 'false', false)")
        conn.commit()

        seed_paths: list[tuple[str, Path]] = []
        seed_paths.append(("index_legacy_tables.sql", HERE / "index_legacy_tables.sql"))
        if BOOTSTRAP_SQL.is_file():
            seed_paths.append((BOOTSTRAP_SQL.name, BOOTSTRAP_SQL))
        else:
            print(f"WARNING: missing {BOOTSTRAP_SQL} — skip tenant bootstrap", file=sys.stderr)

        for name in SEEDS:
            seed_paths.append((name, HERE / name))

        for label, path in seed_paths:
            if not path.is_file():
                print(f"FAILED: missing file {path}", file=sys.stderr)
                return 1
            sql = path.read_text(encoding="utf-8")
            print(f"--- {label} ---")
            try:
                with conn.cursor() as cur:
                    cur.execute(sql)
                conn.commit()
                print(f"SUCCESS: {label}\n")
            except Exception as e:
                conn.rollback()
                print(f"FAILED: {label}: {e}", file=sys.stderr)
                return 1
            if conn.notices:
                for n in conn.notices:
                    print(n.strip())
                del conn.notices[:]

        with conn.cursor() as cur:
            cur.execute("SELECT set_config('app.audit_enabled', 'true', false)")
        conn.commit()
    finally:
        conn.close()

    print("seed_all: all steps finished.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
