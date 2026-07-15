-- Fecha a janela commit-do-pagamento -> confirmacao da resposta com um vinculo
-- tenant/branch-scoped entre o comando idempotente e seu efeito financeiro.
-- As colunas sao nullable para manter a alteracao online; somente comandos
-- novos recebem lease explicito e pagamentos historicos permanecem sem vinculo.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE "IdempotencyKey"
  ADD COLUMN "leaseExpiresAt" TIMESTAMP(3);

ALTER TABLE "ExternalPaymentRecord"
  ADD COLUMN "idempotencyKeyId" TEXT;

COMMIT;
