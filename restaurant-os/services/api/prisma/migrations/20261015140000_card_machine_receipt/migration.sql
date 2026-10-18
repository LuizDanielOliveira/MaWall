-- O comprovante do cartao passado na maquininha nao integrada (Point Mini NFC 2),
-- lido da conta do Mercado Pago da filial e vinculado a UM pagamento manual.
-- Tabela nova e aditiva: nenhum binario anterior a le ou escreve.
CREATE TABLE "CardMachineReceipt" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerPaymentId" TEXT NOT NULL,
    "accountRef" TEXT NOT NULL,
    "liveMode" BOOLEAN NOT NULL,
    "cardType" TEXT NOT NULL,
    "cardBrand" TEXT,
    "cardLast4" TEXT,
    "installments" INTEGER,
    "authorizationCode" TEXT,
    "amountCents" INTEGER NOT NULL,
    "feeCents" INTEGER,
    "netCents" INTEGER,
    "settlementDate" TIMESTAMP(3),
    "approvedAt" TIMESTAMP(3) NOT NULL,
    "linkedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CardMachineReceipt_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "CardMachineReceipt_tenantId_branchId_createdAt_idx" ON "CardMachineReceipt"("tenantId", "branchId", "createdAt");
CREATE UNIQUE INDEX "CardMachineReceipt_tenantId_branchId_id_key" ON "CardMachineReceipt"("tenantId", "branchId", "id");
-- Uma linha por pagamento.
CREATE UNIQUE INDEX "CardMachineReceipt_tenant_branch_payment_key" ON "CardMachineReceipt"("tenantId", "branchId", "paymentId");
-- Um pagamento do provedor prova uma conta so, em qualquer filial.
CREATE UNIQUE INDEX "CardMachineReceipt_provider_payment_key" ON "CardMachineReceipt"("provider", "providerPaymentId");

ALTER TABLE "CardMachineReceipt" ADD CONSTRAINT "CardMachineReceipt_branch_scope_fkey" FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CardMachineReceipt" ADD CONSTRAINT "CardMachineReceipt_payment_scope_fkey" FOREIGN KEY ("tenantId", "branchId", "paymentId") REFERENCES "ExternalPaymentRecord"("tenantId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- O formato que o servico grava, recusado na porta do banco se alguem gravar
-- outra coisa. Os quatro ultimos digitos sao EXATAMENTE quatro: o numero inteiro
-- do cartao nunca cabe aqui (PCI), igual a `PaymentCharge.cardLast4`.
ALTER TABLE "CardMachineReceipt" ADD CONSTRAINT "CardMachineReceipt_shape_check" CHECK (
    "provider" = 'mercadopago'
    AND "providerPaymentId" ~ '^[1-9][0-9]{0,30}$'
    AND "cardType" IN ('credit', 'debit', 'prepaid')
    AND ("cardLast4" IS NULL OR "cardLast4" ~ '^[0-9]{4}$')
    AND ("cardBrand" IS NULL OR char_length("cardBrand") BETWEEN 1 AND 40)
    AND ("authorizationCode" IS NULL OR char_length("authorizationCode") BETWEEN 1 AND 64)
    AND ("installments" IS NULL OR "installments" BETWEEN 1 AND 48)
    AND "amountCents" > 0
    AND ("feeCents" IS NULL OR "feeCents" >= 0)
    AND ("netCents" IS NULL OR "netCents" >= 0)
    AND char_length("accountRef") BETWEEN 1 AND 64
);

-- Explicit validation receipts are required by the repository isolation gate.
ALTER TABLE "CardMachineReceipt" VALIDATE CONSTRAINT "CardMachineReceipt_branch_scope_fkey";
ALTER TABLE "CardMachineReceipt" VALIDATE CONSTRAINT "CardMachineReceipt_payment_scope_fkey";
ALTER TABLE "CardMachineReceipt" VALIDATE CONSTRAINT "CardMachineReceipt_shape_check";
