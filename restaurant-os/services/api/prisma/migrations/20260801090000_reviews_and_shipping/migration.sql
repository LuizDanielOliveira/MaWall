-- Onda 3 iFood — CORE A: avaliacoes (modulo Review) e Sob Demanda (shipping).
--
-- Duas superficies novas, uma tabela cada, e nenhuma alteracao destrutiva:
--
-- 1. "ChannelReview" — espelho local das avaliacoes da loja no parceiro COM a
--    resposta da casa junto. A resposta e gravada aqui antes de sair (o envio
--    vai pelo diario de comandos, que da retry e auditoria); por isso o upsert
--    do polling nunca sobrescreve answered/answerText/answeredAt.
--
-- 2. "ChannelDriverRequest" — o pedido de entregador do parceiro para uma
--    entrega NOSSA. "deliveryOrderId" e UNICO: uma entrega, um entregador.
--    Dois cliques simultaneos disputam a mesma linha e o segundo perde — a
--    alternativa (linha por tentativa) permitiria dois motoboys no mesmo
--    endereco, que e o unico erro caro desta feature.

CREATE TABLE "ChannelReview" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "externalId" TEXT NOT NULL,
  -- Pedido NO PARCEIRO (nao e o Order local): avaliacao chega de pedido que
  -- pode nunca ter sido materializado aqui.
  "orderId" TEXT,
  -- Null nunca vira 0: zero seria uma nota real e pessima.
  "rating" INTEGER,
  "comment" TEXT,
  "customerName" TEXT,
  "publishedAt" TIMESTAMP(3),
  "answered" BOOLEAN NOT NULL DEFAULT false,
  "answerText" TEXT,
  "answeredAt" TIMESTAMP(3),
  "answeredByUserId" TEXT,
  "payload" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "ChannelReview_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ChannelReview_connectionId_externalId_key"
  ON "ChannelReview" ("connectionId", "externalId");
CREATE INDEX "ChannelReview_tenantId_branchId_answered_idx"
  ON "ChannelReview" ("tenantId", "branchId", "answered");
CREATE INDEX "ChannelReview_connectionId_publishedAt_idx"
  ON "ChannelReview" ("connectionId", "publishedAt");

