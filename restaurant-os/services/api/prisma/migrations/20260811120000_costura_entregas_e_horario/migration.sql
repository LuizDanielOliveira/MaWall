-- A MIGRACAO UNICA DE `DeliveryOrder` (§8.3 do plano do link publico).
--
-- Duas frentes precisam de coluna nesta tabela: F4/A2 (separar distancia
-- cobrada de distancia de planejamento) e F1/C3 (cancelamento). O plano exige
-- que elas viajem JUNTAS, numa migracao so — duas migracoes da mesma tabela em
-- branches paralelos e conflito garantido, e a segunda a rodar em producao
-- encontra uma tabela que ja nao e a que ela esperava.
--
-- Junto vem C1 (horario de funcionamento proprio), que e tabela nova e nao
-- colide com nada, mas destrava o auto-aceite (C2) e a pausa manual.

-- =========================================================================
-- 1. DISTANCIA: separar o que foi COBRADO do que foi PLANEJADO (K1)
-- =========================================================================
-- `distanceMeters` ja existe e passa a ser imutavel quando nao nulo — a regra
-- vive no servico, nao aqui, porque o pedido de balcao legitimamente nasce com
-- ela nula e o despacho preenche.
ALTER TABLE "DeliveryOrder" ADD COLUMN "plannedLegMeters" INTEGER;
ALTER TABLE "DeliveryOrder" ADD COLUMN "plannedEtaMinutes" INTEGER;

-- =========================================================================
-- 2. CANCELAMENTO: o enum tinha CANCELLED e nenhum escritor (K4)
-- =========================================================================
ALTER TABLE "DeliveryOrder" ADD COLUMN "cancelledAt" TIMESTAMP(3);
ALTER TABLE "DeliveryOrder" ADD COLUMN "cancelledById" TEXT;
ALTER TABLE "DeliveryOrder" ADD COLUMN "cancelReason" TEXT;

-- Consulta quente do painel: "o que foi cancelado hoje nesta filial". Sem o
-- indice ela vira varredura da tabela inteira de entregas do tenant.
CREATE INDEX "DeliveryOrder_tenantId_branchId_cancelledAt_idx"
  ON "DeliveryOrder" ("tenantId", "branchId", "cancelledAt");

-- =========================================================================
-- 3. PAUSA MANUAL DA LOJA (C1)
-- =========================================================================
ALTER TABLE "BranchSettings" ADD COLUMN "publicStorePausedUntil" TIMESTAMP(3);
ALTER TABLE "BranchSettings" ADD COLUMN "publicStorePauseReason" TEXT;

