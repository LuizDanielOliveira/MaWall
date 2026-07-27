-- Exatamente UM comando SQL neste arquivo.
--
-- Marca que a taxa saiu de estimativa em linha reta, nao da rota real (roteador
-- fora do ar). Sem esta coluna o operador ve o valor e nao tem como saber que
-- ele e um chute — e a diferenca so aparece na reclamacao do entregador.
ALTER TABLE "PublicOrderTicket" ADD COLUMN "deliveryFeeEstimated" BOOLEAN NOT NULL DEFAULT false;
