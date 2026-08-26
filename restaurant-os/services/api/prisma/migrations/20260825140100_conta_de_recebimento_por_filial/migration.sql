-- PARA ONDE O DINHEIRO DE CADA FILIAL VAI.
--
-- Tabela propria, e nao mais uma linha em "IntegrationConnection", porque
-- aquela tabela tem um gatilho (advance_integration_connection_revisions) que
-- rebaixa a conexao para DRAFT a cada troca de "secretRef". Isso e correto para
-- sincronizacao de pedidos e desastroso para uma credencial que gira sozinha: o
-- token do OAuth vence em 180 dias, a renovacao dispararia o gatilho, e o Pix da
-- filial pararia meio ano depois do vinculo dizendo "nunca vinculou uma conta".
CREATE TYPE "PaymentProviderAccountStatus" AS ENUM ('PENDING_AUTHORIZATION', 'ACTIVE', 'REVOKED', 'SUSPENDED');

CREATE TABLE "PaymentProviderAccount" (
    "id" TEXT NOT NULL,
    "publicId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "status" "PaymentProviderAccountStatus" NOT NULL DEFAULT 'PENDING_AUTHORIZATION',
    "externalAccountRef" TEXT,
    "credentialRef" TEXT,
    "credentialExpiresAt" TIMESTAMP(3),
    "environment" TEXT NOT NULL DEFAULT 'production',
    "displayName" TEXT,
    "authorizedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "lastErrorCode" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentProviderAccount_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PaymentProviderAccount_publicId_key" ON "PaymentProviderAccount"("publicId");
CREATE INDEX "PaymentProviderAccount_tenantId_branchId_status_idx" ON "PaymentProviderAccount"("tenantId", "branchId", "status");
CREATE INDEX "PaymentProviderAccount_provider_externalAccountRef_idx" ON "PaymentProviderAccount"("provider", "externalAccountRef");
CREATE UNIQUE INDEX "PaymentProviderAccount_tenantId_id_key" ON "PaymentProviderAccount"("tenantId", "id");

-- UMA conta por filial por provedor. Duas linhas ativas fariam "para onde vai o
-- dinheiro desta venda?" depender da ordenacao da consulta.
CREATE UNIQUE INDEX "PaymentProviderAccount_tenantId_branchId_provider_key" ON "PaymentProviderAccount"("tenantId", "branchId", "provider");

ALTER TABLE "PaymentProviderAccount" ADD CONSTRAINT "PaymentProviderAccount_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- FK COMPOSTA por (tenantId, branchId): uma conta de recebimento nao pode
-- apontar para filial de outro tenant nem por erro de programa.
ALTER TABLE "PaymentProviderAccount" ADD CONSTRAINT "PaymentProviderAccount_tenantId_branchId_fkey" FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ATIVA SEM CREDENCIAL E UM ESTADO QUE NAO PODE EXISTIR.
--
-- O registry ja recusa esse caso em tempo de execucao, mas recusa em codigo e
-- uma promessa; CHECK e uma garantia. Sem ele, um UPDATE de manutencao, um
-- backfill ou um seed poderiam deixar a linha ATIVA com credentialRef nulo, e a
-- filial ficaria oferecendo Pix que nunca nasce — com a tela dizendo que esta
-- tudo certo, porque para a tela "ACTIVE" e a verdade.
ALTER TABLE "PaymentProviderAccount"
  ADD CONSTRAINT "PaymentProviderAccount_active_requires_credential_check"
  CHECK (
    "status" <> 'ACTIVE'
    OR ("credentialRef" IS NOT NULL AND "externalAccountRef" IS NOT NULL)
  );

-- VALIDACAO EXPLICITA DA FK COMPOSTA.
--
-- O Postgres ja valida uma FK criada com ADD CONSTRAINT numa tabela vazia, entao
-- esta linha nao muda nada em runtime. Ela existe para o CONTRATO de isolamento
-- (`scripts/check-tenant-isolation.mjs`): a lista de
-- `requiredValidatedConstraints` e verificada contra o historico de migracoes, e
-- uma constraint que aparece so no `ADD` nao conta como provada.
--
-- Nao e burocracia. A pergunta que o contrato responde e "existe alguma aresta
-- por onde a linha de um tenant alcance a filial de outro?", e a resposta so vale
-- se vier do historico do banco em vez da leitura de um schema — que pode
-- descrever uma intencao que a migracao nao executou.
ALTER TABLE "PaymentProviderAccount"
  VALIDATE CONSTRAINT "PaymentProviderAccount_tenantId_branchId_fkey";
