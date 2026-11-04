-- Exatamente UM comando SQL neste arquivo. O PostgreSQL trata uma string com
-- multiplos comandos como bloco de transacao implicito, onde CONCURRENTLY e
-- proibido. Sem IF NOT EXISTS: um indice invalido precisa falhar fechado e ser
-- removido concorrentemente pelo operador antes de reexecutar a migracao.
--
-- A lente de marca filtra Pedidos e Relatorios por loja dentro da janela de
-- datas. O Order e escrito em toda venda e nao pode travar durante a construcao.
CREATE INDEX CONCURRENTLY "Order_scope_brand_created_id_idx"
  ON "Order"("tenantId", "branchId", "brandId", "createdAt", "id");
