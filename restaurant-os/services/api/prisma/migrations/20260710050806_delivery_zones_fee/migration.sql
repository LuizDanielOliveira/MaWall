-- AlterTable
ALTER TABLE "Branch" ADD COLUMN     "deliveryConfig" JSONB;

-- AlterTable
ALTER TABLE "DeliveryOrder" ADD COLUMN     "deliveryFeeCents" INTEGER;
