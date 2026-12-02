import assert from "node:assert/strict";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

const { shiftChannelRows, shiftPaymentRows, shiftAverageTicketCents } =
  loadComponent("components/layout/live-shift-resumo.ts");

test("canais saem do maior para o menor, zerado some e a barra e fracao do maior", () => {
  const rows = shiftChannelRows({
    INTERNAL: 7,
    IFOOD: 17,
    NINETYNINE_FOOD: 4,
    PUBLIC_LINK: 14,
  });
  assert.deepEqual(
    rows.map((row) => [row.key, row.count]),
    [
      ["ifood", 17],
      ["publicLink", 14],
      ["internal", 7],
      ["ninetynine", 4],
    ],
  );
  assert.ok(rows[0].share === 1);
  assert.ok(Math.abs(rows[3].share - 4 / 17) < 1e-9);

  const semZero = shiftChannelRows({ IFOOD: 0, PUBLIC_LINK: 3, INTERNAL: 3 });
  assert.deepEqual(
    semZero.map((row) => row.key),
    ["publicLink", "internal"],
    "empate mantem a ordem fixa; canal zerado e canal ausente somem",
  );
  assert.deepEqual(shiftChannelRows(undefined), []);
  assert.deepEqual(shiftChannelRows(null), []);
});

test("metodos equivalentes somam numa linha; linha zerada some; total confere", () => {
  const payments = {
    PIX_EXTERNAL: { count: 10, amountCents: 100000 },
    PIX_ONLINE: { count: 3, amountCents: 48620 },
    CREDIT_MACHINE: { count: 4, amountCents: 60000 },
    CARD_TERMINAL_CREDIT: { count: 1, amountCents: 20000 },
    CARD_ONLINE: { count: 1, amountCents: 10000 },
    DEBIT_MACHINE: { count: 3, amountCents: 50000 },
    CARD_TERMINAL_DEBIT: { count: 1, amountCents: 10000 },
    CASH: { count: 5, amountCents: 50000 },
    CHANNEL_PREPAID: { count: 9, amountCents: 999999 },
    VOUCHER: { count: 0, amountCents: 0 },
  };
  const rows = shiftPaymentRows(payments);
  assert.deepEqual(rows, [
    { key: "pix", amountCents: 148620 },
    { key: "credit", amountCents: 90000 },
    { key: "debit", amountCents: 60000 },
    { key: "cash", amountCents: 50000 },
  ]);
  assert.equal(
    rows.reduce((sum, row) => sum + row.amountCents, 0),
    348620,
    "CHANNEL_PREPAID nao entra em nenhuma das 4 linhas",
  );

  const soPix = shiftPaymentRows({ PIX_EXTERNAL: { count: 1, amountCents: 500 } });
  assert.deepEqual(soPix, [{ key: "pix", amountCents: 500 }]);
  assert.deepEqual(shiftPaymentRows(null), []);
});

test("ticket medio desconta os cancelados e some com divisor zero", () => {
  assert.equal(
    shiftAverageTicketCents({ salesCents: 348620, ordersCount: 42, cancelledOrdersCount: 2 }),
    Math.round(348620 / 40),
  );
  assert.equal(
    shiftAverageTicketCents({ salesCents: 1000, ordersCount: 3, cancelledOrdersCount: 3 }),
    null,
  );
  assert.equal(
    shiftAverageTicketCents({ salesCents: 0, ordersCount: 0, cancelledOrdersCount: 0 }),
    null,
  );
});
