-- A CORRIDA GANHA IDENTIDADE (26/09/2026).
--
-- Ate aqui uma "corrida" era o par courierId + dispatchedAt lido pelo painel.
-- O recolhimento por corrida (um clique: dinheiro, materiais e presenca do
-- entregador) precisa de uma linha com versao, recibo e estado proprios, e a
-- parada precisa apontar para ela. Tudo ADITIVO: uma tabela nova, quatro
-- colunas nulas e um indice na entrega. Nenhuma linha existente muda; a
-- associacao das linhas antigas continua sendo lida pelo par de sempre ate
-- que um recolhimento as materialize, e so quando o par e demonstravel.
--
-- Chaves compostas por tenant+filial nas duas pontas: uma parada nunca aponta
-- para a corrida de outra loja. RESTRICT na parada -> corrida de proposito:
-- SET NULL numa chave composta zeraria tambem tenantId/branchId da parada.
--
-- Rollback derivado: derrubar o indice e as quatro colunas de DeliveryOrder e
-- a tabela DeliveryRun. Nenhum evento fisico ou financeiro vive so aqui — o
-- recibo do recolhimento replica os pagamentos que ja estao em
-- ExternalPaymentRecord e nas colunas de acerto da propria entrega.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15min';

CREATE TABLE "DeliveryRun" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "courierId" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 0,
  "dispatchedAt" TIMESTAMP(3) NOT NULL,
  "dispatchedBy" TEXT,
  "changeFundCents" INTEGER,
  "returnDueAt" TIMESTAMP(3),
  "courierReportedReturnAt" TIMESTAMP(3),
  "returnedAt" TIMESTAMP(3),
  "returnedBy" TEXT,
  "returnSource" TEXT,
  "collectedAt" TIMESTAMP(3),
  "collectedBy" TEXT,
  "collectedCashCents" INTEGER,
  "collectionSummary" JSONB,
  "collectionReceiptId" TEXT,
  "settlementPendingReason" TEXT,
  "closedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DeliveryRun_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "DeliveryRun" ADD CONSTRAINT "DeliveryRun_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "DeliveryRun" VALIDATE CONSTRAINT "DeliveryRun_tenantId_branchId_fkey";

ALTER TABLE "DeliveryRun" ADD CONSTRAINT "DeliveryRun_courierId_fkey"
  FOREIGN KEY ("courierId") REFERENCES "Courier"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "DeliveryRun" VALIDATE CONSTRAINT "DeliveryRun_courierId_fkey";

ALTER TABLE "DeliveryRun" ADD CONSTRAINT "DeliveryRun_changeFund_check"
  CHECK ("changeFundCents" IS NULL OR "changeFundCents" >= 0);
ALTER TABLE "DeliveryRun" ADD CONSTRAINT "DeliveryRun_collected_check"
  CHECK (("collectedAt" IS NULL) = ("collectionReceiptId" IS NULL));

CREATE UNIQUE INDEX "DeliveryRun_tenantId_branchId_id_key" ON "DeliveryRun"("tenantId", "branchId", "id");
CREATE UNIQUE INDEX "DeliveryRun_collectionReceiptId_key" ON "DeliveryRun"("collectionReceiptId");
CREATE INDEX "DeliveryRun_tenantId_branchId_courierId_closedAt_idx" ON "DeliveryRun"("tenantId", "branchId", "courierId", "closedAt");
CREATE INDEX "DeliveryRun_tenantId_branchId_dispatchedAt_idx" ON "DeliveryRun"("tenantId", "branchId", "dispatchedAt");

ALTER TABLE "DeliveryOrder"
  ADD COLUMN "runId" TEXT,
  ADD COLUMN "courierDeclaredPaymentMethod" "PaymentMethod",
  ADD COLUMN "courierDeclaredTenderedCents" INTEGER,
  ADD COLUMN "courierDeclaredAt" TIMESTAMP(3);

ALTER TABLE "DeliveryOrder" ADD CONSTRAINT "DeliveryOrder_tenantId_branchId_runId_fkey"
  FOREIGN KEY ("tenantId", "branchId", "runId") REFERENCES "DeliveryRun"("tenantId", "branchId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "DeliveryOrder" VALIDATE CONSTRAINT "DeliveryOrder_tenantId_branchId_runId_fkey";

CREATE INDEX "DeliveryOrder_tenantId_branchId_runId_idx" ON "DeliveryOrder"("tenantId", "branchId", "runId");

COMMIT;
