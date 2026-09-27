-- A REVISAO DO PORTAL DO ENTREGADOR (Entregas V3 3.1, 27/09/2026). PARTE 2 DE
-- 2: as funcoes e os gatilhos. A tabela "CourierPortalRevision" e a coluna
-- `DeliveryOrder.attemptNo` ja entraram, commitadas, na migration anterior
-- (`20260927180000_courier_portal_revision`).
--
-- O QUE ENTRA: gatilhos de restricao ADIADOS (`DEFERRABLE INITIALLY DEFERRED`)
-- nas colunas que a vista do portal le: `DeliveryOrder`, `DeliveryRun`, `Bill`
-- (resolvida pelo `orderId` ate a entrega), `PublicOrderTicket` (idem) e
-- `Courier`. No COMMIT eles fazem `INSERT ... ON CONFLICT DO UPDATE SET
-- revision = revision + 1` na linha do entregador, e so isso: nenhum
-- `pg_notify`. Nada escuta ainda; o aviso de mudanca chega no subpasso 3.6,
-- junto com quem o escuta.
--
-- POR QUE ADIADO. A trava da linha de revisao so e tomada no COMMIT, depois de
-- toda trava de conta e de entrega que a transacao ja segura: ela nunca entra
-- num ciclo com a ordem conta -> entrega documentada no DeliveryService. E o
-- rollback (inteiro ou ate um savepoint) nao deixa revisao de pe.
--
-- UMA VEZ POR TRANSACAO E POR ENTREGADOR. O despacho de cinco paradas mexe em
-- cinco entregas, na corrida e no entregador; a revisao sobe UMA vez. A prova e
-- o `xmin` da linha de revisao: se ele e o xid desta transacao, ela ja subiu a
-- revisao e a segunda subida seria so ruido. A comparacao e em 32 bits
-- (`pg_current_xact_id()::xid`) e congelar a tupla NAO muda o `xmin` lido: no
-- PostgreSQL 18 a tupla congelada guarda o xid original e so ganha os bits de
-- congelamento. O unico erro possivel e uma linha de revisao que ficou 2^32
-- transacoes sem ser reescrita e cujo xid original e exatamente o xid da
-- transacao atual depois da volta do contador: essa transacao nao sobe a
-- revisao desse entregador (o evento seguinte sobe). Desprezivel.
--
-- DOIS ENTREGADORES NO MESMO EVENTO (reatribuicao, conta que troca de pedido):
-- as duas linhas sao travadas em ordem de chave, sempre a mesma, para que duas
-- reatribuicoes cruzadas (A->B e B->A) nao se esperem em ciclo.
--
-- O DEADLOCK QUE SOBRA (provado no drill PG18). Eventos SEPARADOS, de um
-- entregador cada, disparam no COMMIT na ordem em que foram enfileirados (a
-- ordem das escritas), e nao em ordem de chave. Duas transacoes que escrevem
-- linhas diferentes de dois entregadores em ordens opostas (T1: uma entrega de
-- B, depois uma de A; T2: outra de A, depois outra de B) podem entrar em
-- deadlock no COMMIT: T1 trava a revisao de B e espera a de A, T2 trava a de A
-- e espera a de B. O PostgreSQL derruba uma delas com 40P01; ela volta INTEIRA
-- (escritas e revisoes) e devolve o erro a quem chamou, e a outra commita.
--
-- O QUE FICA DE FORA DE PROPOSITO (V3-SYN09): GPS e presenca. `CourierRunToken`
-- (lastLatitude/lastLongitude/lastPositionAt/lastSeenAt/tracking*) e
-- `CourierDeliveryTrace` nao tem gatilho: a posicao evolui no seu proprio
-- ritmo (o portal usa `trackingRevision`) e nao pode invalidar dinheiro, pedido
-- ou permissao a cada batida.
--
-- A JANELA DO DEPLOY. `CREATE TRIGGER` pede SHARE ROW EXCLUSIVE em cada uma das
-- cinco tabelas e a segura ate o COMMIT: leitura passa, escrita espera. O
-- `lock_timeout` de 5 s (o mesmo das outras migrations do repositorio) limita
-- cada espera por trava: com um escritor segurando uma das tabelas por mais que
-- isso, o deploy falha com 55P03 e reverte todas as funcoes e gatilhos, em vez
-- de ficar esperando. Enquanto a migration espera, os escritores das tabelas
-- que ela ja travou esperam junto: no pior caso os da primeira somam as
-- esperas seguintes, cada uma abaixo de 5 s.
--
-- IDEMPOTENTE: funcoes com OR REPLACE e os gatilhos (que o PostgreSQL nao
-- aceita com OR REPLACE quando sao de restricao) criados so quando ausentes.
-- Depois de uma falha (e do `prisma migrate resolve --rolled-back` desta
-- migration), repetir o deploy e seguro.
--
-- VOLTA MANUAL (sem perder fato): DROP TRIGGER dos dez gatilhos abaixo e DROP
-- FUNCTION das seis funcoes. A tabela e a coluna sao da migration anterior.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Sobe a revisao de UM entregador, uma vez por transacao.
CREATE OR REPLACE FUNCTION courier_portal_bump(
  p_tenant_id TEXT,
  p_branch_id TEXT,
  p_courier_id TEXT
)
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
  IF p_tenant_id IS NULL OR p_branch_id IS NULL OR p_courier_id IS NULL THEN
    RETURN;
  END IF;
  INSERT INTO "CourierPortalRevision" AS current_revision
    ("tenantId", "branchId", "courierId", "revision", "updatedAt")
  VALUES (p_tenant_id, p_branch_id, p_courier_id, 1, CURRENT_TIMESTAMP)
  ON CONFLICT ("tenantId", "branchId", "courierId") DO UPDATE
    SET "revision" = current_revision."revision" + 1,
        "updatedAt" = CURRENT_TIMESTAMP
    WHERE current_revision.xmin <> pg_current_xact_id()::xid;
