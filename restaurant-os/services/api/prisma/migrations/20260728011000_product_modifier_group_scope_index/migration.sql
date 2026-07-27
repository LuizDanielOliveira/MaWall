-- Exatamente UM comando SQL neste arquivo. O PostgreSQL trata uma string com
-- multiplos comandos como bloco de transacao implicito, onde CONCURRENTLY e
-- proibido.
--
-- O modelo sai da classe `inherited` para `branchRequired` no contrato de
-- isolamento, entao toda consulta passa a filtrar por tenantId+branchId.
CREATE INDEX CONCURRENTLY "ProductModifierGroup_tenantId_branchId_idx"
  ON "ProductModifierGroup"("tenantId", "branchId");
