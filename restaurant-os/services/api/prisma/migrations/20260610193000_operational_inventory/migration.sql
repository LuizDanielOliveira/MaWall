ALTER TABLE "OrderItem"
ADD COLUMN "stockConsumedAt" TIMESTAMP(3);

ALTER TABLE "StockMovement"
ADD COLUMN "totalCostCents" INTEGER;

ALTER TABLE "PurchaseOrderItem"
ADD COLUMN "receivedQuantity" DECIMAL(12, 3) NOT NULL DEFAULT 0;

ALTER TABLE "WasteRecord"
ADD COLUMN "costCents" INTEGER NOT NULL DEFAULT 0;

UPDATE "PurchaseOrderItem" AS poi
SET "receivedQuantity" = poi."quantity"
FROM "PurchaseOrder" AS po
WHERE poi."purchaseOrderId" = po."id"
  AND po."status" = 'RECEIVED';

UPDATE "WasteRecord" AS wr
SET "costCents" = ROUND(wr."quantity" * i."averageCostCents")::INTEGER
FROM "Ingredient" AS i
WHERE wr."ingredientId" = i."id";

CREATE UNIQUE INDEX "StockMovement_ingredientId_type_referenceType_referenceId_key"
ON "StockMovement"("ingredientId", "type", "referenceType", "referenceId");

CREATE INDEX "OrderItem_stockConsumedAt_idx"
ON "OrderItem"("stockConsumedAt");
