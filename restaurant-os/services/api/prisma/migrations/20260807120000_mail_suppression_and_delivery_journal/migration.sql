-- MAIL-001: e-mail transacional default-off — suppression global + journal de envio.
-- Migracao ADITIVA: nenhuma tabela ou coluna existente muda.
--
-- "EmailSuppression" e GLOBAL de proposito (unicidade por endereco, sem tenant
-- na chave): bounce/complaint suprime o destinatario para TODOS os remetentes
-- e tenants. "tenantId" e forense (quem originou), nunca filtro de consulta.
--
-- "EmailDeliveryAttempt" e o journal de envio. O indice unico da chave de
-- idempotencia e o que garante, no banco, que uma corrida de retries produz no
-- maximo UM envio por (tenant, template, destinatario, referencia): a perdedora
-- recebe violacao de unicidade e converge para a linha do vencedor. Sem FK para
-- Tenant (mesmo padrao de "AuditLog"/"ProvisionAttempt"): o registro forense
-- sobrevive a remocao do tenant. O journal NUNCA guarda corpo/HTML/actionUrl.

CREATE TYPE "EmailSuppressionReason" AS ENUM ('BOUNCE', 'COMPLAINT', 'MANUAL');

CREATE TYPE "EmailDeliveryStatus" AS ENUM (
  'PENDING',
  'SENT',
  'FAILED',
  'SUPPRESSED',
  'SKIPPED_DISABLED'
);

CREATE TABLE "EmailSuppression" (
  "id" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "reason" "EmailSuppressionReason" NOT NULL,
  "source" TEXT NOT NULL,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "EmailSuppression_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "EmailSuppression_email_key" ON "EmailSuppression"("email");
CREATE INDEX "EmailSuppression_reason_createdAt_idx"
  ON "EmailSuppression"("reason", "createdAt");

CREATE TABLE "EmailDeliveryAttempt" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "template" TEXT NOT NULL,
  "templateVersion" INTEGER NOT NULL,
  "recipient" TEXT NOT NULL,
  "referenceId" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "status" "EmailDeliveryStatus" NOT NULL DEFAULT 'PENDING',
  "provider" TEXT NOT NULL,
  "providerMessageId" TEXT,
  "subject" TEXT,
  "error" TEXT,
  "sentAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "EmailDeliveryAttempt_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "EmailDeliveryAttempt_idempotencyKey_key"
  ON "EmailDeliveryAttempt"("idempotencyKey");
CREATE INDEX "EmailDeliveryAttempt_tenantId_template_createdAt_idx"
  ON "EmailDeliveryAttempt"("tenantId", "template", "createdAt");
CREATE INDEX "EmailDeliveryAttempt_recipient_createdAt_idx"
  ON "EmailDeliveryAttempt"("recipient", "createdAt");

-- Constraints nomeadas no padrao ADD + VALIDATE que o contrato de isolamento
-- verifica (o gate le "ADD CONSTRAINT"/"VALIDATE CONSTRAINT" no historico de
-- migracoes; CHECK inline no CREATE TABLE e invisivel para ele).

-- Normalizacao e contrato, nao convencao: endereco com maiuscula ou espaco
-- criaria uma segunda linha "diferente" e furaria o dedupe da supressao.
ALTER TABLE "EmailSuppression"
  ADD CONSTRAINT "EmailSuppression_email_normalized_check"
  CHECK ("email" = lower(btrim("email"))) NOT VALID;
ALTER TABLE "EmailSuppression"
  VALIDATE CONSTRAINT "EmailSuppression_email_normalized_check";

-- sha256 hex tem exatamente 64 chars; qualquer outra coisa e bug do caller.
ALTER TABLE "EmailDeliveryAttempt"
  ADD CONSTRAINT "EmailDeliveryAttempt_key_check"
  CHECK (length("idempotencyKey") = 64) NOT VALID;
ALTER TABLE "EmailDeliveryAttempt"
  VALIDATE CONSTRAINT "EmailDeliveryAttempt_key_check";

-- SENT sem carimbo de envio (ou carimbo sem SENT) tornaria o journal
-- ambiguo exatamente onde ele existe para ser prova.
ALTER TABLE "EmailDeliveryAttempt"
  ADD CONSTRAINT "EmailDeliveryAttempt_sent_shape_check"
  CHECK (
    ("status" = 'SENT' AND "sentAt" IS NOT NULL)
    OR ("status" <> 'SENT' AND "sentAt" IS NULL)
  ) NOT VALID;
ALTER TABLE "EmailDeliveryAttempt"
  VALIDATE CONSTRAINT "EmailDeliveryAttempt_sent_shape_check";
