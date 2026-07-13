-- Tenant isolation, wave 2.
--
-- This migration deliberately does not enable PostgreSQL RLS. The API does
-- not yet install a trustworthy tenant context on every database transaction,
-- so an incomplete RLS rollout would create a false security boundary.
-- Instead, critical ownership edges are bound with validated composite FKs.

-- Prisma does not wrap PostgreSQL migrations automatically. All preflight,
-- backfill, indexes and validations must commit as one unit or roll back as
-- one unit when legacy drift is detected.
BEGIN;

-- Prefer a failed deploy over an unbounded wait behind an operational write.
-- The statement timeout still leaves room for validation scans on pilot data.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15min';

-- UserRole is a privilege-bearing join. Refuse to infer ownership if legacy
-- data already connects a user and role from different tenants.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "UserRole" ur
    JOIN "User" u ON u."id" = ur."userId"
    JOIN "Role" r ON r."id" = ur."roleId"
    WHERE u."tenantId" IS DISTINCT FROM r."tenantId"
  ) THEN
    RAISE EXCEPTION
      'Tenant isolation preflight failed: UserRole connects different tenants';
  END IF;
END $$;

ALTER TABLE "UserRole" ADD COLUMN "tenantId" TEXT;

UPDATE "UserRole" ur
SET "tenantId" = u."tenantId"
FROM "User" u
WHERE u."id" = ur."userId";

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "UserRole" WHERE "tenantId" IS NULL) THEN
    RAISE EXCEPTION
      'Tenant isolation preflight failed: UserRole has no resolvable tenant';
  END IF;
END $$;

ALTER TABLE "UserRole" ALTER COLUMN "tenantId" SET NOT NULL;

-- Candidate ownership keys. UUID ids remain public identifiers; these keys
-- prove that the id belongs to the scope carried by the referencing row.
CREATE UNIQUE INDEX "User_tenantId_id_key"
  ON "User"("tenantId", "id");
CREATE UNIQUE INDEX "Role_tenantId_id_key"
  ON "Role"("tenantId", "id");
CREATE INDEX "UserRole_tenantId_idx"
  ON "UserRole"("tenantId");
CREATE UNIQUE INDEX "BranchSettings_tenantId_branchId_key"
  ON "BranchSettings"("tenantId", "branchId");
CREATE UNIQUE INDEX "KitchenStation_tenantId_branchId_id_key"
  ON "KitchenStation"("tenantId", "branchId", "id");
CREATE UNIQUE INDEX "Product_tenantId_branchId_id_key"
  ON "Product"("tenantId", "branchId", "id");
CREATE UNIQUE INDEX "Order_tenantId_branchId_id_key"
  ON "Order"("tenantId", "branchId", "id");
CREATE UNIQUE INDEX "OrderItem_tenantId_branchId_id_key"
  ON "OrderItem"("tenantId", "branchId", "id");
CREATE UNIQUE INDEX "BillItem_tenantId_branchId_id_key"
  ON "BillItem"("tenantId", "branchId", "id");
CREATE UNIQUE INDEX "BillSplit_tenantId_branchId_id_key"
  ON "BillSplit"("tenantId", "branchId", "id");
CREATE UNIQUE INDEX "Bill_tenantId_branchId_tableSessionId_key"
  ON "Bill"("tenantId", "branchId", "tableSessionId");
CREATE UNIQUE INDEX "Bill_tenantId_branchId_orderId_key"
  ON "Bill"("tenantId", "branchId", "orderId");

-- Run readable preflight checks before taking the locks required to validate
-- constraints. Each query uses the existing id FK to locate the parent and
-- checks whether the duplicated ownership columns disagree.
DO $$
DECLARE
  check_record RECORD;
  has_violation BOOLEAN;
