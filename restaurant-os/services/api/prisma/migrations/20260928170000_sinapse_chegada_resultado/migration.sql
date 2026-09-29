-- SINAPSE CHEGADA: O RESULTADO DA SUGESTAO DE SAIDA (Entregas V3, subpasso
-- 8.8, V3-AI10).
--
-- Uma linha por decisao `sinapse.arrival.run_plan` que entrou no escopo
-- (respondida, aplicada, ou em vigor numa saida): o que a Sinapse previu
-- contra o que FISICAMENTE aconteceu, parada a parada, com a base de cada
-- fato e as ausencias ditas. A entrega vale pela conclusao fisica do
-- incremento 2 (o "Entreguei" do entregador); a baixa legada sem relato e
-- `PHYSICAL_TIME_UNKNOWN`. Nunca `settledAt`, nunca o Recolher como entrega.
--
-- Escrita so pelo avaliador do job `SinapseOutcomeEvaluate`: `revision` sobe
-- quando o digest dos fatos muda (CAS por `revision` + `factsDigest`); a unica
-- por `decisionId` segura dois avaliadores ao mesmo tempo.
--
-- NULL NAO PASSA NAS CHECKS: `status`, `revision`, `factsDigest` e os JSON sao
-- NOT NULL; o unico ramo com coluna anulavel compara `finalReason` depois de
-- `IS NOT NULL AND` — nenhum ramo da NULL.
--
-- So ids, horas e numeros: nenhuma coluna de dado pessoal. Some com a
-- decisao (cascata, a mesma guarda da decisao) e com a filial.
--
-- Aditiva e compativel com N-1: tipos e tabela novos, nenhuma coluna em tabela
-- existente, sem backfill, sem funcao, gatilho ou bloco DO.
--
-- Rollback derivado: DROP TABLE "SinapseArrivalOutcome" e DROP TYPE dos dois
-- enums. Perde-se so a avaliacao, que o job refaz a partir dos fatos.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TYPE "SinapseOutcomeStatus" AS ENUM ('OPEN', 'FINAL');
CREATE TYPE "SinapseOutcomeFollowed" AS ENUM (
  'APPLIED',
  'MANUAL_SAME',
  'MANUAL_DIFFERENT',
  'NOT_DISPATCHED',
  'UNKNOWN'
);

CREATE TABLE "SinapseArrivalOutcome" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "decisionId" TEXT NOT NULL,
    "runId" TEXT,
    "followed" "SinapseOutcomeFollowed" NOT NULL,
    "status" "SinapseOutcomeStatus" NOT NULL DEFAULT 'OPEN',
    "finalReason" TEXT,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "factsDigest" TEXT NOT NULL,
    "stops" JSONB NOT NULL,
    "run" JSONB NOT NULL,
    "metrics" JSONB NOT NULL,
    "decidedAt" TIMESTAMP(3) NOT NULL,
    "evaluatedAt" TIMESTAMP(3) NOT NULL,
    "finalizedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SinapseArrivalOutcome_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SinapseArrivalOutcome_revision_check" CHECK ("revision" >= 1),
    CONSTRAINT "SinapseArrivalOutcome_digest_check" CHECK ("factsDigest" ~ '^[0-9a-f]{64}$'),
    -- Aberta: sem motivo nem hora de fechamento. FINAL: os dois, e o motivo
    -- e um dos quatro.
    CONSTRAINT "SinapseArrivalOutcome_final_check" CHECK (
      (
        "status" = 'OPEN'
        AND "finalizedAt" IS NULL
        AND "finalReason" IS NULL
      )
      OR (
        "status" = 'FINAL'
        AND "finalizedAt" IS NOT NULL
        AND "finalReason" IS NOT NULL
        AND "finalReason" IN ('RUN_COMPLETED', 'RUN_CANCELLED', 'NOT_DISPATCHED', 'WINDOW_ELAPSED')
      )
    ),
    CONSTRAINT "SinapseArrivalOutcome_shape_check" CHECK (
      jsonb_typeof("stops") = 'array'
      AND jsonb_typeof("run") = 'object'
      AND jsonb_typeof("metrics") = 'object'
    )
);

CREATE UNIQUE INDEX "SinapseArrivalOutcome_decisionId_key"
  ON "SinapseArrivalOutcome"("decisionId");
CREATE INDEX "SinapseArrivalOutcome_tenantId_branchId_decidedAt_idx"
  ON "SinapseArrivalOutcome"("tenantId", "branchId", "decidedAt");
CREATE INDEX "SinapseArrivalOutcome_tenantId_branchId_finalizedAt_idx"
  ON "SinapseArrivalOutcome"("tenantId", "branchId", "finalizedAt");

ALTER TABLE "SinapseArrivalOutcome"
  ADD CONSTRAINT "SinapseArrivalOutcome_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "SinapseArrivalOutcome"
  VALIDATE CONSTRAINT "SinapseArrivalOutcome_tenantId_branchId_fkey";
ALTER TABLE "SinapseArrivalOutcome"
  ADD CONSTRAINT "SinapseArrivalOutcome_decisionId_fkey"
  FOREIGN KEY ("decisionId") REFERENCES "AiDecisionLog"("id")
  ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "SinapseArrivalOutcome"
  VALIDATE CONSTRAINT "SinapseArrivalOutcome_decisionId_fkey";

COMMIT;
