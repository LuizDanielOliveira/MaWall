-- Exatamente UM comando SQL neste arquivo. O PostgreSQL trata uma string com
-- multiplos comandos como bloco de transacao implicito, onde CONCURRENTLY e
-- proibido. Sem IF NOT EXISTS: um indice invalido precisa falhar fechado e ser
-- removido concorrentemente pelo operador antes de reexecutar a migracao.
--
-- Alvo da chave estrangeira composta de ProductModifierGroup. Uma FK so pode
-- apontar para colunas com unicidade declarada, e ModifierGroup so tinha
-- @@unique implicito no id sozinho -- que e justamente o que permite cruzar
-- tenants. Product ja tinha o equivalente; este indice iguala os dois lados.
CREATE UNIQUE INDEX CONCURRENTLY "ModifierGroup_tenantId_branchId_id_key"
  ON "ModifierGroup"("tenantId", "branchId", "id");