END;
$$;

-- Dois escopos no mesmo evento: sempre na mesma ordem de chave.
CREATE OR REPLACE FUNCTION courier_portal_bump_pair(
  a_tenant_id TEXT,
  a_branch_id TEXT,
  a_courier_id TEXT,
  b_tenant_id TEXT,
  b_branch_id TEXT,
  b_courier_id TEXT
)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
  a_key TEXT := CASE
    WHEN a_courier_id IS NULL THEN NULL
    ELSE a_tenant_id || ':' || a_branch_id || ':' || a_courier_id
  END;
  b_key TEXT := CASE
    WHEN b_courier_id IS NULL THEN NULL
    ELSE b_tenant_id || ':' || b_branch_id || ':' || b_courier_id
  END;
BEGIN
  IF b_key IS NULL OR b_key = a_key THEN
    PERFORM courier_portal_bump(a_tenant_id, a_branch_id, a_courier_id);
  ELSIF a_key IS NULL THEN
    PERFORM courier_portal_bump(b_tenant_id, b_branch_id, b_courier_id);
  ELSIF a_key COLLATE "C" < b_key COLLATE "C" THEN
    PERFORM courier_portal_bump(a_tenant_id, a_branch_id, a_courier_id);
    PERFORM courier_portal_bump(b_tenant_id, b_branch_id, b_courier_id);
  ELSE
    PERFORM courier_portal_bump(b_tenant_id, b_branch_id, b_courier_id);
    PERFORM courier_portal_bump(a_tenant_id, a_branch_id, a_courier_id);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION courier_portal_delivery_order_changed()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM courier_portal_bump(NEW."tenantId", NEW."branchId", NEW."courierId");
  ELSE
    PERFORM courier_portal_bump_pair(
      OLD."tenantId", OLD."branchId", OLD."courierId",
      NEW."tenantId", NEW."branchId", NEW."courierId"
    );
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION courier_portal_delivery_run_changed()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM courier_portal_bump(NEW."tenantId", NEW."branchId", NEW."courierId");
  ELSE
    PERFORM courier_portal_bump_pair(
      OLD."tenantId", OLD."branchId", OLD."courierId",
      NEW."tenantId", NEW."branchId", NEW."courierId"
    );
  END IF;
  RETURN NULL;
