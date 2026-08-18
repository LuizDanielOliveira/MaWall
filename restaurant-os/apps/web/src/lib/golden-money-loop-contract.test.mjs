import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

/**
 * O catalogo de RBAC saiu de `prisma/seed.ts` para `src/auth/rbac-catalog.ts`
 * quando a matriz negativa por papel (P0-06, item 11) precisou interrogar o
 * poder de cada cargo sem banco em pe. Este contrato lia o seed e passou a
 * apontar para o arquivo vazio de cargos — o teste caiu, que e o comportamento
 * certo: ele existe justamente para nao deixar o estorno voltar a ser um poder
 * de qualquer um sem alguem perceber. A fonte agora e o catalogo.
 */
const [
  rbacCatalog,
  migration,
  billsController,
  billsService,
  cashService,
  paymentService,
  pagSeguroClient,
  billingCenter,
  splitPanel,
  apiClient,
] = await Promise.all([
  read("../../../../services/api/src/auth/rbac-catalog.ts"),
  read(
    "../../../../services/api/prisma/migrations/20260721120000_wave1_money_loop/migration.sql",
  ),
  read("../../../../services/api/src/bills/bills.controller.ts"),
  read("../../../../services/api/src/bills/bills.service.ts"),
  read("../../../../services/api/src/cash-registers/cash-registers.service.ts"),
  read("../../../../services/api/src/payments/payment-charges.service.ts"),
  read("../../../../services/api/src/payments/pagseguro.client.ts"),
  read("../components/billing/BillingCenter.tsx"),
  read("../components/billing/BillSplitPanel.tsx"),
  read("./api.ts"),
]);

function roleBlock(key, nextKey) {
  const start = rbacCatalog.indexOf(`key: '${key}'`);
  const end = rbacCatalog.indexOf(`key: '${nextKey}'`, start + 1);
  assert.ok(start >= 0 && end > start, `role block ${key} must exist`);
  return rbacCatalog.slice(start, end);
}

test("payment reversal has a dedicated owner/manager permission", () => {
  assert.match(rbacCatalog, /key: 'bill\.payment\.reverse'/);
  assert.match(
    billsController,
    /@RequirePermissions\('bill\.payment\.reverse'\)[\s\S]*?@Post\(':id\/payments\/:paymentId\/reversals'\)/,
  );
  assert.match(
    billingCenter,
    /canReversePayment: permissions\.includes\("bill\.payment\.reverse"\)/,
  );
  assert.doesNotMatch(roleBlock("waiter", "kitchen"), /bill\.payment\.reverse/);
  assert.doesNotMatch(roleBlock("cashier", "stock"), /bill\.payment\.reverse/);
  assert.match(migration, /WHERE (?:role|r)\."key" IN \('owner', 'manager'\)/);
});

test("equal, seat and item splits are wired end to end from the locked snapshot", () => {
  for (const mode of ["EQUAL", "BY_SEAT", "BY_ITEM"]) {
    assert.match(splitPanel, new RegExp(`value="${mode}"`));
  }
  assert.match(splitPanel, /groups: Array\.from/);
  assert.match(splitPanel, /billItemId: item\.id/);
  assert.match(splitPanel, /allocationComplete/);
  assert.match(
    billsService,
    /const splitOutcome = await this\.prisma\.\$transaction[\s\S]*?const lockedPlans = this\.buildSplitPlans\(current, dto\)/,
  );
});

test("Pix persists and reuses one provider intent per active target", () => {
  assert.match(paymentService, /lockBillForUpdate/);
  assert.match(paymentService, /status: \{ in: \['PENDING', 'PAID'\] \}/);
  // A INVARIANTE, nao a forma do retorno. Achou cobranca ativa, REUSA — nunca
  // nasce uma segunda para o mesmo alvo. Este assert ja reprovou um refactor
  // legitimo: partir a rota em reserva (so banco) + emissao (fora da transacao)
  // trocou `return active` por `return { chargeId: active.id }` sem perder nada.
  // Congelar o texto do retorno media o formato; medir `active.id` mede a regra.
  assert.match(paymentService, /if \(active\)[\s\S]*?return[^;]*active\.id/);
  assert.match(paymentService, /idempotencyKey: charge\.id/);
  assert.match(pagSeguroClient, /'x-idempotency-key': input\.idempotencyKey/);
  assert.match(
    apiClient,
    /method: "PIX_CHARGE"[\s\S]*?paymentIntentIdempotencyKey\(intent\)/,
  );
});

test("cash reopen is locked and append-only", () => {
  const start = cashService.indexOf("async reopen(");
  const end = cashService.indexOf("private formatMoney", start);
  const reopen = cashService.slice(start, end);
  assert.match(reopen, /lockCashRegisterForUpdate/);
  assert.match(reopen, /current\.status !== CashRegisterStatus\.CLOSED/);
  assert.doesNotMatch(reopen, /deleteMany|delete\(/);
  assert.match(reopen, /reopenCount: \{ increment: 1 \}/);
});
