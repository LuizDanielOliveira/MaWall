-- Exatamente UM comando SQL neste arquivo. O PostgreSQL trata uma string com
-- multiplos comandos como bloco de transacao implicito, onde CONCURRENTLY e
-- proibido. Sem IF NOT EXISTS: um indice invalido precisa falhar fechado e ser
-- removido concorrentemente pelo operador antes de reexecutar a migracao.
--
-- Os relatorios agrupam pagamentos por metodo dentro de uma janela de createdAt. Sem o composto, a janela era filtrada em heap depois do indice de tenant.
CREATE INDEX CONCURRENTLY "ExternalPaymentRecord_tenantId_branchId_createdAt_idx"
  ON "ExternalPaymentRecord"("tenantId", "branchId", "createdAt");