BEGIN
  FOR check_record IN
    SELECT *
    FROM (VALUES
      (
        'RestaurantTable.branch',
        'SELECT 1 FROM "RestaurantTable" c JOIN "Branch" p ON p."id" = c."branchId" WHERE c."tenantId" IS DISTINCT FROM p."tenantId" LIMIT 1'
      ),
      (
        'TableSession.table',
        'SELECT 1 FROM "TableSession" c JOIN "RestaurantTable" p ON p."id" = c."tableId" WHERE (c."tenantId", c."branchId") IS DISTINCT FROM (p."tenantId", p."branchId") LIMIT 1'
      ),
      (
        'Bill.session',
        'SELECT 1 FROM "Bill" c JOIN "TableSession" p ON p."id" = c."tableSessionId" WHERE c."tableSessionId" IS NOT NULL AND (c."tenantId", c."branchId") IS DISTINCT FROM (p."tenantId", p."branchId") LIMIT 1'
      ),
      (
        'CashRegister.branch',
        'SELECT 1 FROM "CashRegister" c JOIN "Branch" p ON p."id" = c."branchId" WHERE c."tenantId" IS DISTINCT FROM p."tenantId" LIMIT 1'
      ),
      (
        'ExternalPaymentRecord.bill',
        'SELECT 1 FROM "ExternalPaymentRecord" c JOIN "Bill" p ON p."id" = c."billId" WHERE (c."tenantId", c."branchId") IS DISTINCT FROM (p."tenantId", p."branchId") LIMIT 1'
      ),
      (
        'ExternalPaymentRecord.cashRegister',
        'SELECT 1 FROM "ExternalPaymentRecord" c JOIN "CashRegister" p ON p."id" = c."cashRegisterId" WHERE c."cashRegisterId" IS NOT NULL AND (c."tenantId", c."branchId") IS DISTINCT FROM (p."tenantId", p."branchId") LIMIT 1'
      ),
      (
        'CashMovement.cashRegister',
        'SELECT 1 FROM "CashMovement" c JOIN "CashRegister" p ON p."id" = c."cashRegisterId" WHERE (c."tenantId", c."branchId") IS DISTINCT FROM (p."tenantId", p."branchId") LIMIT 1'
      ),
      (
        'CashMethodReconciliation.cashRegister',
        'SELECT 1 FROM "CashMethodReconciliation" c JOIN "CashRegister" p ON p."id" = c."cashRegisterId" WHERE (c."tenantId", c."branchId") IS DISTINCT FROM (p."tenantId", p."branchId") LIMIT 1'
      ),
      (
        'AiRecommendation.branch',
        'SELECT 1 FROM "AiRecommendation" c JOIN "Branch" p ON p."id" = c."branchId" WHERE c."tenantId" IS DISTINCT FROM p."tenantId" LIMIT 1'
      ),
      (
        'AiActionExecution.branch',
        'SELECT 1 FROM "AiActionExecution" c JOIN "Branch" p ON p."id" = c."branchId" WHERE c."tenantId" IS DISTINCT FROM p."tenantId" LIMIT 1'
      ),
      (
        'AiActionExecution.recommendation',
        'SELECT 1 FROM "AiActionExecution" c JOIN "AiRecommendation" p ON p."id" = c."recommendationId" WHERE (c."tenantId", c."branchId") IS DISTINCT FROM (p."tenantId", p."branchId") LIMIT 1'
      ),
      (
        'BranchSettings.branch',
        'SELECT 1 FROM "BranchSettings" c JOIN "Branch" p ON p."id" = c."branchId" WHERE c."tenantId" IS DISTINCT FROM p."tenantId" LIMIT 1'
      ),
      (
        'KitchenStation.branch',
        'SELECT 1 FROM "KitchenStation" c JOIN "Branch" p ON p."id" = c."branchId" WHERE c."tenantId" IS DISTINCT FROM p."tenantId" LIMIT 1'
      ),
      (
        'Product.branch',
        'SELECT 1 FROM "Product" c JOIN "Branch" p ON p."id" = c."branchId" WHERE c."tenantId" IS DISTINCT FROM p."tenantId" LIMIT 1'
      ),
      (
        'UserRole.user',
        'SELECT 1 FROM "UserRole" c JOIN "User" p ON p."id" = c."userId" WHERE c."tenantId" IS DISTINCT FROM p."tenantId" LIMIT 1'
      ),
      (
        'UserRole.role',
        'SELECT 1 FROM "UserRole" c JOIN "Role" p ON p."id" = c."roleId" WHERE c."tenantId" IS DISTINCT FROM p."tenantId" LIMIT 1'
      ),
      (
        'Order.branch',
        'SELECT 1 FROM "Order" c JOIN "Branch" p ON p."id" = c."branchId" WHERE c."tenantId" IS DISTINCT FROM p."tenantId" LIMIT 1'
      ),
      (
        'Order.session',
        'SELECT 1 FROM "Order" c JOIN "TableSession" p ON p."id" = c."tableSessionId" WHERE c."tableSessionId" IS NOT NULL AND (c."tenantId", c."branchId") IS DISTINCT FROM (p."tenantId", p."branchId") LIMIT 1'
      ),
      (
        'OrderItem.order',
        'SELECT 1 FROM "OrderItem" c JOIN "Order" p ON p."id" = c."orderId" WHERE (c."tenantId", c."branchId") IS DISTINCT FROM (p."tenantId", p."branchId") LIMIT 1'
      ),
      (
        'OrderItem.product',
        'SELECT 1 FROM "OrderItem" c JOIN "Product" p ON p."id" = c."productId" WHERE (c."tenantId", c."branchId") IS DISTINCT FROM (p."tenantId", p."branchId") LIMIT 1'
      ),
      (
        'KitchenTicket.branch',
        'SELECT 1 FROM "KitchenTicket" c JOIN "Branch" p ON p."id" = c."branchId" WHERE c."tenantId" IS DISTINCT FROM p."tenantId" LIMIT 1'
      ),
      (
        'KitchenTicket.order',
        'SELECT 1 FROM "KitchenTicket" c JOIN "Order" p ON p."id" = c."orderId" WHERE (c."tenantId", c."branchId") IS DISTINCT FROM (p."tenantId", p."branchId") LIMIT 1'
      ),
      (
        'KitchenTicket.kitchenStation',
        'SELECT 1 FROM "KitchenTicket" c JOIN "KitchenStation" p ON p."id" = c."kitchenStationId" WHERE (c."tenantId", c."branchId") IS DISTINCT FROM (p."tenantId", p."branchId") LIMIT 1'
      ),
      (
        'Bill.branch',
        'SELECT 1 FROM "Bill" c JOIN "Branch" p ON p."id" = c."branchId" WHERE c."tenantId" IS DISTINCT FROM p."tenantId" LIMIT 1'
      ),
      (
        'Bill.order',
        'SELECT 1 FROM "Bill" c JOIN "Order" p ON p."id" = c."orderId" WHERE c."orderId" IS NOT NULL AND (c."tenantId", c."branchId") IS DISTINCT FROM (p."tenantId", p."branchId") LIMIT 1'
      ),
      (
        'BillItem.bill',
        'SELECT 1 FROM "BillItem" c JOIN "Bill" p ON p."id" = c."billId" WHERE (c."tenantId", c."branchId") IS DISTINCT FROM (p."tenantId", p."branchId") LIMIT 1'
      ),
      (
        'BillSplit.bill',
        'SELECT 1 FROM "BillSplit" c JOIN "Bill" p ON p."id" = c."billId" WHERE (c."tenantId", c."branchId") IS DISTINCT FROM (p."tenantId", p."branchId") LIMIT 1'
      ),
      (
        'TableSession.status timestamps',
        'SELECT 1 FROM "TableSession" WHERE NOT (("status" = ''OPEN''::"TableSessionStatus" AND "closedAt" IS NULL) OR ("status" IN (''CLOSED''::"TableSessionStatus", ''CANCELLED''::"TableSessionStatus") AND "closedAt" IS NOT NULL)) LIMIT 1'
      )
    ) AS checks(edge, query)
  LOOP
    EXECUTE format('SELECT EXISTS (%s)', check_record.query)
      INTO has_violation;
    IF has_violation THEN
      RAISE EXCEPTION
        'Tenant isolation preflight failed at %', check_record.edge;
    END IF;
  END LOOP;
