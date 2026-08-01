-- Onda 2 iFood (loja no parceiro + auto-aceite).
--
-- `autoAcceptOrders` e a chave OPERACIONAL nova do config da conexao: liga o
-- aceite automatico dos pedidos do canal (pipeline identico ao aceite humano,
-- actor AUTO_ACCEPT). Ela nao muda NADA do que a fonte devolve — e sem esta
-- exclusao, salvar o toggle pelo painel dispararia
-- advance_integration_connection_revisions (bump de revisao, DRAFT forcado,
-- cursores zerados): a conexao inteira cairia por causa de um liga/desliga.
--
-- Esta lista e o ESPELHO SQL de OPERATIONAL_INTEGRATION_CONFIG_KEYS em
-- integration-connections.service.ts — os dois mudam juntos. Nenhuma coluna
-- nova nesta onda.
CREATE OR REPLACE FUNCTION integration_source_config(input JSONB)
RETURNS JSONB
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN input IS NULL THEN 'null'::JSONB
    WHEN jsonb_typeof(input) = 'object' THEN input - ARRAY[
      'syncPageSize',
      'syncMaxPages',
      'syncMaxItems',
      'syncMaxWallClockMs',
      'syncPullTimeoutMs',
      'syncLeaseMs',
      'webhookSecretRef',
      'webhookSignatureVersion',
      'webhookSecretScopeVersion',
      'commissionBps',
      'commissionBpsIfoodDelivery',
      'paymentFeeBps',
      'autoAcceptOrders'
    ]::TEXT[]
    ELSE input
  END
$$;
