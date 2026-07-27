-- Exatamente UM comando SQL neste arquivo.
--
-- Segundo cinto contra aceitar o mesmo ticket duas vezes quando dois gerentes
-- clicam ao mesmo tempo.
CREATE UNIQUE INDEX "PublicOrderTicket_orderId_key" ON "PublicOrderTicket"("orderId");
