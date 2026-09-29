-- LOJA APP V5 — O CLUBE DE PONTOS (29/09/2026, §3.1, pasta 5 de 7; D7).
--
-- Tres tabelas DA REDE (tenant): o programa (uma linha por tenant, editada com
-- `tenant.manage`), as recompensas (um produto que custa N pontos) e o RAZAO
-- (append-only, um lancamento por fato). O saldo mora na conta
-- (`StoreCustomerAccount.pointsBalance`) e e a soma dos lancamentos maduros; o
-- razao e a prova.
--
-- PONTO E EQUIVALENTE A DINHEIRO, e o restore drill precisa saber disso.
-- `StoreCustomerAccount.pointsBalance` e `LoyaltyLedgerEntry.deltaPoints` (e,
-- na pasta 1, `BranchSettings.publicRatingSum`/`publicRatingCount`) NAO
-- terminam em `Cents`, entao a catraca de cobertura do restore
-- (`pnpm check:recovery-coverage`, que varre `*Cents` no schema) nao os
-- enxerga. Por isso os quatro entraram A MAO no contrato financeiro do drill
-- (`FINANCIAL_TABLES` + `MONEY_EQUIVALENT_COLUMNS` em
-- scripts/lib/financial-fingerprint.mjs): um restore que devolva os pontos de
-- todo mundo zerados, ou trocados entre duas contas, reprova o drill como se
-- fosse `totalCents`.
--
-- A ECONOMIA, para quem ler o razao: `pointsPerReal` sobre `subtotal -
-- desconto`, creditado no DESFECHO TERMINAL do pedido (nunca no aceite: um
-- pedido so por telefone aceito automaticamente seria uma maquina de farmar
-- pontos); pago na porta matura em 24 h (`availableAt`), pago online vale na
-- hora; `maxPointsPerDay` por conta; bonus pela avaliacao do proprio pedido;
-- estorno concluido gera REVERSE; resgate = CAS no saldo + lock consultivo +
-- idempotencia, e emite um cupom FIXED de uso unico preso a conta.
--
-- IDEMPOTENCIA DO CREDITO NO BANCO: indice parcial UNICO em (conta, tipo,
-- ticket) onde ha ticket — o mesmo pedido nunca credita duas vezes, mesmo com
-- o job reexecutado. O Prisma nao declara indice parcial; ele so existe aqui.
--
-- Sem enum e sem trigger de proposito; vocabulario fechado e TEXT + CHECK.
-- A recompensa aponta para o produto por FK COMPOSTA (`Product(tenantId,id)`,
-- criada na pasta 1): tenant-wide, sem essa FK ela poderia apontar para o
-- produto de outra rede. RESTRICT: desativar a recompensa antes de apagar o
-- produto. O razao aponta para a conta com RESTRICT: `accountId` sobrevive a
-- anonimizacao como id lapide. Tudo volta por DROP TABLE.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TABLE "LoyaltyProgram" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "name" VARCHAR(24) NOT NULL DEFAULT 'Clube',
    "pointsPerReal" INTEGER NOT NULL DEFAULT 1,
    "ratingBonusPoints" INTEGER NOT NULL DEFAULT 20,
    "maxPointsPerDay" INTEGER NOT NULL DEFAULT 500,
    "levels" JSONB NOT NULL DEFAULT '[]',
    "pointsExpireMonths" INTEGER NOT NULL DEFAULT 12,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LoyaltyProgram_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "LoyaltyProgram_name_check" CHECK ("name" <> ''),
    CONSTRAINT "LoyaltyProgram_pointsPerReal_check" CHECK ("pointsPerReal" BETWEEN 1 AND 100),
    CONSTRAINT "LoyaltyProgram_ratingBonusPoints_check" CHECK ("ratingBonusPoints" BETWEEN 0 AND 1000),
    CONSTRAINT "LoyaltyProgram_maxPointsPerDay_check" CHECK ("maxPointsPerDay" BETWEEN 1 AND 100000),
    -- `0` = os pontos nunca expiram.
    CONSTRAINT "LoyaltyProgram_pointsExpireMonths_check" CHECK ("pointsExpireMonths" BETWEEN 0 AND 36),
    CONSTRAINT "LoyaltyProgram_levels_check" CHECK (jsonb_typeof("levels") = 'array')
);

-- Um programa por rede, e o alvo da FK das recompensas.
CREATE UNIQUE INDEX "LoyaltyProgram_tenantId_key"
  ON "LoyaltyProgram"("tenantId");

