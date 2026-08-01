-- Origem comercial do pedido.
--
-- POR QUE. `OrderChannel` responde COMO o pedido e atendido (mesa, balcao,
-- retirada, entrega). Ele nao responde DE ONDE ele veio: um pedido do link
-- publico e um do iFood sao ambos `DELIVERY` e ficavam indistinguiveis na
-- lista de pedidos e em todo relatorio.
--
-- Sem este campo nao ha como responder quanto cada canal fatura, qual produto
-- vende em qual canal, nem quanto a taxa do marketplace consome da margem.
--
-- Default `INTERNAL` porque todo pedido ja existente foi criado por um
-- operador daqui — os canais externos sao posteriores ao campo.

CREATE TYPE "OrderOrigin" AS ENUM ('INTERNAL', 'PUBLIC_LINK', 'IFOOD');

ALTER TABLE "Order" ADD COLUMN "origin" "OrderOrigin" NOT NULL DEFAULT 'INTERNAL';
ALTER TABLE "Order" ADD COLUMN "originRef" TEXT;

-- Pedido vindo de integracao ja nasceu com autoria `integration:<conexao>`.
-- Reclassifica o historico para o relatorio nao contar marketplace como venda
-- interna desde o primeiro dia.
UPDATE "Order" o
SET "origin" = 'IFOOD', "originRef" = l."externalId"
FROM "ChannelOrderLink" l
WHERE l."orderId" = o."id";

-- Pedido criado pelo inbox do link publico.
UPDATE "Order" o
SET "origin" = 'PUBLIC_LINK'
FROM "PublicOrderTicket" t
WHERE t."orderId" = o."id" AND o."origin" = 'INTERNAL';

-- Sort da lista e dos relatorios por canal.
CREATE INDEX "Order_tenant_branch_origin_created_idx"
  ON "Order"("tenantId", "branchId", "origin", "createdAt");
