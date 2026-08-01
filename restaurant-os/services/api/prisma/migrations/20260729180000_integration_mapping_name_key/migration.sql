-- Segunda chave de busca do MESMO vinculo: o nome normalizado do item no
-- parceiro.
--
-- Nao entra em nenhuma constraint de unicidade de proposito. A unicidade
-- existente ja garante que um produto local responde por um unico id externo;
-- este campo nao cria um segundo vinculo, so uma segunda forma de achar o que
-- ja existe — necessaria quando o parceiro nao da codigo estavel.
ALTER TABLE "IntegrationMapping" ADD COLUMN "externalNameKey" TEXT;

CREATE INDEX "IntegrationMapping_external_name_lookup_idx"
  ON "IntegrationMapping" ("connectionId", "executionRevision", "externalEntityType", "externalNameKey");
