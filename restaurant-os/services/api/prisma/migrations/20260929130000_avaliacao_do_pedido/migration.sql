-- LOJA APP V5 — A AVALIACAO DO PEDIDO (29/09/2026, §3.1, pasta 4 de 7; D10).
--
-- Uma linha por ticket do link publico: nota 1..5, etiquetas de um vocabulario
-- FECHADO (o CHECK usa `<@`: toda etiqueta gravada precisa estar na lista) e um
-- comentario livre opcional de ate 280 caracteres.
--
-- A AVALIACAO MORRE COM O TICKET (FK CASCADE; o ticket vive 180 dias). Por isso
-- a nota da loja NAO e calculada daqui: ela e materializada em
-- `BranchSettings.publicRatingSum/Count` no mesmo statement que grava a linha
-- (S-14) — uma media recalculada iria derivar conforme os tickets vencem. O
-- ticket com dinheiro fica pela obrigacao fiscal, e a avaliacao dele fica
-- junto: `comment` e o unico texto livre e e REDIGIDO aos 365 dias
-- (`commentRedactedAt`) pelo servico de avaliacoes, porque o motor de retencao
-- apaga linha inteira e nao sabe redigir coluna. `accountId` e informativo
-- (sem FK): a avaliacao pertence ao pedido, nao a conta.
--
-- Sem enum e sem trigger de proposito; tudo volta por DROP TABLE. DADO
-- PESSOAL: o comentario, declarado em retention-policy.ts com cobertura por
-- cascata do ticket e no inventario LGPD.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TABLE "StoreOrderReview" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "accountId" TEXT,
    "rating" INTEGER NOT NULL,
    "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "comment" VARCHAR(280),
    "commentRedactedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StoreOrderReview_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StoreOrderReview_rating_check" CHECK ("rating" BETWEEN 1 AND 5),
    CONSTRAINT "StoreOrderReview_tags_check" CHECK (
      "tags" <@ ARRAY['SABOR', 'TEMPERATURA', 'EMBALAGEM', 'RAPIDEZ', 'PORCAO', 'DEMOROU', 'FRIO', 'FALTOU_ITEM']::TEXT[]
    ),
    -- Redigido e comentario vazio andam juntos: a redacao escreve NULL no
    -- texto e o instante na coluna ao lado, nunca so um dos dois.
    CONSTRAINT "StoreOrderReview_redaction_check" CHECK (
      "commentRedactedAt" IS NULL OR "comment" IS NULL
    )
);

-- UMA avaliacao por pedido. A chave e composta com o escopo porque a relacao
-- 1:1 com o ticket exige a unicidade do lado que a define; o ticket e uuid,
-- entao a unicidade por pedido e a mesma.
CREATE UNIQUE INDEX "StoreOrderReview_tenantId_branchId_ticketId_key"
  ON "StoreOrderReview"("tenantId", "branchId", "ticketId");
CREATE UNIQUE INDEX "StoreOrderReview_tenantId_branchId_id_key"
  ON "StoreOrderReview"("tenantId", "branchId", "id");
CREATE INDEX "StoreOrderReview_tenantId_branchId_createdAt_idx"
  ON "StoreOrderReview"("tenantId", "branchId", "createdAt");
CREATE INDEX "StoreOrderReview_tenantId_accountId_idx"
  ON "StoreOrderReview"("tenantId", "accountId");

ALTER TABLE "StoreOrderReview"
  ADD CONSTRAINT "StoreOrderReview_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "StoreOrderReview"
  VALIDATE CONSTRAINT "StoreOrderReview_tenantId_branchId_fkey";

-- CASCADE e seguro aqui justamente porque o agregado esta materializado na
-- filial: apagar a avaliacao com o ticket nao move a nota publica.
ALTER TABLE "StoreOrderReview"
  ADD CONSTRAINT "StoreOrderReview_ticket_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "ticketId") REFERENCES "PublicOrderTicket"("tenantId", "branchId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "StoreOrderReview"
  VALIDATE CONSTRAINT "StoreOrderReview_ticket_scope_fkey";

COMMIT;
