CREATE TYPE "OrderChannel" AS ENUM ('DINE_IN', 'COUNTER', 'TAKEAWAY', 'DELIVERY');

ALTER TABLE "Order"
  ALTER COLUMN "tableSessionId" DROP NOT NULL,
  ADD COLUMN "channel" "OrderChannel" NOT NULL DEFAULT 'DINE_IN',
  ADD COLUMN "code" TEXT,
  ADD COLUMN "customerName" TEXT,
  ADD COLUMN "customerPhone" TEXT,
  ADD COLUMN "subtotalCents" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "totalCents" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "fulfillmentNote" TEXT;

ALTER TABLE "DeliveryOrder" ADD COLUMN "orderId" TEXT;

CREATE UNIQUE INDEX "DeliveryOrder_orderId_key" ON "DeliveryOrder"("orderId");
CREATE INDEX "Order_tenantId_branchId_channel_idx" ON "Order"("tenantId", "branchId", "channel");

ALTER TABLE "DeliveryOrder"
  ADD CONSTRAINT "DeliveryOrder_orderId_fkey"
  FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "OrderStateView"
  ALTER COLUMN "tableSessionId" DROP NOT NULL,
  ADD COLUMN "channel" TEXT NOT NULL DEFAULT 'DINE_IN';
