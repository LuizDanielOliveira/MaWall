-- CreateEnum
CREATE TYPE "CashWalletEntryStatus" AS ENUM ('HELD', 'SETTLED', 'WITHDRAWN');

-- CreateTable
CREATE TABLE "CashWalletEntry" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "CashWalletEntryStatus" NOT NULL DEFAULT 'HELD',
    "settledCashRegisterId" TEXT,
    "settledAt" TIMESTAMP(3),
    "settledBy" TEXT,
    "withdrawnAt" TIMESTAMP(3),
    "withdrawnBy" TEXT,
    "withdrawNote" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CashWalletEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CashWalletEntry_tenantId_branchId_idx" ON "CashWalletEntry"("tenantId", "branchId");

-- CreateIndex
CREATE INDEX "CashWalletEntry_tenantId_branchId_status_idx" ON "CashWalletEntry"("tenantId", "branchId", "status");

-- CreateIndex
CREATE INDEX "CashWalletEntry_settledCashRegisterId_idx" ON "CashWalletEntry"("settledCashRegisterId");

-- CreateIndex
CREATE UNIQUE INDEX "CashWalletEntry_tenantId_branchId_paymentId_key" ON "CashWalletEntry"("tenantId", "branchId", "paymentId");

-- CreateIndex
CREATE UNIQUE INDEX "CashWalletEntry_tenantId_branchId_id_key" ON "CashWalletEntry"("tenantId", "branchId", "id");

-- AddForeignKey
ALTER TABLE "CashWalletEntry" ADD CONSTRAINT "CashWalletEntry_tenantId_branchId_fkey" FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashWalletEntry" ADD CONSTRAINT "CashWalletEntry_tenantId_branchId_paymentId_fkey" FOREIGN KEY ("tenantId", "branchId", "paymentId") REFERENCES "ExternalPaymentRecord"("tenantId", "branchId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
