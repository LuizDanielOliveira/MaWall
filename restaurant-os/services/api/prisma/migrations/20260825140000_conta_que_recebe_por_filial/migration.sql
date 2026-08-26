-- A CONTA QUE RECEBEU, gravada por cobranca.
--
-- Aditiva e anulavel: nenhuma linha existente muda, nenhum caminho de escrita
-- quebra, e a coluna nasce nula em todo o historico. Nulo aqui e a resposta
-- HONESTA para as cobrancas anteriores a 25/08/2026 — elas foram criadas por um
-- codigo que nao sabia de quem era a conta, e preenche-las com a conta do dono
-- afirmaria retroativamente um cuidado que nao existia.
ALTER TABLE "PaymentCharge" ADD COLUMN "accountRef" TEXT;

-- Serve a pergunta da conciliacao: "quais cobrancas desta filial cairam na
-- conta X?". Indice comum, e nao parcial, porque o schema Prisma nao expressa
-- WHERE e a divergencia entre o schema e o banco custaria mais do que as linhas
-- nulas custam de espaco.
CREATE INDEX "PaymentCharge_tenantId_branchId_accountRef_idx"
  ON "PaymentCharge" ("tenantId", "branchId", "accountRef");
