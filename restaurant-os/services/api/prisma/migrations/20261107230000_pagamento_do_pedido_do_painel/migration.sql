-- Forma de pagamento do pedido feito NO PAINEL (balcao, retirada, entrega),
-- 07/11/2026. Intencao, nao registro financeiro: so as formas da porta
-- (dinheiro, cartao na maquininha, Pix, vale). O pedido do link guarda a dele
-- no PublicOrderTicket; o do iFood, no pagamento do parceiro.
ALTER TABLE "Order" ADD COLUMN "paymentIntent" "PublicOrderPaymentIntent";
ALTER TABLE "Order" ADD COLUMN "cashTenderedCents" INTEGER;

-- NOT VALID + VALIDATE: "Order" e a tabela mais escrita do sistema. A trava
-- forte fica so no instante do ALTER; a varredura de validacao roda com a
-- trava leve, sem parar pedido nenhum (todas as linhas antigas sao nulas).
ALTER TABLE "Order" ADD CONSTRAINT "Order_paymentIntent_door_check"
  CHECK ("paymentIntent" IS NULL OR "paymentIntent" IN ('CASH_ON_DELIVERY', 'CARD_ON_DELIVERY', 'PIX_ON_DELIVERY', 'VOUCHER_ON_DELIVERY'))
  NOT VALID;
ALTER TABLE "Order" VALIDATE CONSTRAINT "Order_paymentIntent_door_check";

ALTER TABLE "Order" ADD CONSTRAINT "Order_cashTenderedCents_check"
  CHECK ("cashTenderedCents" IS NULL OR ("cashTenderedCents" > 0 AND "paymentIntent" = 'CASH_ON_DELIVERY'))
  NOT VALID;
ALTER TABLE "Order" VALIDATE CONSTRAINT "Order_cashTenderedCents_check";
