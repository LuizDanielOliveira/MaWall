-- SINAPSE CHEGADA: PERFIS DE EMBALAGEM, REGRAS DE QUALIDADE E POLITICAS
-- (Entregas V3, subpasso 8.5, V3-AI05 e V3-AI06).
--
-- Ate aqui o indicador de qualidade rodava sempre com perfis vazios e
-- respondia UNKNOWN para tudo. Agora a filial cadastra:
--  - perfis de embalagem: limite de minutos depois de pronto, marcas (ex.:
--    QUENTE, CONGELADO) e marcas com que nao pode viajar;
--  - regras por categoria ou produto (a de produto vence a de categoria),
--    com limite proprio e/ou um perfil de embalagem;
--  - politicas: o limite so AVISA (WARN, padrao) ou vira restricao (ENFORCE);
--    carga incompativel so AVISA (WARN, padrao) ou separa (SEPARATE).
-- A observacao de qualidade (ocorrencias por faixa de espera) NAO entra: nao
-- ha fonte de ocorrencias nesta base, e uma chave que nunca entra no calculo
-- seria formulario de enfeite.
-- Nada aqui mede temperatura ou afirma seguranca sanitaria: e regra
-- operacional declarada pela loja.
--
-- Aditiva e compativel com N-1: tipos e tabelas novos, colunas com default
-- constante na configuracao da filial. Sem backfill.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TYPE "SinapseQualityTarget" AS ENUM ('CATEGORY', 'PRODUCT');
CREATE TYPE "SinapseQualityPolicy" AS ENUM ('WARN', 'ENFORCE');
CREATE TYPE "SinapseLoadPolicy" AS ENUM ('WARN', 'SEPARATE');

CREATE TABLE "SinapsePackagingProfile" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "maxMinutesAfterReady" INTEGER,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "incompatibleTags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SinapsePackagingProfile_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SinapsePackagingProfile_name_check" CHECK (char_length(btrim("name")) BETWEEN 1 AND 60),
    CONSTRAINT "SinapsePackagingProfile_limit_check" CHECK ("maxMinutesAfterReady" BETWEEN 1 AND 240),
    CONSTRAINT "SinapsePackagingProfile_tags_check" CHECK (cardinality("tags") <= 8 AND cardinality("incompatibleTags") <= 8),
    CONSTRAINT "SinapsePackagingProfile_revision_check" CHECK ("revision" >= 1)
);

CREATE UNIQUE INDEX "SinapsePackagingProfile_tenantId_branchId_name_key"
  ON "SinapsePackagingProfile"("tenantId", "branchId", "name");
CREATE UNIQUE INDEX "SinapsePackagingProfile_tenantId_branchId_id_key"
  ON "SinapsePackagingProfile"("tenantId", "branchId", "id");

ALTER TABLE "SinapsePackagingProfile"
  ADD CONSTRAINT "SinapsePackagingProfile_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "SinapsePackagingProfile"
  VALIDATE CONSTRAINT "SinapsePackagingProfile_tenantId_branchId_fkey";

CREATE TABLE "SinapseQualityRule" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "targetType" "SinapseQualityTarget" NOT NULL,
    "targetId" TEXT NOT NULL,
    "packagingProfileId" TEXT,
    "maxMinutesAfterReady" INTEGER,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SinapseQualityRule_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SinapseQualityRule_limit_check" CHECK ("maxMinutesAfterReady" BETWEEN 1 AND 240),
    CONSTRAINT "SinapseQualityRule_tags_check" CHECK (cardinality("tags") <= 8),
    CONSTRAINT "SinapseQualityRule_revision_check" CHECK ("revision" >= 1),
    -- Uma regra que nao diz nada nao e regra.
    CONSTRAINT "SinapseQualityRule_says_something_check" CHECK ("packagingProfileId" IS NOT NULL OR "maxMinutesAfterReady" IS NOT NULL OR coalesce(cardinality("tags"), 0) > 0)
);

CREATE UNIQUE INDEX "SinapseQualityRule_tenantId_branchId_targetType_targetId_key"
  ON "SinapseQualityRule"("tenantId", "branchId", "targetType", "targetId");
CREATE INDEX "SinapseQualityRule_tenantId_branchId_packagingProfileId_idx"
  ON "SinapseQualityRule"("tenantId", "branchId", "packagingProfileId");

ALTER TABLE "SinapseQualityRule"
  ADD CONSTRAINT "SinapseQualityRule_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "SinapseQualityRule"
  VALIDATE CONSTRAINT "SinapseQualityRule_tenantId_branchId_fkey";
-- O perfil da regra e da MESMA filial (chave composta) e nao some debaixo
-- dela: desativar e o caminho (RESTRICT).
ALTER TABLE "SinapseQualityRule"
  ADD CONSTRAINT "SinapseQualityRule_packaging_fkey"
  FOREIGN KEY ("tenantId", "branchId", "packagingProfileId")
  REFERENCES "SinapsePackagingProfile"("tenantId", "branchId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "SinapseQualityRule"
  VALIDATE CONSTRAINT "SinapseQualityRule_packaging_fkey";

ALTER TABLE "SinapseArrivalBranchConfig"
  ADD COLUMN "qualityLimitPolicy" "SinapseQualityPolicy" NOT NULL DEFAULT 'WARN';
ALTER TABLE "SinapseArrivalBranchConfig"
  ADD COLUMN "loadCompatibilityPolicy" "SinapseLoadPolicy" NOT NULL DEFAULT 'WARN';

COMMIT;
