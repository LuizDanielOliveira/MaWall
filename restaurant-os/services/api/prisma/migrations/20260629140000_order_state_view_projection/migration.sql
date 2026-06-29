-- Read model do agregado Order, derivado do event store (Fase 1, piloto).
-- Descartável: dropar + rebuild deve reproduzir o mesmo estado.
CREATE TABLE "OrderStateView" (
  "orderId" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT,
  "tableSessionId" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "itemCount" INTEGER NOT NULL DEFAULT 0,
  "cancelledItems" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL,
  "sentAt" TIMESTAMP(3),
  "cancelledAt" TIMESTAMP(3),
  "lastGlobalSeq" BIGINT NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "OrderStateView_pkey" PRIMARY KEY ("orderId")
);

CREATE INDEX "OrderStateView_tenantId_branchId_status_idx"
  ON "OrderStateView"("tenantId", "branchId", "status");
CREATE INDEX "OrderStateView_tableSessionId_idx"
  ON "OrderStateView"("tableSessionId");
