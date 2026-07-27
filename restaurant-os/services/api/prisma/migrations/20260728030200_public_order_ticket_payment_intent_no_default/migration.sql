-- Exatamente UM comando SQL neste arquivo.
--
-- Default silencioso e como o restaurante descobre na porta que ninguem sabe
-- como o cliente vai pagar. A coluna continua NOT NULL: quem inserir precisa
-- dizer.
ALTER TABLE "PublicOrderTicket" ALTER COLUMN "paymentIntent" DROP DEFAULT;
