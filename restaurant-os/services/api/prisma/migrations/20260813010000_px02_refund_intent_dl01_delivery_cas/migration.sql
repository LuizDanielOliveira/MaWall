BEGIN;

-- PX-02: estado duravel e fechado da saga. Tipos novos nao alteram enums que
-- processos N-1 ja carregaram em memoria.
CREATE TYPE "RefundIntentStatus" AS ENUM (
  'PENDING',
  'PROCESSING',
  'RETRYING',
  'SUCCEEDED',
  'DEAD_LETTER'
);

CREATE TYPE "RefundIntentOutcome" AS ENUM ('REFUNDED', 'NOT_CAPTURED');

-- DL-01: coluna aditiva com default mantem leitores/escritores N-1 validos.
ALTER TABLE "DeliveryOrder"
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX "DeliveryOrder_tenantId_branchId_id_key"
  ON "DeliveryOrder"("tenantId", "branchId", "id");

CREATE TABLE "RefundIntent" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "paymentChargeId" TEXT NOT NULL,
  "billId" TEXT,
  "deliveryOrderId" TEXT,
  "publicOrderTicketId" TEXT,
  "commandId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "amountCents" INTEGER NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'BRL',
  "provider" TEXT NOT NULL,
  "providerChargeId" TEXT,
  "status" "RefundIntentStatus" NOT NULL DEFAULT 'PENDING',
  "outcome" "RefundIntentOutcome",
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lockedAt" TIMESTAMP(3),
  "lockedBy" TEXT,
  "lastErrorCode" TEXT,
  "providerRefundId" TEXT,
  "providerReceiptDigest" TEXT,
  "providerRefundedCents" INTEGER,
  "providerConfirmedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "deadLetteredAt" TIMESTAMP(3),
  "createdBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "RefundIntent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "RefundIntent_positive_amount" CHECK ("amountCents" > 0),
  CONSTRAINT "RefundIntent_nonnegative_attempts" CHECK ("attempts" >= 0),
  CONSTRAINT "RefundIntent_exactly_one_origin" CHECK (
    num_nonnulls("billId", "deliveryOrderId", "publicOrderTicketId") = 1
  ),
  CONSTRAINT "RefundIntent_receipt_digest_shape" CHECK (
    "providerReceiptDigest" IS NULL
    OR "providerReceiptDigest" ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT "RefundIntent_terminal_shape" CHECK (
    ("status" = 'SUCCEEDED' AND "outcome" IS NOT NULL AND "completedAt" IS NOT NULL)
    OR ("status" = 'DEAD_LETTER' AND "outcome" IS NULL AND "deadLetteredAt" IS NOT NULL)
    OR ("status" NOT IN ('SUCCEEDED', 'DEAD_LETTER') AND "outcome" IS NULL AND "completedAt" IS NULL AND "deadLetteredAt" IS NULL)
  )
);

CREATE UNIQUE INDEX "RefundIntent_paymentChargeId_key"
  ON "RefundIntent"("paymentChargeId");
CREATE UNIQUE INDEX "RefundIntent_tenantId_branchId_id_key"
  ON "RefundIntent"("tenantId", "branchId", "id");
CREATE UNIQUE INDEX "RefundIntent_tenantId_branchId_commandId_key"
  ON "RefundIntent"("tenantId", "branchId", "commandId");
CREATE UNIQUE INDEX "RefundIntent_tenantId_branchId_paymentChargeId_key"
  ON "RefundIntent"("tenantId", "branchId", "paymentChargeId");
CREATE INDEX "RefundIntent_status_nextAttemptAt_idx"
  ON "RefundIntent"("status", "nextAttemptAt");
CREATE INDEX "RefundIntent_tenantId_branchId_status_idx"
  ON "RefundIntent"("tenantId", "branchId", "status");
CREATE INDEX "RefundIntent_deliveryOrderId_idx"
  ON "RefundIntent"("deliveryOrderId");
CREATE INDEX "RefundIntent_billId_idx"
  ON "RefundIntent"("billId");
CREATE INDEX "RefundIntent_publicOrderTicketId_idx"
  ON "RefundIntent"("publicOrderTicketId");

ALTER TABLE "RefundIntent"
  ADD CONSTRAINT "RefundIntent_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "RefundIntent"
  ADD CONSTRAINT "RefundIntent_branch_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId")
  REFERENCES "Branch"("tenantId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "RefundIntent"
  ADD CONSTRAINT "RefundIntent_payment_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "paymentChargeId")
  REFERENCES "PaymentCharge"("tenantId", "branchId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "RefundIntent"
  ADD CONSTRAINT "RefundIntent_bill_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "billId")
  REFERENCES "Bill"("tenantId", "branchId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "RefundIntent"
  ADD CONSTRAINT "RefundIntent_delivery_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "deliveryOrderId")
  REFERENCES "DeliveryOrder"("tenantId", "branchId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "RefundIntent"
  ADD CONSTRAINT "RefundIntent_public_ticket_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "publicOrderTicketId")
  REFERENCES "PublicOrderTicket"("tenantId", "branchId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
