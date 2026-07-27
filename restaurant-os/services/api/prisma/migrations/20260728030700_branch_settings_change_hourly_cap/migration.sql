-- Exatamente UM comando SQL neste arquivo.
--
-- Teto agregado por hora: o teto por pedido sozinho nao impede o mesmo ataque
-- distribuido em varios pedidos pequenos.
ALTER TABLE "BranchSettings" ADD COLUMN "publicOrderChangeHourlyCapCents" INTEGER NOT NULL DEFAULT 30000;