-- FK COMPOSTA por tenant, como ChannelOrderLink/ChannelOrderDispute: sem o
-- tenant na chave, uma avaliacao poderia apontar para conexao de outro
-- cliente e o banco aceitaria.
ALTER TABLE "ChannelReview"
  ADD CONSTRAINT "ChannelReview_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "connectionId")
  REFERENCES "IntegrationConnection" ("tenantId", "branchId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ChannelDriverRequest" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "deliveryOrderId" TEXT,
  "externalOrderId" TEXT,
  "quoteId" TEXT,
  -- Null nunca vira 0: frete gratis e ETA zero seriam numeros reais.
  "feeCents" INTEGER,
  "etaMinutes" INTEGER,
  "quoteExpiresAt" TIMESTAMP(3),
  -- QUOTED | REQUESTED | ASSIGNED | FAILED | CANCELLED. O 202 do parceiro NAO
  -- e entregador alocado: so REQUEST_DRIVER_SUCCESS move REQUESTED->ASSIGNED.
  "status" TEXT NOT NULL,
  "trackingUrl" TEXT,
  "failureReason" TEXT,
  "payload" JSONB,
  "requestedByUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "ChannelDriverRequest_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ChannelDriverRequest_deliveryOrderId_key"
  ON "ChannelDriverRequest" ("deliveryOrderId");
CREATE INDEX "ChannelDriverRequest_tenantId_branchId_status_idx"
  ON "ChannelDriverRequest" ("tenantId", "branchId", "status");
CREATE INDEX "ChannelDriverRequest_connectionId_externalOrderId_idx"
  ON "ChannelDriverRequest" ("connectionId", "externalOrderId");

ALTER TABLE "ChannelDriverRequest"
  ADD CONSTRAINT "ChannelDriverRequest_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "connectionId")
  REFERENCES "IntegrationConnection" ("tenantId", "branchId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- A entrega some, o pedido de entregador some junto: manter a linha orfa
-- deixaria uma entrega inexistente "com motoboy a caminho" no painel.
ALTER TABLE "ChannelDriverRequest"
  ADD CONSTRAINT "ChannelDriverRequest_deliveryOrderId_fkey"
  FOREIGN KEY ("deliveryOrderId") REFERENCES "DeliveryOrder" ("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- Comandos de saida da onda 3.
--
-- ANSWER_REVIEW e o unico que as rotas enfileiram: responder avaliacao e
-- idempotente do lado do parceiro (uma resposta por avaliacao) e o diario da
-- retry e auditoria de graca. REQUEST_DRIVER/CANCEL_DRIVER_REQUEST existem
-- para o adapter declarar a capability — as rotas de /channel-shipping chamam
-- o adapter de forma SINCRONA porque retentativa automatica de "chamar
-- entregador" pode alocar um segundo motoboy.
ALTER TYPE "ProviderCommandType" ADD VALUE 'REQUEST_DRIVER';
ALTER TYPE "ProviderCommandType" ADD VALUE 'CANCEL_DRIVER_REQUEST';
ALTER TYPE "ProviderCommandType" ADD VALUE 'ANSWER_REVIEW';

-- `widgetUrl` e a chave OPERACIONAL nova do config da conexao: e o endereco do
-- Widget oficial configurado no Portal do Desenvolvedor, que a tela embute num
-- iframe. Ela nao muda NADA do que a fonte devolve — e sem esta exclusao,
-- colar a URL pelo painel dispararia advance_integration_connection_revisions
-- (bump de revisao, DRAFT forcado, espelhos nao commitados apagados, cursores
-- zerados): a integracao inteira cairia por causa de um campo de exibicao.
--
-- Esta lista e o ESPELHO SQL de OPERATIONAL_INTEGRATION_CONFIG_KEYS em
-- integration-connections.service.ts — os dois mudam juntos.
CREATE OR REPLACE FUNCTION integration_source_config(input JSONB)
RETURNS JSONB
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN input IS NULL THEN 'null'::JSONB
    WHEN jsonb_typeof(input) = 'object' THEN input - ARRAY[
      'syncPageSize',
      'syncMaxPages',
      'syncMaxItems',
      'syncMaxWallClockMs',
      'syncPullTimeoutMs',
      'syncLeaseMs',
      'webhookSecretRef',
      'webhookSignatureVersion',
      'webhookSecretScopeVersion',
      'commissionBps',
      'commissionBpsIfoodDelivery',
      'paymentFeeBps',
      'autoAcceptOrders',
      'widgetUrl'
    ]::TEXT[]
    ELSE input
  END
$$;

-- Chamar/cancelar entregador do parceiro custa dinheiro e mexe com a entrega
-- de um cliente real: e ato de GESTAO da operacao de entrega, nao de quem so
-- despacha a frota propria. `delivery.dispatch` ja existia mas e concedida a
-- quem opera a rota; a permissao nova separa "otimizar minha rota" de
-- "contratar logistica de terceiro em nome da loja".
INSERT INTO "Permission" ("id", "key", "name", "module", "createdAt", "updatedAt")
VALUES (
  'permission-delivery-manage',
  'delivery.manage',
  'Gerenciar logistica de terceiros (Sob Demanda)',
  'delivery',
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
)
ON CONFLICT ("key") DO UPDATE SET
  "name" = EXCLUDED."name",
  "module" = EXCLUDED."module",
  "updatedAt" = CURRENT_TIMESTAMP;

-- Owner/admin/manager ja carregam a operacao completa de delivery. Nenhum
-- outro cargo recebe: garcom e entregador nao contratam logistica.
INSERT INTO "RolePermission" ("id", "roleId", "permissionId", "createdAt")
SELECT
  md5(r."id" || ':' || p."id"),
  r."id",
  p."id",
  CURRENT_TIMESTAMP
FROM "Role" r
JOIN "Permission" p ON p."key" = 'delivery.manage'
WHERE r."key" IN ('owner', 'admin', 'manager')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
