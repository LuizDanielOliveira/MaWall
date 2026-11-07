-- Comanda de ALTERACAO de pedido (editar pedido em Pedidos, 06/11/2026).
-- Nula e a comanda normal. ADDITION e o acrescimo, REPLACEMENT refaz a comanda
-- da praca (PEDIDO ALTERADO), REMOVAL e o aviso de retirar itens e
-- CANCELLATION o aviso de que a comanda da praca caiu inteira. Os dois avisos
-- nascem CANCELLED: existem so para sair no papel, nunca na fila da cozinha.
ALTER TABLE "KitchenTicket" ADD COLUMN "changeKind" TEXT;
ALTER TABLE "KitchenTicket" ADD CONSTRAINT "KitchenTicket_changeKind_check"
  CHECK ("changeKind" IS NULL OR "changeKind" IN ('ADDITION', 'REPLACEMENT', 'REMOVAL', 'CANCELLATION'));
