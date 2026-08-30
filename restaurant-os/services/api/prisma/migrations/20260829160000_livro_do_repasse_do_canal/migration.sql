-- LIVRO DO REPASSE DO CANAL — a memoria que a conciliacao nao tinha.
--
-- O QUE ESTAVA ERRADO. `ChannelFinanceReconciliationService` sobrescrevia
-- "commissionCents"/"paymentFeeCents"/"deliveryFeeCents"/"netCents" do
-- "ChannelOrderLink" com os numeros do Financial v3 do parceiro. O valor
-- anterior — a nossa estimativa, ou o que o proprio parceiro tinha dito na
-- rodada passada — desaparecia sem rastro: nem auditoria, nem log. Quando o
-- repasse nao bate, a pergunta e exatamente "o que ele nos disse ontem?", e a
-- unica resposta possivel era acreditar no numero de agora.
--
-- GRAO: uma linha por ESCRITA da conciliacao, com o antes e o depois. Rodada
-- que nao muda nada nao escreve nada (a conciliacao ja era idempotente), entao
-- a altura do livro e o numero de vezes que o dinheiro daquele pedido mudou de
-- opiniao — nao o numero de rodadas.
--
-- SEM CHAVE ESTRANGEIRA para "ChannelOrderLink" nem para
-- "IntegrationConnection", de proposito e pelo mesmo motivo de
-- "IfoodApiUsageDaily": as duas apagam em CASCADE, e e justamente depois de
-- desligar uma integracao (ou de o vinculo sumir) que alguem precisa saber
-- quanto o parceiro disse que ia repassar.
--
-- Aditiva e compativel com N-1: a versao anterior da aplicacao ignora a tabela.

CREATE TABLE "ChannelFinanceLedgerEntry" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "executionRevision" INTEGER NOT NULL DEFAULT 1,
    "channelOrderLinkId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "source" TEXT NOT NULL,
    "windowBegin" TEXT NOT NULL,
    "windowEnd" TEXT NOT NULL,
    "previousCommissionCents" INTEGER,
    "previousPaymentFeeCents" INTEGER,
    "previousDeliveryFeeCents" INTEGER,
    "previousNetCents" INTEGER,
    "previousFinanceSource" TEXT,
    "commissionCents" INTEGER,
    "paymentFeeCents" INTEGER,
    "deliveryFeeCents" INTEGER,
    "netCents" INTEGER,
    "netDeltaCents" INTEGER,
    "observedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChannelFinanceLedgerEntry_pkey" PRIMARY KEY ("id")
);

-- A sequencia comeca em 1 e nao tem buraco por acidente: o servico grava
-- `count + 1` dentro da mesma transacao da escrita do vinculo.
ALTER TABLE "ChannelFinanceLedgerEntry"
  ADD CONSTRAINT "ChannelFinanceLedgerEntry_revision_check"
  CHECK ("revision" >= 1) NOT VALID;
ALTER TABLE "ChannelFinanceLedgerEntry"
  VALIDATE CONSTRAINT "ChannelFinanceLedgerEntry_revision_check";

-- A janela e `YYYY-MM-DD` (UTC): texto livre aqui deixaria o livro citar um
-- extrato que ninguem consegue reencontrar no parceiro.
ALTER TABLE "ChannelFinanceLedgerEntry"
  ADD CONSTRAINT "ChannelFinanceLedgerEntry_window_check"
  CHECK (
    "windowBegin" ~ '^\d{4}-\d{2}-\d{2}$'
    AND "windowEnd" ~ '^\d{4}-\d{2}-\d{2}$'
    AND "windowBegin" <= "windowEnd"
  ) NOT VALID;
ALTER TABLE "ChannelFinanceLedgerEntry"
  VALIDATE CONSTRAINT "ChannelFinanceLedgerEntry_window_check";

-- Quem falou. Nomeado e nao presumido: a proxima fonte (arquivo mensal de
-- conciliacao, on-demand) escreve aqui tambem.
ALTER TABLE "ChannelFinanceLedgerEntry"
  ADD CONSTRAINT "ChannelFinanceLedgerEntry_source_check"
  CHECK (char_length(btrim("source")) BETWEEN 3 AND 40) NOT VALID;
ALTER TABLE "ChannelFinanceLedgerEntry"
  VALIDATE CONSTRAINT "ChannelFinanceLedgerEntry_source_check";

-- A CHAVE QUE IMPEDE DUAS VERDADES. Duas rodadas simultaneas contam o mesmo
-- `revision` e as duas tentam grava-lo: a segunda estoura aqui, a transacao
-- inteira volta (a escrita do vinculo junto) e a proxima rodada rele. Sem ela,
-- o livro registraria a mesma mudanca duas vezes e a auditoria leria como se o
-- parceiro tivesse mudado de ideia duas vezes.
CREATE UNIQUE INDEX "ChannelFinanceLedgerEntry_link_revision_key"
  ON "ChannelFinanceLedgerEntry"("channelOrderLinkId", "revision");

CREATE INDEX "ChannelFinanceLedgerEntry_scope_observed_idx"
  ON "ChannelFinanceLedgerEntry"("tenantId", "branchId", "connectionId", "observedAt");

-- A leitura que sobrevive ao vinculo: o id do pedido NO PARCEIRO.
CREATE INDEX "ChannelFinanceLedgerEntry_scope_external_idx"
  ON "ChannelFinanceLedgerEntry"("tenantId", "branchId", "externalId");

-- APPEND-ONLY DE VERDADE. Um livro que o proprio servico pode reescrever nao
-- prova nada — mesmo padrao (e mesmo motivo) de "TenantFeatureFlagEvent".
CREATE FUNCTION "deny_channel_finance_ledger_mutation"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $channel_finance_ledger_append_only$
BEGIN
  RAISE EXCEPTION USING
    ERRCODE = '55000',
    MESSAGE = 'ChannelFinanceLedgerEntry is append-only';
END;
$channel_finance_ledger_append_only$;

CREATE TRIGGER "ChannelFinanceLedgerEntry_append_only"
BEFORE UPDATE OR DELETE OR TRUNCATE ON "ChannelFinanceLedgerEntry"
FOR EACH STATEMENT
EXECUTE FUNCTION "deny_channel_finance_ledger_mutation"();

COMMENT ON TABLE "ChannelFinanceLedgerEntry" IS
  'Append-only: o que o parceiro disse sobre o repasse de cada pedido, versao a versao';
