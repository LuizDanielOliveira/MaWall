-- A Inbox transforma entrega at-least-once em efeito unico no PostgreSQL:
-- recibo e efeito de negocio confirmam juntos ou voltam juntos.
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15min';

CREATE TABLE "InboxMessage" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT,
  "consumer" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  "envelopeHash" TEXT NOT NULL,
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "InboxMessage_pkey" PRIMARY KEY ("id")
);

-- consumer/eventId e global de proposito: um eventId nao pode ser reciclado
-- em outro tenant para contornar a deduplicacao de um mesmo consumidor.
CREATE UNIQUE INDEX "InboxMessage_consumer_eventId_key"
  ON "InboxMessage"("consumer", "eventId");
CREATE INDEX "InboxMessage_tenantId_branchId_processedAt_idx"
  ON "InboxMessage"("tenantId", "branchId", "processedAt");
CREATE INDEX "InboxMessage_tenantId_consumer_processedAt_idx"
  ON "InboxMessage"("tenantId", "consumer", "processedAt");

ALTER TABLE "InboxMessage"
  ADD CONSTRAINT "InboxMessage_tenantId_fkey"
  FOREIGN KEY ("tenantId")
  REFERENCES "Tenant"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE
  NOT VALID,
  ADD CONSTRAINT "InboxMessage_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId")
  REFERENCES "Branch"("tenantId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE
  NOT VALID,
  ADD CONSTRAINT "InboxMessage_identity_shape"
  CHECK (
    "consumer" ~ '^[a-z][a-z0-9._-]{2,127}$'
    AND "eventId" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,191}$'
  ) NOT VALID,
  ADD CONSTRAINT "InboxMessage_envelopeHash_sha256"
  CHECK ("envelopeHash" ~ '^[a-f0-9]{64}$') NOT VALID,
  ADD CONSTRAINT "InboxMessage_processing_timestamps"
  CHECK ("processedAt" >= "receivedAt") NOT VALID;

ALTER TABLE "InboxMessage"
  VALIDATE CONSTRAINT "InboxMessage_tenantId_fkey";
ALTER TABLE "InboxMessage"
  VALIDATE CONSTRAINT "InboxMessage_tenantId_branchId_fkey";
ALTER TABLE "InboxMessage"
  VALIDATE CONSTRAINT "InboxMessage_identity_shape";
ALTER TABLE "InboxMessage"
  VALIDATE CONSTRAINT "InboxMessage_envelopeHash_sha256";
ALTER TABLE "InboxMessage"
  VALIDATE CONSTRAINT "InboxMessage_processing_timestamps";

COMMIT;
