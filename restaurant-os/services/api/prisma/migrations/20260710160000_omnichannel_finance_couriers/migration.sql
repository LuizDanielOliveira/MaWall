ALTER TABLE "Courier"
  ADD COLUMN "plate" TEXT,
  ADD COLUMN "document" TEXT,
  ADD COLUMN "notes" TEXT,
  ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true;

CREATE INDEX "Courier_isActive_idx" ON "Courier"("isActive");

ALTER TABLE "Bill" ALTER COLUMN "tableSessionId" DROP NOT NULL;
ALTER TABLE "Bill"
  ADD COLUMN "orderId" TEXT,
  ADD COLUMN "channel" "OrderChannel" NOT NULL DEFAULT 'DINE_IN';

CREATE UNIQUE INDEX "Bill_orderId_key" ON "Bill"("orderId");
CREATE INDEX "Bill_tenantId_branchId_channel_idx" ON "Bill"("tenantId", "branchId", "channel");

ALTER TABLE "Bill"
  ADD CONSTRAINT "Bill_orderId_fkey"
  FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Bill"
  ADD CONSTRAINT "Bill_origin_check" CHECK (
    ("channel" = 'DINE_IN' AND "tableSessionId" IS NOT NULL AND "orderId" IS NULL)
    OR
    ("channel" <> 'DINE_IN' AND "tableSessionId" IS NULL AND "orderId" IS NOT NULL)
  );

ALTER TABLE "BillStateView" ALTER COLUMN "tableSessionId" DROP NOT NULL;
ALTER TABLE "BillStateView"
  ADD COLUMN "orderId" TEXT,
  ADD COLUMN "channel" TEXT NOT NULL DEFAULT 'DINE_IN';

CREATE INDEX "BillStateView_orderId_idx" ON "BillStateView"("orderId");
