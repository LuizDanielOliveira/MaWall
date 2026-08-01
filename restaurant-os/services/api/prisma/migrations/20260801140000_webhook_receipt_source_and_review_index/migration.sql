-- Onda 3 iFood — correcoes de defeito confirmadas em revisao.
--
-- 1. "IntegrationWebhookReceipt"."source" — de qual PORTA o evento entrou.
--    O checklist de prontidao afirmava "o parceiro ja entregou eventos nesta
--    URL" contando QUALQUER recibo da conexao, inclusive os da porta generica
--    (`/integrations/v1/providers/...`), que e assinada com o NOSSO segredo
--    rotacionado e nao prova nada sobre o cadastro no Portal do parceiro.
--    O default e PLATFORM de proposito: toda linha anterior a esta coluna
--    veio da porta generica — a rota do parceiro nunca materializou nada
--    (o adapter nao tinha `handleWebhook`, corrigido junto desta migration).
--
-- 2. Indice de ordenacao de "ChannelReview". A unica consulta paginada da tela
--    filtra por (tenantId, branchId) e ordena por "publishedAt" DESC; nenhum
--    dos indices existentes cobre isso (o que tem "publishedAt" e prefixado
--    por "connectionId", que nao aparece no WHERE), entao cada troca de pagina
--    lia todas as avaliacoes da filial e ordenava em memoria antes do OFFSET.

ALTER TABLE "IntegrationWebhookReceipt"
  ADD COLUMN IF NOT EXISTS "source" TEXT NOT NULL DEFAULT 'PLATFORM';

CREATE INDEX IF NOT EXISTS "ChannelReview_tenantId_branchId_publishedAt_idx"
  ON "ChannelReview" ("tenantId", "branchId", "publishedAt");