-- =========================================================================
-- 4. HORARIO DE FUNCIONAMENTO PROPRIO (C1)
-- =========================================================================
-- FK COMPOSTA por (tenantId, branchId), e nao por branchId sozinho. E a mesma
-- correcao ja aplicada em `ProductModifierGroup`: com FK simples, uma linha
-- deste tenant consegue apontar para a filial de outro, e o vinculo cruza a
-- fronteira sem que nenhuma consulta pareca errada.
CREATE TABLE "BranchOpeningHours" (
  "id"        TEXT NOT NULL,
  "tenantId"  TEXT NOT NULL,
  "branchId"  TEXT NOT NULL,
  "weekday"   INTEGER NOT NULL,
  "opensAt"   TEXT NOT NULL,
  "closesAt"  TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BranchOpeningHours_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BranchOpeningHours_tenantId_branchId_weekday_opensAt_key"
  ON "BranchOpeningHours" ("tenantId", "branchId", "weekday", "opensAt");
CREATE INDEX "BranchOpeningHours_tenantId_branchId_weekday_idx"
  ON "BranchOpeningHours" ("tenantId", "branchId", "weekday");

ALTER TABLE "BranchOpeningHours"
  ADD CONSTRAINT "BranchOpeningHours_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch" ("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "BranchOpeningHours" VALIDATE CONSTRAINT "BranchOpeningHours_tenantId_branchId_fkey";

-- O banco recusa dia fora de 0..6 e horario que nao seja HH:MM. Validar so na
-- aplicacao deixaria a porta aberta para script de migracao de dados, console
-- do Prisma e qualquer caminho futuro que nao passe pelo DTO — e um "25:00"
-- gravado nao quebra nada na hora, quebra na noite em que a loja nao abre.
ALTER TABLE "BranchOpeningHours"
  ADD CONSTRAINT "BranchOpeningHours_weekday_range" CHECK ("weekday" BETWEEN 0 AND 6);
ALTER TABLE "BranchOpeningHours"
  ADD CONSTRAINT "BranchOpeningHours_opensAt_format" CHECK ("opensAt" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
ALTER TABLE "BranchOpeningHours"
  ADD CONSTRAINT "BranchOpeningHours_closesAt_format" CHECK ("closesAt" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');

CREATE TABLE "BranchOpeningException" (
  "id"        TEXT NOT NULL,
  "tenantId"  TEXT NOT NULL,
  "branchId"  TEXT NOT NULL,
  "date"      DATE NOT NULL,
  "closed"    BOOLEAN NOT NULL DEFAULT true,
  "opensAt"   TEXT,
  "closesAt"  TEXT,
  "note"      TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BranchOpeningException_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BranchOpeningException_tenantId_branchId_date_key"
  ON "BranchOpeningException" ("tenantId", "branchId", "date");
CREATE INDEX "BranchOpeningException_tenantId_branchId_date_idx"
  ON "BranchOpeningException" ("tenantId", "branchId", "date");

ALTER TABLE "BranchOpeningException"
  ADD CONSTRAINT "BranchOpeningException_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch" ("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "BranchOpeningException" VALIDATE CONSTRAINT "BranchOpeningException_tenantId_branchId_fkey";

-- "Aberto em horario diferente" sem dizer QUAL horario e uma excecao que nao
-- decide nada — e a leitura ficaria com dois caminhos possiveis para o mesmo
-- dia. Ou fecha, ou diz a faixa.
ALTER TABLE "BranchOpeningException"
  ADD CONSTRAINT "BranchOpeningException_open_needs_window"
  CHECK ("closed" = true OR ("opensAt" IS NOT NULL AND "closesAt" IS NOT NULL));
ALTER TABLE "BranchOpeningException"
  ADD CONSTRAINT "BranchOpeningException_opensAt_format"
  CHECK ("opensAt" IS NULL OR "opensAt" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
ALTER TABLE "BranchOpeningException"
  ADD CONSTRAINT "BranchOpeningException_closesAt_format"
  CHECK ("closesAt" IS NULL OR "closesAt" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');

-- =========================================================================
-- 5. PEDIDO AGENDADO (D2)
-- =========================================================================
ALTER TABLE "PublicOrderTicket" ADD COLUMN "scheduledFor" TIMESTAMP(3);
CREATE INDEX "PublicOrderTicket_tenantId_branchId_scheduledFor_idx"
  ON "PublicOrderTicket" ("tenantId", "branchId", "scheduledFor");

-- =========================================================================
-- 6. CUPOM DO CANAL PROPRIO (D1)
-- =========================================================================
CREATE TYPE "CouponType" AS ENUM ('PERCENT', 'FIXED', 'FREE_SHIPPING');

CREATE TABLE "Coupon" (
  "id"                     TEXT NOT NULL,
  "tenantId"               TEXT NOT NULL,
  "branchId"               TEXT NOT NULL,
  "code"                   TEXT NOT NULL,
  "type"                   "CouponType" NOT NULL,
  "active"                 BOOLEAN NOT NULL DEFAULT true,
  "percentOff"             INTEGER,
  "amountOffCents"         INTEGER,
  "minSubtotalCents"       INTEGER NOT NULL DEFAULT 0,
  "startsAt"               TIMESTAMP(3),
  "endsAt"                 TIMESTAMP(3),
  "maxRedemptions"         INTEGER NOT NULL DEFAULT 0,
  "maxRedemptionsPerPhone" INTEGER NOT NULL DEFAULT 1,
  "redeemedCount"          INTEGER NOT NULL DEFAULT 0,
  "appliesToPickup"        BOOLEAN NOT NULL DEFAULT true,
  "appliesToDelivery"      BOOLEAN NOT NULL DEFAULT true,
  "createdAt"              TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"              TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Coupon_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Coupon_tenantId_branchId_code_key" ON "Coupon" ("tenantId", "branchId", "code");
CREATE INDEX "Coupon_tenantId_branchId_active_idx" ON "Coupon" ("tenantId", "branchId", "active");

ALTER TABLE "Coupon"
  ADD CONSTRAINT "Coupon_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch" ("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "Coupon" VALIDATE CONSTRAINT "Coupon_tenantId_branchId_fkey";

-- O tipo tem que carregar o proprio valor. Um cupom PERCENT sem `percentOff` e
-- um desconto de zero que o dono acha que criou — a falha mais cara possivel,
-- porque so aparece quando o cliente reclama que o codigo "nao funciona".
ALTER TABLE "Coupon" ADD CONSTRAINT "Coupon_value_matches_type" CHECK (
  ("type" = 'PERCENT'       AND "percentOff" IS NOT NULL AND "percentOff" BETWEEN 1 AND 100 AND "amountOffCents" IS NULL) OR
  ("type" = 'FIXED'         AND "amountOffCents" IS NOT NULL AND "amountOffCents" > 0 AND "percentOff" IS NULL) OR
  ("type" = 'FREE_SHIPPING' AND "percentOff" IS NULL AND "amountOffCents" IS NULL)
);
-- Janela invertida seria um cupom que nunca vale, criado sem ninguem perceber.
ALTER TABLE "Coupon" ADD CONSTRAINT "Coupon_window_ordered"
  CHECK ("startsAt" IS NULL OR "endsAt" IS NULL OR "startsAt" < "endsAt");
-- Cupom que nao vale em nenhuma modalidade nao vale para ninguem.
ALTER TABLE "Coupon" ADD CONSTRAINT "Coupon_applies_somewhere"
  CHECK ("appliesToPickup" OR "appliesToDelivery");
ALTER TABLE "Coupon" ADD CONSTRAINT "Coupon_counters_non_negative"
  CHECK ("maxRedemptions" >= 0 AND "maxRedemptionsPerPhone" >= 0 AND "redeemedCount" >= 0 AND "minSubtotalCents" >= 0);

CREATE TABLE "CouponRedemption" (
  "id"            TEXT NOT NULL,
  "tenantId"      TEXT NOT NULL,
  "branchId"      TEXT NOT NULL,
  "couponId"      TEXT NOT NULL,
  "ticketId"      TEXT NOT NULL,
  "customerPhone" TEXT NOT NULL,
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CouponRedemption_pkey" PRIMARY KEY ("id")
);

-- A idempotencia do debito mora AQUI: um aceite repetido por retentativa colide
-- nesta unique em vez de debitar o cupom duas vezes.
CREATE UNIQUE INDEX "CouponRedemption_couponId_ticketId_key" ON "CouponRedemption" ("couponId", "ticketId");
CREATE INDEX "CouponRedemption_couponId_customerPhone_idx" ON "CouponRedemption" ("couponId", "customerPhone");
CREATE INDEX "CouponRedemption_tenantId_branchId_createdAt_idx" ON "CouponRedemption" ("tenantId", "branchId", "createdAt");

ALTER TABLE "CouponRedemption"
  ADD CONSTRAINT "CouponRedemption_couponId_fkey"
  FOREIGN KEY ("couponId") REFERENCES "Coupon" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Desconto congelado e vinculo com o cupom no proprio ticket.
ALTER TABLE "PublicOrderTicket" ADD COLUMN "discountCents" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "PublicOrderTicket" ADD COLUMN "couponId" TEXT;
ALTER TABLE "PublicOrderTicket"
  ADD CONSTRAINT "PublicOrderTicket_couponId_fkey"
  FOREIGN KEY ("couponId") REFERENCES "Coupon" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Desconto negativo seria um cupom que AUMENTA a conta; desconto sem cupom e um
-- abatimento que ninguem consegue explicar na hora de fechar o caixa.
ALTER TABLE "PublicOrderTicket" ADD CONSTRAINT "PublicOrderTicket_discount_non_negative"
  CHECK ("discountCents" >= 0);
ALTER TABLE "PublicOrderTicket" ADD CONSTRAINT "PublicOrderTicket_discount_needs_coupon"
  CHECK ("discountCents" = 0 OR "couponId" IS NOT NULL);
