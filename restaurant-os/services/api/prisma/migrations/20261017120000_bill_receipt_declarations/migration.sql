CREATE TYPE "BillReceiptDeclarationStatus" AS ENUM ('PENDING_REVIEW', 'CONFIRMED', 'REJECTED');
CREATE TABLE "BillReceiptDeclaration" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "billId" TEXT NOT NULL,
  "billSplitId" TEXT,
  "intentId" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "method" "PaymentMethod" NOT NULL,
  "amountCents" INTEGER NOT NULL,
  "status" "BillReceiptDeclarationStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
  "note" TEXT,
  "proofReference" TEXT,
  "declaredBy" TEXT NOT NULL,
  "declaredByName" TEXT NOT NULL,
  "declaredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reviewedBy" TEXT,
  "reviewedByName" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "reviewNote" TEXT,
  "paymentId" TEXT,
  "basisFingerprint" TEXT NOT NULL,
  CONSTRAINT "BillReceiptDeclaration_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BillReceiptDeclaration_paymentId_key" ON "BillReceiptDeclaration"("paymentId");
CREATE UNIQUE INDEX "BillReceiptDeclaration_tenantId_branchId_id_key" ON "BillReceiptDeclaration"("tenantId", "branchId", "id");
CREATE UNIQUE INDEX "BillReceiptDeclaration_tenantId_branchId_intentId_key" ON "BillReceiptDeclaration"("tenantId", "branchId", "intentId");
CREATE INDEX "BillReceiptDeclaration_tenantId_branchId_billId_status_idx" ON "BillReceiptDeclaration"("tenantId", "branchId", "billId", "status");

CREATE UNIQUE INDEX "BillReceiptDeclaration_tenantId_branchId_paymentId_key" ON "BillReceiptDeclaration"("tenantId", "branchId", "paymentId");

ALTER TABLE "BillReceiptDeclaration" ADD CONSTRAINT "BillReceiptDeclaration_bill_scope_fkey" FOREIGN KEY ("tenantId", "branchId", "billId") REFERENCES "Bill"("tenantId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BillReceiptDeclaration" ADD CONSTRAINT "BillReceiptDeclaration_payment_scope_fkey" FOREIGN KEY ("tenantId", "branchId", "paymentId") REFERENCES "ExternalPaymentRecord"("tenantId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BillReceiptDeclaration" ADD CONSTRAINT "BillReceiptDeclaration_amount_check" CHECK ("amountCents" > 0);
ALTER TABLE "BillReceiptDeclaration" ADD CONSTRAINT "BillReceiptDeclaration_method_check" CHECK ("method" IN ('CASH', 'PIX_EXTERNAL', 'DEBIT_MACHINE', 'CREDIT_MACHINE', 'VOUCHER'));
ALTER TABLE "BillReceiptDeclaration" ADD CONSTRAINT "BillReceiptDeclaration_review_check" CHECK (
    ("status" = 'PENDING_REVIEW' AND "version" = 1 AND "reviewedAt" IS NULL AND "reviewedBy" IS NULL AND "reviewedByName" IS NULL AND "reviewNote" IS NULL AND "paymentId" IS NULL)
    OR ("status" = 'CONFIRMED' AND "version" = 2 AND "reviewedAt" IS NOT NULL AND "reviewedBy" IS NOT NULL AND "reviewedByName" IS NOT NULL AND "paymentId" IS NOT NULL)
    OR ("status" = 'REJECTED' AND "version" = 2 AND "reviewedAt" IS NOT NULL AND "reviewedBy" IS NOT NULL AND "reviewedByName" IS NOT NULL AND "paymentId" IS NULL AND "reviewNote" IS NOT NULL AND length(trim("reviewNote")) >= 3)
  );

ALTER TABLE "BillReceiptDeclaration" VALIDATE CONSTRAINT "BillReceiptDeclaration_bill_scope_fkey";
ALTER TABLE "BillReceiptDeclaration" VALIDATE CONSTRAINT "BillReceiptDeclaration_payment_scope_fkey";
ALTER TABLE "BillReceiptDeclaration" VALIDATE CONSTRAINT "BillReceiptDeclaration_amount_check";
ALTER TABLE "BillReceiptDeclaration" VALIDATE CONSTRAINT "BillReceiptDeclaration_method_check";
ALTER TABLE "BillReceiptDeclaration" VALIDATE CONSTRAINT "BillReceiptDeclaration_review_check";
