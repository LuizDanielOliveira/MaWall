-- Read model item-level do agregado Order, derivado do event store.
CREATE TABLE "OrderItemStateView" (
  "orderItemId" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT,
  "productId" TEXT,
  "quantity" INTEGER NOT NULL DEFAULT 1,
  "unitPriceCents" INTEGER NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL,
  "lastGlobalSeq" BIGINT NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "OrderItemStateView_pkey" PRIMARY KEY ("orderItemId")
);

CREATE INDEX "OrderItemStateView_orderId_idx" ON "OrderItemStateView"("orderId");
CREATE INDEX "OrderItemStateView_tenantId_branchId_status_idx"
  ON "OrderItemStateView"("tenantId", "branchId", "status");
