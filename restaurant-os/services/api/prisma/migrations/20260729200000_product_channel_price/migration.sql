-- Preco por canal.
--
-- Ausencia de linha = usa o preco da casa. NAO ha default de zero de proposito:
-- zero e um preco valido (brinde, campanha), e um default zero transformaria
-- "nao configurado" em "de graca" no primeiro produto publicado.
CREATE TABLE "ProductChannelPrice" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "priceCents" INTEGER NOT NULL,
  "decidedBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProductChannelPrice_pkey" PRIMARY KEY ("id")
);

-- Um preco por produto por conexao: duas linhas para o mesmo par tornariam
-- indeterminado qual preco vai ao ar.
CREATE UNIQUE INDEX "ProductChannelPrice_connectionId_productId_key"
  ON "ProductChannelPrice" ("connectionId", "productId");

CREATE INDEX "ProductChannelPrice_tenantId_branchId_connectionId_idx"
  ON "ProductChannelPrice" ("tenantId", "branchId", "connectionId");

-- FKs compostas por tenant: sem elas um preco de canal poderia apontar para o
-- produto de OUTRO cliente, que e a classe de bug que a FK composta de
-- ProductModifierGroup ja custou uma correcao.
ALTER TABLE "ProductChannelPrice"
  ADD CONSTRAINT "ProductChannelPrice_product_fkey"
  FOREIGN KEY ("tenantId", "branchId", "productId")
  REFERENCES "Product" ("tenantId", "branchId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProductChannelPrice"
  ADD CONSTRAINT "ProductChannelPrice_connection_fkey"
  FOREIGN KEY ("tenantId", "branchId", "connectionId")
  REFERENCES "IntegrationConnection" ("tenantId", "branchId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;
