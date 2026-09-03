-- A DISPUTA DO CARTAO TEM ESTADO (02/09/2026).
--
-- Ate aqui nao havia estado, webhook, tela nem runbook para chargeback ou
-- disputa: a reconsulta ao Mercado Pago devolvia `in_mediation`/`charged_back`
-- como "nao pago", e a liquidacao devolvia a linha como estava — SETTLED, com o
-- dinheiro ja fora da conta e nada vermelho em lugar nenhum.
--
-- Dois valores novos no enum, e nao uma tabela de eventos: o estado da
-- cobranca e a pergunta que todo consumidor ja faz (`status`), e uma tabela ao
-- lado obrigaria cada um deles a fazer um JOIN para descobrir que o dinheiro
-- saiu. `ADD VALUE IF NOT EXISTS` e a forma que este repositorio ja usa
-- (`20260610143000_expand_bill_workflow_statuses`).
--
-- As tres colunas sao anulaveis e nascem nulas em toda linha historica: nenhuma
-- cobranca existente foi contestada ate onde este sistema sabe, e preencher
-- qualquer outra coisa seria reescrever o passado.

ALTER TYPE "PaymentChargeStatus" ADD VALUE IF NOT EXISTS 'DISPUTED';
ALTER TYPE "PaymentChargeStatus" ADD VALUE IF NOT EXISTS 'CHARGED_BACK';

ALTER TABLE "PaymentCharge"
  ADD COLUMN "disputedAt" TIMESTAMP(3),
  ADD COLUMN "chargedBackAt" TIMESTAMP(3),
  ADD COLUMN "disputeDetail" TEXT;
