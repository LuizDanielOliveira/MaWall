-- LOJA APP V5 — BANNERS E STORIES DA HOME (29/09/2026, §3.1, pasta 2 de 7).
--
-- Duas tabelas novas, por FILIAL: a faixa de destaque (ate 6) e os circulos do
-- topo (ate 8), editadas no painel "Loja publica". Foto da origem de midia OU
-- gradiente + emoji — `gradientKey` e um dos NOVE presets do desenho aprovado
-- (fry, ember, shrimp, beer, soda, broth, flan, mand, sea), fechado por CHECK.
-- O destino do toque e um vocabulario fechado, e NAO existe destino URL (D27):
-- um redirect saindo de uma pagina confiavel da loja e um salto de phishing.
--
-- Sem enum e sem trigger de proposito: vocabulario fechado e TEXT + CHECK, e
-- tudo aqui volta por DROP. Nenhuma coluna de dado pessoal: sao textos do dono
-- sobre o cardapio dele. Some com a filial (CASCADE), como a configuracao.
--
-- Aditiva e compativel com N-1: tabelas novas que ninguem mais le. Rollback
-- derivado: DROP TABLE das duas; perde-se so a curadoria da vitrine.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TABLE "StorefrontBanner" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "eyebrow" VARCHAR(24),
    "title" VARCHAR(40) NOT NULL,
    "subtitle" VARCHAR(60),
    "imageUrl" VARCHAR(500),
    "focalX" DOUBLE PRECISION,
    "focalY" DOUBLE PRECISION,
    "gradientKey" TEXT,
    "emoji" VARCHAR(16),
    "targetKind" TEXT NOT NULL DEFAULT 'NONE',
    "targetRef" VARCHAR(120),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StorefrontBanner_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StorefrontBanner_title_check" CHECK ("title" <> ''),
    -- `IS NULL OR` em toda CHECK de coluna anulavel: NULL nunca reprova.
    CONSTRAINT "StorefrontBanner_focalX_check" CHECK ("focalX" IS NULL OR "focalX" BETWEEN 0 AND 1),
    CONSTRAINT "StorefrontBanner_focalY_check" CHECK ("focalY" IS NULL OR "focalY" BETWEEN 0 AND 1),
    CONSTRAINT "StorefrontBanner_gradientKey_check" CHECK (
      "gradientKey" IS NULL
      OR "gradientKey" IN ('fry', 'ember', 'shrimp', 'beer', 'soda', 'broth', 'flan', 'mand', 'sea')
    ),
    CONSTRAINT "StorefrontBanner_targetKind_check" CHECK (
      "targetKind" IN ('PRODUCT', 'CATEGORY', 'COUPON', 'BUILDER', 'SCREEN', 'NONE')
    ),
    -- Destino que precisa de referencia nao pode nascer sem ela.
    CONSTRAINT "StorefrontBanner_targetRef_check" CHECK (
      "targetKind" IN ('BUILDER', 'NONE') OR "targetRef" IS NOT NULL
    ),
    CONSTRAINT "StorefrontBanner_window_check" CHECK (
      "startsAt" IS NULL OR "endsAt" IS NULL OR "endsAt" > "startsAt"
    )
);

CREATE UNIQUE INDEX "StorefrontBanner_tenantId_branchId_id_key"
  ON "StorefrontBanner"("tenantId", "branchId", "id");
CREATE INDEX "StorefrontBanner_tenantId_branchId_active_sortOrder_idx"
  ON "StorefrontBanner"("tenantId", "branchId", "active", "sortOrder");

ALTER TABLE "StorefrontBanner"
  ADD CONSTRAINT "StorefrontBanner_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "StorefrontBanner"
  VALIDATE CONSTRAINT "StorefrontBanner_tenantId_branchId_fkey";

CREATE TABLE "StorefrontStory" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "label" VARCHAR(14) NOT NULL,
    "imageUrl" VARCHAR(500),
    "gradientKey" TEXT,
    "emoji" VARCHAR(16),
    "targetKind" TEXT NOT NULL,
    "targetRef" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StorefrontStory_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StorefrontStory_label_check" CHECK ("label" <> ''),
    CONSTRAINT "StorefrontStory_targetRef_check" CHECK ("targetRef" <> ''),
    CONSTRAINT "StorefrontStory_gradientKey_check" CHECK (
      "gradientKey" IS NULL
      OR "gradientKey" IN ('fry', 'ember', 'shrimp', 'beer', 'soda', 'broth', 'flan', 'mand', 'sea')
    ),
    -- Um story sempre leva a um produto ou a uma secao: sem destino e um botao
    -- morto no topo da loja.
    CONSTRAINT "StorefrontStory_targetKind_check" CHECK ("targetKind" IN ('PRODUCT', 'CATEGORY')),
    CONSTRAINT "StorefrontStory_window_check" CHECK (
      "startsAt" IS NULL OR "endsAt" IS NULL OR "endsAt" > "startsAt"
    )
);

CREATE UNIQUE INDEX "StorefrontStory_tenantId_branchId_id_key"
  ON "StorefrontStory"("tenantId", "branchId", "id");
CREATE INDEX "StorefrontStory_tenantId_branchId_active_sortOrder_idx"
  ON "StorefrontStory"("tenantId", "branchId", "active", "sortOrder");

ALTER TABLE "StorefrontStory"
  ADD CONSTRAINT "StorefrontStory_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "StorefrontStory"
  VALIDATE CONSTRAINT "StorefrontStory_tenantId_branchId_fkey";

COMMIT;
