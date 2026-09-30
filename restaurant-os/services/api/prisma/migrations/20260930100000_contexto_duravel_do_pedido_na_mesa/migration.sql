-- Metadata de atendimento da Loja v5; nenhuma coluna/politica financeira muda.
ALTER TABLE "PublicOrderTicket" ADD COLUMN "tableSessionId" TEXT;
ALTER TABLE "PublicOrderTicket" ADD CONSTRAINT "PublicOrderTicket_table_session_requires_table_check"
  CHECK ("tableSessionId" IS NULL OR ("tableId" IS NOT NULL AND "channel" = 'DINE_IN'));
ALTER TABLE "PublicOrderTicket" ADD CONSTRAINT "PublicOrderTicket_public_table_session_fkey"
  FOREIGN KEY ("tenantId", "branchId", "tableSessionId")
  REFERENCES "TableSession" ("tenantId", "branchId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