END;
$$;

-- Conta e ticket falam com o portal so pela ENTREGA do pedido. Sem entrega (a
-- conta do balcao, da retirada) a funcao sai sem tocar em revisao nenhuma; a
-- conta de mesa nem chega aqui, porque o WHEN do gatilho exige `orderId`.
CREATE OR REPLACE FUNCTION courier_portal_order_side_changed()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  new_courier_id TEXT;
  old_courier_id TEXT;
BEGIN
  IF NEW."orderId" IS NOT NULL THEN
    SELECT delivery."courierId" INTO new_courier_id
    FROM "DeliveryOrder" AS delivery
    WHERE delivery."tenantId" = NEW."tenantId"
      AND delivery."branchId" = NEW."branchId"
      AND delivery."orderId" = NEW."orderId";
  END IF;
  IF TG_OP = 'UPDATE'
    AND OLD."orderId" IS NOT NULL
    AND OLD."orderId" IS DISTINCT FROM NEW."orderId" THEN
    SELECT delivery."courierId" INTO old_courier_id
    FROM "DeliveryOrder" AS delivery
    WHERE delivery."tenantId" = OLD."tenantId"
      AND delivery."branchId" = OLD."branchId"
      AND delivery."orderId" = OLD."orderId";
  END IF;
  IF new_courier_id IS NULL AND old_courier_id IS NULL THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'INSERT' THEN
    PERFORM courier_portal_bump(NEW."tenantId", NEW."branchId", new_courier_id);
  ELSE
    PERFORM courier_portal_bump_pair(
      OLD."tenantId", OLD."branchId", old_courier_id,
      NEW."tenantId", NEW."branchId", new_courier_id
    );
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION courier_portal_courier_changed()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM courier_portal_bump(NEW."tenantId", NEW."branchId", NEW."id");
  ELSE
    PERFORM courier_portal_bump_pair(
      OLD."tenantId", OLD."branchId", OLD."id",
      NEW."tenantId", NEW."branchId", NEW."id"
    );
  END IF;
  RETURN NULL;
END;
$$;

