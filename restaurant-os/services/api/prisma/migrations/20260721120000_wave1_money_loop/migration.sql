-- Golden Money Loop: split settlement, immutable reversals and append-only
-- register closure history. All additions are backwards-compatible defaults.
CREATE TYPE "BillSplitMode" AS ENUM ('EQUAL', 'BY_SEAT', 'BY_ITEM');
CREATE TYPE "PaymentReversalKind" AS ENUM ('VOID', 'REFUND');

ALTER TABLE "BillSplit"
  ADD COLUMN "mode" "BillSplitMode" NOT NULL DEFAULT 'EQUAL';

ALTER TABLE "ExternalPaymentRecord"
  ADD COLUMN "billSplitId" TEXT;

ALTER TABLE "PaymentCharge"
  ADD COLUMN "billSplitId" TEXT;

ALTER TABLE "CashRegister"
  ADD COLUMN "reopenCount" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "CashMethodReconciliation"
  ADD COLUMN "closureSequence" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "CashMethodReconciliation"
  DROP CONSTRAINT IF EXISTS "CashMethodReconciliation_cashRegisterId_method_key";

CREATE UNIQUE INDEX "CashMethodReconciliation_cashRegisterId_closureSequence_method_key"
  ON "CashMethodReconciliation"("cashRegisterId", "closureSequence", "method");

CREATE INDEX "ExternalPaymentRecord_billSplitId_idx"
  ON "ExternalPaymentRecord"("billSplitId");

CREATE INDEX "PaymentCharge_billSplitId_idx"
  ON "PaymentCharge"("billSplitId");

CREATE UNIQUE INDEX "ExternalPaymentRecord_tenantId_branchId_id_key"
  ON "ExternalPaymentRecord"("tenantId", "branchId", "id");

ALTER TABLE "ExternalPaymentRecord"
  ADD CONSTRAINT "ExternalPaymentRecord_billSplit_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "billSplitId")
  REFERENCES "BillSplit"("tenantId", "branchId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PaymentCharge"
  ADD CONSTRAINT "PaymentCharge_billSplit_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "billSplitId")
  REFERENCES "BillSplit"("tenantId", "branchId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "PaymentReversal" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "billId" TEXT NOT NULL,
  "paymentId" TEXT NOT NULL,
  "kind" "PaymentReversalKind" NOT NULL,
  "amountCents" INTEGER NOT NULL,
  "reason" TEXT NOT NULL,
  "providerReference" TEXT,
  "idempotencyKey" TEXT NOT NULL,
  "createdBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PaymentReversal_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PaymentReversal_amount_positive_check" CHECK ("amountCents" > 0),
  CONSTRAINT "PaymentReversal_reason_nonempty_check" CHECK (length(btrim("reason")) > 0)
);

CREATE UNIQUE INDEX "PaymentReversal_tenantId_branchId_id_key"
  ON "PaymentReversal"("tenantId", "branchId", "id");
CREATE UNIQUE INDEX "PaymentReversal_tenantId_branchId_idempotencyKey_key"
  ON "PaymentReversal"("tenantId", "branchId", "idempotencyKey");
CREATE INDEX "PaymentReversal_tenantId_branchId_billId_idx"
  ON "PaymentReversal"("tenantId", "branchId", "billId");
CREATE INDEX "PaymentReversal_paymentId_idx"
  ON "PaymentReversal"("paymentId");

ALTER TABLE "PaymentReversal"
  ADD CONSTRAINT "PaymentReversal_bill_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "billId")
  REFERENCES "Bill"("tenantId", "branchId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PaymentReversal"
  ADD CONSTRAINT "PaymentReversal_payment_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "paymentId")
  REFERENCES "ExternalPaymentRecord"("tenantId", "branchId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- Refund/void is intentionally separate from receiving money. Existing and
-- future template tenants grant it only to owner/manager by default.
INSERT INTO "Permission" (
  "id", "key", "name", "module", "createdAt", "updatedAt"
) VALUES (
  '6dbe8af5-9174-4a39-bbcc-0e3e91471371',
  'bill.payment.reverse',
  'Estornar ou reembolsar pagamento',
  'bill',
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
)
ON CONFLICT ("key") DO UPDATE SET
  "name" = EXCLUDED."name",
  "module" = EXCLUDED."module",
  "updatedAt" = CURRENT_TIMESTAMP;

INSERT INTO "RolePermission" (
  "id", "roleId", "permissionId", "createdAt"
)
SELECT
  md5(r."id" || ':bill.payment.reverse'),
  r."id",
  p."id",
  CURRENT_TIMESTAMP
FROM "Role" r
JOIN "Permission" p ON p."key" = 'bill.payment.reverse'
WHERE r."key" IN ('owner', 'manager')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
