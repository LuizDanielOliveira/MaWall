-- Exatamente UM comando SQL neste arquivo.
--
-- Guardamos o SHA-256, nunca o token cru: um dump de banco nao vira acesso a
-- todos os pedidos em acompanhamento.
CREATE UNIQUE INDEX "PublicOrderTicket_trackingTokenHash_key" ON "PublicOrderTicket"("trackingTokenHash");
