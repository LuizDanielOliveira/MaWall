-- A CAIXA DE ENTRADA DA POINT MINI (PK-30, especificacao-v2 secao 4).
--
-- O garcom cobra na Mini pelo app do Mercado Pago, como sempre, e nao abre o
-- MaWall. O MaWall le os pagamentos aprovados de cartao da conta da filial
-- (sem `external_reference`, fora do que ja e cobranca nossa) e os guarda
-- aqui, um por pagamento do provedor, para alguem no Caixa vincular com um
-- toque. A SUGESTAO (qual conta) NAO e gravada: e recalculada na leitura por
-- uma funcao pura, e muda sozinha quando a conta muda.
--
--   CardMachineInboxItem    um pagamento aprovado da Mini, com o estado dele
--                           na caixa de entrada (OPEN, LINKED, DISMISSED,
--                           GONE, EXPIRED). Nunca o texto da descricao do
--                           pagamento: dela so sai a dica de mesa (1 a 3
--                           digitos). Nunca o numero do cartao: so os quatro
--                           ultimos, como o comprovante.
--   CardMachineInboxCursor  uma linha por filial: quando a conta do Mercado
--                           Pago foi lida pela ultima vez (o CAS de 8 s que
--                           segura o teto de buscas), ate onde, e a ultima
--                           falha (a banda `revoked`/`stale` da tela).
--   BranchSettings.miniAutoLink  o vinculo automatico (D-2f), DESLIGADO. Quem
--                           o executa e o PK-31; a coluna nasce aqui com as
--                           outras do automatico para a migracao ser uma so.
--
-- Tudo aditivo: duas tabelas novas e uma coluna com default constante (sem
-- reescrita da tabela). Vocabulario fechado em TEXT com CHECK, sem enum (valor
-- de enum e irreversivel na politica do beta). Sem escrita de dado, sem
-- funcao, sem gatilho. Toda FK e composta pelo tenant e pela filial, criada
-- NOT VALID e validada em seguida (recibo exigido pelo contrato de
-- isolamento). Todo carimbo e TIMESTAMP(3). Volta por DROP TABLE e DROP
-- COLUMN.

-- 1. O item da caixa de entrada.
CREATE TABLE "CardMachineInboxItem" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerPaymentId" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "approvedAt" TIMESTAMP(3) NOT NULL,
    "cardType" TEXT NOT NULL,
    "cardBrand" TEXT,
    "cardLast4" TEXT,
    "installments" INTEGER,
    "tableHint" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "linkMode" TEXT,
    "linkedReceiptId" TEXT,
    "linkedBy" TEXT,
    "linkedAt" TIMESTAMP(3),
    "dismissReason" TEXT,
    "dismissNote" TEXT,
    "dismissedBy" TEXT,
    "dismissedAt" TIMESTAMP(3),
    "goneReason" TEXT,
    "goneAt" TIMESTAMP(3),
    "refundedAfterLinkAt" TIMESTAMP(3),
    "terminalSuspectChargeId" TEXT,
    "autoLinkEligibleAt" TIMESTAMP(3),
    "autoLinkHeldBy" TEXT,
    "autoLinkHeldAt" TIMESTAMP(3),
    "autoLinkStartedAt" TIMESTAMP(3),
    "autoLinkFailedCode" TEXT,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CardMachineInboxItem_pkey" PRIMARY KEY ("id")
);

-- Um item por pagamento do provedor em cada filial. A sincronizacao grava por
-- `upsert` nesta chave; duas passadas concorrentes nunca criam dois itens.
CREATE UNIQUE INDEX "CardMachineInboxItem_tenant_branch_provider_payment_key"
  ON "CardMachineInboxItem"("tenantId", "branchId", "provider", "providerPaymentId");
CREATE UNIQUE INDEX "CardMachineInboxItem_tenantId_branchId_id_key"
  ON "CardMachineInboxItem"("tenantId", "branchId", "id");
-- A leitura da tela: itens abertos da filial, do mais antigo ao mais novo.
CREATE INDEX "CardMachineInboxItem_tenantId_branchId_status_approvedAt_idx"
  ON "CardMachineInboxItem"("tenantId", "branchId", "status", "approvedAt");
-- O mesmo pagamento em outra filial do tenant (a mesma conta do Mercado Pago):
-- quem vincula primeiro tira o item das outras (S204).
CREATE INDEX "CardMachineInboxItem_tenantId_provider_providerPaymentId_idx"
  ON "CardMachineInboxItem"("tenantId", "provider", "providerPaymentId");

ALTER TABLE "CardMachineInboxItem" ADD CONSTRAINT "CardMachineInboxItem_branch_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "CardMachineInboxItem" VALIDATE CONSTRAINT "CardMachineInboxItem_branch_scope_fkey";

-- O comprovante que o vinculo gravou. RESTRICT, como o comprovante: ele prova
-- dinheiro que entrou, e o item e o rastro de onde ele veio.
ALTER TABLE "CardMachineInboxItem" ADD CONSTRAINT "CardMachineInboxItem_receipt_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "linkedReceiptId") REFERENCES "CardMachineReceipt"("tenantId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "CardMachineInboxItem" VALIDATE CONSTRAINT "CardMachineInboxItem_receipt_scope_fkey";

