-- Exatamente UM comando SQL neste arquivo.
--
-- Teto AGREGADO de cotacoes de entrega por hora, por filial. O teto por IP da
-- rota publica de cotacao (20 em 10 min) limita o ritmo de UM visitante e nao
-- limita o gasto: o slug da loja e publico e trocar de IP e gratis, entao IPs
-- distribuidos queimavam a cota paga da Mapbox e a conta chegava para a
-- plataforma. `<= 0` desliga, igual ao "publicOrderHourlyCap".
ALTER TABLE "BranchSettings" ADD COLUMN "publicQuoteHourlyCap" INTEGER NOT NULL DEFAULT 240;
