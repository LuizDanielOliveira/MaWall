-- O REPLANEJAMENTO ACORDA O PORTAL (Entregas V3 5.5, 28/09/2026).
--
-- O replanejamento aplicado pela loja grava uma revisao nova do plano: sobe
-- `DeliveryRun.planRevision` e carimba `DeliveryOrder.legPlanRevision` em cada
-- parada que continua na corrida, junto com a perna nova (origem, alvo,
-- tracado, duracao). Nenhuma dessas colunas e observada pelos gatilhos da
-- revisao do portal do 3.1 (`20260927180100_courier_portal_revision_triggers`),
-- e o replanejamento nem sempre muda uma coluna observada: tirar a parada B de
-- A -> B -> C pode deixar o `routeSeq` de C igual. Sem isto o portal so veria a
-- rota nova na proxima leitura de 60 s.
--
-- O QUE ENTRA: dois gatilhos de restricao NOVOS, ADIADOS, um em cada tabela,
-- que chamam as MESMAS funcoes do 3.1 (`courier_portal_delivery_order_changed`
-- e `courier_portal_delivery_run_changed`). Nenhuma funcao nova ou trocada:
-- a subida continua uma vez por transacao e por entregador (o filtro por `xmin`
-- de `courier_portal_bump`) e o aviso do 3.6 sai so no COMMIT. O despacho, que
-- ja sobe a revisao pelo `status`, nao sobe duas vezes.
--
-- POR QUE GATILHOS NOVOS E NAO A LISTA DOS ANTIGOS. Trocar a lista de colunas
-- de um gatilho existente e DROP + CREATE: o DROP TRIGGER pede ACCESS EXCLUSIVE
-- e travaria as leituras da central e do portal durante o deploy. Um CREATE
-- TRIGGER a mais pede SHARE ROW EXCLUSIVE: leitura passa, escrita espera.
--
-- O QUE FICA DE FORA DE PROPOSITO. O recebido e a ciencia do portal
-- (`DeliveryRunPlanRevision.portalReceivedAt`/`portalAcknowledgedAt`, 5.7)
-- nao sobem a revisao: essa tabela nao tem gatilho. As previas tambem nao: o
-- preview so escreve em `DeliveryRunPlanRevision`.
--
-- A JANELA DO DEPLOY. `CREATE TRIGGER` pede SHARE ROW EXCLUSIVE em
-- `DeliveryOrder` e depois em `DeliveryRun`, e segura as duas ate o COMMIT:
-- leitura passa, escrita espera. O `lock_timeout` de 5 s limita cada espera:
-- com um escritor segurando uma das tabelas por mais que isso, o deploy falha
-- com 55P03 e nada fica de pe. Enquanto a migration espera `DeliveryRun`, os
-- escritores de `DeliveryOrder` (ja travada) esperam junto, no maximo esses
-- 5 s.
--
-- IDEMPOTENTE: os gatilhos sao criados so quando ausentes (o PostgreSQL nao
-- aceita OR REPLACE em gatilho de restricao). Depois de uma falha (e do
-- `prisma migrate resolve --rolled-back` desta migration), repetir o deploy e
-- seguro.
--
-- VOLTA MANUAL (sem perder fato): DROP TRIGGER dos dois gatilhos abaixo. As
-- colunas sao da `20260928100000_plano_da_corrida`; as funcoes, do 3.1.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $courier_portal_plan_triggers$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = '"DeliveryOrder"'::regclass
      AND tgname = 'DeliveryOrder_courier_portal_plan_update'
  ) THEN
    CREATE CONSTRAINT TRIGGER "DeliveryOrder_courier_portal_plan_update"
    AFTER UPDATE OF "legPlanRevision"
    ON "DeliveryOrder"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    WHEN (
      (OLD."courierId" IS NOT NULL OR NEW."courierId" IS NOT NULL)
      AND OLD."legPlanRevision" IS DISTINCT FROM NEW."legPlanRevision"
    )
    EXECUTE FUNCTION courier_portal_delivery_order_changed();
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = '"DeliveryRun"'::regclass
      AND tgname = 'DeliveryRun_courier_portal_plan_update'
  ) THEN
    CREATE CONSTRAINT TRIGGER "DeliveryRun_courier_portal_plan_update"
    AFTER UPDATE OF "planRevision"
    ON "DeliveryRun"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    WHEN (OLD."planRevision" IS DISTINCT FROM NEW."planRevision")
    EXECUTE FUNCTION courier_portal_delivery_run_changed();
  END IF;
END
$courier_portal_plan_triggers$;

COMMIT;
