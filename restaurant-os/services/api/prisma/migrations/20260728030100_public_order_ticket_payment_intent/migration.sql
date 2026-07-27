-- Exatamente UM comando SQL neste arquivo.
--
-- Entra COM default para nao quebrar as linhas existentes (que sao todas de
-- retirada, pagas no balcao). O default sai na migracao seguinte, para que
-- codigo novo seja obrigado a declarar a intencao.
ALTER TABLE "PublicOrderTicket" ADD COLUMN "paymentIntent" "PublicOrderPaymentIntent" NOT NULL DEFAULT 'CASH_ON_DELIVERY';
