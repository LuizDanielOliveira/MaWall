-- ONB-ASSISTED-001: jornal idempotente do provisionamento assistido.
-- Migracao ADITIVA: nenhuma tabela ou coluna existente muda.
--
-- "onboardingRunId" e a chave de operacao do run de onboarding. O indice unico
-- e o que garante, no banco, que duas conexoes concorrentes com a mesma chave
-- convergem para UM tenant: a perdedora recebe violacao de unicidade, a
-- transacao inteira dela e revertida (sem orfaos) e o replay devolve o tenant
-- original.
--
-- "tenantId" nao tem FK de proposito (mesmo padrao de "AuditLog"): o registro
-- forense do run precisa sobreviver ao rollback que apaga o tenant.

CREATE TYPE "ProvisionAttemptStatus" AS ENUM ('COMPLETED', 'ROLLED_BACK');

CREATE TABLE "ProvisionAttempt" (
  "id" TEXT NOT NULL,
  "onboardingRunId" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "operationFingerprint" TEXT NOT NULL,
  "status" "ProvisionAttemptStatus" NOT NULL DEFAULT 'COMPLETED',
  "requestedBy" TEXT NOT NULL,
  "ownerEmail" TEXT NOT NULL,
  "tenantName" TEXT NOT NULL,
  "tenantSlug" TEXT NOT NULL,
  "journal" JSONB NOT NULL,
  "completedAt" TIMESTAMP(3) NOT NULL,
  "rolledBackAt" TIMESTAMP(3),
  "rolledBackBy" TEXT,
  "rollbackReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProvisionAttempt_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProvisionAttempt_fingerprint_check" CHECK (length("operationFingerprint") = 64),
  CONSTRAINT "ProvisionAttempt_state_check" CHECK (
    ("status" = 'ROLLED_BACK' AND "rolledBackAt" IS NOT NULL AND "rolledBackBy" IS NOT NULL)
    OR ("status" <> 'ROLLED_BACK' AND "rolledBackAt" IS NULL AND "rolledBackBy" IS NULL)
  )
);

CREATE UNIQUE INDEX "ProvisionAttempt_onboardingRunId_key" ON "ProvisionAttempt"("onboardingRunId");
CREATE UNIQUE INDEX "ProvisionAttempt_tenantId_key" ON "ProvisionAttempt"("tenantId");
CREATE INDEX "ProvisionAttempt_status_createdAt_idx" ON "ProvisionAttempt"("status", "createdAt");
