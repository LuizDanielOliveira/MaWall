-- A PROMESSA CONGELADA DA RETIRADA (a metade de A3/F5 que faltava).
--
-- `DeliveryOrder` ja tinha `promisedAt`/`promisedDeadlineAt` para a ENTREGA. A
-- retirada nao tinha coluna nenhuma, entao a janela era recalculada a cada
-- leitura a partir da faixa de preparo ATUAL da filial.
--
-- O defeito que isso produz nao aparece em teste e aparece no restaurante: o
-- dono que troca "20-40 min" por "40-60" as 20h muda, retroativamente, o que a
-- loja prometeu a quem pediu as 19h. A tela do cliente passa a mostrar outro
-- horario, e a pontualidade da retirada mede cumprimento contra um numero que
-- ninguem combinou.
--
-- Nulo em todo pedido que nao veio do link, de proposito: no balcao quem promete
-- e a boca do atendente, e inventar prazo para ele seria medir o cumprimento de
-- uma promessa que nunca foi feita.
ALTER TABLE "Order" ADD COLUMN "promisedAt" TIMESTAMP(3);
ALTER TABLE "Order" ADD COLUMN "promisedDeadlineAt" TIMESTAMP(3);

-- Espelha o indice que `DeliveryOrder` ja tem: a consulta e sempre "o que vence
-- nesta filial ate tal hora", e sem ele o cockpit de pontualidade varre a tabela
-- de pedidos inteira do tenant. O indice e PARCIAL porque a coluna e nula na
-- esmagadora maioria das linhas (todo pedido de salao) — indexar nulo seria
-- pagar espaco e escrita por linhas que a consulta nunca alcanca.
CREATE INDEX "Order_tenantId_branchId_promisedDeadlineAt_idx"
  ON "Order" ("tenantId", "branchId", "promisedDeadlineAt")
  WHERE "promisedDeadlineAt" IS NOT NULL;
