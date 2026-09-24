BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15min';

ALTER TABLE "CourierRunToken"
  ADD COLUMN "trackingEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "trackingConsentVersion" TEXT,
  ADD COLUMN "trackingConsentAt" TIMESTAMP(3),
  ADD COLUMN "trackingRevokedAt" TIMESTAMP(3);

CREATE TABLE "CourierDeliveryTrace" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "courierId" TEXT NOT NULL,
  "deliveryId" TEXT NOT NULL,
  "outbound" JSONB NOT NULL,
  "returning" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CourierDeliveryTrace_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "CourierDeliveryTrace" ADD CONSTRAINT "CourierDeliveryTrace_tenantId_branchId_deliveryId_fkey"
  FOREIGN KEY ("tenantId", "branchId", "deliveryId") REFERENCES "DeliveryOrder"("tenantId", "branchId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "CourierDeliveryTrace" VALIDATE CONSTRAINT "CourierDeliveryTrace_tenantId_branchId_deliveryId_fkey";
CREATE UNIQUE INDEX "CourierDeliveryTrace_deliveryId_courierId_key" ON "CourierDeliveryTrace"("deliveryId", "courierId");
CREATE INDEX "CourierDeliveryTrace_tenantId_branchId_courierId_createdAt_idx" ON "CourierDeliveryTrace"("tenantId", "branchId", "courierId", "createdAt");
CREATE INDEX "CourierDeliveryTrace_createdAt_idx" ON "CourierDeliveryTrace"("createdAt");

COMMIT;
