-- Webhook do iFood: 202 imediato com recibo duravel (P1-4).
--
-- Ate aqui o recibo PROCESSING tinha so hash + lease: para o 202 ser honesto
-- a rota precisava esperar o parser (GET do detalhe no parceiro) e a
-- persistencia dentro de um orcamento de 2,5 s, e estourar virava 503 ->
-- reentrega -> ACK ratio caindo. Com o corpo autenticado gravado NA MESMA
-- escrita do claim, o recibo e recuperavel depois de um crash e o 202 pode
-- sair logo apos o claim; o processador assincrono (tick do scheduler de
-- integracao) consome os recibos PROCESSING com payload.
--
-- "headers" guarda SO os headers do allowlist do controller (content-type,
-- user-agent, x-ifood-*): assinatura, cookie e authorization nunca entram.
-- Os dois campos sao LIMPOS quando o recibo fecha (PROCESSED/FAILED), para
-- a linha de longa vida continuar minimizada (politica de retencao
-- "integration-webhook-receipt": containsPotentialPersonalData=false).

ALTER TABLE "IntegrationWebhookReceipt"
  ADD COLUMN IF NOT EXISTS "payload" JSONB,
  ADD COLUMN IF NOT EXISTS "headers" JSONB;
