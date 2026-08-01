-- Matriz de autoridade por conexao/entidade + vinculo de pedido de canal.
--
-- POR QUE. Ate aqui o sistema so sabia espelhar (FiscalDocumentMirror) ou nao
-- fazer nada. No momento em que um pedido de marketplace virar Order/Bill/
-- KitchenTicket/estoque, a pergunta "quem e dono deste efeito" passa a decidir
-- entre operar e contar a mesma venda duas vezes: o restaurante que mantem um
-- PDV externo autoritativo ja deu baixa de estoque e ja emitiu o documento.
--
-- Efeito duplicado de estoque ou fiscal nao se desfaz com rollback de deploy.
-- Por isso a matriz nasce ANTES da materializacao, e o default e o caso mais
-- restritivo: sem linha configurada, espelha.

CREATE TYPE "IntegrationAuthorityMode" AS ENUM (
  'CONTROL_PLANE_READ',
  'ASSISTED_WRITE',
  'RESTAURANT_OS_SOR'
);

CREATE TABLE "IntegrationAuthorityPolicy" (
  "id"                 TEXT NOT NULL,
  "tenantId"           TEXT NOT NULL,
  "branchId"           TEXT NOT NULL,
  "connectionId"       TEXT NOT NULL,
  "entityType"         "IntegrationEntityType" NOT NULL,
  "authorityMode"      "IntegrationAuthorityMode" NOT NULL DEFAULT 'CONTROL_PLANE_READ',
  "ownsOrderLifecycle" BOOLEAN NOT NULL DEFAULT false,
  "ownsStockEffects"   BOOLEAN NOT NULL DEFAULT false,
  "ownsKitchenTickets" BOOLEAN NOT NULL DEFAULT false,
  "ownsBilling"        BOOLEAN NOT NULL DEFAULT false,
  "ownsFiscal"         BOOLEAN NOT NULL DEFAULT false,
  "reason"             TEXT NOT NULL,
  "decidedBy"          TEXT,
  "decidedAt"          TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt"          TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"          TIMESTAMP(3) NOT NULL,
  CONSTRAINT "IntegrationAuthorityPolicy_pkey" PRIMARY KEY ("id")
);

-- Uma decisao por entidade dentro da conexao. Duas linhas conflitantes para a
-- mesma entidade tornariam a autoridade dependente da ordem de leitura.
CREATE UNIQUE INDEX "IntegrationAuthorityPolicy_connectionId_entityType_key"
  ON "IntegrationAuthorityPolicy"("connectionId", "entityType");

CREATE INDEX "IntegrationAuthorityPolicy_tenant_branch_entity_mode_idx"
  ON "IntegrationAuthorityPolicy"("tenantId", "branchId", "entityType", "authorityMode");

ALTER TABLE "IntegrationAuthorityPolicy"
  ADD CONSTRAINT "IntegrationAuthorityPolicy_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "connectionId")
  REFERENCES "IntegrationConnection"("tenantId", "branchId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ChannelOrderLink" (
  "id"             TEXT NOT NULL,
  "tenantId"       TEXT NOT NULL,
  "branchId"       TEXT NOT NULL,
  "connectionId"   TEXT NOT NULL,
  "merchantRef"    TEXT NOT NULL,
  "externalId"     TEXT NOT NULL,
  "orderId"        TEXT,
  "externalStatus" TEXT NOT NULL,
  "authorityMode"  "IntegrationAuthorityMode" NOT NULL,
  "materializedAt" TIMESTAMP(3),
  "sourceChecksum" TEXT NOT NULL,
  "lastSeenAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"      TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ChannelOrderLink_pkey" PRIMARY KEY ("id")
);

-- A unicidade e por CONEXAO + MERCHANT, nunca por provider global. Os ids do
-- parceiro so sao unicos dentro do merchant dele: duas filiais do mesmo tenant
-- ligadas ao mesmo marketplace colidiriam, e a colisao apareceria como pedido
-- sumido em vez de erro.
CREATE UNIQUE INDEX "ChannelOrderLink_connectionId_merchantRef_externalId_key"
  ON "ChannelOrderLink"("connectionId", "merchantRef", "externalId");

-- Um pedido canonico pertence a no maximo um pedido de canal.
CREATE UNIQUE INDEX "ChannelOrderLink_orderId_key"
  ON "ChannelOrderLink"("orderId");

CREATE INDEX "ChannelOrderLink_tenant_branch_status_idx"
  ON "ChannelOrderLink"("tenantId", "branchId", "externalStatus");

CREATE INDEX "ChannelOrderLink_connectionId_lastSeenAt_idx"
  ON "ChannelOrderLink"("connectionId", "lastSeenAt");

ALTER TABLE "ChannelOrderLink"
  ADD CONSTRAINT "ChannelOrderLink_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "connectionId")
  REFERENCES "IntegrationConnection"("tenantId", "branchId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- SET NULL e nao CASCADE: se o pedido canonico for removido, a proveniencia do
-- pedido externo tem de sobreviver. Apagar o vinculo junto faria o proximo
-- polling tratar um pedido ja processado como novo.
ALTER TABLE "ChannelOrderLink"
  ADD CONSTRAINT "ChannelOrderLink_orderId_fkey"
  FOREIGN KEY ("orderId")
  REFERENCES "Order"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