-- A cobranca Orders viva de mesmo valor que deixa o item em espera (secao 4.2,
-- passo 0, S233). Da MESMA filial: a FK composta torna impossivel apontar a
-- cobranca de outro restaurante.
ALTER TABLE "CardMachineInboxItem" ADD CONSTRAINT "CardMachineInboxItem_terminal_charge_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "terminalSuspectChargeId") REFERENCES "PaymentCharge"("tenantId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "CardMachineInboxItem" VALIDATE CONSTRAINT "CardMachineInboxItem_terminal_charge_scope_fkey";

-- O formato que o servico grava, recusado na porta do banco se alguem gravar
-- outra coisa. Os quatro ultimos digitos sao EXATAMENTE quatro (PCI), como em
-- `CardMachineReceipt`; a dica de mesa e so digito, nunca a descricao.
ALTER TABLE "CardMachineInboxItem" ADD CONSTRAINT "CardMachineInboxItem_shape_check" CHECK (
  "provider" = 'mercadopago'
  AND "providerPaymentId" ~ '^[1-9][0-9]{0,30}$'
  AND "amountCents" > 0
  AND "cardType" IN ('credit', 'debit', 'prepaid')
  AND ("cardLast4" IS NULL OR "cardLast4" ~ '^[0-9]{4}$')
  AND ("cardBrand" IS NULL OR char_length("cardBrand") BETWEEN 1 AND 40)
  AND ("installments" IS NULL OR "installments" BETWEEN 1 AND 48)
  AND ("tableHint" IS NULL OR "tableHint" ~ '^[0-9]{1,3}$')
  AND "status" IN ('OPEN', 'LINKED', 'DISMISSED', 'GONE', 'EXPIRED')
  AND ("linkMode" IS NULL OR "linkMode" IN ('TAP', 'AUTO', 'ATTACH'))
  AND ("dismissReason" IS NULL OR "dismissReason" IN ('NOT_A_BILL', 'TIP', 'OTHER_BRANCH', 'TEST', 'OVER_BILL', 'OTHER'))
  AND ("dismissNote" IS NULL OR char_length("dismissNote") <= 200)
  AND ("goneReason" IS NULL OR "goneReason" IN ('NOT_APPROVED', 'NOT_FOUND', 'OTHER_BRANCH', 'TERMINAL_CHARGE'))
  AND ("autoLinkFailedCode" IS NULL OR char_length("autoLinkFailedCode") <= 64)
) NOT VALID;
ALTER TABLE "CardMachineInboxItem" VALIDATE CONSTRAINT "CardMachineInboxItem_shape_check";

-- Cada estado carrega o que o explica: o vinculado tem comprovante, modo e
-- hora; o dispensado tem motivo e hora; o que sumiu tem motivo. "Desfazer" a
-- dispensa limpa as colunas dela (o rastro fica na auditoria).
ALTER TABLE "CardMachineInboxItem" ADD CONSTRAINT "CardMachineInboxItem_state_check" CHECK (
  ("status" <> 'LINKED' OR ("linkMode" IS NOT NULL AND "linkedReceiptId" IS NOT NULL AND "linkedAt" IS NOT NULL))
  AND (("status" = 'DISMISSED') = ("dismissReason" IS NOT NULL AND "dismissedAt" IS NOT NULL))
  AND (("status" = 'GONE') = ("goneReason" IS NOT NULL))
  AND (("autoLinkHeldBy" IS NULL) = ("autoLinkHeldAt" IS NULL))
) NOT VALID;
ALTER TABLE "CardMachineInboxItem" VALIDATE CONSTRAINT "CardMachineInboxItem_state_check";

-- 2. O cursor da sincronizacao, um por filial.
CREATE TABLE "CardMachineInboxCursor" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "syncedAt" TIMESTAMP(3),
    "windowEnd" TIMESTAMP(3),
    "lastSuccessAt" TIMESTAMP(3),
    "lastErrorCode" TEXT,
    "consecutiveFailures" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CardMachineInboxCursor_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CardMachineInboxCursor_tenantId_branchId_key"
  ON "CardMachineInboxCursor"("tenantId", "branchId");

ALTER TABLE "CardMachineInboxCursor" ADD CONSTRAINT "CardMachineInboxCursor_branch_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "CardMachineInboxCursor" VALIDATE CONSTRAINT "CardMachineInboxCursor_branch_scope_fkey";

ALTER TABLE "CardMachineInboxCursor" ADD CONSTRAINT "CardMachineInboxCursor_shape_check" CHECK (
  "consecutiveFailures" >= 0
  AND ("lastErrorCode" IS NULL OR "lastErrorCode" ~ '^[A-Z0-9_]{1,64}$')
) NOT VALID;
ALTER TABLE "CardMachineInboxCursor" VALIDATE CONSTRAINT "CardMachineInboxCursor_shape_check";

-- 3. O vinculo automatico da Mini (D-2f), desligado ate o dono ligar.
ALTER TABLE "BranchSettings" ADD COLUMN "miniAutoLink" BOOLEAN NOT NULL DEFAULT false;
