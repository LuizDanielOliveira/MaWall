CREATE TABLE "ProductionPrintDispatch" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "ticketId" TEXT,
  "orderId" TEXT NOT NULL,
  "unitKey" TEXT NOT NULL,
  "referenceCode" TEXT NOT NULL,
  "documentType" TEXT NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'RESERVED',
  "deviceId" TEXT NOT NULL,
  "printerName" TEXT NOT NULL,
  "claimTokenHash" TEXT NOT NULL,
  "lastReprintRequestId" TEXT,
  "payloadSha256" TEXT NOT NULL,
  "payloadVersion" INTEGER NOT NULL DEFAULT 1,
  "byteLength" INTEGER NOT NULL,
  "attempt" INTEGER NOT NULL DEFAULT 1,
  "createdBy" TEXT NOT NULL,
  "claimedBy" TEXT NOT NULL,
  "failureCode" TEXT,
  "claimedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "submittedAt" TIMESTAMP(3),
  "confirmedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProductionPrintDispatch_state_check" CHECK ("state" IN ('RESERVED', 'SUBMITTED', 'FAILED', 'UNCERTAIN', 'CONFIRMED')),
  CONSTRAINT "ProductionPrintDispatch_document_check" CHECK ("documentType" IN ('KITCHEN_TICKET', 'BAR_TICKET', 'ORDER_RECEIPT')),
  CONSTRAINT "ProductionPrintDispatch_payload_check" CHECK ("byteLength" > 0 AND "payloadVersion" = 1 AND "attempt" > 0)
);
CREATE UNIQUE INDEX "ProductionPrintDispatch_tenantId_branchId_ticketId_key" ON "ProductionPrintDispatch" ("tenantId", "branchId", "ticketId");
CREATE INDEX "ProductionPrintDispatch_tenantId_branchId_state_claimedAt_idx" ON "ProductionPrintDispatch" ("tenantId", "branchId", "state", "claimedAt");
CREATE UNIQUE INDEX "ProductionPrintDispatch_tenantId_branchId_unitKey_key" ON "ProductionPrintDispatch" ("tenantId", "branchId", "unitKey");
ALTER TABLE "ProductionPrintDispatch" ADD CONSTRAINT "ProductionPrintDispatch_tenantId_branchId_fkey" FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch" ("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "ProductionPrintDispatch" VALIDATE CONSTRAINT "ProductionPrintDispatch_tenantId_branchId_fkey";
ALTER TABLE "ProductionPrintDispatch" ADD CONSTRAINT "ProductionPrintDispatch_tenantId_branchId_orderId_fkey" FOREIGN KEY ("tenantId", "branchId", "orderId") REFERENCES "Order" ("tenantId", "branchId", "id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "ProductionPrintDispatch" VALIDATE CONSTRAINT "ProductionPrintDispatch_tenantId_branchId_orderId_fkey";
ALTER TABLE "ProductionPrintDispatch" ADD CONSTRAINT "ProductionPrintDispatch_tenantId_branchId_ticketId_fkey" FOREIGN KEY ("tenantId", "branchId", "ticketId") REFERENCES "KitchenTicket" ("tenantId", "branchId", "id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "ProductionPrintDispatch" VALIDATE CONSTRAINT "ProductionPrintDispatch_tenantId_branchId_ticketId_fkey";
