-- AS OCORRENCIAS DA ENTREGA E A TENTATIVA ENCERRADA (Entregas V3, subpassos
-- 4.4 e 4.5, 28/09/2026).
--
-- O QUE FALTAVA. "Tive um problema" nao tinha onde morar: cliente ausente,
-- endereco errado, mercadoria que precisa voltar, pagamento em conflito com um
-- Pix que chegou depois. A unica pendencia que o sistema conhecia era o "nao
-- recebido" do Recolher, e a regra "so volta com tudo entregue" obrigava uma
-- entrega falsa para a moto poder voltar com a comida.
--
-- O QUE ENTRA, tudo aditivo e sem reescrever linha nenhuma:
--
--   1. "DeliveryIncident": UMA ocorrencia por (entrega, tentativa, tipo)
--      ATIVA — o indice unico parcial abaixo e o que faz o segundo relato do
--      mesmo tipo virar repeticao em vez de outra linha (INC05). Congela a
--      corrida, a tentativa e o entregador do relato: a evidencia sobrevive a
--      desatribuicao e ao redespacho. Notificada, vista e resolvida sao tres
--      carimbos separados; nenhum implica o outro.
--   2. "DeliveryIncidentEntry": o fio, so de acrescimo por contrato de codigo.
--      O texto livre (nota do motoboy, instrucao da loja) mora aqui e na linha
--      da ocorrencia, nunca em EventStore ou outbox (D10).
--   3. "DeliveryOrder"."attemptEndedAt"/"attemptEndedBy"/
--      "attemptEndIncidentId": a loja autorizou a volta da mercadoria; a parada
--      continua DISPATCHED (a comida esta na moto) ate o Recolher recebe-la.
--      Colunas NULAS, sem default e sem CHECK: acrescenta-las e so catalogo, e
--      nenhuma varredura da tabela acontece sob a trava.
--   4. Dois gatilhos de restricao ADIADOS na tabela NOVA, que sobem a revisao
--      do portal do entregador no COMMIT (a mesma `courier_portal_bump` do 3.1,
--      com o aviso do 3.6). A instrucao da loja, a ciencia e a resolucao chegam
--      ao celular pelo mesmo canal das outras mudancas. `instructionFetchedAt`
--      e `seenBy` ficam FORA da lista observada: o portal carimba a leitura da
--      instrucao, e observa-la faria a leitura acordar o proprio portal.
--
-- A ORDEM DAS TRAVAS NO DEPLOY. As tabelas novas e as chaves compostas para a
-- entrega vem primeiro (a chave pede SHARE ROW EXCLUSIVE em "DeliveryOrder",
-- que deixa a leitura passar); as colunas da entrega vem POR ULTIMO, logo antes
-- do COMMIT: o ACCESS EXCLUSIVE que o ADD COLUMN pede fica de pe so o instante
-- do catalogo, nunca enquanto outra trava espera. `lock_timeout` de 5 s como
-- as outras migrations: uma espera maior falha com 55P03 e nada muda.
--
-- IDEMPOTENTE: funcao com OR REPLACE e gatilhos criados so quando ausentes; o
-- resto vive dentro do mesmo BEGIN/COMMIT e volta inteiro numa falha.
--
-- VOLTA MANUAL (sem perder fato de dinheiro): DROP TRIGGER dos dois gatilhos,
-- DROP FUNCTION courier_portal_delivery_incident_changed, DROP TABLE
-- "DeliveryIncidentEntry" e "DeliveryIncident". As tres colunas da entrega
-- podem ficar: sao nulas e o codigo anterior nao as le.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15min';

CREATE TABLE "DeliveryIncident" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "deliveryId" TEXT,
    "runId" TEXT,
    "attemptNo" INTEGER NOT NULL,
    "courierId" TEXT,
    "kind" TEXT NOT NULL,
    "reasonCode" TEXT,
    "note" TEXT,
    "requestedAction" TEXT,
    "source" TEXT NOT NULL,
    "reportedBy" TEXT NOT NULL,
    "intentId" TEXT,
    "status" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "goodsCustody" TEXT,
    "notifiedAt" TIMESTAMP(3),
    "seenAt" TIMESTAMP(3),
    "seenBy" TEXT,
    "instruction" TEXT,
    "instructionSeq" INTEGER NOT NULL DEFAULT 0,
    "instructionAt" TIMESTAMP(3),
    "instructionBy" TEXT,
    "instructionFetchedAt" TIMESTAMP(3),
    "instructionAckAt" TIMESTAMP(3),
    "resolution" TEXT,
    "resolutionRef" JSONB,
    "routedTo" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "resolvedBy" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DeliveryIncident_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DeliveryIncidentEntry" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "incidentId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "body" TEXT,
    "data" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeliveryIncidentEntry_pkey" PRIMARY KEY ("id")
);

