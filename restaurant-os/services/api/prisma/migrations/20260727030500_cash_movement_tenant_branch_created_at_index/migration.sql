-- Exatamente UM comando SQL neste arquivo. O PostgreSQL trata uma string com
-- multiplos comandos como bloco de transacao implicito, onde CONCURRENTLY e
-- proibido. Sem IF NOT EXISTS: um indice invalido precisa falhar fechado e ser
-- removido concorrentemente pelo operador antes de reexecutar a migracao.
--
-- O fechamento de caixa varre movimentos por periodo e nao tinha nenhum indice de data.
CREATE INDEX CONCURRENTLY "CashMovement_tenantId_branchId_createdAt_idx"
  ON "CashMovement"("tenantId", "branchId", "createdAt");