-- OS GATILHOS. Um de INSERT e um de UPDATE por tabela: o de UPDATE compara o
-- antes e o depois das MESMAS colunas do `UPDATE OF`, e so enfileira o evento
-- quando alguma mudou de verdade (o PostgreSQL avalia o WHEN de um gatilho de
-- restricao na hora da escrita, nao no COMMIT). A lista de colunas e a lista do
-- que a vista do portal le; o contrato de inventario da integracao compara uma
-- com a outra.
DO $courier_portal_triggers$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = '"DeliveryOrder"'::regclass
      AND tgname = 'DeliveryOrder_courier_portal_insert'
  ) THEN
    CREATE CONSTRAINT TRIGGER "DeliveryOrder_courier_portal_insert"
    AFTER INSERT ON "DeliveryOrder"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    WHEN (NEW."courierId" IS NOT NULL)
    EXECUTE FUNCTION courier_portal_delivery_order_changed();
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = '"DeliveryOrder"'::regclass
      AND tgname = 'DeliveryOrder_courier_portal_update'
  ) THEN
    CREATE CONSTRAINT TRIGGER "DeliveryOrder_courier_portal_update"
    AFTER UPDATE OF
      "courierId", "runId", "attemptNo", "orderId", "code", "routeSeq",
      "status", "customerName", "phone", "addressLine", "neighborhood",
      "latitude", "longitude", "items", "totalCents", "deliveryFeeCents",
      "paymentStatus", "paymentMethod", "dispatchedAt", "arrivedAt",
      "courierReportedDeliveredAt", "courierReportedReturnAt", "deliveredAt",
      "settledAt", "returnedAt", "returnDueAt", "cancelledAt",
      "deliveryCode", "deliveryCodeReason", "deliveryCodeAttempts",
      "deliveryCodeVerifiedAt", "deliveryCodeWaivedAt",
      "courierDeclaredPaymentMethod", "courierDeclaredTenderedCents",
      "courierDeclaredAt", "distanceMeters", "plannedLegMeters",
      "returnDistanceMeters", "totalTravelMeters", "returnRouteDurationSec"
    ON "DeliveryOrder"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    WHEN (
      (OLD."courierId" IS NOT NULL OR NEW."courierId" IS NOT NULL)
      AND (
        OLD."courierId", OLD."runId", OLD."attemptNo", OLD."orderId",
        OLD."code", OLD."routeSeq", OLD."status", OLD."customerName",
        OLD."phone", OLD."addressLine", OLD."neighborhood", OLD."latitude",
        OLD."longitude", OLD."items", OLD."totalCents", OLD."deliveryFeeCents",
        OLD."paymentStatus", OLD."paymentMethod", OLD."dispatchedAt",
        OLD."arrivedAt", OLD."courierReportedDeliveredAt",
        OLD."courierReportedReturnAt", OLD."deliveredAt", OLD."settledAt",
        OLD."returnedAt", OLD."returnDueAt", OLD."cancelledAt",
        OLD."deliveryCode", OLD."deliveryCodeReason",
        OLD."deliveryCodeAttempts", OLD."deliveryCodeVerifiedAt",
        OLD."deliveryCodeWaivedAt", OLD."courierDeclaredPaymentMethod",
        OLD."courierDeclaredTenderedCents", OLD."courierDeclaredAt",
        OLD."distanceMeters", OLD."plannedLegMeters",
        OLD."returnDistanceMeters", OLD."totalTravelMeters",
        OLD."returnRouteDurationSec"
      ) IS DISTINCT FROM (
        NEW."courierId", NEW."runId", NEW."attemptNo", NEW."orderId",
        NEW."code", NEW."routeSeq", NEW."status", NEW."customerName",
        NEW."phone", NEW."addressLine", NEW."neighborhood", NEW."latitude",
        NEW."longitude", NEW."items", NEW."totalCents", NEW."deliveryFeeCents",
        NEW."paymentStatus", NEW."paymentMethod", NEW."dispatchedAt",
        NEW."arrivedAt", NEW."courierReportedDeliveredAt",
        NEW."courierReportedReturnAt", NEW."deliveredAt", NEW."settledAt",
        NEW."returnedAt", NEW."returnDueAt", NEW."cancelledAt",
        NEW."deliveryCode", NEW."deliveryCodeReason",
        NEW."deliveryCodeAttempts", NEW."deliveryCodeVerifiedAt",
        NEW."deliveryCodeWaivedAt", NEW."courierDeclaredPaymentMethod",
        NEW."courierDeclaredTenderedCents", NEW."courierDeclaredAt",
        NEW."distanceMeters", NEW."plannedLegMeters",
        NEW."returnDistanceMeters", NEW."totalTravelMeters",
        NEW."returnRouteDurationSec"
      )
    )
    EXECUTE FUNCTION courier_portal_delivery_order_changed();
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = '"DeliveryRun"'::regclass
      AND tgname = 'DeliveryRun_courier_portal_insert'
  ) THEN
    CREATE CONSTRAINT TRIGGER "DeliveryRun_courier_portal_insert"
    AFTER INSERT ON "DeliveryRun"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    EXECUTE FUNCTION courier_portal_delivery_run_changed();
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = '"DeliveryRun"'::regclass
      AND tgname = 'DeliveryRun_courier_portal_update'
  ) THEN
    CREATE CONSTRAINT TRIGGER "DeliveryRun_courier_portal_update"
    AFTER UPDATE OF
      "courierId", "dispatchedAt", "changeFundCents", "returnDueAt",
      "courierReportedReturnAt", "returnedAt", "collectedAt", "closedAt",
      "settlementPendingReason"
    ON "DeliveryRun"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    WHEN (
      (
        OLD."courierId", OLD."dispatchedAt", OLD."changeFundCents",
        OLD."returnDueAt", OLD."courierReportedReturnAt", OLD."returnedAt",
        OLD."collectedAt", OLD."closedAt", OLD."settlementPendingReason"
      ) IS DISTINCT FROM (
        NEW."courierId", NEW."dispatchedAt", NEW."changeFundCents",
        NEW."returnDueAt", NEW."courierReportedReturnAt", NEW."returnedAt",
        NEW."collectedAt", NEW."closedAt", NEW."settlementPendingReason"
      )
    )
    EXECUTE FUNCTION courier_portal_delivery_run_changed();
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = '"Bill"'::regclass
      AND tgname = 'Bill_courier_portal_insert'
  ) THEN
    CREATE CONSTRAINT TRIGGER "Bill_courier_portal_insert"
    AFTER INSERT ON "Bill"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    WHEN (NEW."orderId" IS NOT NULL)
    EXECUTE FUNCTION courier_portal_order_side_changed();
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = '"Bill"'::regclass
      AND tgname = 'Bill_courier_portal_update'
  ) THEN
    CREATE CONSTRAINT TRIGGER "Bill_courier_portal_update"
    AFTER UPDATE OF "orderId", "status", "totalCents", "paidCents"
    ON "Bill"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    WHEN (
      (OLD."orderId" IS NOT NULL OR NEW."orderId" IS NOT NULL)
      AND (
        OLD."orderId", OLD."status", OLD."totalCents", OLD."paidCents"
      ) IS DISTINCT FROM (
        NEW."orderId", NEW."status", NEW."totalCents", NEW."paidCents"
      )
    )
    EXECUTE FUNCTION courier_portal_order_side_changed();
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = '"PublicOrderTicket"'::regclass
      AND tgname = 'PublicOrderTicket_courier_portal_insert'
  ) THEN
    CREATE CONSTRAINT TRIGGER "PublicOrderTicket_courier_portal_insert"
    AFTER INSERT ON "PublicOrderTicket"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    WHEN (NEW."orderId" IS NOT NULL)
    EXECUTE FUNCTION courier_portal_order_side_changed();
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = '"PublicOrderTicket"'::regclass
      AND tgname = 'PublicOrderTicket_courier_portal_update'
  ) THEN
    CREATE CONSTRAINT TRIGGER "PublicOrderTicket_courier_portal_update"
    AFTER UPDATE OF
      "orderId", "paymentIntent", "cashTenderedCents", "cashChangeCents",
      "customerNote", "addressReference"
    ON "PublicOrderTicket"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    WHEN (
      (OLD."orderId" IS NOT NULL OR NEW."orderId" IS NOT NULL)
      AND (
        OLD."orderId", OLD."paymentIntent", OLD."cashTenderedCents",
        OLD."cashChangeCents", OLD."customerNote", OLD."addressReference"
      ) IS DISTINCT FROM (
        NEW."orderId", NEW."paymentIntent", NEW."cashTenderedCents",
        NEW."cashChangeCents", NEW."customerNote", NEW."addressReference"
      )
    )
    EXECUTE FUNCTION courier_portal_order_side_changed();
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = '"Courier"'::regclass
      AND tgname = 'Courier_courier_portal_insert'
  ) THEN
    CREATE CONSTRAINT TRIGGER "Courier_courier_portal_insert"
    AFTER INSERT ON "Courier"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    EXECUTE FUNCTION courier_portal_courier_changed();
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = '"Courier"'::regclass
      AND tgname = 'Courier_courier_portal_update'
  ) THEN
    CREATE CONSTRAINT TRIGGER "Courier_courier_portal_update"
    AFTER UPDATE OF
      "name", "status", "isActive", "payModel", "payFixedCents",
      "payPerKmCents", "payPercentBps", "payZoneCents"
    ON "Courier"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    WHEN (
      (
        OLD."name", OLD."status", OLD."isActive", OLD."payModel",
        OLD."payFixedCents", OLD."payPerKmCents", OLD."payPercentBps",
        OLD."payZoneCents"
      ) IS DISTINCT FROM (
        NEW."name", NEW."status", NEW."isActive", NEW."payModel",
        NEW."payFixedCents", NEW."payPerKmCents", NEW."payPercentBps",
        NEW."payZoneCents"
      )
    )
    EXECUTE FUNCTION courier_portal_courier_changed();
  END IF;
END;
$courier_portal_triggers$;

COMMIT;
