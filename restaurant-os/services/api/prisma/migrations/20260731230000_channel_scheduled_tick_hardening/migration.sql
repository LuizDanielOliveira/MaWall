-- Endurecimento do tick de agendados (channel-scheduled-orders).
--
-- `preparationHandledAt` e a DE-ELEICAO do vinculo: o tick roda cross-tenant
-- com LIMIT 50, e um vinculo que nunca produz comanda (politica negando
-- comanda, pedido sem estacao mapeada) era reeleito em TODO tick por 24h,
-- ocupando as vagas dos agendados dos outros tenants. Todo vinculo eleito
-- agora termina com este timestamp gravado — comanda aberta, motivo terminal
-- ou pedido fora de SENT — e nunca volta a disputar vaga.
--
-- Null = ainda elegivel (ou link anterior a feature; estes continuam
-- protegidos pelo NOT EXISTS de comanda existente).
ALTER TABLE "ChannelOrderLink"
  ADD COLUMN "preparationHandledAt" TIMESTAMP(3);
