-- SINAPSE CHEGADA: CAPACIDADE POR ENTREGADOR E PADRAO DA FILIAL (Entregas V3,
-- subpasso 8.4, V3-AI03).
--
-- Ate aqui todo entregador levava 6 "unidades" e 4 paradas por corrida,
-- constantes do codigo. Agora:
--  - o entregador pode ter a propria capacidade e o proprio limite de paradas
--    (NULL = herda o padrao da filial);
--  - a filial tem o proprio padrao (coluna com os numeros de antes).
-- A unidade e "itens (aprox.)": a soma das quantidades dos itens do pedido,
-- nao volume nem peso — a tela diz isso.
--
-- Aditiva e compativel com N-1: colunas anulaveis sem default no entregador
-- (so metadado, sem reescrita) e colunas com default constante na
-- configuracao da filial. Nenhuma coluna de remuneracao e tocada.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE "Courier" ADD COLUMN "capacityUnits" INTEGER;
ALTER TABLE "Courier" ADD COLUMN "maxStops" INTEGER;
-- As mesmas faixas da rota; NULL (herdar) passa.
ALTER TABLE "Courier"
  ADD CONSTRAINT "Courier_capacityUnits_check"
  CHECK ("capacityUnits" BETWEEN 1 AND 50) NOT VALID;
ALTER TABLE "Courier" VALIDATE CONSTRAINT "Courier_capacityUnits_check";
ALTER TABLE "Courier"
  ADD CONSTRAINT "Courier_maxStops_check"
  CHECK ("maxStops" BETWEEN 1 AND 10) NOT VALID;
ALTER TABLE "Courier" VALIDATE CONSTRAINT "Courier_maxStops_check";

ALTER TABLE "SinapseArrivalBranchConfig"
  ADD COLUMN "defaultCapacityUnits" INTEGER NOT NULL DEFAULT 6;
ALTER TABLE "SinapseArrivalBranchConfig"
  ADD COLUMN "defaultMaxStops" INTEGER NOT NULL DEFAULT 4;
ALTER TABLE "SinapseArrivalBranchConfig"
  ADD CONSTRAINT "SinapseArrivalBranchConfig_capacity_check"
  CHECK ("defaultCapacityUnits" BETWEEN 1 AND 50) NOT VALID;
ALTER TABLE "SinapseArrivalBranchConfig"
  VALIDATE CONSTRAINT "SinapseArrivalBranchConfig_capacity_check";
ALTER TABLE "SinapseArrivalBranchConfig"
  ADD CONSTRAINT "SinapseArrivalBranchConfig_max_stops_check"
  CHECK ("defaultMaxStops" BETWEEN 1 AND 10) NOT VALID;
ALTER TABLE "SinapseArrivalBranchConfig"
  VALIDATE CONSTRAINT "SinapseArrivalBranchConfig_max_stops_check";

COMMIT;