ALTER TABLE "LoyaltyProgram"
  ADD CONSTRAINT "LoyaltyProgram_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id")
  ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "LoyaltyProgram"
  VALIDATE CONSTRAINT "LoyaltyProgram_tenantId_fkey";

CREATE TABLE "LoyaltyReward" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" VARCHAR(40) NOT NULL,
    "emoji" VARCHAR(16),
    "imageUrl" VARCHAR(500),
    "costPoints" INTEGER NOT NULL,
    "productId" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LoyaltyReward_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "LoyaltyReward_name_check" CHECK ("name" <> ''),
    CONSTRAINT "LoyaltyReward_costPoints_check" CHECK ("costPoints" BETWEEN 1 AND 100000)
);

CREATE UNIQUE INDEX "LoyaltyReward_tenantId_id_key"
  ON "LoyaltyReward"("tenantId", "id");
CREATE INDEX "LoyaltyReward_tenantId_active_sortOrder_idx"
  ON "LoyaltyReward"("tenantId", "active", "sortOrder");

-- Some com o programa (CASCADE): recompensa sem clube nao existe.
ALTER TABLE "LoyaltyReward"
  ADD CONSTRAINT "LoyaltyReward_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "LoyaltyProgram"("tenantId")
  ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "LoyaltyReward"
  VALIDATE CONSTRAINT "LoyaltyReward_tenantId_fkey";
ALTER TABLE "LoyaltyReward"
  ADD CONSTRAINT "LoyaltyReward_product_scope_fkey"
  FOREIGN KEY ("tenantId", "productId") REFERENCES "Product"("tenantId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "LoyaltyReward"
  VALIDATE CONSTRAINT "LoyaltyReward_product_scope_fkey";

CREATE TABLE "LoyaltyLedgerEntry" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT,
    "accountId" TEXT NOT NULL,
    "deltaPoints" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "availableAt" TIMESTAMP(3) NOT NULL,
    "ticketId" TEXT,
    "reviewId" TEXT,
    "rewardId" TEXT,
    "couponId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LoyaltyLedgerEntry_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "LoyaltyLedgerEntry_kind_check" CHECK (
      "kind" IN ('EARN_ORDER', 'EARN_REVIEW', 'REDEEM', 'EXPIRE', 'ADJUST', 'REVERSE')
    ),
    -- Lancamento zero nao e fato: ou credita, ou debita.
    CONSTRAINT "LoyaltyLedgerEntry_deltaPoints_check" CHECK ("deltaPoints" <> 0),
    -- O sinal acompanha o tipo: ganho positivo, consumo negativo; ADJUST e o
    -- unico livre (correcao do operador, para os dois lados).
    CONSTRAINT "LoyaltyLedgerEntry_sign_check" CHECK (
      ("kind" IN ('EARN_ORDER', 'EARN_REVIEW') AND "deltaPoints" > 0)
      OR ("kind" IN ('REDEEM', 'EXPIRE', 'REVERSE') AND "deltaPoints" < 0)
      OR "kind" = 'ADJUST'
    )
);

CREATE INDEX "LoyaltyLedgerEntry_tenantId_accountId_createdAt_idx"
  ON "LoyaltyLedgerEntry"("tenantId", "accountId", "createdAt");
CREATE INDEX "LoyaltyLedgerEntry_tenantId_accountId_availableAt_idx"
  ON "LoyaltyLedgerEntry"("tenantId", "accountId", "availableAt");
-- O indice de escopo composto que a classe `branchOptional` exige.
CREATE INDEX "LoyaltyLedgerEntry_tenantId_branchId_idx"
  ON "LoyaltyLedgerEntry"("tenantId", "branchId");
-- Idempotencia do credito: o mesmo pedido, o mesmo tipo, uma vez.
CREATE UNIQUE INDEX "LoyaltyLedgerEntry_one_per_ticket_kind_key"
  ON "LoyaltyLedgerEntry"("accountId", "kind", "ticketId")
  WHERE "ticketId" IS NOT NULL;

ALTER TABLE "LoyaltyLedgerEntry"
  ADD CONSTRAINT "LoyaltyLedgerEntry_account_scope_fkey"
  FOREIGN KEY ("tenantId", "accountId") REFERENCES "StoreCustomerAccount"("tenantId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "LoyaltyLedgerEntry"
  VALIDATE CONSTRAINT "LoyaltyLedgerEntry_account_scope_fkey";

COMMIT;
