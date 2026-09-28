-- O RECIBO DA CORRIDA, REVISAO A REVISAO (Entregas V3, subpasso 6.1).
--
-- O QUE ESTAVA ERRADO. O recibo do recolhimento morava num JSON da propria
-- corrida ("DeliveryRun"."collectionSummary") que cada recolhimento
-- REESCREVIA. A corrida recolhida com acerto pendente (caixa fechado, parada
-- nao recebida) e recolhida de novo quando o caixa abre: o segundo recibo
-- apagava as paradas, os eletronicos e os pagamentos do primeiro, e o id do
-- primeiro recibo deixava de ser encontravel — inclusive pela recuperacao do
-- proprio comando que o criou. O fechamento pelo caminho unitario (baixa de
-- parada, retorno) fechava a corrida sem deixar rastro no recibo.
--
-- GRAO: uma linha por FATO de dinheiro da corrida, na mesma transacao do fato
-- — recolhimento, acerto da pendencia, fechamento pelo caminho unitario e (a
-- partir do 6.5) correcao da contagem. A revisao DESCREVE dinheiro que ja foi
-- gravado em "ExternalPaymentRecord", na conta e na parada; ela nao move nada.
--
-- Aditiva e compativel com N-1: a versao anterior da aplicacao ignora a tabela
-- e a coluna nova (default 0); o JSON v1 continua sendo escrito por uma versao.
--
-- Rollback derivado: derrubar o gatilho, a funcao, a tabela e a coluna
-- "receiptSeq". Perde-se so o historico de revisoes: nenhum pagamento, conta ou
-- parada vive apenas aqui.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15min';

-- A ULTIMA revisao da corrida, sem join. Default constante: sem reescrita.
ALTER TABLE "DeliveryRun" ADD COLUMN "receiptSeq" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "DeliveryRun"
  ADD CONSTRAINT "DeliveryRun_receiptSeq_check"
  CHECK ("receiptSeq" >= 0) NOT VALID;
ALTER TABLE "DeliveryRun" VALIDATE CONSTRAINT "DeliveryRun_receiptSeq_check";

CREATE TABLE "DeliveryRunReceiptRevision" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "supersedesId" TEXT,
    "commandId" TEXT,
    "actorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settlement" TEXT NOT NULL,
    "settlementPendingReason" TEXT,
    "expectedCashCents" INTEGER,
    "countKind" TEXT NOT NULL,
    "countedCashCents" INTEGER,
    "differenceCents" INTEGER,
    "countReason" TEXT,
    "cashSalesCents" INTEGER NOT NULL,
    "changeFundCents" INTEGER,
    "prepaidCents" INTEGER NOT NULL,
    "electronicCents" INTEGER NOT NULL,
    "notReceivedCents" INTEGER NOT NULL,
    "cashRegisterIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "body" JSONB NOT NULL,

    CONSTRAINT "DeliveryRunReceiptRevision_pkey" PRIMARY KEY ("id")
);

