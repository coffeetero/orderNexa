-- ============================================================
-- om_rows_note
-- File row numbers as a short note for an issue summary: {1,2,3,...,108} → '108 rows (rows 1–108)',
-- {12,40} → '2 rows (rows 12, 40)', {5} → '1 row (row 5)'. Runs of consecutive rows become ranges; at most 20 ranges.
-- (email orders follow-up 2026-12-01: refusals and import issues show distinct issues with counts, not a row per issue)
-- ============================================================
CREATE OR REPLACE FUNCTION bps.om_rows_note(p_rows integer[])
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO 'bps', 'public'
AS $function$
    WITH n AS (SELECT DISTINCT unnest(p_rows) AS n),
         r AS (SELECT min(n) AS lo, max(n) AS hi FROM (SELECT n, n - row_number() OVER (ORDER BY n) AS g FROM n) x GROUP BY g)
    SELECT (SELECT count(*) FROM n) || CASE WHEN (SELECT count(*) FROM n) = 1 THEN ' row (row ' ELSE ' rows (rows ' END
           || (SELECT string_agg(CASE WHEN lo = hi THEN lo::text ELSE lo || '–' || hi END, ', ' ORDER BY lo)
                 FROM (SELECT lo, hi FROM r ORDER BY lo LIMIT 20) f)
           || CASE WHEN (SELECT count(*) FROM r) > 20 THEN ', …' ELSE '' END || ')';
$function$;
GRANT EXECUTE ON FUNCTION bps.om_rows_note(integer[]) TO authenticated, service_role, bps_dev;
