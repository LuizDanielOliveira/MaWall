-- A CONTA DE QUEM PAGA O MAWALL — o inverso exato de `PaymentProviderAccount`.
--
-- As duas guardam vinculo com o Mercado Pago e apontam em DIRECOES OPOSTAS:
-- naquela o dinheiro ENTRA no restaurante (por FILIAL, credencial do lojista);
-- nesta ele SAI do restaurante para o MaWall (por TENANT, credencial nossa).
-- Reusar a outra tabela teria funcionado nos primeiros testes e produzido, na
-- primeira cobranca real, dinheiro na conta errada sem nenhum sintoma.
--
-- Tudo aqui e ADITIVO: tabela nova, enums novos, indice novo. Nenhuma linha
-- existente muda, e a versao N-1 do codigo nao le nada disto.

CREATE TYPE "SaasBillingCustomerStatus" AS ENUM ('PENDING_SETUP', 'ACTIVE', 'REVOKED', 'SUSPENDED');

CREATE TYPE "SaasBillingMethod" AS ENUM ('CARD', 'PIX', 'BOLETO');

CREATE TABLE "SaasBillingCustomer" (
    "id" TEXT NOT NULL,
    "publicId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "status" "SaasBillingCustomerStatus" NOT NULL DEFAULT 'PENDING_SETUP',
    "externalCustomerRef" TEXT,
    "externalSubscriptionRef" TEXT,
    "credentialRef" TEXT,
    "credentialExpiresAt" TIMESTAMP(3),
    "environment" TEXT NOT NULL DEFAULT 'production',
    "displayName" TEXT,
    "defaultMethod" "SaasBillingMethod" NOT NULL DEFAULT 'CARD',
    "authorizedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "lastErrorCode" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SaasBillingCustomer_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SaasBillingCustomer_publicId_key" ON "SaasBillingCustomer"("publicId");

CREATE UNIQUE INDEX "SaasBillingCustomer_tenantId_id_key" ON "SaasBillingCustomer"("tenantId", "id");

-- UMA conta de pagamento por tenant por provedor. Duas linhas ativas fariam
-- "de onde sai a mensalidade?" depender da ordenacao da consulta.
CREATE UNIQUE INDEX "SaasBillingCustomer_tenantId_provider_key" ON "SaasBillingCustomer"("tenantId", "provider");

-- O webhook da assinatura chega dizendo so o id do pagador no provedor.
CREATE INDEX "SaasBillingCustomer_provider_externalCustomerRef_idx" ON "SaasBillingCustomer"("provider", "externalCustomerRef");

CREATE INDEX "SaasBillingCustomer_status_idx" ON "SaasBillingCustomer"("status");

ALTER TABLE "SaasBillingCustomer" ADD CONSTRAINT "SaasBillingCustomer_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- O INDICE QUE O WEBHOOK DE COBRANCA EM VOO PRECISA.
--
-- `BillingInvoice.pendingChargeId` e o unico caminho de um aviso do provedor
-- ate a fatura: o webhook diz o id da COBRANCA, nao o da fatura. Havia indice
-- por `pendingChargeExpiresAt` (para a varredura) e nenhum por `pendingChargeId`
-- — ou seja, o caminho RAPIDO era sequencial e o lento era indexado.
CREATE INDEX IF NOT EXISTS "BillingInvoice_pendingChargeId_idx" ON "BillingInvoice"("pendingChargeId");