-- A chave composta que as entradas do fio e a entrega usam.
CREATE UNIQUE INDEX "DeliveryIncident_tenantId_branchId_id_key"
  ON "DeliveryIncident"("tenantId", "branchId", "id");

-- A ocorrencia nunca aponta para a entrega de outra loja: chave composta e
-- RESTRICT (e evidencia do que aconteceu naquela porta). Nula na ocorrencia
-- de nivel corrida (`COURIER_UNABLE`), que a CHECK de alvo amarra ao tipo.
ALTER TABLE "DeliveryIncident"
  ADD CONSTRAINT "DeliveryIncident_tenantId_branchId_deliveryId_fkey"
  FOREIGN KEY ("tenantId", "branchId", "deliveryId")
  REFERENCES "DeliveryOrder"("tenantId", "branchId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "DeliveryIncident"
  VALIDATE CONSTRAINT "DeliveryIncident_tenantId_branchId_deliveryId_fkey";

-- O fio pertence a ocorrencia da MESMA loja; RESTRICT como ela.
ALTER TABLE "DeliveryIncidentEntry"
  ADD CONSTRAINT "DeliveryIncidentEntry_tenantId_branchId_incidentId_fkey"
  FOREIGN KEY ("tenantId", "branchId", "incidentId")
  REFERENCES "DeliveryIncident"("tenantId", "branchId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "DeliveryIncidentEntry"
  VALIDATE CONSTRAINT "DeliveryIncidentEntry_tenantId_branchId_incidentId_fkey";

-- NULL NAO PASSA. Uma CHECK que da NULL e aceita pelo PostgreSQL (logica de
-- tres valores): toda comparacao abaixo e guardada por `IS NOT NULL AND` ou
-- por `IS NULL OR` explicito, mesmo nas colunas NOT NULL — a CHECK nao pode
-- depender de o NOT NULL continuar la.
--
-- O VOCABULARIO: tipo, origem, estado e severidade das listas de
-- `delivery-incident.ts`.
ALTER TABLE "DeliveryIncident"
  ADD CONSTRAINT "DeliveryIncident_vocabulary_check"
  CHECK (
    "kind" IS NOT NULL
    AND "kind" IN (
      'CUSTOMER_ABSENT', 'WRONG_ADDRESS', 'ACCESS_BLOCKED', 'ORDER_PROBLEM',
      'PAYMENT_PROBLEM', 'COURIER_UNABLE', 'PAYMENT_NOT_RECEIVED',
      'PAYMENT_PARTIAL', 'PAYMENT_CONFLICT', 'STORE_CANCELLED_IN_ROUTE'
    )
    AND "source" IS NOT NULL
    AND "source" IN ('COURIER', 'OPERATOR', 'SYSTEM')
    AND "status" IS NOT NULL
    AND "status" IN ('OPEN', 'IN_REVIEW', 'ROUTED', 'RESOLVED', 'VOID')
    AND "severity" IS NOT NULL
    AND "severity" IN ('INFO', 'WARNING', 'CRITICAL')
    AND ("reasonCode" IS NULL OR "reasonCode" IN (
      'ITEM_MISSING', 'WRONG_ITEM', 'DAMAGED', 'CUSTOMER_REFUSED',
      'CARD_DECLINED', 'CUSTOMER_CLAIMS_PAID_ONLINE', 'PAY_LATER',
      'NO_CHANGE', 'OTHER'
    ))
    AND ("requestedAction" IS NULL
      OR "requestedAction" IN ('REFUND', 'REDELIVER', 'DISCARD'))
    AND ("goodsCustody" IS NULL
      OR "goodsCustody" IN ('WITH_COURIER', 'RETURNED_TO_STORE'))
    AND ("routedTo" IS NULL
      OR "routedTo" IN ('BILLS', 'INVENTORY', 'ORDERS', 'CHANNEL'))
  ) NOT VALID;
ALTER TABLE "DeliveryIncident"
  VALIDATE CONSTRAINT "DeliveryIncident_vocabulary_check";

-- O ALVO: so `COURIER_UNABLE` e da corrida (sem entrega), e ele exige a
-- corrida. A tentativa e o numero da saida (0 = legado, como na entrega).
ALTER TABLE "DeliveryIncident"
  ADD CONSTRAINT "DeliveryIncident_target_check"
  CHECK (
    "kind" IS NOT NULL
    AND (("deliveryId" IS NULL) = ("kind" = 'COURIER_UNABLE'))
    AND ("deliveryId" IS NOT NULL OR "runId" IS NOT NULL)
    AND "attemptNo" IS NOT NULL
    AND "attemptNo" >= 0
  ) NOT VALID;
ALTER TABLE "DeliveryIncident"
  VALIDATE CONSTRAINT "DeliveryIncident_target_check";

-- QUEM RELATOU. O motoboy sempre com a intencao do gesto (INC05); o texto
-- livre dele tem teto de 140.
ALTER TABLE "DeliveryIncident"
  ADD CONSTRAINT "DeliveryIncident_report_check"
  CHECK (
    "reportedBy" IS NOT NULL
    AND char_length(btrim("reportedBy")) BETWEEN 1 AND 200
    AND "source" IS NOT NULL
    AND ("source" <> 'COURIER' OR "intentId" IS NOT NULL)
    AND ("intentId" IS NULL OR char_length("intentId") BETWEEN 8 AND 128)
    AND ("note" IS NULL OR char_length("note") BETWEEN 1 AND 140)
  ) NOT VALID;
ALTER TABLE "DeliveryIncident"
  VALIDATE CONSTRAINT "DeliveryIncident_report_check";

-- A CIENCIA (D5): hora e autor andam juntos.
ALTER TABLE "DeliveryIncident"
  ADD CONSTRAINT "DeliveryIncident_seen_check"
  CHECK (
    ("seenAt" IS NULL AND "seenBy" IS NULL)
    OR ("seenAt" IS NOT NULL AND "seenBy" IS NOT NULL)
  ) NOT VALID;
ALTER TABLE "DeliveryIncident"
  VALIDATE CONSTRAINT "DeliveryIncident_seen_check";

-- A INSTRUCAO: texto de 3 a 280, numerada a partir de 1; sem instrucao nao ha
-- leitura nem "Entendi" para carimbar.
ALTER TABLE "DeliveryIncident"
  ADD CONSTRAINT "DeliveryIncident_instruction_check"
  CHECK (
    "instructionSeq" IS NOT NULL
    AND "instructionSeq" >= 0
    AND (
      (
        "instruction" IS NULL
        AND "instructionAt" IS NULL
        AND "instructionBy" IS NULL
        AND "instructionFetchedAt" IS NULL
        AND "instructionAckAt" IS NULL
        AND "instructionSeq" = 0
      )
      OR (
        "instruction" IS NOT NULL
        AND char_length(btrim("instruction")) BETWEEN 3 AND 280
        AND "instructionAt" IS NOT NULL
        AND "instructionBy" IS NOT NULL
        AND "instructionSeq" >= 1
      )
    )
  ) NOT VALID;
ALTER TABLE "DeliveryIncident"
  VALIDATE CONSTRAINT "DeliveryIncident_instruction_check";

-- O DESFECHO: resolvida tem resolucao, hora e autor, e so ela os tem;
-- encaminhada tem o destino. A resolucao e da lista.
ALTER TABLE "DeliveryIncident"
  ADD CONSTRAINT "DeliveryIncident_resolution_check"
  CHECK (
    "status" IS NOT NULL
    AND "version" IS NOT NULL
    AND "version" >= 0
    AND (
      (
        "status" = 'RESOLVED'
        AND "resolution" IS NOT NULL
        AND "resolution" IN (
          'RETRY_NOW', 'RETURN_TO_STORE', 'NO_ACTION', 'CLOSE_WITH_EVIDENCE',
          'ADDRESS_CORRECTED', 'CANCELLED', 'DELIVERED', 'PAYMENT_SETTLED'
        )
        AND "resolvedAt" IS NOT NULL
        AND "resolvedBy" IS NOT NULL
      )
      OR (
        "status" <> 'RESOLVED'
        AND "resolution" IS NULL
        AND "resolvedAt" IS NULL
        AND "resolvedBy" IS NULL
      )
    )
    AND ("status" <> 'ROUTED' OR "routedTo" IS NOT NULL)
    AND ("resolutionRef" IS NULL OR jsonb_typeof("resolutionRef") = 'object')
  ) NOT VALID;
ALTER TABLE "DeliveryIncident"
  VALIDATE CONSTRAINT "DeliveryIncident_resolution_check";

-- O FIO: numerado a partir de 1 por ocorrencia, do vocabulario do contrato.
ALTER TABLE "DeliveryIncidentEntry"
  ADD CONSTRAINT "DeliveryIncidentEntry_entry_check"
  CHECK (
    "seq" IS NOT NULL
    AND "seq" >= 1
    AND "type" IS NOT NULL
    AND "type" IN (
      'REPORTED', 'REPEATED', 'NOTIFIED', 'SEEN', 'INSTRUCTION',
      'INSTRUCTION_FETCHED', 'COURIER_ACK', 'ROUTED', 'ADDRESS_CORRECTED',
      'RESOLVED', 'AUTO_RESOLVED'
    )
    AND "actor" IS NOT NULL
    AND char_length(btrim("actor")) BETWEEN 1 AND 200
    AND ("body" IS NULL OR char_length("body") BETWEEN 1 AND 280)
    AND ("data" IS NULL OR jsonb_typeof("data") = 'object')
  ) NOT VALID;
ALTER TABLE "DeliveryIncidentEntry"
  VALIDATE CONSTRAINT "DeliveryIncidentEntry_entry_check";

-- UMA ATIVA POR (entrega, tentativa, tipo) — e por (corrida, tipo) na de nivel
-- corrida. O segundo relato do mesmo tipo colide aqui e vira `REPEATED` na que
-- ja existe (INC05); depois de resolvida, um relato novo pode abrir outra.
CREATE UNIQUE INDEX "DeliveryIncident_active_stop_key"
  ON "DeliveryIncident"("tenantId", "branchId", "deliveryId", "attemptNo", "kind")
  WHERE "status" IN ('OPEN', 'IN_REVIEW', 'ROUTED') AND "deliveryId" IS NOT NULL;

CREATE UNIQUE INDEX "DeliveryIncident_active_run_key"
  ON "DeliveryIncident"("tenantId", "branchId", "runId", "kind")
  WHERE "status" IN ('OPEN', 'IN_REVIEW', 'ROUTED') AND "deliveryId" IS NULL;

-- A MESMA INTENCAO NUNCA ABRE DUAS (nula nas do sistema e do operador).
CREATE UNIQUE INDEX "DeliveryIncident_intent_key"
  ON "DeliveryIncident"("tenantId", "branchId", "intentId");

CREATE INDEX "DeliveryIncident_tenantId_branchId_status_idx"
  ON "DeliveryIncident"("tenantId", "branchId", "status");
CREATE INDEX "DeliveryIncident_tenantId_branchId_deliveryId_idx"
  ON "DeliveryIncident"("tenantId", "branchId", "deliveryId");
CREATE INDEX "DeliveryIncident_tenantId_branchId_runId_idx"
  ON "DeliveryIncident"("tenantId", "branchId", "runId");
CREATE INDEX "DeliveryIncident_tenantId_branchId_courierId_goodsCustody_idx"
  ON "DeliveryIncident"("tenantId", "branchId", "courierId", "goodsCustody");

CREATE UNIQUE INDEX "DeliveryIncidentEntry_seq_key"
  ON "DeliveryIncidentEntry"("tenantId", "branchId", "incidentId", "seq");

COMMENT ON TABLE "DeliveryIncident" IS
  'Ocorrencia da entrega (Tive um problema): relato, ciencia, instrucao e desfecho; a entrega so muda estado operacional';
COMMENT ON TABLE "DeliveryIncidentEntry" IS
  'Fio da ocorrencia, so de acrescimo; o texto livre mora aqui e nunca em evento ou outbox';

-- A REVISAO DO PORTAL: a ocorrencia fala com o celular do entregador que ela
-- congelou (`courierId`). Mesmo corpo das funcoes do 3.1 para "DeliveryRun":
-- INSERT sobe um; UPDATE sobe o antigo e o novo em ordem de chave.
CREATE OR REPLACE FUNCTION courier_portal_delivery_incident_changed()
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

-- As colunas observadas sao EXATAMENTE as que a vista do portal le da
-- ocorrencia (o contrato de inventario do 3.1 compara as duas listas), com
-- `version` (o relato repetido so muda ela). Fora, de proposito:
-- `instructionFetchedAt` (a propria leitura do portal o carimba), `seenBy`,
-- `instructionBy`, `resolvedBy`, `resolutionRef`, `routedTo`, o texto do
-- relato e `updatedAt`.
--
-- A ENTREGA NAO GANHA COLUNA OBSERVADA: `attemptEndedAt` fica fora do gatilho
-- da "DeliveryOrder" (recria-lo pediria DROP TRIGGER na tabela mais quente). O
-- portal le o fim da tentativa pela OCORRENCIA que o autorizou, e toda escrita
-- de `attemptEndedAt` acontece na mesma transacao de uma escrita observada: a
-- ocorrencia resolvida com `RETURN_TO_STORE`, ou o status da entrega (o
-- "Concluir", o Recolher que devolve a parada a fila, o cancelamento).
DO $delivery_incident_triggers$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = '"DeliveryIncident"'::regclass
      AND tgname = 'DeliveryIncident_courier_portal_insert'
  ) THEN
    CREATE CONSTRAINT TRIGGER "DeliveryIncident_courier_portal_insert"
    AFTER INSERT ON "DeliveryIncident"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    WHEN (NEW."courierId" IS NOT NULL)
    EXECUTE FUNCTION courier_portal_delivery_incident_changed();
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = '"DeliveryIncident"'::regclass
      AND tgname = 'DeliveryIncident_courier_portal_update'
  ) THEN
    CREATE CONSTRAINT TRIGGER "DeliveryIncident_courier_portal_update"
    AFTER UPDATE OF
      "courierId", "deliveryId", "runId", "attemptNo", "kind", "intentId",
      "status", "notifiedAt", "seenAt", "instruction", "instructionSeq",
      "instructionAt", "instructionAckAt", "resolution", "resolvedAt",
      "goodsCustody", "version"
    ON "DeliveryIncident"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    WHEN (
      (OLD."courierId" IS NOT NULL OR NEW."courierId" IS NOT NULL)
      AND (
        OLD."courierId", OLD."deliveryId", OLD."runId", OLD."attemptNo",
        OLD."kind", OLD."intentId", OLD."status", OLD."notifiedAt",
        OLD."seenAt", OLD."instruction", OLD."instructionSeq",
        OLD."instructionAt", OLD."instructionAckAt", OLD."resolution",
        OLD."resolvedAt", OLD."goodsCustody", OLD."version"
      ) IS DISTINCT FROM (
        NEW."courierId", NEW."deliveryId", NEW."runId", NEW."attemptNo",
        NEW."kind", NEW."intentId", NEW."status", NEW."notifiedAt",
        NEW."seenAt", NEW."instruction", NEW."instructionSeq",
        NEW."instructionAt", NEW."instructionAckAt", NEW."resolution",
        NEW."resolvedAt", NEW."goodsCustody", NEW."version"
      )
    )
    EXECUTE FUNCTION courier_portal_delivery_incident_changed();
  END IF;
END;
$delivery_incident_triggers$;

-- POR ULTIMO, as tres colunas da entrega: so catalogo (nulas, sem default),
-- com o ACCESS EXCLUSIVE de pe apenas ate o COMMIT logo abaixo.
ALTER TABLE "DeliveryOrder" ADD COLUMN "attemptEndedAt" TIMESTAMP(3);
ALTER TABLE "DeliveryOrder" ADD COLUMN "attemptEndedBy" TEXT;
ALTER TABLE "DeliveryOrder" ADD COLUMN "attemptEndIncidentId" TEXT;

COMMIT;
