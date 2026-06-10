ALTER TABLE "ModifierGroup"
ADD COLUMN "description" TEXT,
ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "Modifier"
ADD COLUMN "description" TEXT;

ALTER TABLE "ProductModifierGroup"
ADD COLUMN "sortOrder" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "OrderItemModifier"
ADD COLUMN "groupNameSnapshot" TEXT;

UPDATE "OrderItemModifier" AS oim
SET "groupNameSnapshot" = mg."name"
FROM "Modifier" AS m
JOIN "ModifierGroup" AS mg ON mg."id" = m."modifierGroupId"
WHERE oim."modifierId" = m."id";

ALTER TABLE "OrderItemModifier"
ALTER COLUMN "groupNameSnapshot" SET NOT NULL;

UPDATE "OrderItem" AS oi
SET "unitPriceCents" = oi."unitPriceCents" + modifier_totals.total
FROM (
  SELECT
    "orderItemId",
    SUM("priceCents" * "quantity")::INTEGER AS total
  FROM "OrderItemModifier"
  GROUP BY "orderItemId"
) AS modifier_totals
WHERE oi."id" = modifier_totals."orderItemId";

CREATE INDEX "ModifierGroup_isActive_idx" ON "ModifierGroup"("isActive");
CREATE INDEX "ProductModifierGroup_sortOrder_idx" ON "ProductModifierGroup"("sortOrder");
