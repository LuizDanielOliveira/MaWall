-- Logistica + financeiro v2 do pedido de canal.
--
-- ChannelOrderLink ganha:
-- - identidade logistica lida do payload canonico (pickupCode,
--   customerPhoneLocalizer, deliveredBy);
-- - o motoboy do parceiro (ASSIGN_DRIVER: nome/veiculo/foto — o iFood NAO
--   expoe telefone nem placa);
-- - a linha do tempo append-only dos eventos DELIVERY do polling
--   ([{fullCode, at, metadata?}], max 50, dedupe por fullCode+at);
-- - financeiro v2: taxa de pagamento online estimada (paymentFeeCents +
--   paymentFeeBpsApplied, so em pedido prepago) e a FONTE do financeiro
--   (financeSource: 'ESTIMATE' local | 'PARTNER' conciliado no Financial v3).
--   Null = link anterior a feature; PARTNER nunca e rebaixado a ESTIMATE.
ALTER TABLE "ChannelOrderLink"
  ADD COLUMN "paymentFeeCents" INTEGER,
  ADD COLUMN "paymentFeeBpsApplied" INTEGER,
  ADD COLUMN "financeSource" TEXT,
  ADD COLUMN "pickupCode" TEXT,
  ADD COLUMN "customerPhoneLocalizer" TEXT,
  ADD COLUMN "deliveredBy" TEXT,
  ADD COLUMN "courierName" TEXT,
  ADD COLUMN "courierVehicleType" TEXT,
  ADD COLUMN "courierPhotoUrl" TEXT,
  ADD COLUMN "logisticsEvents" JSONB;

-- Logistica reversa: a entrega PROPRIA reportada ao parceiro via diario de
-- comandos. O caminho REST nao esta confirmado na doc — o adapter devolve
-- PERMANENT com IFOOD_LOGISTICS_PATH_UNCONFIRMED enquanto a homologacao nao
-- validar; o diario preserva a intencao auditada.
ALTER TYPE "ProviderCommandType" ADD VALUE 'REPORT_DRIVER_ASSIGNED';
ALTER TYPE "ProviderCommandType" ADD VALUE 'REPORT_DISPATCHED';
ALTER TYPE "ProviderCommandType" ADD VALUE 'REPORT_ARRIVED_AT_DESTINATION';

-- commissionBpsIfoodDelivery e paymentFeeBps sao parametros FINANCEIROS da
-- conexao, como commissionBps: congelados por pedido, nao mudam NADA do que a
-- fonte devolve. Sem esta exclusao, salvar qualquer um deles pelo painel
-- dispararia advance_integration_connection_revisions (bump de revisao, DRAFT
-- forcado, cursores zerados) — a conexao inteira cairia por uma edicao de
-- estimativa.
--
-- Esta lista e o ESPELHO SQL de OPERATIONAL_INTEGRATION_CONFIG_KEYS em
-- integration-connections.service.ts — os dois mudam juntos.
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
      'paymentFeeBps'
    ]::TEXT[]
    ELSE input
  END
$$;
