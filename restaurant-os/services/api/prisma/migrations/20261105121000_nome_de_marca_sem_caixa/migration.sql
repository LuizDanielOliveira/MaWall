-- "Sabor" e "SABOR" sao a mesma marca para quem pede: a recusa do servico nao
-- segura dois pedidos simultaneos, o banco segura. O Prisma nao modela indice
-- por expressao, entao ele mora so aqui, como os demais parciais do projeto.
CREATE UNIQUE INDEX "Brand_tenantId_branchId_lower_name_key"
  ON "Brand" ("tenantId", "branchId", lower("name"));
