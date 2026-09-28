-- O PLANO DA CORRIDA, REVISAO A REVISAO (Entregas V3, subpasso 5.2).
--
-- O QUE FALTAVA. A corrida (`DeliveryRun`) nascia no despacho com as paradas
-- encadeadas, mas o PLANO nao tinha identidade: nada dizia de onde saia a
-- perna gravada em cada parada, nem se a volta era rua ou linha reta, nem qual
-- versao do plano o entregador tinha recebido. Replanejar (5.5) exige saber o
-- plano em vigor, compara-lo por revisao (CAS) e guardar o que foi publicado.
--
-- O QUE ENTRA:
--   - "DeliveryRun": `planRevision` (1 no despacho, default sem backfill: a
--     corrida antiga TEVE o plano do despacho), `planAppliedAt`, `planReason`,
--     `planStartState`.
--   - "DeliveryOrder": a proveniencia da perna (`legFromKind`,
--     `legFromDeliveryId`, `legPlanRevision`, `legTarget*`) e a origem da volta
--     (`returnRouteSource`). Todas nulas nas linhas antigas: nulo e legado, e a
--     leitura infere a cadeia pela ordem.
--   - Tabela "DeliveryRunPlanRevision": o documento de cada revisao e as
--     previas do replanejamento.
--
-- SEM CHECK EM "DeliveryOrder", de proposito: a tabela e quente e a validacao
-- varreria todas as linhas sob a ACCESS EXCLUSIVE da coluna nova. O mesmo
-- criterio de `20260927180000` (attemptNo). Os valores sao escritos so pelo
-- despacho e pelo replanejamento, com constantes do codigo.
--
-- NULL NAO PASSA nas CHECKs da tabela nova: toda comparacao com valor anulavel
-- e guardada por `IS NULL OR` / `IS NOT NULL AND` explicito, e nenhuma delas da
-- NULL para linha nenhuma (a licao da revisao PG18 do recibo).
--
-- Nenhuma funcao, gatilho ou bloco DO. Aditiva e compativel com N-1: a versao
-- anterior ignora as colunas (default ou nulo) e a tabela.
--
-- Rollback derivado: DROP TABLE "DeliveryRunPlanRevision" e DROP COLUMN das
-- dez colunas. Perde-se so o historico de planos; nenhum fato de entrega,
-- dinheiro ou presenca vive apenas aqui.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15min';

ALTER TABLE "DeliveryRun"
  ADD COLUMN "planRevision" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "planAppliedAt" TIMESTAMP(3),
  ADD COLUMN "planReason" TEXT,
  ADD COLUMN "planStartState" TEXT;
ALTER TABLE "DeliveryRun"
  ADD CONSTRAINT "DeliveryRun_planRevision_check"
  CHECK (
    "planRevision" >= 1
    AND ("planStartState" IS NULL OR "planStartState" IN ('ON_PLAN', 'UNCERTAIN'))
  ) NOT VALID;
ALTER TABLE "DeliveryRun" VALIDATE CONSTRAINT "DeliveryRun_planRevision_check";

ALTER TABLE "DeliveryOrder"
  ADD COLUMN "legFromKind" TEXT,
  ADD COLUMN "legFromDeliveryId" TEXT,
  ADD COLUMN "legPlanRevision" INTEGER,
  ADD COLUMN "legTargetLatitude" DOUBLE PRECISION,
  ADD COLUMN "legTargetLongitude" DOUBLE PRECISION,
  ADD COLUMN "returnRouteSource" TEXT;

CREATE TABLE "DeliveryRunPlanRevision" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "courierId" TEXT NOT NULL,
    "revision" INTEGER,
    "baseRevision" INTEGER NOT NULL,
    "state" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "reasonNote" TEXT,
    "startPoint" JSONB NOT NULL,
    "sequence" JSONB NOT NULL,
    "legs" JSONB NOT NULL,
    "estimates" JSONB,
    "capacity" JSONB,
    "limitations" JSONB,
    "basis" JSONB,
    "basisHash" TEXT,
    "validUntil" TIMESTAMP(3),
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "appliedBy" TEXT,
    "appliedAt" TIMESTAMP(3),
    "commandId" TEXT,
    "portalReceivedAt" TIMESTAMP(3),
    "portalAcknowledgedAt" TIMESTAMP(3),
    "acknowledgedVia" TEXT,

    CONSTRAINT "DeliveryRunPlanRevision_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DeliveryRunPlanRevision_commandId_key"
  ON "DeliveryRunPlanRevision"("commandId");
