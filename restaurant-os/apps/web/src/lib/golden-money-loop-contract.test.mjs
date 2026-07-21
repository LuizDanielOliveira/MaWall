import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

const [
  seed,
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
  read("../../../../services/api/prisma/seed.ts"),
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
  const start = seed.indexOf(`key: '${key}'`);
  const end = seed.indexOf(`key: '${nextKey}'`, start + 1);
  assert.ok(start >= 0 && end > start, `role block ${key} must exist`);
  return seed.slice(start, end);
}

test("payment reversal has a dedicated owner/manager permission", () => {
  assert.match(seed, /key: 'bill\.payment\.reverse'/);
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
  assert.match(paymentService, /if \(active\)[\s\S]*?return active/);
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
