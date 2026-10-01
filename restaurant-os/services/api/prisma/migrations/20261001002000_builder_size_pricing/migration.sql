-- Additive: existing groups and products preserve their current prices.
ALTER TABLE "ModifierGroup"
  ADD COLUMN "builderRole" TEXT NOT NULL DEFAULT 'STANDARD';
ALTER TABLE "ModifierGroup" ADD CONSTRAINT "ModifierGroup_builder_role_check"
  CHECK ("builderRole" IN ('STANDARD', 'SIZE', 'HALVES'));
ALTER TABLE "ModifierGroup" ADD CONSTRAINT "ModifierGroup_builder_shape_check"
  CHECK (
    "builderRole" = 'STANDARD'
    OR ("builderRole" = 'SIZE' AND "pricingMode" = 'ADDITIVE'
      AND "isRequired" AND "minSelected" = 1 AND "maxSelected" = 1)
    OR ("builderRole" = 'HALVES' AND "pricingMode" = 'MAX_OF_SELECTED'
      AND "isRequired" AND "minSelected" = 1 AND "maxSelected" = 2)
  );
ALTER TABLE "Modifier"
  ADD COLUMN "priceMultiplierBps" INTEGER NOT NULL DEFAULT 10000;
ALTER TABLE "Modifier" ADD CONSTRAINT "Modifier_builder_multiplier_check"
  CHECK ("priceMultiplierBps" BETWEEN 2500 AND 100000);
ALTER TABLE "ModifierGroup" VALIDATE CONSTRAINT "ModifierGroup_builder_role_check";
ALTER TABLE "ModifierGroup" VALIDATE CONSTRAINT "ModifierGroup_builder_shape_check";
ALTER TABLE "Modifier" VALIDATE CONSTRAINT "Modifier_builder_multiplier_check";
