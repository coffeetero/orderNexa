-- ============================================================
-- review_hardening_2026_12_05
-- From the 2026-12-05 application review. Safe to run more than once. No data changes.
--
-- 1. fn_audit_log (the audit trigger on ~40 tables) is SECURITY DEFINER but had no fixed search_path, and its body
--    names fnd_tenants / fnd_audit_log without a schema. Pin it, like every other definer function.
-- 2. 19 functions were still executable by PUBLIC / anon (created without the usual REVOKE). They are all SECURITY
--    INVOKER, so row security already stopped a signed-out caller from reading anything; this closes the door properly.
--    authenticated, service_role and bps_dev keep EXECUTE, so nothing changes for signed-in users.
--    (fnd_link_email_get stays open to anon on purpose: the Choose your password page runs before sign-in.)
--
-- Run as a role that owns the functions (locally: supabase_admin; the dry run as postgres only gave warnings).
-- Dry-run locally on 2026-12-05 inside a rolled-back transaction: anon keeps only fnd_link_email_get, authenticated loses nothing.
-- ============================================================

ALTER FUNCTION bps.fn_audit_log() SET search_path TO 'bps', 'public';

DO $$
DECLARE
  f regprocedure;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure
      FROM pg_proc p
     WHERE p.pronamespace = 'bps'::regnamespace
       AND p.proname IN (
         'ar_invoices_mark_printed', 'ar_quantity_credited_trg_lines', 'ar_quantity_credited_trg_status',
         'fn_fnd_tenants_weight_units', 'fn_fnd_uom_weight_fixed', 'fnd_address_norm', 'fnd_lookup_list_info',
         'fnd_unit_amount', 'fnd_unit_base_label', 'fnd_unit_from_legacy', 'fnd_unit_label', 'fnd_unit_pieces',
         'fnd_working_days_between', 'om_invoices_post_to_ar', 'om_prep_key', 'om_production_list',
         'om_report_bakers_get', 'om_report_item_packing_get', 'om_route_dow', 'om_rows_note')
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role, bps_dev', f);
  END LOOP;
END $$;
