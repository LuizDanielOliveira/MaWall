-- Cada loja do parceiro pode pertencer a uma marca da filial.
ALTER TABLE "IntegrationConnection" ADD COLUMN "brandId" TEXT;

ALTER TABLE "IntegrationConnection" ADD CONSTRAINT "IntegrationConnection_tenantId_branchId_brandId_fkey" FOREIGN KEY ("tenantId", "branchId", "brandId") REFERENCES "Brand"("tenantId", "branchId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- Uma conexao viva por marca e parceiro: pedido nunca fica em duvida de dono.
CREATE UNIQUE INDEX "IntegrationConnection_live_brand_provider_key"
  ON "IntegrationConnection"("tenantId", "branchId", "brandId", "provider")
  WHERE "brandId" IS NOT NULL AND "status" <> 'DISCONNECTED';
