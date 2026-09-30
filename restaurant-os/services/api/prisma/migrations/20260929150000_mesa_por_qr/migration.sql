-- LOJA APP V5 — O QR DA MESA (29/09/2026, §3.1, pasta 6 de 7; D5).
--
-- `TableQrToken`: o token impresso no QR da mesa, guardado so como SHA-256 (o
-- valor cru existe no papel), como todo token anonimo desta casa. O token
-- identifica a MESA e nunca prova PRESENCA: o pedido pela mesa ainda exige uma
-- `TableSession` ABERTA (409 sem ela), porque uma foto do QR impresso nao pode
-- pedir comida para uma mesa vazia. Rotacionar = `active=false` + `rotatedAt`
-- na linha antiga e uma linha nova; reimprimir. Some com a mesa (CASCADE, FK
-- composta para `RestaurantTable(tenantId,branchId,id)`, que ja era unico).
--
-- `PublicOrderTicket` ganha `tableId` e `tableQrTokenHash`, anulaveis: o
-- pedido de mesa grava os dois e `channel = 'DINE_IN'` (valor que o enum ja
-- tinha — nenhum ALTER TYPE). O cliente N-1 nao seleciona as colunas novas.
--
-- Sem enum e sem trigger de proposito; tudo volta por DROP. Sem dado pessoal:
-- `createdBy` e o id do usuario do painel que gerou o QR.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TABLE "TableQrToken" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "tableId" TEXT NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdBy" TEXT NOT NULL,
    "rotatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TableQrToken_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "TableQrToken_tokenHash_check" CHECK ("tokenHash" ~ '^[0-9a-f]{64}$'),
    -- Rotacionado e inativo andam juntos.
    CONSTRAINT "TableQrToken_rotation_check" CHECK ("rotatedAt" IS NULL OR "active" = false)
);

CREATE UNIQUE INDEX "TableQrToken_tokenHash_key"
  ON "TableQrToken"("tokenHash");
CREATE UNIQUE INDEX "TableQrToken_tenantId_branchId_id_key"
  ON "TableQrToken"("tenantId", "branchId", "id");
CREATE INDEX "TableQrToken_tenantId_branchId_tableId_idx"
  ON "TableQrToken"("tenantId", "branchId", "tableId");

ALTER TABLE "TableQrToken"
  ADD CONSTRAINT "TableQrToken_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "TableQrToken"
  VALIDATE CONSTRAINT "TableQrToken_tenantId_branchId_fkey";
ALTER TABLE "TableQrToken"
  ADD CONSTRAINT "TableQrToken_table_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "tableId") REFERENCES "RestaurantTable"("tenantId", "branchId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "TableQrToken"
  VALIDATE CONSTRAINT "TableQrToken_table_scope_fkey";

-- O pedido feito na mesa. Sem FK para a mesa de proposito: o ticket e evidencia
-- e precisa sobreviver a mesa ser apagada do mapa do salao.
ALTER TABLE "PublicOrderTicket" ADD COLUMN "tableId" TEXT;
ALTER TABLE "PublicOrderTicket" ADD COLUMN "tableQrTokenHash" CHAR(64);
ALTER TABLE "PublicOrderTicket" ADD CONSTRAINT "PublicOrderTicket_tableQrTokenHash_check"
  CHECK ("tableQrTokenHash" IS NULL OR "tableQrTokenHash" ~ '^[0-9a-f]{64}$');
-- Mesa e token andam juntos: um pedido de mesa sem o token que o abriu nao
-- tem como ser auditado.
ALTER TABLE "PublicOrderTicket" ADD CONSTRAINT "PublicOrderTicket_table_pair_check"
  CHECK (("tableId" IS NULL) = ("tableQrTokenHash" IS NULL));

COMMIT;
