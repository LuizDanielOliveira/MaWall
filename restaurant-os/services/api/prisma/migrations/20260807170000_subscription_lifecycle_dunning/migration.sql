-- BILL-SAAS-001 — lifecycle de assinatura dirigido por relogio (fake-first).
-- Migracao ADITIVA: quatro colunas novas com default, nenhum dado existente
-- muda e nenhuma coluna/constraint existente e alterada.
--
-- "cancelAtPeriodEnd": cancelamento com fim de ciclo. O pedido de cancelamento
--   e um flag reversivel; a transicao para CANCELLED so acontece quando o
--   relogio cruza o fim do periodo (ou do trial). Nada e apagado.
-- "dunningAttempts": quantas cobrancas do ciclo atual ja FALHARAM. Junto com
--   "nextChargeAt" torna o tick idempotente: rodar o relogio duas vezes no
--   mesmo instante nao agenda nem executa cobranca extra.
-- "nextChargeAt": proximo degrau de dunning (D+1/D+3/D+5 do inicio da
--   inadimplencia). NULL = nenhuma recobranca agendada.
-- "creditCents": credito de pro-rata (downgrade) a consumir na proxima
--   fatura de ciclo. Nunca negativo — invariante de DINHEIRO no banco.
ALTER TABLE "TenantSubscription"
  ADD COLUMN "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "dunningAttempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "nextChargeAt" TIMESTAMP(3),
  ADD COLUMN "creditCents" INTEGER NOT NULL DEFAULT 0;

-- Invariantes numericas nomeadas, no padrao NOT VALID + VALIDATE exigido pelo
-- contrato de isolamento (CHECK inline em CREATE TABLE e invisivel ao gate).
ALTER TABLE "TenantSubscription"
  ADD CONSTRAINT "TenantSubscription_creditCents_check"
  CHECK ("creditCents" >= 0) NOT VALID;
ALTER TABLE "TenantSubscription"
  VALIDATE CONSTRAINT "TenantSubscription_creditCents_check";

ALTER TABLE "TenantSubscription"
  ADD CONSTRAINT "TenantSubscription_dunningAttempts_check"
  CHECK ("dunningAttempts" >= 0) NOT VALID;
ALTER TABLE "TenantSubscription"
  VALIDATE CONSTRAINT "TenantSubscription_dunningAttempts_check";

-- Indices de varredura do scheduler (cross-tenant por natureza: e o plano de
-- controle da plataforma; toda mutacao subsequente reentra por tenant).
CREATE INDEX "TenantSubscription_status_currentPeriodEnd_idx"
  ON "TenantSubscription" ("status", "currentPeriodEnd");
CREATE INDEX "TenantSubscription_status_trialEndsAt_idx"
  ON "TenantSubscription" ("status", "trialEndsAt");
CREATE INDEX "TenantSubscription_status_nextChargeAt_idx"
  ON "TenantSubscription" ("status", "nextChargeAt");
CREATE INDEX "TenantSubscription_status_graceEndsAt_idx"
  ON "TenantSubscription" ("status", "graceEndsAt");
