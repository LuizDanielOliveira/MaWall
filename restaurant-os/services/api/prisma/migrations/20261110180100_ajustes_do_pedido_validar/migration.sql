-- AJUSTES DO PEDIDO, passo 2 (11/11/2026): valida as CHECKs criadas NOT VALID
-- na migracao anterior. Num arquivo proprio de proposito: o Prisma roda cada
-- migracao numa transacao so, e o VALIDATE pede SHARE UPDATE EXCLUSIVE, que
-- nao bloqueia leitura nem escrita. Junto do ALTER que criou a CHECK, ele
-- varreria a tabela segurando o ACCESS EXCLUSIVE daquele ALTER.
ALTER TABLE "Order" VALIDATE CONSTRAINT "Order_adjustments_check";
ALTER TABLE "Bill" VALIDATE CONSTRAINT "Bill_adjustments_check";
ALTER TABLE "DeliveryOrder" VALIDATE CONSTRAINT "DeliveryOrder_fee_override_check";
