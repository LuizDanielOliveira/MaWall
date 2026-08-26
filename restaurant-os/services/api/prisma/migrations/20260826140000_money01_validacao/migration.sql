-- MONEY-01 — A REGRA PASSA A VALER PARA O QUE JA ESTAVA LA.
--
-- As 32 restricoes de dinheiro existem desde 12/08/2026 e todas nasceram
-- `NOT VALID`. Isso NAO e um detalhe de implementacao: significa que o Postgres
-- as cobra de toda linha NOVA e nunca conferiu uma unica linha ANTIGA. A frase
-- "nenhum valor monetario invalido existe neste sistema" era, ate aqui, uma
-- esperanca — e a unica prova que a sustentava valida as restricoes num banco
-- DESCARTAVEL e vazio, ou seja, demonstra que os predicados sao satisfaziveis,
-- e nao que a producao os satisfaz.
--
-- ANTES DE APLICAR ISTO, RODE O RELATORIO DE DIVIDA:
--
--   node scripts/money01-drift-report.mjs "$DATABASE_URL"
--
-- Ele conta, por restricao, quantas linhas historicas NAO cabem. Ele sai com
-- codigo 1 quando existe alguma, e essa e a unica leitura que torna esta
-- migration segura de rodar.
--
-- POR QUE ISSO NAO E EXCESSO DE ZELO. `VALIDATE CONSTRAINT` varre a tabela
-- inteira e ABORTA na primeira linha que nao cabe. Numa migration, abortar nao
-- e um erro recuperavel: e um deploy que para no meio, com parte das
-- restricoes validadas e parte nao — e o proximo `migrate deploy` reencontra
-- a mesma linha e para no mesmo lugar.
--
-- O QUE ESTA OPERACAO NAO TRAVA. `VALIDATE` toma `SHARE UPDATE EXCLUSIVE`, que
-- NAO bloqueia leitura nem escrita comum: o restaurante continua vendendo
-- enquanto ela roda. O que ela bloqueia sao outras mudancas de schema na mesma
-- tabela — e nao ha nenhuma acontecendo durante um deploy.
--
-- UM COMANDO POR RESTRICAO, e nao um `ALTER TABLE` com varias acoes: o
-- verificador de rollback do repositorio recusa `ALTER TABLE` multi-acao
-- inteiro (`alter-table-multi-acao`), porque um inverso pela metade e pior que
-- nenhum.
--
-- REVERSAO: nao ha, e nao precisa haver. Uma restricao validada pode voltar a
-- `NOT VALID` sem perda de dado (`DROP CONSTRAINT` + `ADD ... NOT VALID`), e o
-- estado que esta migration produz e estritamente mais forte que o anterior —
-- reverter seria reabrir a porta de proposito.

BEGIN;

-- `lock_timeout` curto: se outra mudanca de schema estiver segurando a tabela,
-- e melhor a migration falhar em 5s e ser repetida do que enfileirar atras dela.
SET LOCAL lock_timeout = '5s';
-- 30min porque a varredura e proporcional ao tamanho da tabela, e as maiores
-- aqui (`OrderItem`, `BillItem`) crescem com o historico de vendas.
SET LOCAL statement_timeout = '30min';

ALTER TABLE "AiPromptLog"
  VALIDATE CONSTRAINT "AiPromptLog_cost_money01_check";
ALTER TABLE "Bill"
  VALIDATE CONSTRAINT "Bill_cents_nonnegative_money01_check";
ALTER TABLE "BillItem"
  VALIDATE CONSTRAINT "BillItem_cents_money01_check";
ALTER TABLE "BillSplit"
  VALIDATE CONSTRAINT "BillSplit_totalCents_money01_check";
ALTER TABLE "BillSplitItem"
  VALIDATE CONSTRAINT "BillSplitItem_cents_money01_check";
ALTER TABLE "BranchSettings"
  VALIDATE CONSTRAINT "BranchSettings_public_money_money01_check";
ALTER TABLE "CashMethodReconciliation"
  VALIDATE CONSTRAINT "CashMethodReconciliation_amounts_money01_check";
ALTER TABLE "CashMovement"
  VALIDATE CONSTRAINT "CashMovement_amount_money01_check";
ALTER TABLE "CashRegister"
  VALIDATE CONSTRAINT "CashRegister_amounts_money01_check";
ALTER TABLE "CashWalletEntry"
  VALIDATE CONSTRAINT "CashWalletEntry_amount_money01_check";
ALTER TABLE "Coupon"
  VALIDATE CONSTRAINT "Coupon_amounts_money01_check";
ALTER TABLE "Courier"
  VALIDATE CONSTRAINT "Courier_pay_money01_check";
ALTER TABLE "DeliveryOrder"
  VALIDATE CONSTRAINT "DeliveryOrder_amounts_money01_check";
ALTER TABLE "ExternalPaymentRecord"
  VALIDATE CONSTRAINT "ExternalPaymentRecord_amount_money01_check";
ALTER TABLE "ExternalPaymentRecord"
  VALIDATE CONSTRAINT "ExternalPaymentRecord_change_money01_check";
ALTER TABLE "ExternalPaymentRecord"
  VALIDATE CONSTRAINT "ExternalPaymentRecord_tendered_money01_check";
ALTER TABLE "Ingredient"
  VALIDATE CONSTRAINT "Ingredient_averageCostCents_money01_check";
ALTER TABLE "MenuVersionProduct"
  VALIDATE CONSTRAINT "MenuVersionProduct_price_money01_check";
ALTER TABLE "Modifier"
  VALIDATE CONSTRAINT "Modifier_priceCents_money01_check";
ALTER TABLE "Order"
  VALIDATE CONSTRAINT "Order_amounts_money01_check";
ALTER TABLE "OrderItem"
  VALIDATE CONSTRAINT "OrderItem_amounts_money01_check";
ALTER TABLE "OrderItemModifier"
  VALIDATE CONSTRAINT "OrderItemModifier_amounts_money01_check";
ALTER TABLE "PaymentCharge"
  VALIDATE CONSTRAINT "PaymentCharge_amount_money01_check";
ALTER TABLE "PaymentReversal"
  VALIDATE CONSTRAINT "PaymentReversal_amount_money01_check";
ALTER TABLE "Product"
  VALIDATE CONSTRAINT "Product_costCents_money01_check";
ALTER TABLE "Product"
  VALIDATE CONSTRAINT "Product_priceCents_money01_check";
ALTER TABLE "ProductChannelPrice"
  VALIDATE CONSTRAINT "ProductChannelPrice_price_money01_check";
ALTER TABLE "PublicOrderTicket"
  VALIDATE CONSTRAINT "PublicOrderTicket_amounts_money01_check";
ALTER TABLE "PurchaseOrder"
  VALIDATE CONSTRAINT "PurchaseOrder_total_money01_check";
ALTER TABLE "PurchaseOrderItem"
  VALIDATE CONSTRAINT "PurchaseOrderItem_costs_money01_check";
ALTER TABLE "StockMovement"
  VALIDATE CONSTRAINT "StockMovement_costs_money01_check";
ALTER TABLE "WasteRecord"
  VALIDATE CONSTRAINT "WasteRecord_cost_money01_check";

COMMIT;
