ALTER TABLE "ExternalPaymentRecord"
ADD COLUMN "cashRegisterId" TEXT;

ALTER TABLE "ExternalPaymentRecord"
ADD CONSTRAINT "ExternalPaymentRecord_cashRegisterId_fkey"
FOREIGN KEY ("cashRegisterId") REFERENCES "CashRegister"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "ExternalPaymentRecord_cashRegisterId_idx"
ON "ExternalPaymentRecord"("cashRegisterId");

-- Preserve the existing history by linking each legacy payment to the cash
-- register that was open when it was recorded.
UPDATE "ExternalPaymentRecord" AS payment
SET "cashRegisterId" = (
  SELECT cash_register."id"
  FROM "CashRegister" AS cash_register
  WHERE cash_register."tenantId" = payment."tenantId"
    AND cash_register."branchId" = payment."branchId"
    AND payment."createdAt" >= COALESCE(cash_register."openedAt", cash_register."createdAt")
    AND payment."createdAt" <= COALESCE(cash_register."closedAt", payment."createdAt")
  ORDER BY cash_register."openedAt" DESC NULLS LAST
  LIMIT 1
)
WHERE payment."cashRegisterId" IS NULL;

CREATE TABLE "CashMethodReconciliation" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "cashRegisterId" TEXT NOT NULL,
  "method" "PaymentMethod" NOT NULL,
  "systemAmountCents" INTEGER NOT NULL,
  "confirmedAmountCents" INTEGER NOT NULL,
  "differenceCents" INTEGER NOT NULL,
  "note" TEXT,
  "confirmedBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "CashMethodReconciliation_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "CashMethodReconciliation"
ADD CONSTRAINT "CashMethodReconciliation_cashRegisterId_fkey"
FOREIGN KEY ("cashRegisterId") REFERENCES "CashRegister"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

CREATE UNIQUE INDEX "CashMethodReconciliation_cashRegisterId_method_key"
ON "CashMethodReconciliation"("cashRegisterId", "method");

CREATE INDEX "CashMethodReconciliation_tenantId_branchId_idx"
ON "CashMethodReconciliation"("tenantId", "branchId");

CREATE INDEX "CashMethodReconciliation_cashRegisterId_idx"
ON "CashMethodReconciliation"("cashRegisterId");

CREATE INDEX "CashMethodReconciliation_method_idx"
ON "CashMethodReconciliation"("method");
