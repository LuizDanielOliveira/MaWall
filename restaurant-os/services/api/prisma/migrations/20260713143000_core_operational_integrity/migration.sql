-- Operational integrity, phase 1.
--
-- The application always carries tenantId + branchId, but the original
-- single-column foreign keys only proved that the referenced UUID existed.
-- These composite keys make a cross-tenant/cross-branch association
-- impossible at the database boundary for the critical table/cash/payment
-- path.

-- A partial unique index is the final arbiter for concurrent table opens.
-- Fail with a useful diagnostic instead of letting CREATE INDEX emit an
-- opaque duplicate-key error when legacy data needs repair first.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "TableSession"
    WHERE "status" = 'OPEN'::"TableSessionStatus"
    GROUP BY "tenantId", "branchId", "tableId"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION
      'Cannot enforce one open table session: duplicate OPEN sessions exist';
  END IF;
END $$;

CREATE UNIQUE INDEX "TableSession_one_open_per_table_key"
  ON "TableSession"("tenantId", "branchId", "tableId")
  WHERE "status" = 'OPEN'::"TableSessionStatus";

-- Candidate keys required by the composite foreign keys below. The primary
-- UUID remains the public identifier; these keys additionally bind it to its
-- ownership scope.
CREATE UNIQUE INDEX "Branch_tenantId_id_key"
  ON "Branch"("tenantId", "id");
CREATE UNIQUE INDEX "RestaurantTable_tenantId_branchId_id_key"
  ON "RestaurantTable"("tenantId", "branchId", "id");
CREATE UNIQUE INDEX "TableSession_tenantId_branchId_id_key"
  ON "TableSession"("tenantId", "branchId", "id");
CREATE UNIQUE INDEX "Bill_tenantId_branchId_id_key"
  ON "Bill"("tenantId", "branchId", "id");
CREATE UNIQUE INDEX "CashRegister_tenantId_branchId_id_key"
  ON "CashRegister"("tenantId", "branchId", "id");

ALTER TABLE "RestaurantTable"
  ADD CONSTRAINT "RestaurantTable_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId")
  REFERENCES "Branch"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE
  NOT VALID;

ALTER TABLE "TableSession"
  ADD CONSTRAINT "TableSession_tenantId_branchId_tableId_fkey"
  FOREIGN KEY ("tenantId", "branchId", "tableId")
  REFERENCES "RestaurantTable"("tenantId", "branchId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE
  NOT VALID;

ALTER TABLE "Bill"
  ADD CONSTRAINT "Bill_tenantId_branchId_tableSessionId_fkey"
  FOREIGN KEY ("tenantId", "branchId", "tableSessionId")
  REFERENCES "TableSession"("tenantId", "branchId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE
  NOT VALID;

ALTER TABLE "CashRegister"
  ADD CONSTRAINT "CashRegister_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId")
  REFERENCES "Branch"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE
  NOT VALID;

ALTER TABLE "ExternalPaymentRecord"
  ADD CONSTRAINT "ExternalPaymentRecord_tenantId_branchId_billId_fkey"
  FOREIGN KEY ("tenantId", "branchId", "billId")
  REFERENCES "Bill"("tenantId", "branchId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE
  NOT VALID;

ALTER TABLE "ExternalPaymentRecord"
  ADD CONSTRAINT "ExternalPaymentRecord_tenantId_branchId_cashRegisterId_fkey"
  FOREIGN KEY ("tenantId", "branchId", "cashRegisterId")
  REFERENCES "CashRegister"("tenantId", "branchId", "id")
  -- The existing single-column FK owns the SET NULL action. NO ACTION here
  -- avoids trying to null tenantId/branchId as part of the composite key.
  ON DELETE NO ACTION ON UPDATE CASCADE
  NOT VALID;

ALTER TABLE "CashMovement"
  ADD CONSTRAINT "CashMovement_tenantId_branchId_cashRegisterId_fkey"
  FOREIGN KEY ("tenantId", "branchId", "cashRegisterId")
  REFERENCES "CashRegister"("tenantId", "branchId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE
  NOT VALID;

ALTER TABLE "CashMethodReconciliation"
  ADD CONSTRAINT "CashMethodReconciliation_tenantId_branchId_cashRegisterId_fkey"
  FOREIGN KEY ("tenantId", "branchId", "cashRegisterId")
  REFERENCES "CashRegister"("tenantId", "branchId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE
  NOT VALID;

-- NOT VALID keeps deployment safe when an old environment contains drift,
-- while PostgreSQL still enforces every new insert/update immediately. A
-- later cleanup migration can VALIDATE these constraints without a long
-- blocking deployment.

-- New state transitions must keep the lifecycle timestamps coherent. Legacy
-- rows are intentionally not scanned in this first rollout.
ALTER TABLE "TableSession"
  ADD CONSTRAINT "TableSession_status_timestamps_check"
  CHECK (
    ("status" = 'OPEN'::"TableSessionStatus" AND "closedAt" IS NULL)
    OR
    ("status" IN (
      'CLOSED'::"TableSessionStatus",
      'CANCELLED'::"TableSessionStatus"
    ) AND "closedAt" IS NOT NULL)
  )
  NOT VALID;
