-- AlterTable
ALTER TABLE "DeliveryOrder" ADD COLUMN     "routeDurationSec" INTEGER,
ADD COLUMN     "routeGeometry" JSONB;