CREATE UNIQUE INDEX "DeliveryRunPlanRevision_run_revision_key"
  ON "DeliveryRunPlanRevision"("tenantId", "branchId", "runId", "revision");
CREATE INDEX "DeliveryRunPlanRevision_run_state_idx"
  ON "DeliveryRunPlanRevision"("tenantId", "branchId", "runId", "state");

-- Uma revisao nunca aponta para a corrida de outra loja: chave composta, e
-- RESTRICT — o plano publicado e historico da corrida.
ALTER TABLE "DeliveryRunPlanRevision"
  ADD CONSTRAINT "DeliveryRunPlanRevision_tenantId_branchId_runId_fkey"
  FOREIGN KEY ("tenantId", "branchId", "runId")
  REFERENCES "DeliveryRun"("tenantId", "branchId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "DeliveryRunPlanRevision"
  VALIDATE CONSTRAINT "DeliveryRunPlanRevision_tenantId_branchId_runId_fkey";

-- O ESTADO E O NUMERO ANDAM JUNTOS. Aplicada tem numero (>= 1) e hora de
-- aplicacao; previa e expirada nao tem nenhum dos dois. Previa tem validade.
-- A revisao 1 e a do despacho, e so ela nasce de uma base 0.
ALTER TABLE "DeliveryRunPlanRevision"
  ADD CONSTRAINT "DeliveryRunPlanRevision_state_check"
  CHECK (
    "state" IN ('PREVIEW', 'APPLIED', 'EXPIRED')
    AND (
      (
        "state" = 'APPLIED'
        AND "revision" IS NOT NULL
        AND "revision" >= 1
        AND "revision" = "baseRevision" + 1
        AND "appliedAt" IS NOT NULL
      )
      OR (
        "state" IN ('PREVIEW', 'EXPIRED')
        AND "revision" IS NULL
        AND "appliedAt" IS NULL
        AND "validUntil" IS NOT NULL
      )
    )
    AND "baseRevision" >= 0
  ) NOT VALID;
ALTER TABLE "DeliveryRunPlanRevision"
  VALIDATE CONSTRAINT "DeliveryRunPlanRevision_state_check";

-- O MOTIVO, nomeado. `DISPATCH` so na revisao 1, e a revisao 1 so pelo
-- despacho.
ALTER TABLE "DeliveryRunPlanRevision"
  ADD CONSTRAINT "DeliveryRunPlanRevision_reason_check"
  CHECK (
    "reason" IN (
      'DISPATCH', 'STOP_CANCELLED', 'ADDRESS_CORRECTED', 'FAILED_ATTEMPT',
      'GOODS_RETURN', 'ORDER_DIFFERS', 'OPERATOR'
    )
    AND (("reason" = 'DISPATCH') = ("baseRevision" = 0))
    AND ("reasonNote" IS NULL OR char_length(btrim("reasonNote")) BETWEEN 1 AND 300)
  ) NOT VALID;
ALTER TABLE "DeliveryRunPlanRevision"
  VALIDATE CONSTRAINT "DeliveryRunPlanRevision_reason_check";

-- O DOCUMENTO tem forma: sequencia e pernas sao listas, o ponto de partida e
-- um objeto. Ciencia so depois de recebido, e sempre com o canal.
ALTER TABLE "DeliveryRunPlanRevision"
  ADD CONSTRAINT "DeliveryRunPlanRevision_document_check"
  CHECK (
    jsonb_typeof("sequence") = 'array'
    AND jsonb_typeof("legs") = 'array'
    AND jsonb_typeof("startPoint") = 'object'
    AND ("portalAcknowledgedAt" IS NULL OR "portalReceivedAt" IS NOT NULL)
    AND (("portalAcknowledgedAt" IS NULL) = ("acknowledgedVia" IS NULL))
  ) NOT VALID;
ALTER TABLE "DeliveryRunPlanRevision"
  VALIDATE CONSTRAINT "DeliveryRunPlanRevision_document_check";

COMMIT;