END $$;

-- Add the new constraints as NOT VALID first: new writes become protected
-- immediately without paying the legacy-table scan while holding the ADD lock.
ALTER TABLE "BranchSettings"
  ADD CONSTRAINT "BranchSettings_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId")
  REFERENCES "Branch"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE
  NOT VALID;

ALTER TABLE "UserRole"
  ADD CONSTRAINT "UserRole_tenantId_userId_fkey"
  FOREIGN KEY ("tenantId", "userId")
  REFERENCES "User"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE
  NOT VALID;

ALTER TABLE "UserRole"
  ADD CONSTRAINT "UserRole_tenantId_roleId_fkey"
  FOREIGN KEY ("tenantId", "roleId")
  REFERENCES "Role"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE
  NOT VALID;

ALTER TABLE "KitchenStation"
  ADD CONSTRAINT "KitchenStation_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId")
  REFERENCES "Branch"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE
  NOT VALID;

ALTER TABLE "Product"
  ADD CONSTRAINT "Product_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId")
  REFERENCES "Branch"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE
  NOT VALID;

ALTER TABLE "Order"
  ADD CONSTRAINT "Order_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId")
  REFERENCES "Branch"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE
  NOT VALID;

ALTER TABLE "Order"
  ADD CONSTRAINT "Order_tenantId_branchId_tableSessionId_fkey"
  FOREIGN KEY ("tenantId", "branchId", "tableSessionId")
  REFERENCES "TableSession"("tenantId", "branchId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE
  NOT VALID;

ALTER TABLE "OrderItem"
  ADD CONSTRAINT "OrderItem_tenantId_branchId_orderId_fkey"
  FOREIGN KEY ("tenantId", "branchId", "orderId")
  REFERENCES "Order"("tenantId", "branchId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE
  NOT VALID;

ALTER TABLE "OrderItem"
  ADD CONSTRAINT "OrderItem_tenantId_branchId_productId_fkey"
  FOREIGN KEY ("tenantId", "branchId", "productId")
  REFERENCES "Product"("tenantId", "branchId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE
  NOT VALID;

ALTER TABLE "KitchenTicket"
  ADD CONSTRAINT "KitchenTicket_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId")
  REFERENCES "Branch"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE
  NOT VALID;

ALTER TABLE "KitchenTicket"
  ADD CONSTRAINT "KitchenTicket_tenantId_branchId_orderId_fkey"
  FOREIGN KEY ("tenantId", "branchId", "orderId")
  REFERENCES "Order"("tenantId", "branchId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE
  NOT VALID;

ALTER TABLE "KitchenTicket"
  ADD CONSTRAINT "KitchenTicket_tenantId_branchId_kitchenStationId_fkey"
  FOREIGN KEY ("tenantId", "branchId", "kitchenStationId")
  REFERENCES "KitchenStation"("tenantId", "branchId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE
  NOT VALID;

ALTER TABLE "Bill"
  ADD CONSTRAINT "Bill_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId")
  REFERENCES "Branch"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE
  NOT VALID;

ALTER TABLE "Bill"
  ADD CONSTRAINT "Bill_tenantId_branchId_orderId_fkey"
  FOREIGN KEY ("tenantId", "branchId", "orderId")
  REFERENCES "Order"("tenantId", "branchId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE
  NOT VALID;

ALTER TABLE "BillItem"
  ADD CONSTRAINT "BillItem_tenantId_branchId_billId_fkey"
  FOREIGN KEY ("tenantId", "branchId", "billId")
  REFERENCES "Bill"("tenantId", "branchId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE
  NOT VALID;

ALTER TABLE "BillSplit"
  ADD CONSTRAINT "BillSplit_tenantId_branchId_billId_fkey"
  FOREIGN KEY ("tenantId", "branchId", "billId")
  REFERENCES "Bill"("tenantId", "branchId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE
  NOT VALID;

-- Preflight passed. Validate both the P0 constraints introduced in wave 1
-- and the new wave 2 constraints so CI/production cannot silently retain
-- unconstrained legacy rows.
ALTER TABLE "RestaurantTable"
  VALIDATE CONSTRAINT "RestaurantTable_tenantId_branchId_fkey";
ALTER TABLE "TableSession"
  VALIDATE CONSTRAINT "TableSession_tenantId_branchId_tableId_fkey";
ALTER TABLE "Bill"
  VALIDATE CONSTRAINT "Bill_tenantId_branchId_tableSessionId_fkey";
ALTER TABLE "CashRegister"
  VALIDATE CONSTRAINT "CashRegister_tenantId_branchId_fkey";
ALTER TABLE "ExternalPaymentRecord"
  VALIDATE CONSTRAINT "ExternalPaymentRecord_tenantId_branchId_billId_fkey";
ALTER TABLE "ExternalPaymentRecord"
  VALIDATE CONSTRAINT "ExternalPaymentRecord_tenantId_branchId_cashRegisterId_fkey";
ALTER TABLE "CashMovement"
  VALIDATE CONSTRAINT "CashMovement_tenantId_branchId_cashRegisterId_fkey";
ALTER TABLE "CashMethodReconciliation"
  VALIDATE CONSTRAINT "CashMethodReconciliation_tenantId_branchId_cashRegisterId_fkey";
ALTER TABLE "TableSession"
  VALIDATE CONSTRAINT "TableSession_status_timestamps_check";
ALTER TABLE "AiRecommendation"
  VALIDATE CONSTRAINT "AiRecommendation_tenantId_branchId_fkey";
ALTER TABLE "AiActionExecution"
  VALIDATE CONSTRAINT "AiActionExecution_tenantId_branchId_fkey";
ALTER TABLE "AiActionExecution"
  VALIDATE CONSTRAINT "AiActionExecution_tenantId_branchId_recommendationId_fkey";
ALTER TABLE "BranchSettings"
  VALIDATE CONSTRAINT "BranchSettings_tenantId_branchId_fkey";
ALTER TABLE "UserRole"
  VALIDATE CONSTRAINT "UserRole_tenantId_userId_fkey";
ALTER TABLE "UserRole"
  VALIDATE CONSTRAINT "UserRole_tenantId_roleId_fkey";
ALTER TABLE "KitchenStation"
  VALIDATE CONSTRAINT "KitchenStation_tenantId_branchId_fkey";
ALTER TABLE "Product"
  VALIDATE CONSTRAINT "Product_tenantId_branchId_fkey";
ALTER TABLE "Order"
  VALIDATE CONSTRAINT "Order_tenantId_branchId_fkey";
ALTER TABLE "Order"
  VALIDATE CONSTRAINT "Order_tenantId_branchId_tableSessionId_fkey";
ALTER TABLE "OrderItem"
  VALIDATE CONSTRAINT "OrderItem_tenantId_branchId_orderId_fkey";
ALTER TABLE "OrderItem"
  VALIDATE CONSTRAINT "OrderItem_tenantId_branchId_productId_fkey";
ALTER TABLE "KitchenTicket"
  VALIDATE CONSTRAINT "KitchenTicket_tenantId_branchId_fkey";
ALTER TABLE "KitchenTicket"
  VALIDATE CONSTRAINT "KitchenTicket_tenantId_branchId_orderId_fkey";
ALTER TABLE "KitchenTicket"
  VALIDATE CONSTRAINT "KitchenTicket_tenantId_branchId_kitchenStationId_fkey";
ALTER TABLE "Bill"
  VALIDATE CONSTRAINT "Bill_tenantId_branchId_fkey";
ALTER TABLE "Bill"
  VALIDATE CONSTRAINT "Bill_tenantId_branchId_orderId_fkey";
ALTER TABLE "BillItem"
  VALIDATE CONSTRAINT "BillItem_tenantId_branchId_billId_fkey";
ALTER TABLE "BillSplit"
  VALIDATE CONSTRAINT "BillSplit_tenantId_branchId_billId_fkey";

COMMIT;
