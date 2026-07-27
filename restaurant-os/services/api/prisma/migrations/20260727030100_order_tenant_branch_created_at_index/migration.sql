-- Exatamente UM comando SQL neste arquivo. O PostgreSQL trata uma string com
-- multiplos comandos como bloco de transacao implicito, onde CONCURRENTLY e
-- proibido. Sem IF NOT EXISTS: um indice invalido precisa falhar fechado e ser
-- removido concorrentemente pelo operador antes de reexecutar a migracao.
--
-- A listagem principal de pedidos ordena por createdAt DESC filtrando por tenant+filial. Havia indice composto para o sort por sentAt, mas nao para o sort PADRAO: o planner filtrava por [tenantId, branchId] e ordenava o conjunto inteiro a cada pagina.
CREATE INDEX CONCURRENTLY "Order_tenantId_branchId_createdAt_idx"
  ON "Order"("tenantId", "branchId", "createdAt");
