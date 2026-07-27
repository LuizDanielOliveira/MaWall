-- Exatamente UM comando SQL neste arquivo. O PostgreSQL trata uma string com
-- multiplos comandos como bloco de transacao implicito, onde CONCURRENTLY e
-- proibido. Sem IF NOT EXISTS: um indice invalido precisa falhar fechado e ser
-- removido concorrentemente pelo operador antes de reexecutar a migracao.
--
-- Existia @@index([startsAt]) sem tenant — num banco multi-tenant o planner o descarta ou varre todos os clientes no periodo.
CREATE INDEX CONCURRENTLY "Reservation_tenantId_branchId_startsAt_idx"
  ON "Reservation"("tenantId", "branchId", "startsAt");
