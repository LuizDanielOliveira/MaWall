-- SINAPSE CHEGADA: O ROTEIRIZADOR DA FILIAL (Entregas V3, subpasso 8.6,
-- V3-AI01 e V3-AI02).
--
-- A matriz de tempos da Sinapse era estimativa em linha reta. Agora a filial
-- pode pedir a matriz DIRIGIDA do roteirizador (Mapbox Matrix, perfil de
-- carro), com orcamento diario de ELEMENTOS (origem x destino) — o que o
-- provedor cobra. Desligado por padrao: `OFF` e orcamento 0. `MAPBOX` sem
-- orcamento nao existe (CHECK), para ninguem ligar uma chamada paga sem teto.
-- Alem da filial, o ambiente tem o proprio teto por minuto e o token; os tres
-- precisam deixar.
--
-- Aditiva e compativel com N-1: tipo novo e duas colunas com default
-- constante. Sem backfill; a linha que ja existe fica OFF com orcamento 0.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TYPE "SinapseMatrixProvider" AS ENUM ('OFF', 'MAPBOX');

ALTER TABLE "SinapseArrivalBranchConfig"
  ADD COLUMN "matrixProvider" "SinapseMatrixProvider" NOT NULL DEFAULT 'OFF';
ALTER TABLE "SinapseArrivalBranchConfig"
  ADD COLUMN "matrixDailyElementBudget" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "SinapseArrivalBranchConfig"
  ADD CONSTRAINT "SinapseArrivalBranchConfig_matrix_budget_check"
  CHECK ("matrixDailyElementBudget" BETWEEN 0 AND 100000) NOT VALID;
ALTER TABLE "SinapseArrivalBranchConfig"
  VALIDATE CONSTRAINT "SinapseArrivalBranchConfig_matrix_budget_check";
ALTER TABLE "SinapseArrivalBranchConfig"
  ADD CONSTRAINT "SinapseArrivalBranchConfig_matrix_provider_budget_check"
  CHECK ("matrixProvider" = 'OFF' OR "matrixDailyElementBudget" > 0) NOT VALID;
ALTER TABLE "SinapseArrivalBranchConfig"
  VALIDATE CONSTRAINT "SinapseArrivalBranchConfig_matrix_provider_budget_check";

COMMIT;
