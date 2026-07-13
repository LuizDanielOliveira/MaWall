-- Epoch global de autorização. Qualquer mudança sensível incrementa a versão;
-- HTTP, refresh e WebSocket rejeitam tokens emitidos com versão anterior.
ALTER TABLE "User"
  ADD COLUMN "authVersion" INTEGER NOT NULL DEFAULT 1;
