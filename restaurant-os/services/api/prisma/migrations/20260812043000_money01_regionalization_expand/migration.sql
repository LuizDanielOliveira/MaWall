-- MONEY-01 regionalization expand phase.
-- Branch is canonical. Legacy BranchSettings columns remain for a rolling
-- deploy compatibility window; old writes are mirrored one-way into Branch.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '10min';

-- Close the rolling-deploy race between the backfill and trigger creation.
-- Without this lock, an old API could commit a BranchSettings update after
-- the UPDATE snapshot below but before the compatibility trigger exists,
-- leaving canonical Branch stale forever. RowExclusive legacy writers wait
-- until COMMIT and then execute with the trigger already installed. Acquire
-- the legacy table first, matching the application writer lock order.
LOCK TABLE "BranchSettings" IN SHARE ROW EXCLUSIVE MODE;

ALTER TABLE "Branch"
  ADD COLUMN "locale" TEXT NOT NULL DEFAULT 'pt-BR';

-- BranchSettings was the previous admin-write authority. Preserve the values
-- an operator actually saved instead of replacing them with older defaults.
UPDATE "Branch" AS branch
SET
  "timezone" = settings."timezone",
  "currency" = settings."currency",
  "locale" = settings."locale"
FROM "BranchSettings" AS settings
WHERE settings."tenantId" = branch."tenantId"
  AND settings."branchId" = branch."id";

ALTER TABLE "Branch"
  ADD CONSTRAINT "Branch_timezone_supported_check"
  CHECK ("timezone" IN ('America/Sao_Paulo', 'America/Manaus', 'America/Rio_Branco'))
  NOT VALID,
  ADD CONSTRAINT "Branch_currency_supported_check"
  CHECK ("currency" IN ('BRL', 'USD', 'EUR'))
  NOT VALID,
  ADD CONSTRAINT "Branch_locale_supported_check"
  CHECK ("locale" IN ('pt-BR', 'en-US'))
  NOT VALID;

ALTER TABLE "Branch" VALIDATE CONSTRAINT "Branch_timezone_supported_check";
ALTER TABLE "Branch" VALIDATE CONSTRAINT "Branch_currency_supported_check";
ALTER TABLE "Branch" VALIDATE CONSTRAINT "Branch_locale_supported_check";

CREATE OR REPLACE FUNCTION "money01_sync_branch_regionalization_from_settings"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE "Branch"
  SET
    "timezone" = NEW."timezone",
    "currency" = NEW."currency",
    "locale" = NEW."locale"
  WHERE "id" = NEW."branchId"
    AND "tenantId" = NEW."tenantId"
    AND (
      "timezone" IS DISTINCT FROM NEW."timezone"
      OR "currency" IS DISTINCT FROM NEW."currency"
      OR "locale" IS DISTINCT FROM NEW."locale"
    );
  RETURN NEW;
END;
$$;

CREATE TRIGGER "BranchSettings_money01_regionalization_compat"
AFTER INSERT OR UPDATE OF "timezone", "currency", "locale"
ON "BranchSettings"
FOR EACH ROW
EXECUTE FUNCTION "money01_sync_branch_regionalization_from_settings"();

COMMENT ON FUNCTION "money01_sync_branch_regionalization_from_settings"() IS
  'MONEY-01 expand compatibility: remove only after every pre-MONEY-01 API instance is retired and no BranchSettings regional write has occurred for one full rollback window.';
COMMENT ON TRIGGER "BranchSettings_money01_regionalization_compat" ON "BranchSettings" IS
  'Contract cleanup gate: first prove the oldest deployed writer reads/writes Branch regionalization, then drop this trigger/function; legacy columns may be removed only in a later migration.';

COMMIT;
