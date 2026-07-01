-- Read model do agregado CashRegister (A4), derivado do event store.
CREATE TABLE "CashRegisterStateView" (
  "cashRegisterId" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT,
  "shiftId" TEXT,
  "status" TEXT NOT NULL,
  "openingAmountCents" INTEGER NOT NULL DEFAULT 0,
  "expectedCashCents" INTEGER,
  "countedCashCents" INTEGER,
  "differenceCents" INTEGER,
  "openedAt" TIMESTAMP(3) NOT NULL,
  "closedAt" TIMESTAMP(3),
  "lastGlobalSeq" BIGINT NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "CashRegisterStateView_pkey" PRIMARY KEY ("cashRegisterId")
);

CREATE INDEX "CashRegisterStateView_tenantId_branchId_status_idx"
  ON "CashRegisterStateView"("tenantId", "branchId", "status");
