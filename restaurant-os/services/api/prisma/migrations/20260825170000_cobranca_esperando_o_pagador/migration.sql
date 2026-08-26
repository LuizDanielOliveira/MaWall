-- A COBRANCA EMITIDA E AINDA NAO PAGA.
--
-- Ate aqui a porta de cobranca de assinatura so sabia dizer "pago" ou "falhou",
-- porque so cartao passava por ela — e cartao responde na hora. Com a decisao do
-- dono de manter Pix e boleto ao lado do cartao, faltava onde guardar o unico
-- estado que nao era nenhum dos dois: a cobranca EXISTE, ninguem falhou, e o
-- desfecho chega depois.
--
-- As tres colunas moram na FATURA, e nao numa tabela de cobrancas, porque e isso
-- que torna a invariante barata: "uma cobranca viva por fatura" vira um fato de
-- coluna em vez de uma consulta agregada. A trava anti-reemissao do relogio le
-- daqui — sem ela, cada passagem emitiria um Pix novo com o anterior ainda
-- valido, e o cliente poderia pagar os dois.
ALTER TABLE "BillingInvoice" ADD COLUMN "pendingChargeId" TEXT;
ALTER TABLE "BillingInvoice" ADD COLUMN "pendingChargeExpiresAt" TIMESTAMP(3);
ALTER TABLE "BillingInvoice" ADD COLUMN "pendingChargeArtifact" JSONB;

-- ID E PRAZO ANDAM JUNTOS, SEMPRE.
--
-- Uma cobranca em voo sem prazo trava a fatura para sempre: a trava
-- anti-reemissao ve "ha algo vivo" e nunca mais deixa cobrar, porque nada a
-- expira. O cliente ficaria com um boleto vencido e o sistema achando que ainda
-- ha algo em voo. O CHECK torna esse par impossivel de escrever.
ALTER TABLE "BillingInvoice"
  ADD CONSTRAINT "BillingInvoice_pending_charge_pairs_check"
  CHECK (
    ("pendingChargeId" IS NULL AND "pendingChargeExpiresAt" IS NULL)
    OR ("pendingChargeId" IS NOT NULL AND "pendingChargeExpiresAt" IS NOT NULL)
  );

-- Serve a pergunta do reconciliador: "quais cobrancas em voo ja venceram?".
CREATE INDEX "BillingInvoice_pendingChargeExpiresAt_idx"
  ON "BillingInvoice" ("pendingChargeExpiresAt");
