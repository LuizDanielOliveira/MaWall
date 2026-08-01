-- Disputa: chave UNICA por CONEXAO, nunca global.
--
-- O indice global fazia dois tenants apontando para o MESMO merchant do
-- sandbox colidirem: a leitura escopada por tenant devolvia null, o create
-- estourava P2002 dentro da transacao da pagina de eventos, a pagina inteira
-- revertia e o run de sincronizacao ficava em loop de FAILED. Mesma chave
-- escopada que ChannelOrderLink e ChannelReview ja usam.
DROP INDEX IF EXISTS "ChannelOrderDispute_disputeId_key";

CREATE UNIQUE INDEX "ChannelOrderDispute_connectionId_disputeId_key"
  ON "ChannelOrderDispute"("connectionId", "disputeId");

-- Estado do espelho de AVALIACOES por conexao.
--
-- Sem isto o motivo do skip (403 do modulo Review, 404 de caminho REST) vivia
-- so num log em memoria: a rota devolvia lista vazia e a tela afirmava "nada
-- pendente com o cliente" enquanto a loja acumulava avaliacoes sem resposta.
ALTER TABLE "IntegrationConnection"
  ADD COLUMN "reviewSyncedAt" TIMESTAMP(3),
  ADD COLUMN "reviewSyncSkipReason" TEXT;
