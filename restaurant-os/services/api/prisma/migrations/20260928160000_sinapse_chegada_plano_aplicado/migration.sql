-- SINAPSE CHEGADA: A CORRIDA SABE DE ONDE VEIO A COMPOSICAO (Entregas V3,
-- subpasso 8.7, V3-AI07/AI08).
--
-- O QUE FALTAVA. "Preparar despacho" gravava ACCEPTED no registro da decisao
-- e nada mais: nenhuma corrida apontava para a decisao aprovada, e o despacho
-- manual podia sair com outro entregador, outra composicao ou outra ordem sem
-- que ninguem soubesse. Agora a aplicacao do plano grava, na corrida que ela
-- cria, de onde a composicao veio:
--   - `planSource`: MANUAL (o operador montou) ou SINAPSE (a decisao aprovada
--     virou esta saida). Nulo nas corridas anteriores a esta coluna;
--   - `planDecisionId` e `planId`: a decisao (`AiDecisionLog.id`) e o plano;
--   - `planStopIds`: as paradas na ORDEM aprovada;
--   - `planDigest`: sha256 do entregador, da ordem, das versoes conferidas e
--     da geometria medida na aplicacao.
--
-- UMA DECISAO, NO MAXIMO UMA CORRIDA: indice unico parcial por filial. E a
-- ultima linha de defesa da aplicacao concorrente (o servico ja confere sob
-- trava consultiva por filial).
--
-- NULL NAO PASSA NA CHECK: cada ramo compara so com `IS NULL`, `IS NOT NULL`,
-- `cardinality` de coluna NOT NULL e igualdade guardada por `IS NOT NULL AND`;
-- nenhum ramo da NULL para linha nenhuma, entao a disjuncao e sempre TRUE ou
-- FALSE (a licao da revisao PG18 do recibo).
--
-- Sem backfill, sem funcao, gatilho ou bloco DO. Aditiva e compativel com
-- N-1: a versao anterior ignora as colunas (nulas ou lista vazia). Nenhuma
-- coluna de dinheiro, estoque ou presenca e tocada.
--
-- Rollback derivado: DROP INDEX do unico parcial, DROP CONSTRAINT da CHECK e
-- DROP COLUMN das cinco colunas. Perde-se so o vinculo com a decisao; a
-- corrida, as paradas e o plano da revisao 1 continuam.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15min';

ALTER TABLE "DeliveryRun"
  ADD COLUMN "planSource" TEXT,
  ADD COLUMN "planDecisionId" TEXT,
  ADD COLUMN "planId" TEXT,
  ADD COLUMN "planStopIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "planDigest" TEXT;

ALTER TABLE "DeliveryRun"
  ADD CONSTRAINT "DeliveryRun_plan_source_check"
  CHECK (
    (
      "planSource" IS NULL
      AND "planDecisionId" IS NULL
      AND "planId" IS NULL
      AND "planDigest" IS NULL
      AND cardinality("planStopIds") = 0
    )
    OR (
      "planSource" IS NOT NULL
      AND "planSource" = 'MANUAL'
      AND "planDecisionId" IS NULL
      AND "planId" IS NULL
      AND "planDigest" IS NULL
      AND cardinality("planStopIds") = 0
    )
    OR (
      "planSource" IS NOT NULL
      AND "planSource" = 'SINAPSE'
      AND "planDecisionId" IS NOT NULL
      AND char_length("planDecisionId") > 0
      AND "planId" IS NOT NULL
      AND char_length("planId") > 0
      AND "planDigest" IS NOT NULL
      AND "planDigest" ~ '^[0-9a-f]{64}$'
      AND cardinality("planStopIds") BETWEEN 1 AND 10
      AND array_position("planStopIds", NULL) IS NULL
    )
  ) NOT VALID;
ALTER TABLE "DeliveryRun" VALIDATE CONSTRAINT "DeliveryRun_plan_source_check";

CREATE UNIQUE INDEX "DeliveryRun_plan_decision_key"
  ON "DeliveryRun"("tenantId", "branchId", "planDecisionId")
  WHERE "planDecisionId" IS NOT NULL;

COMMIT;
