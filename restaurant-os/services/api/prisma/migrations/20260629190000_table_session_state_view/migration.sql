-- Read model do agregado TableSession (A3), derivado do event store.
CREATE TABLE "TableSessionStateView" (
  "tableSessionId" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT,
  "tableId" TEXT NOT NULL,
  "tableCode" TEXT,
  "customerId" TEXT,
  "partySize" INTEGER,
  "waiterId" TEXT,
  "status" TEXT NOT NULL,
  "openedAt" TIMESTAMP(3) NOT NULL,
  "closedAt" TIMESTAMP(3),
  "cancelledAt" TIMESTAMP(3),
  "lastGlobalSeq" BIGINT NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "TableSessionStateView_pkey" PRIMARY KEY ("tableSessionId")
);

CREATE INDEX "TableSessionStateView_tenantId_branchId_status_idx"
  ON "TableSessionStateView"("tenantId", "branchId", "status");
CREATE INDEX "TableSessionStateView_tableId_idx" ON "TableSessionStateView"("tableId");
