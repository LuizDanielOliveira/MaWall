BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Conciliacao D+1 do relatorio de liberacoes do Mercado Pago: um arquivo
-- importado (PaymentSettlementImport) e suas linhas normalizadas
-- (PaymentSettlementEntry), casadas com PaymentCharge/RefundIntent.
-- Sem enum e sem trigger de proposito: tudo aqui volta por DROP, e o
-- planejador de rollback (scripts/lib/migration-rollback.mjs) classifica cada
-- comando como reversivel. O vocabulario de status fica fechado por CHECK.
-- Nenhuma coluna de nome, e-mail ou documento do pagador existe por desenho.

CREATE TABLE "PaymentSettlementImport" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "provider" TEXT NOT NULL DEFAULT 'mercadopago',
  "reportKind" TEXT NOT NULL DEFAULT 'released-money',
  "fileSha256" TEXT NOT NULL,
  "fileName" TEXT,
  "rowCount" INTEGER NOT NULL,
  "ledgerRowCount" INTEGER NOT NULL,
  "periodStart" TIMESTAMP(3),
  "periodEnd" TIMESTAMP(3),
  "openingBalanceCents" INTEGER,
  "closingBalanceCents" INTEGER,
  "balanceConsistent" BOOLEAN NOT NULL,
  "summary" JSONB NOT NULL,
  "importedBy" TEXT NOT NULL,
  "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PaymentSettlementImport_sha256_check" CHECK ("fileSha256" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "PaymentSettlementImport_counts_check" CHECK ("rowCount" >= 0 AND "ledgerRowCount" >= 0 AND "ledgerRowCount" <= "rowCount")
);
ALTER TABLE "PaymentSettlementImport" ADD CONSTRAINT "PaymentSettlementImport_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId")
  REFERENCES "Branch" ("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "PaymentSettlementImport" VALIDATE CONSTRAINT "PaymentSettlementImport_tenantId_branchId_fkey";
CREATE UNIQUE INDEX "PaymentSettlementImport_tenantId_branchId_id_key"
  ON "PaymentSettlementImport" ("tenantId", "branchId", "id");
CREATE UNIQUE INDEX "PaymentSettlementImport_file_key"
  ON "PaymentSettlementImport" ("tenantId", "branchId", "provider", "fileSha256");
CREATE INDEX "PaymentSettlementImport_tenantId_branchId_importedAt_idx"
  ON "PaymentSettlementImport" ("tenantId", "branchId", "importedAt");

CREATE TABLE "PaymentSettlementEntry" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "importId" TEXT NOT NULL,
  "lineNumber" INTEGER NOT NULL,
  "sourceId" TEXT,
  "description" TEXT NOT NULL,
  "occurredAt" TIMESTAMP(3),
  "approvedAt" TIMESTAMP(3),
  "settlementDay" TEXT,
  "grossCents" INTEGER NOT NULL,
  "netCreditCents" INTEGER NOT NULL,
  "netDebitCents" INTEGER NOT NULL,
  "feeCents" INTEGER NOT NULL,
  "taxesCents" INTEGER NOT NULL,
  "balanceCents" INTEGER,
  "paymentMethod" TEXT,
  "paymentMethodType" TEXT,
  "businessUnit" TEXT,
  "subUnit" TEXT,
  "purchaseId" TEXT,
  "matchStatus" TEXT NOT NULL,
  "paymentChargeId" TEXT,
  "refundIntentId" TEXT,
  "mismatchDetail" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PaymentSettlementEntry_line_check" CHECK ("lineNumber" >= 2),
  CONSTRAINT "PaymentSettlementEntry_description_check" CHECK ("description" <> ''),
  CONSTRAINT "PaymentSettlementEntry_day_check" CHECK ("settlementDay" IS NULL OR "settlementDay" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  CONSTRAINT "PaymentSettlementEntry_status_check" CHECK ("matchStatus" IN ('MATCHED', 'UNMATCHED_NO_CHARGE', 'AMOUNT_MISMATCH', 'REFUND_MATCHED', 'REFUND_MISMATCH', 'REFUND_WITHOUT_INTENT', 'RESERVE', 'BALANCE_ROW', 'IGNORED')),
  CONSTRAINT "PaymentSettlementEntry_ledger_dated_check" CHECK ("matchStatus" = 'BALANCE_ROW' OR ("occurredAt" IS NOT NULL AND "settlementDay" IS NOT NULL))
);
ALTER TABLE "PaymentSettlementEntry" ADD CONSTRAINT "PaymentSettlementEntry_import_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "importId")
  REFERENCES "PaymentSettlementImport" ("tenantId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "PaymentSettlementEntry" VALIDATE CONSTRAINT "PaymentSettlementEntry_import_scope_fkey";
ALTER TABLE "PaymentSettlementEntry" ADD CONSTRAINT "PaymentSettlementEntry_charge_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "paymentChargeId")
  REFERENCES "PaymentCharge" ("tenantId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "PaymentSettlementEntry" VALIDATE CONSTRAINT "PaymentSettlementEntry_charge_scope_fkey";
ALTER TABLE "PaymentSettlementEntry" ADD CONSTRAINT "PaymentSettlementEntry_refund_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "refundIntentId")
  REFERENCES "RefundIntent" ("tenantId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "PaymentSettlementEntry" VALIDATE CONSTRAINT "PaymentSettlementEntry_refund_scope_fkey";
CREATE UNIQUE INDEX "PaymentSettlementEntry_tenantId_branchId_id_key"
  ON "PaymentSettlementEntry" ("tenantId", "branchId", "id");
CREATE UNIQUE INDEX "PaymentSettlementEntry_importId_lineNumber_key"
  ON "PaymentSettlementEntry" ("importId", "lineNumber");
CREATE INDEX "PaymentSettlementEntry_tenantId_branchId_settlementDay_idx"
  ON "PaymentSettlementEntry" ("tenantId", "branchId", "settlementDay");
CREATE INDEX "PaymentSettlementEntry_tenantId_branchId_sourceId_idx"
  ON "PaymentSettlementEntry" ("tenantId", "branchId", "sourceId");
CREATE INDEX "PaymentSettlementEntry_paymentChargeId_idx"
  ON "PaymentSettlementEntry" ("paymentChargeId");
CREATE INDEX "PaymentSettlementEntry_refundIntentId_idx"
  ON "PaymentSettlementEntry" ("refundIntentId");

COMMIT;
