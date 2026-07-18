-- CreateEnum
CREATE TYPE "PaymentChargeStatus" AS ENUM ('PENDING', 'PAID', 'SETTLED', 'EXPIRED', 'CANCELLED', 'FAILED');

-- CreateTable
CREATE TABLE "PaymentCharge" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "billId" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'pagseguro',
    "providerChargeId" TEXT,
    "environment" TEXT NOT NULL DEFAULT 'sandbox',
    "amountCents" INTEGER NOT NULL,
    "qrText" TEXT,
    "qrImageUrl" TEXT,
    "status" "PaymentChargeStatus" NOT NULL DEFAULT 'PENDING',
    "settleError" TEXT,
    "createdBy" TEXT NOT NULL,
    "paidAt" TIMESTAMP(3),
    "settledAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentCharge_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PaymentCharge_tenantId_branchId_billId_idx" ON "PaymentCharge"("tenantId", "branchId", "billId");

-- CreateIndex
CREATE INDEX "PaymentCharge_tenantId_branchId_status_idx" ON "PaymentCharge"("tenantId", "branchId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentCharge_tenantId_branchId_id_key" ON "PaymentCharge"("tenantId", "branchId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentCharge_provider_providerChargeId_key" ON "PaymentCharge"("provider", "providerChargeId");

-- AddForeignKey
ALTER TABLE "PaymentCharge" ADD CONSTRAINT "PaymentCharge_tenantId_branchId_fkey" FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentCharge" ADD CONSTRAINT "PaymentCharge_tenantId_branchId_billId_fkey" FOREIGN KEY ("tenantId", "branchId", "billId") REFERENCES "Bill"("tenantId", "branchId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
