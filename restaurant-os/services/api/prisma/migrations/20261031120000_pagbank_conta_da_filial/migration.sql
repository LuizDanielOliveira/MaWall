-- PagBank como segunda conta de recebimento (link publico: Pix e cartao).
-- Aditiva: duas colunas de escolha por metodo na filial e a identidade da
-- conta PagBank, que o provedor exige em toda cobranca.
ALTER TABLE "BranchSettings"
  ADD COLUMN "publicOrderPixProvider" TEXT NOT NULL DEFAULT 'mercadopago',
  ADD COLUMN "publicOrderCardProvider" TEXT NOT NULL DEFAULT 'mercadopago';

ALTER TABLE "BranchSettings"
  ADD CONSTRAINT "BranchSettings_publicOrderPixProvider_check"
    CHECK ("publicOrderPixProvider" IN ('mercadopago', 'pagbank')),
  ADD CONSTRAINT "BranchSettings_publicOrderCardProvider_check"
    CHECK ("publicOrderCardProvider" IN ('mercadopago', 'pagbank'));

ALTER TABLE "PaymentProviderAccount"
  ADD COLUMN "accountEmail" TEXT,
  ADD COLUMN "accountTaxId" TEXT;
