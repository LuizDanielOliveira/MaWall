-- MNY-SEED-001 — o razao financeiro deixa de ser destrutivel por efeito colateral.
--
-- O QUE ESTAVA ERRADO. Toda linha de dinheiro pendurava numa raiz operacional
-- por ON DELETE CASCADE. Um unico DELETE numa raiz levava junto, em silencio,
-- o registro do dinheiro:
--
--   TableSession -> Bill -> ExternalPaymentRecord -> CashWalletEntry
--   TableSession -> Bill -> PaymentCharge
--   Branch       -> CashRegister -> CashMovement / CashMethodReconciliation
--   Branch       -> PaymentCharge / CashWalletEntry  (arestas diretas)
--
-- E esse DELETE era alcancavel: prisma/seed-floor-demo.ts apagava sessoes
-- abertas antes de validar banco ou filial.
--
-- POR QUE RESTRICT E NAO SET NULL. Em todas essas arestas a coluna referenciada
-- e NOT NULL ("billId", "paymentId", "cashRegisterId", "branchId"): SET NULL
-- nao e representavel sem afrouxar o modelo e criar lancamento orfao — que e
-- exatamente o que a carteira existe para impedir. RESTRICT poe o custo onde
-- ele pertence: quem quer remover a raiz precisa estornar ou remover o
-- lancamento explicitamente, uma decisao com nome e responsavel.
--
-- AS ARESTAS DIRETAS PARA Branch IMPORTAM. Nao basta proteger PaymentCharge e
-- CashWalletEntry pelo pai (Bill / ExternalPaymentRecord): apagar a Branch
-- dispara TODAS as acoes referenciais e a ordem entre elas nao e definida. Se
-- o cascade Branch -> PaymentCharge rodasse antes do RESTRICT
-- PaymentCharge -> Bill, a cobranca ja teria sumido quando o RESTRICT fosse
-- avaliado. Por isso as duas arestas diretas tambem viram RESTRICT.
--
-- ADITIVA. Nenhuma migracao existente e reescrita: cada FK e reconstruida com
-- o MESMO nome e as MESMAS colunas, mudando so a acao de delete. O ADD sem
-- NOT VALID mantem convalidated = true, que prisma/tenant-isolation.contract.json
-- exige de ExternalPaymentRecord_tenantId_branchId_billId_fkey,
-- CashMovement_tenantId_branchId_cashRegisterId_fkey,
-- CashMethodReconciliation_tenantId_branchId_cashRegisterId_fkey e
-- CashRegister_tenantId_branchId_fkey. As FKs ja eram enforced, entao a
-- revalidacao do ADD nao pode encontrar orfao.
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '5min';

-- Pagamento externo: a prova de que o dinheiro entrou.
ALTER TABLE "ExternalPaymentRecord"
  DROP CONSTRAINT IF EXISTS "ExternalPaymentRecord_tenantId_branchId_billId_fkey";
ALTER TABLE "ExternalPaymentRecord"
  ADD CONSTRAINT "ExternalPaymentRecord_tenantId_branchId_billId_fkey"
  FOREIGN KEY ("tenantId", "branchId", "billId")
  REFERENCES "Bill"("tenantId", "branchId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- Cobranca Pix: jornal da intencao no provedor.
ALTER TABLE "PaymentCharge"
  DROP CONSTRAINT IF EXISTS "PaymentCharge_tenantId_branchId_billId_fkey";
ALTER TABLE "PaymentCharge"
  ADD CONSTRAINT "PaymentCharge_tenantId_branchId_billId_fkey"
  FOREIGN KEY ("tenantId", "branchId", "billId")
  REFERENCES "Bill"("tenantId", "branchId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PaymentCharge"
  DROP CONSTRAINT IF EXISTS "PaymentCharge_tenantId_branchId_fkey";
ALTER TABLE "PaymentCharge"
  ADD CONSTRAINT "PaymentCharge_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId")
  REFERENCES "Branch"("tenantId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- Carteira da filial: saldo real aguardando destino.
ALTER TABLE "CashWalletEntry"
  DROP CONSTRAINT IF EXISTS "CashWalletEntry_tenantId_branchId_paymentId_fkey";
ALTER TABLE "CashWalletEntry"
  ADD CONSTRAINT "CashWalletEntry_tenantId_branchId_paymentId_fkey"
  FOREIGN KEY ("tenantId", "branchId", "paymentId")
  REFERENCES "ExternalPaymentRecord"("tenantId", "branchId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CashWalletEntry"
  DROP CONSTRAINT IF EXISTS "CashWalletEntry_tenantId_branchId_fkey";
ALTER TABLE "CashWalletEntry"
  ADD CONSTRAINT "CashWalletEntry_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId")
  REFERENCES "Branch"("tenantId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- Caixa e seus lancamentos: abertura, sangria, suprimento e conferencia.
ALTER TABLE "CashRegister"
  DROP CONSTRAINT IF EXISTS "CashRegister_tenantId_branchId_fkey";
ALTER TABLE "CashRegister"
  ADD CONSTRAINT "CashRegister_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId")
  REFERENCES "Branch"("tenantId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CashMovement"
  DROP CONSTRAINT IF EXISTS "CashMovement_tenantId_branchId_cashRegisterId_fkey";
ALTER TABLE "CashMovement"
  ADD CONSTRAINT "CashMovement_tenantId_branchId_cashRegisterId_fkey"
  FOREIGN KEY ("tenantId", "branchId", "cashRegisterId")
  REFERENCES "CashRegister"("tenantId", "branchId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CashMethodReconciliation"
  DROP CONSTRAINT IF EXISTS "CashMethodReconciliation_tenantId_branchId_cashRegisterId_fkey";
ALTER TABLE "CashMethodReconciliation"
  ADD CONSTRAINT "CashMethodReconciliation_tenantId_branchId_cashRegisterId_fkey"
  FOREIGN KEY ("tenantId", "branchId", "cashRegisterId")
  REFERENCES "CashRegister"("tenantId", "branchId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- VALIDACAO EXPLICITA DAS QUATRO FKs DO CONTRATO DE ISOLAMENTO.
--
-- Os ADD acima nao usam NOT VALID, entao o Postgres ja validou cada uma na
-- criacao e estes comandos sao no-op no banco. Eles existem porque a prova de
-- isolamento nao mora no catalogo: `scripts/check-tenant-isolation.mjs` le o
-- HISTORICO de migracoes e exige, para cada constraint de
-- `tenant-isolation.contract.json`, um VALIDATE posterior ao ultimo ADD e ao
-- ultimo DROP. Sem estas quatro linhas o gate acusa "drops ... after its last
-- validation" e reprova o CI — corretamente, porque do ponto de vista de quem
-- le so as migracoes, uma FK derrubada e recriada perdeu a prova de que foi
-- validada.
ALTER TABLE "ExternalPaymentRecord"
  VALIDATE CONSTRAINT "ExternalPaymentRecord_tenantId_branchId_billId_fkey";
ALTER TABLE "CashRegister"
  VALIDATE CONSTRAINT "CashRegister_tenantId_branchId_fkey";
ALTER TABLE "CashMovement"
  VALIDATE CONSTRAINT "CashMovement_tenantId_branchId_cashRegisterId_fkey";
ALTER TABLE "CashMethodReconciliation"
  VALIDATE CONSTRAINT "CashMethodReconciliation_tenantId_branchId_cashRegisterId_fkey";

COMMIT;
