-- BILL-SAAS-001 (follow-up de review) — contador de tentativas POR FATURA.
--
-- A idempotencyKey de cobranca era derivada de TenantSubscription
-- ."dunningAttempts", que reseta (reativacao manual, sucesso de outra
-- fatura). Reset reusava chaves ja queimadas no provider, que devolvia a
-- recusa GRAVADA em vez de cobrar de novo — loop eterno de suspensao sem
-- nenhuma cobranca fresca. "chargeAttempts" vive na fatura, so cresce e
-- nunca reseta: cada tentativa nova gera chave virgem por construcao.
-- "dunningAttempts" segue existindo apenas como degrau da ASSINATURA.
ALTER TABLE "BillingInvoice"
  ADD COLUMN "chargeAttempts" INTEGER NOT NULL DEFAULT 0;

-- Backfill defensivo: faturas OPEN do lifecycle herdaram chaves derivadas do
-- contador da assinatura; alinhar o contador da fatura ao maior valor
-- conhecido garante que a PROXIMA chave nunca colide com uma ja queimada.
UPDATE "BillingInvoice" AS bi
SET "chargeAttempts" = ts."dunningAttempts"
FROM "TenantSubscription" AS ts
WHERE ts."tenantId" = bi."tenantId"
  AND ts."id" = bi."subscriptionId"
  AND bi."status" = 'OPEN'
  AND ts."dunningAttempts" > bi."chargeAttempts";

-- Invariante numerica nomeada, no padrao NOT VALID + VALIDATE exigido pelo
-- contrato de isolamento (CHECK inline em CREATE TABLE e invisivel ao gate).
ALTER TABLE "BillingInvoice"
  ADD CONSTRAINT "BillingInvoice_chargeAttempts_check"
  CHECK ("chargeAttempts" >= 0) NOT VALID;
ALTER TABLE "BillingInvoice"
  VALIDATE CONSTRAINT "BillingInvoice_chargeAttempts_check";
