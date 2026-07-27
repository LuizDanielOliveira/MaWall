-- Exatamente UM comando SQL neste arquivo.
--
-- R$100. O telefone do link nao tem verificacao, e trotes declarando pagamento
-- com nota alta colocam dinheiro real na carteira de entregadores rumo a
-- enderecos onde ninguem atende.
ALTER TABLE "BranchSettings" ADD COLUMN "publicOrderMaxChangeCents" INTEGER NOT NULL DEFAULT 10000;
