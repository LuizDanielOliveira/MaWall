-- Homologacao iFood — onda 1.
--
-- ChannelOrderLink ganha:
-- - agendamento (orderTiming IMMEDIATE|SCHEDULED, scheduledTo,
--   preparationStartAt): agendado NUNCA abre cozinha antes da hora e o SLA de
--   confirmacao conta de preparationStartAt, nao de createdAt;
-- - exibicao obrigatoria de homologacao: CPF/CNPJ do cliente
--   (customerDocument), bandeira/troco (paymentContext
--   {methods:[{method,brand,prepaid,changeForCents}]}) e cupons com
--   patrocinador (benefits [{valueCents,sponsor,description?}]).
--   Null = payload nao informou; null nunca vira zero nem IMMEDIATE.
ALTER TABLE "ChannelOrderLink"
  ADD COLUMN "orderTiming" TEXT,
  ADD COLUMN "scheduledTo" TIMESTAMP(3),
  ADD COLUMN "preparationStartAt" TIMESTAMP(3),
  ADD COLUMN "customerDocument" TEXT,
  ADD COLUMN "paymentContext" JSONB,
  ADD COLUMN "benefits" JSONB;

-- Disputa da Plataforma de Negociacao (HANDSHAKE_DISPUTE/SETTLEMENT).
-- Nasce OPEN no polling, o operador responde ANTES do expiresAt e o
-- settlement fecha em SETTLED — que pode chegar para disputa ja respondida.
CREATE TABLE "ChannelOrderDispute" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "orderId" TEXT,
  "externalId" TEXT NOT NULL,
  "disputeId" TEXT NOT NULL,
  "action" TEXT,
  "scenario" TEXT,
  "expiresAt" TIMESTAMP(3),
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "payload" JSONB NOT NULL,
  "resolution" JSONB,
  "respondedBy" TEXT,
  "respondedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "ChannelOrderDispute_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ChannelOrderDispute_disputeId_key"
  ON "ChannelOrderDispute"("disputeId");

CREATE INDEX "ChannelOrderDispute_tenantId_branchId_status_idx"
  ON "ChannelOrderDispute"("tenantId", "branchId", "status");

CREATE INDEX "ChannelOrderDispute_connectionId_externalId_idx"
  ON "ChannelOrderDispute"("connectionId", "externalId");

-- FK composta por tenant, como no ChannelOrderLink: a disputa nunca alcanca
-- conexao de outro cliente nem sobrevive a conexao removida.
ALTER TABLE "ChannelOrderDispute"
  ADD CONSTRAINT "ChannelOrderDispute_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "connectionId")
  REFERENCES "IntegrationConnection"("tenantId", "branchId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ChannelOrderDispute"
  ADD CONSTRAINT "ChannelOrderDispute_orderId_fkey"
  FOREIGN KEY ("orderId") REFERENCES "Order"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- READY_TO_PICKUP: obrigatorio para TAKEOUT (notifica o cliente); em DELIVERY
-- do parceiro avisa que a sacola esta pronta para coleta.
ALTER TYPE "ProviderCommandType" ADD VALUE 'READY_TO_PICKUP';
