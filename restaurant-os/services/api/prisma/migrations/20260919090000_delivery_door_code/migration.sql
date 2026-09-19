-- O CODIGO DA PORTA (19/09/2026) — a prova de que o motoboy chegou.
--
-- Pedido do dono, na conversa em que ele descreveu o motoboy entregando:
-- "pode ser que seja bom ter um codigo para isso! as vezes, dependendo do
-- valor claro!!! que o cliente teria acesso a esse codigo". As quatro
-- decisoes que ele tomou depois estao implementadas assim:
--
--   1. O cliente le o codigo NO LINK PUBLICO do pedido, o mesmo que ele ja
--      abre para acompanhar. Nao ha SMS nem mensagem separada para pagar.
--   2. O codigo so APARECE a partir de "saiu para entrega". Um numero visivel
--      a tarde inteira num link que circula em grupo de familia nao prova
--      nada — e o proprio codigo desta casa ja dizia, antes desta frente, que
--      "o link circula em grupo de familia".
--   3. E EXIGIDO quando o que o cliente deve NA PORTA passa de R$ 100,00, em
--      qualquer forma. Nao e o total do pedido: um pedido de R$ 300 pago no
--      aplicativo nao exige nada, e um de R$ 120 em dinheiro exige.
--   4. A loja pode LIBERAR sem codigo, com motivo escrito, quando o cliente
--      nao consegue abrir o link.
--
-- E uma quinta, que saiu da medicao e nao da conversa: quando o sistema NAO
-- SABE quanto sera recebido — entrega de balcao sem forma gravada, pedido de
-- parceiro em que o marketplace nao informou pagamento, entrega sem pedido
-- vinculado — o codigo e EXIGIDO. Onde o sistema esta cego, ele protege.
--
-- NULO QUER DIZER "NAO EXIGE". Nao ha booleano separado de proposito: dois
-- campos podendo discordar entre si e um bug esperando acontecer.
--
-- ADITIVA E SEM BACKFILL. Toda coluna e nulavel (ou tem DEFAULT), e isso e a
-- decisao certa e nao uma economia: a entrega que ja esta na rua no minuto do
-- deploy nasce sem codigo e simplesmente nao exige nenhum. Inventar codigo
-- para corrida em andamento seria pedir na porta um numero que o cliente
-- nunca viu.
ALTER TABLE "DeliveryOrder" ADD COLUMN "deliveryCode" TEXT;
ALTER TABLE "DeliveryOrder" ADD COLUMN "deliveryCodeReason" TEXT;
ALTER TABLE "DeliveryOrder" ADD COLUMN "deliveryCodeAttempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "DeliveryOrder" ADD COLUMN "deliveryCodeVerifiedAt" TIMESTAMP(3);
ALTER TABLE "DeliveryOrder" ADD COLUMN "deliveryCodeWaivedAt" TIMESTAMP(3);
ALTER TABLE "DeliveryOrder" ADD COLUMN "deliveryCodeWaivedBy" TEXT;
ALTER TABLE "DeliveryOrder" ADD COLUMN "deliveryCodeWaiveReason" TEXT;

-- O CONTADOR NUNCA E NEGATIVO. O banco afirma o que o codigo promete: se
-- algum caminho futuro decrementar por engano, a escrita falha aqui em vez de
-- devolver tentativas de graca a quem esta adivinhando.
ALTER TABLE "DeliveryOrder"
  ADD CONSTRAINT "DeliveryOrder_deliveryCodeAttempts_check"
  CHECK ("deliveryCodeAttempts" >= 0);
