-- Conciliacao SOB DEMANDA do Financial v3 do iFood, persistida por conexao.
--
-- Ate aqui o requestId do 202 do parceiro vivia so no estado da tela: fechar
-- a aba perdia o ponteiro para um arquivo que leva minutos para ficar pronto,
-- e o 409 "ja existe pedido igual" sem requestId no corpo virava erro. A
-- linha guarda o periodo, o id do parceiro, o status e o downloadPath assim
-- que o status o trouxer; a tela lista os pedidos da conexao e faz polling
-- com backoff ate o arquivo existir.

CREATE TABLE "ChannelFinanceOnDemandRequest" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "beginDate" TEXT NOT NULL,
  "endDate" TEXT NOT NULL,
  "competence" TEXT,
  "requestId" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "downloadPath" TEXT,
  "requestedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "lastCheckedAt" TIMESTAMP(3),

  CONSTRAINT "ChannelFinanceOnDemandRequest_pkey" PRIMARY KEY ("id")
);

-- Um pedido do parceiro, uma linha: o 409 que reaproveita o requestId cai na
-- mesma linha em vez de duplicar.
CREATE UNIQUE INDEX "ChannelFinanceOnDemandRequest_connectionId_requestId_key"
  ON "ChannelFinanceOnDemandRequest" ("connectionId", "requestId");
CREATE INDEX "ChannelFinanceOnDemandRequest_tenantId_branchId_connectionId_idx"
  ON "ChannelFinanceOnDemandRequest" ("tenantId", "branchId", "connectionId");

-- FK COMPOSTA por tenant, como ChannelReview/ChannelOrderLink: sem o tenant
-- na chave, um pedido poderia apontar para conexao de outro cliente e o banco
-- aceitaria.
ALTER TABLE "ChannelFinanceOnDemandRequest"
  ADD CONSTRAINT "ChannelFinanceOnDemandRequest_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "connectionId")
  REFERENCES "IntegrationConnection" ("tenantId", "branchId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;
