-- Exatamente UM comando SQL neste arquivo. O PostgreSQL trata uma string com
-- multiplos comandos como bloco de transacao implicito, onde CONCURRENTLY e
-- proibido. Sem IF NOT EXISTS: um indice invalido precisa falhar fechado e ser
-- removido concorrentemente pelo operador antes de reexecutar a migracao.
--
-- Alvo da chave estrangeira composta de CategoryFiscalCode (cadastro fiscal,
-- passo F1 da nota fiscal). Uma FK so pode apontar para colunas com unicidade
-- declarada, e Category so tinha o id sozinho, que e justamente o que deixaria
-- o codigo fiscal de uma filial apontar para a categoria de outra filial ou de
-- outro tenant. Product e ModifierGroup ja tinham o equivalente (precedente
-- 20260728010000). Em migracao propria porque CONCURRENTLY nao roda dentro de
-- transacao (o Category e lido em toda venda e nao pode ficar travado durante a
-- construcao do indice), e antes da que cria as tabelas porque a FK precisa do
-- indice pronto.
CREATE UNIQUE INDEX CONCURRENTLY "Category_tenantId_branchId_id_key"
  ON "Category"("tenantId", "branchId", "id");
