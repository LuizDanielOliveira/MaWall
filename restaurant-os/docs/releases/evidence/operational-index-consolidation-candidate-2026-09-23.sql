-- REVIEW CANDIDATE ONLY. Not in Prisma migrations; never executed in production
-- by the local drill. See operational-storage-local-2026-09-23.md for measured
-- tenant-wide retention regression and capacity tradeoff. No row deletion.
-- Run outside a transaction. Review long-running transactions before execution.
SET lock_timeout = '5s';
SET statement_timeout = '120s';
DO $$
DECLARE short_oid oid := to_regclass('public."OperationalMetricSnapshot_tenantId_branchId_capturedAt_idx"');
DECLARE long_oid oid := to_regclass('public."OperationalMetricSnapshot_tenantId_branchId_capturedAt_id_idx"');
DECLARE expected_table oid := to_regclass('public."OperationalMetricSnapshot"');
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
    JOIN pg_am am ON am.oid=c.relam
    WHERE i.indexrelid=long_oid AND i.indrelid=expected_table
      AND i.indisvalid AND i.indisready AND NOT i.indisunique
      AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnkeyatts=4
      AND am.amname='btree'
      AND pg_get_indexdef(i.indexrelid) =
        'CREATE INDEX "OperationalMetricSnapshot_tenantId_branchId_capturedAt_id_idx" ON public."OperationalMetricSnapshot" USING btree ("tenantId", "branchId", "capturedAt", id)'
  ) THEN RAISE EXCEPTION 'Surviving operational index definition or validity differs'; END IF;
  IF short_oid IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM pg_index i WHERE i.indexrelid=short_oid
      AND i.indrelid=expected_table AND NOT i.indisunique AND NOT i.indisprimary
      AND pg_get_indexdef(i.indexrelid) =
        'CREATE INDEX "OperationalMetricSnapshot_tenantId_branchId_capturedAt_idx" ON public."OperationalMetricSnapshot" USING btree ("tenantId", "branchId", "capturedAt")'
  ) THEN RAISE EXCEPTION 'Short index definition differs'; END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conindid=short_oid)
     OR EXISTS (SELECT 1 FROM pg_depend WHERE refobjid=short_oid) THEN
    RAISE EXCEPTION 'Short index has dependencies';
  END IF;
END $$;
DROP INDEX CONCURRENTLY IF EXISTS public."OperationalMetricSnapshot_tenantId_branchId_capturedAt_idx";
RESET statement_timeout;
RESET lock_timeout;

-- ROLLBACK, separate reviewed operation (not executed after the DROP above):
-- CREATE INDEX CONCURRENTLY "OperationalMetricSnapshot_tenantId_branchId_capturedAt_idx"
--   ON public."OperationalMetricSnapshot" ("tenantId", "branchId", "capturedAt");
-- Verify indisvalid=true afterwards. Budget build/WAL space before rollback;
-- a canceled concurrent DDL may leave an invalid index requiring inspection.
