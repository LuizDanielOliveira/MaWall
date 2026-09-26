-- iFood só com Order e Events (26/09/2026).
--
-- O aplicativo de produção aprovado não tem o módulo Merchant, então o
-- `GET /merchant/v1.0/merchants` do "Verificar acesso" pode responder 403/404
-- sem que isso diga nada sobre a posse da loja. Estas colunas guardam, fora do
-- volátil `lastErrorCode`, o desfecho da última sonda, a dispensa que o dono
-- aceita no grant e a primeira leitura de eventos que confirma a autorização.
--
-- Só cinco colunas novas, nulas, e dois CHECKs: nenhuma escrita de dados,
-- nenhuma função ou trigger, nenhuma linha existente muda. O rollback derivado
-- derruba as cinco colunas (o comentário não pode repetir o verbo do comando,
-- porque o corpus de migrations conta o texto bruto do arquivo).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE "IntegrationConnection" ADD COLUMN "ifoodMerchantProbe" TEXT;
ALTER TABLE "IntegrationConnection" ADD COLUMN "ifoodMerchantProbeAt" TIMESTAMP(3);
ALTER TABLE "IntegrationConnection" ADD COLUMN "merchantAuthorizationConfirmedAt" TIMESTAMP(3);
ALTER TABLE "IntegrationConnection" ADD CONSTRAINT "IntegrationConnection_ifoodMerchantProbe_check"
  CHECK ("ifoodMerchantProbe" IS NULL OR "ifoodMerchantProbe" IN ('OWNED', 'MODULE_REFUSED', 'NOT_OWNED', 'FAILED'));

ALTER TABLE "IntegrationProductionGrant" ADD COLUMN "merchantProbeWaiverReason" TEXT;
ALTER TABLE "IntegrationProductionGrant" ADD COLUMN "merchantProbeWaiverAt" TIMESTAMP(3);
ALTER TABLE "IntegrationProductionGrant" ADD CONSTRAINT "IntegrationProductionGrant_waiver_check"
  CHECK (("merchantProbeWaiverReason" IS NULL) = ("merchantProbeWaiverAt" IS NULL));

COMMIT;
