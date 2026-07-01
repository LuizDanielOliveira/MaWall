-- Read model do agregado Bill (A2), derivado do event store.
CREATE TABLE "BillStateView" (
  "billId" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT,
  "tableSessionId" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "totalCents" INTEGER NOT NULL DEFAULT 0,
  "paidCents" INTEGER NOT NULL DEFAULT 0,
  "openedAt" TIMESTAMP(3) NOT NULL,
  "paymentRequestedAt" TIMESTAMP(3),
  "paidAt" TIMESTAMP(3),
  "closedAt" TIMESTAMP(3),
  "cancelledAt" TIMESTAMP(3),
  "lastGlobalSeq" BIGINT NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "BillStateView_pkey" PRIMARY KEY ("billId")
);

CREATE INDEX "BillStateView_tenantId_branchId_status_idx"
  ON "BillStateView"("tenantId", "branchId", "status");
CREATE INDEX "BillStateView_tableSessionId_idx" ON "BillStateView"("tableSessionId");
