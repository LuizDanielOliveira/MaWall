-- Reparo de dados: subtotal das contas de canal criadas antes da correcao do
-- DirectOrderService (jornada G2, etapa EXTENSAO).
--
-- Ate a versao anterior, toda Bill de canal com taxa de entrega nascia com
-- "subtotalCents" contendo so a comida, enquanto a taxa entrava como linha da
-- propria conta ("BillItem" 'Taxa de entrega'). Isso viola os dois
-- invariantes que o resto do sistema exige de toda Bill --
-- subtotal = soma das linhas e total = subtotal + taxa de servico - desconto
-- -- e o relatorio de reconciliacao ("bills_integrity" em
-- src/reports/reports.service.ts) acusa a conta como divergente em QUALQUER
-- consulta de periodo passado, para sempre: o codigo novo seeda o subtotal
-- certo, mas nao existe caminho de producao que reescreva as contas antigas
-- (o fechamento canonico de contas de canal nao recalcula subtotal). O reparo
-- tem de ser feito uma unica vez, aqui.
--
-- Escopo cirurgico, deliberadamente:
--   * so contas de canal ("tableSessionId" IS NULL) -- contas de mesa sao
--     mantidas por recalculateBill e nunca tiveram o defeito;
--   * so quando adotar subtotal = soma das linhas TAMBEM restaura a formula
--     do total (soma + taxa de servico - desconto = total ja cobrado do
--     cliente). Uma conta divergente por qualquer outro motivo NAO e
--     "consertada" as cegas: ela continua acusada na reconciliacao, que e o
--     comportamento honesto. O total cobrado nunca e alterado.
--
-- Idempotente por construcao: apos o primeiro UPDATE nenhuma linha satisfaz
-- "subtotalCents" <> soma das linhas dentro do guard, entao re-execucoes nao
-- tocam nada. Provado (red -> green, escopo e idempotencia) em
-- src/database/channel-bill-subtotal-backfill.integration.spec.ts, que
-- executa este arquivo verbatim contra dados semeados na forma antiga.

SET lock_timeout = '5s';
SET statement_timeout = '15min';

UPDATE "Bill" AS bill
SET "subtotalCents" = lines."itemsTotalCents",
    "updatedAt"     = NOW()
FROM (
  SELECT "tenantId",
         "branchId",
         "billId",
         SUM("totalCents")::int AS "itemsTotalCents"
  FROM "BillItem"
  GROUP BY "tenantId", "branchId", "billId"
) AS lines
WHERE lines."tenantId" = bill."tenantId"
  AND lines."branchId" = bill."branchId"
  AND lines."billId" = bill."id"
  AND bill."tableSessionId" IS NULL
  AND bill."subtotalCents" <> lines."itemsTotalCents"
  AND lines."itemsTotalCents" + bill."serviceFeeCents" - bill."discountCents"
      = bill."totalCents";
