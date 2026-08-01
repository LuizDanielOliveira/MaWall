-- Financeiro congelado por pedido de canal.
--
-- O modulo financeiro do iFood responde 404 no sandbox: a comissao REAL nao
-- esta disponivel. O que se grava aqui e uma ESTIMATIVA calculada na
-- materializacao com a comissao configurada na conexao naquele momento
-- ("commissionBpsApplied" registra qual foi — sem ela ninguem audita de onde
-- saiu o numero). Mudar a configuracao NAO reescreve pedidos passados; para
-- isso existe o backfill explicito (scripts/backfill-channel-finance.mjs).
--
-- TODAS as colunas sao nullable de proposito e SEM default zero: null e "nao
-- informado / nao configurado", zero e valor real (comissao 0%, entrega
-- gratis). Um default zero transformaria "comissao nunca configurada" em
-- "canal sem taxa" no relatorio — que e exatamente a mentira sobre a margem
-- que estas colunas existem para evitar.
ALTER TABLE "ChannelOrderLink" ADD COLUMN "grossCents" INTEGER;
ALTER TABLE "ChannelOrderLink" ADD COLUMN "deliveryFeeCents" INTEGER;
ALTER TABLE "ChannelOrderLink" ADD COLUMN "commissionCents" INTEGER;
ALTER TABLE "ChannelOrderLink" ADD COLUMN "commissionBpsApplied" INTEGER;
ALTER TABLE "ChannelOrderLink" ADD COLUMN "netCents" INTEGER;
-- "pendingCents == 0" no parceiro => pago no aplicativo (prepago). Null = o
-- payload nao informou, e "nao sei" e diferente de "a receber na entrega".
ALTER TABLE "ChannelOrderLink" ADD COLUMN "prepaid" BOOLEAN;
