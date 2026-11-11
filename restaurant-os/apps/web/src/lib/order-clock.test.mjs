import assert from "node:assert/strict";
import test from "node:test";
import { initPtBrI18n, registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * O RELOGIO DO PEDIDO, avaliado (Onda 1, 11/11/2026).
 *
 * A linha da fila e o detalhe do pedido leem o mesmo relogio. O modulo e puro:
 * o teste avalia a conta, e `orders-row-text.behavior` continua provando que
 * a linha montada diz exatamente o que dizia antes da extracao.
 */
registerTsxHooks();

const { clockParts, clockText, leadClockParts, mmss, orderReadyAt, sinceText } = await import(
  "../components/orders/order-clock.ts"
);
const { configureFormatting } = await import("../ui/formatters.ts");
configureFormatting({
  locale: "pt-BR",
  currency: "BRL",
  timeZone: "America/Sao_Paulo",
});
const i18n = await initPtBrI18n();
const t = i18n.t.bind(i18n);

const NOW = Date.parse("2026-11-11T20:00:00.000Z");
const ago = (ms) => new Date(NOW - ms).toISOString();
const ahead = (ms) => new Date(NOW + ms).toISOString();

test("pronto: o MAIOR readyAt das pracas, e nada quando nenhuma ficou pronta", () => {
  assert.equal(orderReadyAt({ kitchenTickets: [] }), null);
  assert.equal(
    orderReadyAt({ kitchenTickets: [{ readyAt: null }, { readyAt: "x" }] }),
    null,
  );
  assert.equal(
    orderReadyAt({
      kitchenTickets: [
        { readyAt: "2026-11-11T19:50:00.000Z" },
        { readyAt: "2026-11-11T19:55:00.000Z" },
        { readyAt: null },
      ],
    }),
    "2026-11-11T19:55:00.000Z",
  );
});

test("mm:ss em valor absoluto, sempre com dois digitos", () => {
  assert.equal(mmss(0), "00:00");
  assert.equal(mmss(400_000), "06:40");
  assert.equal(mmss(-61_000), "01:01");
});

test("ha N min ate a primeira hora; depois, horas", () => {
  assert.equal(sinceText(t, 12, "since"), t("orders.row.since", { count: 12 }));
  assert.equal(
    sinceText(t, 128, "since"),
    t("orders.row.sinceElapsed", { elapsed: "2h08" }),
  );
  assert.equal(
    sinceText(t, 5, "dispatchedSince"),
    t("orders.row.dispatchedSince", { count: 5 }),
  );
});

test("o relogio da linha: prazo, pronto ha, ha N min e abre as", () => {
  assert.equal(clockText(t, null, NOW), null);
  assert.equal(clockText(t, { kind: "since", at: "nao e data" }, NOW), null);

  assert.deepEqual(clockText(t, { kind: "countdown", at: ahead(400_000) }, NOW), {
    text: "06:40",
    tone: "plain",
  });
  assert.equal(
    clockText(t, { kind: "countdown", at: ahead(60_000) }, NOW)?.tone,
    "warning",
  );
  assert.deepEqual(clockText(t, { kind: "countdown", at: ago(1) }, NOW), {
    text: t("orders.row.overdue"),
    tone: "danger",
  });

  assert.deepEqual(clockText(t, { kind: "readySince", at: ago(130_000) }, NOW), {
    text: t("orders.row.readySince", { clock: "02:10" }),
    tone: "plain",
  });
  assert.equal(
    clockText(t, { kind: "readySince", at: ago(600_000) }, NOW)?.tone,
    "danger",
  );

  assert.equal(
    clockText(t, { kind: "since", at: ago(12 * 60_000 + 5_000) }, NOW)?.text,
    t("orders.row.since", { count: 12 }),
  );
  assert.equal(
    clockText(t, { kind: "opensAt", at: ahead(3_600_000) }, NOW)?.text.length > 0,
    true,
  );
});

test("clockParts: rotulo em cima e valor sozinho, com o tom da linha", () => {
  assert.equal(clockParts(t, null, NOW), null);
  assert.deepEqual(clockParts(t, { kind: "countdown", at: ahead(400_000) }, NOW), {
    eyebrowKey: "orders.detail.lead.acceptIn", value: "06:40", tone: "plain",
  });
  assert.equal(clockParts(t, { kind: "countdown", at: ahead(60_000) }, NOW).tone, "warning");
  assert.deepEqual(clockParts(t, { kind: "countdown", at: ago(1) }, NOW), {
    eyebrowKey: "orders.detail.lead.acceptIn", value: t("orders.row.overdue"), tone: "danger",
  });
  assert.deepEqual(clockParts(t, { kind: "readySince", at: ago(130_000) }, NOW), {
    eyebrowKey: "orders.detail.lead.readySince", value: "02:10", tone: "plain",
  });
  assert.equal(clockParts(t, { kind: "readySince", at: ago(600_000) }, NOW).tone, "danger");
  const cozinha = clockParts(t, { kind: "since", at: ago(12 * 60_000) }, NOW);
  assert.equal(cozinha.eyebrowKey, "orders.detail.lead.inKitchenSince");
  assert.equal(cozinha.value, t("orders.detail.lead.minutes", { count: 12 }));
  assert.equal(clockParts(t, { kind: "opensAt", at: ahead(3_600_000) }, NOW).eyebrowKey, "orders.detail.lead.opensAt");
});

test("leadClockParts: prazo regressivo so e do aceite; o da disputa nunca sai como 'Aceite em'", () => {
  const prazo = { kind: "countdown", at: ahead(300_000) };
  assert.equal(leadClockParts(t, { kind: "accept", clock: prazo }, NOW).eyebrowKey, "orders.detail.lead.acceptIn");
  assert.equal(leadClockParts(t, { kind: "dispute", clock: prazo }, NOW), null);
  assert.equal(leadClockParts(t, { kind: "consumerCancellation", clock: prazo }, NOW), null);
  assert.equal(
    leadClockParts(t, { kind: "awaitCourier", clock: { kind: "readySince", at: ago(60_000) } }, NOW).eyebrowKey,
    "orders.detail.lead.readySince",
  );
});
