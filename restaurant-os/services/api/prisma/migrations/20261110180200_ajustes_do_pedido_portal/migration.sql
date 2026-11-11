-- AJUSTES DO PEDIDO, passo 3 (11/11/2026): o portal do entregador passou a
-- ler `DeliveryOrder.quotedFeeCents` (decisao do dono: no modelo "% da taxa",
-- o entregador ganha sobre a taxa COTADA, nao sobre a cobrada). Toda coluna
-- que a vista do portal le precisa mover a revisao do portal quando muda —
-- o contrato de `courier-portal-revision.integration.spec.ts`.
--
-- Mesmo padrao de `20260928140000_revisao_do_plano_no_portal`: um gatilho A
-- MAIS, que chama a MESMA funcao (`courier_portal_delivery_order_changed`).
-- Nenhuma funcao nova ou trocada; nenhum gatilho existente e recriado (o DROP
-- pediria ACCESS EXCLUSIVE). CREATE TRIGGER pede SHARE ROW EXCLUSIVE: leitura
-- passa, escrita espera o instante do CREATE. A coluna so e escrita na
-- criacao da entrega (o gatilho de INSERT ja cobre); este e a rede para uma
-- correcao futura.
--
-- VOLTA MANUAL: DROP TRIGGER "DeliveryOrder_courier_portal_quote_update".
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $courier_portal_quote_trigger$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = '"DeliveryOrder"'::regclass
      AND tgname = 'DeliveryOrder_courier_portal_quote_update'
  ) THEN
    CREATE CONSTRAINT TRIGGER "DeliveryOrder_courier_portal_quote_update"
    AFTER UPDATE OF "quotedFeeCents"
    ON "DeliveryOrder"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    WHEN (
      (OLD."courierId" IS NOT NULL OR NEW."courierId" IS NOT NULL)
      AND OLD."quotedFeeCents" IS DISTINCT FROM NEW."quotedFeeCents"
    )
    EXECUTE FUNCTION courier_portal_delivery_order_changed();
  END IF;
END
$courier_portal_quote_trigger$;

COMMIT;
