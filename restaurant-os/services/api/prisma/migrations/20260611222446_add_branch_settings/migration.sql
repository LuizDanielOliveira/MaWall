-- CreateTable
CREATE TABLE "BranchSettings" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'America/Sao_Paulo',
    "currency" TEXT NOT NULL DEFAULT 'BRL',
    "locale" TEXT NOT NULL DEFAULT 'pt-BR',
    "serviceFeePercent" DOUBLE PRECISION NOT NULL DEFAULT 10,
    "allowDiscounts" BOOLEAN NOT NULL DEFAULT true,
    "defaultDiscountLimitPercent" DOUBLE PRECISION NOT NULL DEFAULT 20,
    "requireDiscountReason" BOOLEAN NOT NULL DEFAULT true,
    "allowCourtesy" BOOLEAN NOT NULL DEFAULT false,
    "requireCourtesyReason" BOOLEAN NOT NULL DEFAULT true,
    "allowPartialPayments" BOOLEAN NOT NULL DEFAULT true,
    "allowOverpayment" BOOLEAN NOT NULL DEFAULT false,
    "requireOpenCashRegisterForPayments" BOOLEAN NOT NULL DEFAULT false,
    "blockCashCloseWithPendingBills" BOOLEAN NOT NULL DEFAULT true,
    "requireCloseNoteOnCashDifference" BOOLEAN NOT NULL DEFAULT true,
    "allowCashRegisterReopen" BOOLEAN NOT NULL DEFAULT false,
    "allowNegativeStock" BOOLEAN NOT NULL DEFAULT true,
    "blockSaleWithoutStock" BOOLEAN NOT NULL DEFAULT false,
    "autoMarkProductUnavailableWithoutStock" BOOLEAN NOT NULL DEFAULT false,
    "lowStockAlertEnabled" BOOLEAN NOT NULL DEFAULT true,
    "stockConsumptionTiming" TEXT NOT NULL DEFAULT 'ON_ITEM_DELIVERED',
    "blockBillRequestWithPendingProduction" BOOLEAN NOT NULL DEFAULT true,
    "allowNewOrdersAfterBillRequested" BOOLEAN NOT NULL DEFAULT false,
    "allowCancelSentOrderBeforePreparation" BOOLEAN NOT NULL DEFAULT true,
    "requireCancelReason" BOOLEAN NOT NULL DEFAULT true,
    "defaultReservationDurationMinutes" INTEGER NOT NULL DEFAULT 90,
    "reservationArrivalToleranceMinutes" INTEGER NOT NULL DEFAULT 15,
    "reservationNoShowAfterMinutes" INTEGER NOT NULL DEFAULT 30,
    "allowReservationWithoutCustomer" BOOLEAN NOT NULL DEFAULT true,
    "allowReservationWithoutTable" BOOLEAN NOT NULL DEFAULT true,
    "blockReservationConflict" BOOLEAN NOT NULL DEFAULT true,
    "lateOrderThresholdMinutes" INTEGER NOT NULL DEFAULT 20,
    "criticalOrderThresholdMinutes" INTEGER NOT NULL DEFAULT 35,
    "allowDirectReadyFromOpen" BOOLEAN NOT NULL DEFAULT false,
    "showDeliveredTicketsInKds" BOOLEAN NOT NULL DEFAULT false,
    "dirtyTableAlertMinutes" INTEGER NOT NULL DEFAULT 10,
    "occupiedTableAlertMinutes" INTEGER NOT NULL DEFAULT 120,
    "waitingPaymentAlertMinutes" INTEGER NOT NULL DEFAULT 15,
    "autoSetTableDirtyAfterSessionClose" BOOLEAN NOT NULL DEFAULT true,
    "requireCleanBeforeNewSession" BOOLEAN NOT NULL DEFAULT true,
    "printKitchenTickets" BOOLEAN NOT NULL DEFAULT false,
    "printBarTickets" BOOLEAN NOT NULL DEFAULT false,
    "printCustomerBill" BOOLEAN NOT NULL DEFAULT false,
    "autoPrintKitchenOnOrderSent" BOOLEAN NOT NULL DEFAULT false,
    "autoPrintBarOnOrderSent" BOOLEAN NOT NULL DEFAULT false,
    "showTableTimers" BOOLEAN NOT NULL DEFAULT true,
    "showReservationBadgesOnMap" BOOLEAN NOT NULL DEFAULT true,
    "showCustomerNameOnOccupiedTable" BOOLEAN NOT NULL DEFAULT false,
    "floorMapGridSize" INTEGER NOT NULL DEFAULT 20,
    "floorMapSnapToGrid" BOOLEAN NOT NULL DEFAULT true,
    "enableOperationalAlerts" BOOLEAN NOT NULL DEFAULT true,
    "enableSoundAlerts" BOOLEAN NOT NULL DEFAULT false,
    "enableBrowserNotifications" BOOLEAN NOT NULL DEFAULT false,
    "sessionTimeoutMinutes" INTEGER NOT NULL DEFAULT 0,
    "requireStrongPassword" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BranchSettings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BranchSettings_branchId_key" ON "BranchSettings"("branchId");

-- CreateIndex
CREATE INDEX "BranchSettings_tenantId_idx" ON "BranchSettings"("tenantId");

-- AddForeignKey
ALTER TABLE "BranchSettings" ADD CONSTRAINT "BranchSettings_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