-- Uma revisao nunca aponta para a corrida de outra loja: chave composta, e
-- RESTRICT — a corrida e historico de dinheiro, e o recibo dela tambem.
ALTER TABLE "DeliveryRunReceiptRevision"
  ADD CONSTRAINT "DeliveryRunReceiptRevision_tenantId_branchId_runId_fkey"
  FOREIGN KEY ("tenantId", "branchId", "runId")
  REFERENCES "DeliveryRun"("tenantId", "branchId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "DeliveryRunReceiptRevision"
  VALIDATE CONSTRAINT "DeliveryRunReceiptRevision_tenantId_branchId_runId_fkey";

-- A conta nao some com o recibo dela dentro: a mesma recusa da fatura e do
-- pagamento ("TENANT_DELETE_RESTRICTED_MODELS").
ALTER TABLE "DeliveryRunReceiptRevision"
  ADD CONSTRAINT "DeliveryRunReceiptRevision_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "DeliveryRunReceiptRevision"
  VALIDATE CONSTRAINT "DeliveryRunReceiptRevision_tenantId_fkey";

-- NULL NAO PASSA. Uma CHECK que da NULL e aceita pelo PostgreSQL (logica de
-- tres valores): nas CHECKs abaixo, toda comparacao com valor anulavel e
-- guardada por um `IS NULL OR` ou por um `IS NOT NULL AND` explicito, e
-- nenhuma delas da NULL para linha nenhuma.
--
-- A SEQUENCIA: 1..n, e so a primeira nao substitui ninguem.
ALTER TABLE "DeliveryRunReceiptRevision"
  ADD CONSTRAINT "DeliveryRunReceiptRevision_seq_check"
  CHECK ("seq" >= 1 AND (("seq" = 1) = ("supersedesId" IS NULL))) NOT VALID;
ALTER TABLE "DeliveryRunReceiptRevision"
  VALIDATE CONSTRAINT "DeliveryRunReceiptRevision_seq_check";

-- O QUE ACONTECEU, nomeado. O recolhimento, o acerto e a correcao sao
-- comandos do journal: o id do recibo E o id do comando, e e por ele que a
-- resposta perdida e recuperada — sem comando, nao ha o que recuperar. As
-- revisoes do caminho unitario (STOP_SETTLEMENT, STOP_CLOSURE) tem id proprio e
-- levam o `idempotencyKeyId` da baixa unitaria quando ha um, ou nenhum (retorno,
-- baixa paga no aplicativo).
ALTER TABLE "DeliveryRunReceiptRevision"
  ADD CONSTRAINT "DeliveryRunReceiptRevision_kind_check"
  CHECK (
    "kind" IN ('COLLECT', 'SETTLEMENT', 'STOP_SETTLEMENT', 'STOP_CLOSURE', 'COUNT_CORRECTION')
    AND (
      "kind" NOT IN ('COLLECT', 'SETTLEMENT', 'COUNT_CORRECTION')
      OR ("commandId" IS NOT NULL AND "commandId" = "id")
    )
  ) NOT VALID;
ALTER TABLE "DeliveryRunReceiptRevision"
  VALIDATE CONSTRAINT "DeliveryRunReceiptRevision_kind_check";

-- PENDENTE TEM MOTIVO, ACERTADO NAO TEM.
ALTER TABLE "DeliveryRunReceiptRevision"
  ADD CONSTRAINT "DeliveryRunReceiptRevision_settlement_check"
  CHECK (
    "settlement" IN ('SETTLED', 'PENDING')
    AND (("settlement" = 'PENDING') = ("settlementPendingReason" IS NOT NULL))
  ) NOT VALID;
ALTER TABLE "DeliveryRunReceiptRevision"
  VALIDATE CONSTRAINT "DeliveryRunReceiptRevision_settlement_check";

-- A CONTAGEM. Sem contagem (NONE, NOT_APPLICABLE) nao ha contado nem
-- diferenca — nunca "Contado R$ 0,00". Com contagem ha esperado e diferenca,
-- e a diferenca e SEMPRE contado - esperado: registrada, nunca ajustada. Todo
-- escritor que conta tem o esperado (o recolhimento, o acerto que carrega a
-- contagem, a correcao contra o esperado da cabeca).
ALTER TABLE "DeliveryRunReceiptRevision"
  ADD CONSTRAINT "DeliveryRunReceiptRevision_count_check"
  CHECK (
    "countKind" IN ('CONFIRMED_EXPECTED', 'COUNTED', 'NOT_APPLICABLE', 'CARRIED', 'CORRECTED', 'NONE')
    AND (("countKind" IN ('NONE', 'NOT_APPLICABLE')) = ("countedCashCents" IS NULL))
    AND ("differenceCents" IS NULL OR "countedCashCents" IS NOT NULL)
    AND (
      "countedCashCents" IS NULL
      OR (
        "expectedCashCents" IS NOT NULL
        AND "differenceCents" IS NOT NULL
        AND "differenceCents" = "countedCashCents" - "expectedCashCents"
      )
    )
    AND ("countReason" IS NULL OR char_length(btrim("countReason")) BETWEEN 1 AND 300)
  ) NOT VALID;
ALTER TABLE "DeliveryRunReceiptRevision"
  VALIDATE CONSTRAINT "DeliveryRunReceiptRevision_count_check";

-- Dinheiro por categoria, nunca negativo. A diferenca e a unica que pode ser.
ALTER TABLE "DeliveryRunReceiptRevision"
  ADD CONSTRAINT "DeliveryRunReceiptRevision_money_check"
  CHECK (
    "cashSalesCents" >= 0
    AND "prepaidCents" >= 0
    AND "electronicCents" >= 0
    AND "notReceivedCents" >= 0
    AND ("changeFundCents" IS NULL OR "changeFundCents" >= 0)
    AND ("expectedCashCents" IS NULL OR "expectedCashCents" >= 0)
    AND ("countedCashCents" IS NULL OR "countedCashCents" >= 0)
  ) NOT VALID;
ALTER TABLE "DeliveryRunReceiptRevision"
  VALIDATE CONSTRAINT "DeliveryRunReceiptRevision_money_check";

-- A composicao e um objeto de schema 2 (a chave existe), e a lista de caixas
-- existe.
ALTER TABLE "DeliveryRunReceiptRevision"
  ADD CONSTRAINT "DeliveryRunReceiptRevision_body_check"
  CHECK (
    jsonb_typeof("body") = 'object'
    AND ("body"->>'schema') IS NOT NULL
    AND "body"->>'schema' = '2'
    AND "cashRegisterIds" IS NOT NULL
  ) NOT VALID;
ALTER TABLE "DeliveryRunReceiptRevision"
  VALIDATE CONSTRAINT "DeliveryRunReceiptRevision_body_check";

-- DUAS VERDADES COLIDEM AQUI: dois escritores concorrentes contam o mesmo
-- `seq` e o segundo estoura; a transacao inteira dele volta.
CREATE UNIQUE INDEX "DeliveryRunReceiptRevision_run_seq_key"
  ON "DeliveryRunReceiptRevision"("tenantId", "branchId", "runId", "seq");

-- A recuperacao da resposta perdida: o recibo DO PROPRIO GESTO.
CREATE UNIQUE INDEX "DeliveryRunReceiptRevision_commandId_key"
  ON "DeliveryRunReceiptRevision"("commandId");

-- "Recolhimentos neste caixa" (6.4): filtro por caixa sem varrer a tabela.
CREATE INDEX "DeliveryRunReceiptRevision_cashRegisterIds_idx"
  ON "DeliveryRunReceiptRevision" USING GIN ("cashRegisterIds");

-- SO DE ACRESCIMO DE VERDADE. Um recibo que o proprio servico pode reescrever
-- nao prova nada — mesmo padrao (e mesmo motivo) de "ChannelFinanceLedgerEntry"
-- e "TenantFeatureFlagEvent".
CREATE FUNCTION "deny_delivery_run_receipt_revision_mutation"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $delivery_run_receipt_revision_append_only$
BEGIN
  RAISE EXCEPTION USING
    ERRCODE = '55000',
    MESSAGE = 'DeliveryRunReceiptRevision is append-only';
END;
$delivery_run_receipt_revision_append_only$;

CREATE TRIGGER "DeliveryRunReceiptRevision_append_only"
BEFORE UPDATE OR DELETE OR TRUNCATE ON "DeliveryRunReceiptRevision"
FOR EACH STATEMENT
EXECUTE FUNCTION "deny_delivery_run_receipt_revision_mutation"();

COMMENT ON TABLE "DeliveryRunReceiptRevision" IS
  'Append-only: o recibo da corrida, revisao a revisao, na transacao de cada fato de dinheiro';

COMMIT;
