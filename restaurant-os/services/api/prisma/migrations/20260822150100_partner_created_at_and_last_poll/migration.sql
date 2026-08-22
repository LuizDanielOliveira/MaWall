-- A-06: o SLA de aceite do pedido de canal conta do relogio do PARCEIRO
-- (`createdAt` do payload), nao do instante em que o polling o trouxe.
ALTER TABLE "ChannelOrderLink" ADD COLUMN "partnerCreatedAt" TIMESTAMP(3);

-- P1-5: o piso de 30 s entre pollings e medido pelo instante do ultimo GET
-- /events:polling da execucao, nao pelo `createdAt` da execucao.
ALTER TABLE "IntegrationSyncRun" ADD COLUMN "lastPollAt" TIMESTAMP(3);
