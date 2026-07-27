-- Exatamente UM comando SQL neste arquivo. O PostgreSQL trata uma string com
-- multiplos comandos como bloco de transacao implicito, onde CONCURRENTLY e
-- proibido. Sem IF NOT EXISTS: um indice invalido precisa falhar fechado e ser
-- removido concorrentemente pelo operador antes de reexecutar a migracao.
--
-- Mesmo caso: @@index([createdAt]) isolado nao serve a consulta real, que sempre traz tenant+filial.
CREATE INDEX CONCURRENTLY "StockMovement_tenantId_branchId_createdAt_idx"
  ON "StockMovement"("tenantId", "branchId", "createdAt");
