-- ONB-SELF-001: journal do funil publico de signup self-service (default-off).
-- Migracao ADITIVA: nenhuma tabela ou coluna existente muda.
--
-- "SignupAttempt" e GLOBAL de proposito: a linha nasce ANTES de existir tenant,
-- entao nao ha "tenantId" — a ponte para o tenant e "onboardingRunId", que
-- aponta para "ProvisionAttempt" (este sim tenant-scoped). "clientRequestId" e
-- a chave de idempotencia gerada pelo cliente: o indice unico e o que garante,
-- no banco, que duas requisicoes concorrentes com a mesma chave convergem para
-- UM tenant — a perdedora recebe violacao de unicidade, le a linha do vencedor
-- e retoma o mesmo run de provisionamento em vez de abrir outro.

CREATE TYPE "SignupAttemptStatus" AS ENUM ('RECEIVED', 'PROVISIONED', 'REJECTED');

CREATE TABLE "SignupAttempt" (
  "id" TEXT NOT NULL,
  "clientRequestId" TEXT NOT NULL,
  "operationFingerprint" TEXT NOT NULL,
  "status" "SignupAttemptStatus" NOT NULL DEFAULT 'RECEIVED',
  "email" TEXT NOT NULL,
  "restaurantName" TEXT NOT NULL,
  "ownerName" TEXT NOT NULL,
  "onboardingRunId" TEXT NOT NULL,
  "requestIp" TEXT,
  "rejectionReason" TEXT,
  "journal" JSONB NOT NULL,
  "provisionedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SignupAttempt_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SignupAttempt_clientRequestId_key"
  ON "SignupAttempt"("clientRequestId");
CREATE UNIQUE INDEX "SignupAttempt_onboardingRunId_key"
  ON "SignupAttempt"("onboardingRunId");
CREATE INDEX "SignupAttempt_status_createdAt_idx"
  ON "SignupAttempt"("status", "createdAt");
CREATE INDEX "SignupAttempt_email_createdAt_idx"
  ON "SignupAttempt"("email", "createdAt");

-- Constraints nomeadas no padrao ADD + VALIDATE que o contrato de isolamento
-- verifica (o gate le "ADD CONSTRAINT"/"VALIDATE CONSTRAINT" no historico de
-- migracoes; CHECK inline no CREATE TABLE e invisivel para ele).

-- sha256 hex tem exatamente 64 chars; qualquer outra coisa e bug do caller.
ALTER TABLE "SignupAttempt"
  ADD CONSTRAINT "SignupAttempt_fingerprint_check"
  CHECK (length("operationFingerprint") = 64) NOT VALID;
ALTER TABLE "SignupAttempt"
  VALIDATE CONSTRAINT "SignupAttempt_fingerprint_check";

-- O desfecho tem forma unica: PROVISIONED exige carimbo (e nunca motivo de
-- rejeicao); REJECTED exige motivo (e nunca carimbo); RECEIVED nao tem nenhum.
-- Sem isto o journal fica ambiguo exatamente onde ele existe para ser prova.
ALTER TABLE "SignupAttempt"
  ADD CONSTRAINT "SignupAttempt_status_shape_check"
  CHECK (
    ("status" = 'PROVISIONED' AND "provisionedAt" IS NOT NULL AND "rejectionReason" IS NULL)
    OR ("status" = 'REJECTED' AND "rejectionReason" IS NOT NULL AND "provisionedAt" IS NULL)
    OR ("status" = 'RECEIVED' AND "provisionedAt" IS NULL AND "rejectionReason" IS NULL)
  ) NOT VALID;
ALTER TABLE "SignupAttempt"
  VALIDATE CONSTRAINT "SignupAttempt_status_shape_check";
