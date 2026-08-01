-- Diario de comandos de saida para provedores de canal.
--
-- POR QUE. Ate aqui o sistema so LIA do parceiro. Aceitar, preparar, despachar
-- e cancelar sao ESCRITAS, e escrita sem diario e escrita que ninguem sabe se
-- aconteceu. O caso que decide o desenho nao e o erro — e o TIMEOUT: a resposta
-- se perde e o efeito pode ter sido aplicado do outro lado. Repetir as cegas
-- aceita o mesmo pedido duas vezes; nao repetir deixa o pedido parado na
-- cozinha do parceiro. So um registro duravel com chave de idempotencia
-- estavel resolve os dois.
--
-- Por isso `FAILED` e `REJECTED` sao estados DIFERENTES: rejeitado e definitivo
-- e seguro de nao repetir; falhado significa efeito desconhecido e exige
-- reconciliacao antes de qualquer nova tentativa.

CREATE TYPE "ProviderCommandType" AS ENUM (
  'ACKNOWLEDGE_EVENTS',
  'ACCEPT_ORDER',
  'START_PREPARATION',
  'READY_FOR_PICKUP',
  'DISPATCH_ORDER',
  'CONCLUDE_ORDER',
  'REQUEST_CANCELLATION'
);

CREATE TYPE "ProviderCommandStatus" AS ENUM (
  'PENDING',
  'IN_FLIGHT',
  'SUCCEEDED',
  'REJECTED',
  'FAILED',
  'ABANDONED'
);

CREATE TABLE "ProviderCommandJournal" (
  "id"            TEXT NOT NULL,
  "tenantId"      TEXT NOT NULL,
  "branchId"      TEXT NOT NULL,
  "connectionId"  TEXT NOT NULL,
  "merchantRef"   TEXT NOT NULL,
  "externalId"    TEXT NOT NULL,
  "type"          "ProviderCommandType" NOT NULL,
  "status"        "ProviderCommandStatus" NOT NULL DEFAULT 'PENDING',
  "idempotencyKey" TEXT NOT NULL,
  "payload"       JSONB,
  "attempts"      INTEGER NOT NULL DEFAULT 0,
  "maxAttempts"   INTEGER NOT NULL DEFAULT 5,
  "lastError"     TEXT,
  "lastErrorAt"   TIMESTAMP(3),
  "nextAttemptAt" TIMESTAMP(3),
  "providerRef"   TEXT,
  "respondedAt"   TIMESTAMP(3),
  "abandonReason" TEXT,
  "requestedBy"   TEXT,
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"     TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProviderCommandJournal_pkey" PRIMARY KEY ("id")
);

-- A chave de idempotencia e unica DENTRO da conexao. Global por provider
-- colidiria entre merchants distintos do mesmo parceiro.
CREATE UNIQUE INDEX "ProviderCommandJournal_connectionId_idempotencyKey_key"
  ON "ProviderCommandJournal"("connectionId", "idempotencyKey");

-- Fila do worker: proximo comando devido, por filial.
CREATE INDEX "ProviderCommandJournal_tenant_branch_status_due_idx"
  ON "ProviderCommandJournal"("tenantId", "branchId", "status", "nextAttemptAt");

-- Historico por pedido: "o que ja mandamos para este pedido?"
CREATE INDEX "ProviderCommandJournal_target_idx"
  ON "ProviderCommandJournal"("connectionId", "merchantRef", "externalId", "type");

ALTER TABLE "ProviderCommandJournal"
  ADD CONSTRAINT "ProviderCommandJournal_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "connectionId")
  REFERENCES "IntegrationConnection"("tenantId", "branchId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- Abandono exige motivo. Sem esta restricao o historico nao distingue
-- desistencia deliberada de bug que zerou o campo.
ALTER TABLE "ProviderCommandJournal"
  ADD CONSTRAINT "ProviderCommandJournal_abandon_reason_check"
  CHECK ("status" <> 'ABANDONED' OR "abandonReason" IS NOT NULL);

-- Tentativas nao podem ultrapassar o teto: um contador acima do maximo indica
-- laco de retry que escapou do escalonamento.
ALTER TABLE "ProviderCommandJournal"
  ADD CONSTRAINT "ProviderCommandJournal_attempts_within_max_check"
  CHECK ("attempts" >= 0 AND "attempts" <= "maxAttempts");
