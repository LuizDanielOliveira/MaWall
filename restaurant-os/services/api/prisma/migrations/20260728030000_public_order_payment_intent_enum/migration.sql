-- Exatamente UM comando SQL neste arquivo.
--
-- Intencao declarada pelo cliente do link, distinta de `PaymentMethod` (que
-- descreve o que o CAIXA registrou). PIX_ONLINE nasce declarado e desligado:
-- ter o valor no enum agora evita migracao de enum quando o estorno estiver
-- resolvido.
CREATE TYPE "PublicOrderPaymentIntent" AS ENUM ('CASH_ON_DELIVERY', 'CARD_ON_DELIVERY', 'PIX_ON_DELIVERY', 'PIX_ONLINE');
