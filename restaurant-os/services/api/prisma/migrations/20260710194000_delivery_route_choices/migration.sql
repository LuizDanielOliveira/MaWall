ALTER TABLE "DeliveryOrder"
  ADD COLUMN "routeChoiceIndex" INTEGER,
  ADD COLUMN "routeLabel" TEXT,
  ADD COLUMN "routeCongestion" TEXT,
  ADD COLUMN "routeComputedAt" TIMESTAMP(3);

ALTER TABLE "DeliveryOrder"
  ADD CONSTRAINT "DeliveryOrder_route_choice_check"
  CHECK ("routeChoiceIndex" IS NULL OR "routeChoiceIndex" BETWEEN 0 AND 2);
