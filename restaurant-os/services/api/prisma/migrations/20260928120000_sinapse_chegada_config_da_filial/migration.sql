-- SINAPSE CHEGADA: O MODO E AS REGRAS DE ESPERA POR FILIAL (Entregas V3,
-- subpasso 8.3).
--
-- Ate aqui o modo vinha so do ambiente (`SINAPSE_ARRIVAL_MODE`) e as regras
-- de espera eram constantes do codigo. Agora cada filial tem no maximo uma
-- linha; sem linha, valem os padroes, que sao os mesmos numeros de antes.
--
-- Aditiva e compativel com N-1: tipo e tabela novos, ninguem mais os le. Sem
-- backfill. Rollback derivado: derrubar a tabela e o tipo; perde-se so a
-- configuracao gravada, nenhum pedido, entrega ou dinheiro vive aqui.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TYPE "SinapseArrivalMode" AS ENUM ('OFF', 'OBSERVE', 'ASSIST');

CREATE TABLE "SinapseArrivalBranchConfig" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "mode" "SinapseArrivalMode" NOT NULL DEFAULT 'OBSERVE',
    "waitAtStoreForReadyMaxSec" INTEGER NOT NULL DEFAULT 900,
    "serviceSec" INTEGER NOT NULL DEFAULT 180,
    "pickupSlackSec" INTEGER NOT NULL DEFAULT 120,
    "returnToStore" BOOLEAN NOT NULL DEFAULT true,
    "stationParallelism" INTEGER NOT NULL DEFAULT 2,
    "prepFallbackMinutes" INTEGER NOT NULL DEFAULT 15,
    "estimateSpeedKmh" INTEGER NOT NULL DEFAULT 25,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SinapseArrivalBranchConfig_pkey" PRIMARY KEY ("id"),
    -- As faixas da validacao da rota, repetidas no banco: uma escrita fora
    -- da rota nao grava regra que o planejador recusaria.
    CONSTRAINT "SinapseArrivalBranchConfig_revision_check" CHECK ("revision" >= 1),
    CONSTRAINT "SinapseArrivalBranchConfig_wait_check" CHECK ("waitAtStoreForReadyMaxSec" BETWEEN 0 AND 3600),
    CONSTRAINT "SinapseArrivalBranchConfig_service_check" CHECK ("serviceSec" BETWEEN 30 AND 1200),
    CONSTRAINT "SinapseArrivalBranchConfig_slack_check" CHECK ("pickupSlackSec" BETWEEN 0 AND 900),
    CONSTRAINT "SinapseArrivalBranchConfig_parallelism_check" CHECK ("stationParallelism" BETWEEN 1 AND 20),
    CONSTRAINT "SinapseArrivalBranchConfig_fallback_check" CHECK ("prepFallbackMinutes" BETWEEN 1 AND 120),
    CONSTRAINT "SinapseArrivalBranchConfig_speed_check" CHECK ("estimateSpeedKmh" BETWEEN 5 AND 80)
);

CREATE UNIQUE INDEX "SinapseArrivalBranchConfig_tenantId_branchId_key"
  ON "SinapseArrivalBranchConfig"("tenantId", "branchId");

-- A configuracao nunca aponta para a filial de outro tenant: chave composta.
-- Some junto com a filial (CASCADE): e preferencia, nao historico.
ALTER TABLE "SinapseArrivalBranchConfig"
  ADD CONSTRAINT "SinapseArrivalBranchConfig_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "SinapseArrivalBranchConfig"
  VALIDATE CONSTRAINT "SinapseArrivalBranchConfig_tenantId_branchId_fkey";

COMMIT;
