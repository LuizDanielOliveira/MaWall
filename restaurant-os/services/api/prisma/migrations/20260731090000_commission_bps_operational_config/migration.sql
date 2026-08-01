-- commissionBps sai do fingerprint de FONTE da conexao.
--
-- A comissao estimada do canal (basis points inteiros, ex.: 1250 = 12,5%) e
-- parametro FINANCEIRO: e congelada por pedido na materializacao e nao muda
-- NADA do que a fonte externa devolve. Sem esta exclusao, salvar a comissao
-- pelo painel de Integracoes dispara o trigger
-- advance_integration_connection_revisions: bump de executionRevision, status
-- forcado a DRAFT com INTEGRATION_SOURCE_REVALIDATION_REQUIRED, runs em voo
-- falhados e cursores zerados — a conexao inteira cai por uma edicao de
-- estimativa. Exatamente a acao que o relatorio de canais manda o dono fazer.
--
-- Esta lista e o ESPELHO SQL de OPERATIONAL_INTEGRATION_CONFIG_KEYS em
-- integration-connections.service.ts — os dois mudam juntos, senao o JS acha
-- que nada mudou enquanto o trigger derruba a conexao (ou vice-versa).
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
      'commissionBps'
    ]::TEXT[]
    ELSE input
  END
$$;
