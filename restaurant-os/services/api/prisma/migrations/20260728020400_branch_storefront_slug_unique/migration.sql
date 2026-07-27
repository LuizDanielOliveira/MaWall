-- Exatamente UM comando SQL neste arquivo.
--
-- Namespace UNICO GLOBAL, cobrindo ACTIVE e RETIRED juntos. Se o slug
-- aposentado por um restaurante pudesse ser reivindicado por outro, todo link
-- ja impresso e ja postado passaria a entregar os pedidos, telefones e
-- enderecos dos clientes do primeiro ao segundo.
CREATE UNIQUE INDEX "BranchStorefrontSlug_slug_key" ON "BranchStorefrontSlug"("slug");
