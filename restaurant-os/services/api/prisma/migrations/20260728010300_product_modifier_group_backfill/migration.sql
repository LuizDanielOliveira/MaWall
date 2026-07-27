-- Exatamente UM comando SQL neste arquivo.
--
-- O escopo vem do PRODUTO, nao do grupo. Se existir alguma linha cruzada
-- (produto de A ligado a grupo de B), preencher pelo produto faz a FK composta
-- do grupo REJEITAR essa linha na migracao seguinte -- que e o comportamento
-- desejado: a inconsistencia aparece na migracao, com o banco parado, em vez de
-- virar preco do concorrente renderizado no cardapio.
--
-- Preencher pelo grupo teria o efeito oposto: legitimaria o vinculo cruzado.
UPDATE "ProductModifierGroup" pmg
   SET "tenantId" = p."tenantId",
       "branchId" = p."branchId"
  FROM "Product" p
 WHERE p."id" = pmg."productId";
