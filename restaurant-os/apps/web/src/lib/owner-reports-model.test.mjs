import assert from "node:assert/strict";
import test from "node:test";

import {
  axisTicks,
  blockView,
  bestSellers,
  lateTickets,
  localDayParts,
  localHour,
  marginPercent,
  normalizePeriod,
  paceBars,
  paceMatches,
  paymentGroup,
  paymentRows,
  periodRange,
  periodTicketCents,
  prepMinutes,
  rangeMatches,
  shiftDay,
} from "./owner-reports-model.js";

const SP = "America/Sao_Paulo";

/* ------------------------------------------------------------------ datas */

test("periodo guardado invalido volta ao padrao (lixo no armazenamento nao quebra a aba)", () => {
  assert.ok(normalizePeriod("30d") === "30d");
  assert.ok(normalizePeriod("today") === "today");
  assert.ok(normalizePeriod("90d") === "7d");
  assert.ok(normalizePeriod(null) === "7d");
});

test("intervalo do periodo: 7 dias sao hoje e os 6 antes (nao 7 antes)", () => {
  assert.deepEqual(periodRange("2026-11-20", "7d"), { from: "2026-11-14", to: "2026-11-20" });
  assert.deepEqual(periodRange("2026-11-20", "today"), { from: "2026-11-20", to: "2026-11-20" });
  assert.deepEqual(periodRange("2026-11-20", "30d"), { from: "2026-10-22", to: "2026-11-20" });
});

test("intervalo vira o mes e o ano pelo calendario (conta de string erraria)", () => {
  assert.deepEqual(periodRange("2026-03-03", "7d"), { from: "2026-02-25", to: "2026-03-03" });
  assert.deepEqual(periodRange("2028-03-01", "7d"), { from: "2028-02-24", to: "2028-03-01" });
  assert.ok(shiftDay("2028-03-01", -1) === "2028-02-29", "ano bissexto");
  assert.deepEqual(periodRange("2027-01-05", "30d"), { from: "2026-12-07", to: "2027-01-05" });
  assert.deepEqual(periodRange("2027-01-01", "7d"), { from: "2026-12-26", to: "2027-01-01" });
});

test("dia invalido nao vira intervalo (nada de from=NaN na URL)", () => {
  assert.ok(shiftDay("2026-02-30", 0) === null);
  assert.ok(shiftDay("20/11/2026", -1) === null);
  assert.ok(periodRange("", "7d") === null);
});

test("hora e dia LOCAIS da filial, nunca os do aparelho nem o UTC", () => {
  // 02:30 UTC do dia 21 e 23:30 do dia 20 em Sao Paulo.
  assert.ok(localHour("2026-11-21T02:30:00.000Z", SP) === 23);
  assert.ok(localHour("2026-11-20T03:00:00.000Z", SP) === 0, "meia-noite e 0, nao 24");
  const parts = localDayParts("2026-11-21T02:30:00.000Z", SP, "pt-BR");
  assert.ok(parts.date === "20/11", parts.date);
  assert.ok(parts.weekdayShort === "sex", `sem o ponto do Intl: ${parts.weekdayShort}`);
  assert.ok(localHour("nao e data", SP) === null);
});

/* ---------------------------------------------------------------- barras */

const dayStart = (day) => `${day}T03:00:00.000Z`;
const days = (from, n, values) =>
  Array.from({ length: n }, (_, index) => ({
    start: dayStart(shiftDay(from, index)),
    revenueCents: values[index] ?? 0,
    orders: values[index] ? 3 : 0,
  }));

test("por dia a marca de cada barra e o MESMO indice do anterior, e o dia zerado fica", () => {
  const pace = {
    bucket: "day",
    timeZone: SP,
    current: { buckets: days("2026-11-14", 7, [1000, 0, 3000, 2000, 2500, 4000, 1500]) },
    previous: { buckets: days("2026-11-07", 7, [900, 1100, 2800, 2100, 2400, 5000, 8000]) },
  };
  const result = paceBars(pace);
  assert.ok(result.kind === "day");
  assert.ok(result.bars.length === 7);
  assert.ok(result.bars[1].cents === 0 && result.bars[1].height === 0, "dia sem venda continua na lista");
  assert.ok(result.bars[1].prevCents === 1100 && result.bars[1].prevStart === dayStart("2026-11-08"));
  assert.ok(result.max === 8000, "a escala considera a marca maior que qualquer barra");
  assert.ok(result.bars[6].mark === 100 && result.bars[6].live === true);
  assert.ok(result.bars[0].live === false);
  assert.ok(result.empty === false);
});

const hour = (day, h) => {
  // Sao Paulo e UTC-3 o ano inteiro desde 2019.
  const at = new Date(`${day}T00:00:00.000Z`);
  at.setUTCHours(h + 3);
  return at.toISOString();
};

test("por hora casa pela HORA LOCAL do dia comparado, nao pela posicao na lista", () => {
  const pace = {
    bucket: "hour",
    timeZone: SP,
    current: {
      buckets: [18, 19, 20].map((h, index) => ({ start: hour("2026-11-20", h), revenueCents: [5000, 12000, 7000][index], orders: 2 })),
    },
    previous: {
      // O dia comparado vem INTEIRO (24 horas); hoje comeca as 18h.
      buckets: Array.from({ length: 24 }, (_, h) => ({
        start: hour("2026-11-13", h),
        revenueCents: { 18: 4000, 19: 9000, 20: 11000, 21: 6000, 22: 2000 }[h] ?? 0,
        orders: 1,
      })),
    },
  };
  const result = paceBars(pace);
  assert.ok(result.kind === "hour");
  assert.deepEqual(
    result.bars.map((bar) => bar.hour),
    [18, 19, 20, 21, 22],
    "as horas em que o dia comparado vendeu depois de agora entram como futuro",
  );
  assert.ok(result.bars[0].prevCents === 4000, "18h de hoje contra 18h do dia comparado");
  assert.ok(result.bars[2].live === true && result.bars[2].future === false);
  assert.ok(result.bars[3].future === true && result.bars[3].cents === null && result.bars[3].height === 0);
  assert.ok(result.bars[4].prevCents === 2000);
});

test("hora sem anterior nao inventa marca (null, nao zero)", () => {
  const result = paceBars({
    bucket: "hour",
    timeZone: SP,
    current: { buckets: [{ start: hour("2026-11-20", 12), revenueCents: 100, orders: 1 }] },
    previous: { buckets: [] },
  });
  assert.ok(result.bars.length === 1);
  assert.ok(result.bars[0].prevCents === null && result.bars[0].mark === null);
});

test("periodo sem venda dos dois lados e vazio (vazio honesto, nao barras mortas)", () => {
  const pace = {
    bucket: "day",
    timeZone: SP,
    current: { buckets: days("2026-11-14", 7, []) },
    previous: { buckets: days("2026-11-07", 7, []) },
  };
  const result = paceBars(pace);
  assert.ok(result.empty === true && result.max === 1 && result.bars.length === 7);
  assert.ok(paceBars(null).bars.length === 0);
});

test("eixo de 30 dias: no maximo 5 rotulos, de 7 em 7 a partir de hoje, sem vazar da tela", () => {
  const ticks = axisTicks(30, "day");
  assert.deepEqual(ticks.map((tick) => tick.index), [1, 8, 15, 22, 29]);
  assert.ok(ticks[0].align === "start" && ticks[4].align === "end" && ticks[2].align === "center");
});

test("eixo de 7 dias mostra todos, centrados; eixo de horas no maximo 6", () => {
  const seven = axisTicks(7, "day");
  assert.ok(seven.length === 7 && seven.every((tick) => tick.align === "center"));
  const hours = axisTicks(14, "hour");
  assert.ok(hours.length <= 6, String(hours.length));
  assert.ok(hours[0].index === 0);
  assert.ok(axisTicks(0, "day").length === 0);
  assert.ok(axisTicks(24, "hour").length === 6);
});

/* ---------------------------------------------------------------- numeros */

test("ticket do periodo: sem pedido nao ha media (nada de divisao por zero)", () => {
  assert.ok(periodTicketCents({ totals: { orders: 0, revenueCents: 0, cancelledOrders: 0 } }) === null);
  assert.ok(periodTicketCents({ totals: { orders: 3, revenueCents: 1000, cancelledOrders: 0 } }) === 333);
});

test("margem so com base: sem custo cadastrado nao vira 100%", () => {
  assert.ok(marginPercent({ channels: [{ revenueCents: 10000, costCents: 0, marginCents: 10000 }] }) === null);
  assert.ok(marginPercent({ channels: [] }) === null);
  assert.ok(
    marginPercent({
      channels: [
        { revenueCents: 10000, costCents: 4000, marginCents: 6000 },
        { revenueCents: 5000, costCents: 2500, marginCents: 2500 },
      ],
    }) === 57,
    "soma das margens sobre a soma das receitas, nao media das porcentagens",
  );
});

test("preparo e atrasados: campo ausente e servidor antigo, nao zero", () => {
  assert.ok(prepMinutes({ summary: { avgPrepMinutes: 23.6 } }) === 24);
  assert.ok(prepMinutes({ summary: { avgPrepMinutes: null } }) === null);
  assert.ok(lateTickets({ summary: {} }) === null);
  assert.ok(lateTickets({ summary: { lateTickets: 0 } }) === 0);
});

/* ---------------------------------------------------------- mais vendidos */

test("mais vendidos por QUANTIDADE com a foto da lista leve e o faturamento", () => {
  const report = {
    products: [
      { productId: "a", name: "Pizza", quantitySold: 10, revenueCents: 90000 },
      { productId: "b", name: "Coca", quantitySold: 30, revenueCents: 30000 },
      { productId: "c", name: "Borda", quantitySold: 0, revenueCents: 0 },
      { productId: "d", name: "X-Bacon", quantitySold: 10, revenueCents: 95000 },
    ],
  };
  const top = bestSellers(report, [{ id: "b", imageUrl: "foto.png" }, { id: "a", imageUrl: "" }]);
  assert.deepEqual(top.map((row) => row.productId), ["b", "d", "a"], "empate decide pelo faturamento; zero vendido fica fora");
  assert.ok(top[0].imageUrl === "foto.png" && top[2].imageUrl === null);
  assert.ok(top[1].revenueCents === 95000);
  assert.ok(bestSellers(report, null, 1).length === 1);
});

/* ------------------------------------------------------ formas de pagamento */

test("Pix e Pix online viram UMA linha; maquininha antiga e nova tambem", () => {
  assert.ok(paymentGroup("PIX_ONLINE") === "pix" && paymentGroup("PIX_EXTERNAL") === "pix");
  assert.ok(paymentGroup("CARD_TERMINAL_CREDIT") === "credit");
  assert.ok(paymentGroup("METODO_NOVO") === "other");
  const rows = paymentRows({
    methods: [
      { method: "PIX_EXTERNAL", count: 3, amountCents: 3000 },
      { method: "PIX_ONLINE", count: 1, amountCents: 1000 },
      { method: "CASH", count: 2, amountCents: 2000 },
      { method: "CREDIT_MACHINE", count: 1, amountCents: 1000 },
      { method: "CARD_TERMINAL_CREDIT", count: 1, amountCents: 1000 },
    ],
  });
  assert.deepEqual(rows.map((row) => `${row.key}:${row.cents}`), ["pix:4000", "cash:2000", "credit:2000"]);
  assert.ok(rows[0].bar === 100 && rows[1].bar === 50);
});

test("participacao dos pagamentos soma 100 e estorno de outro periodo nao entra nela", () => {
  const rows = paymentRows({
    methods: [
      { method: "PIX_EXTERNAL", count: 1, amountCents: 1000 },
      { method: "CASH", count: 1, amountCents: 1000 },
      { method: "DEBIT_MACHINE", count: 1, amountCents: 1000 },
      { method: "VOUCHER", count: 0, amountCents: -500 },
    ],
  });
  const total = rows.reduce((sum, row) => sum + row.share, 0);
  assert.ok(total === 100, String(total));
  const refund = rows.find((row) => row.key === "voucher");
  assert.ok(refund && refund.share === 0 && refund.bar === 0 && refund.empty === true, "linha negativa fica, sem barra");
  assert.ok(rows[rows.length - 1].key === "voucher", "a negativa vai para o fim");
  assert.ok(paymentRows({ methods: [] }).length === 0);
});

/* ------------------------------------------------- o que cada bloco mostra */

test("placeholder carregando nao vira numero atual (o total de hoje sob '30 dias')", () => {
  assert.ok(blockView({ hasData: true, placeholder: true, matches: false, isError: false }) === "updating");
  assert.ok(blockView({ hasData: true, placeholder: true, matches: true, isError: false }) === "updating", "marca trocada: o periodo casa, mas e placeholder");
});

test("placeholder com a leitura nova falhada mostra o erro, nunca o numero do outro periodo", () => {
  assert.ok(blockView({ hasData: true, placeholder: true, matches: false, isError: true }) === "error");
});

test("dado de outro periodo sem a marca de placeholder tambem nao vale como atual", () => {
  assert.ok(blockView({ hasData: true, placeholder: false, matches: false, isError: false }) === "updating");
  assert.ok(blockView({ hasData: true, placeholder: false, matches: false, isError: true }) === "error");
});

test("dado proprio com renovacao falhada continua na tela (nao some por um minuto ruim)", () => {
  assert.ok(blockView({ hasData: true, placeholder: false, matches: true, isError: true }) === "ready");
  assert.ok(blockView({ hasData: true, placeholder: false, matches: true }) === "ready");
});

test("sem dado: carregando ou erro", () => {
  assert.ok(blockView({ hasData: false }) === "loading");
  assert.ok(blockView({ hasData: false, isError: true }) === "error");
  assert.ok(blockView(null) === "loading");
});

test("casar a resposta com o pedido: periodo do sales-pace e intervalo dos relatorios", () => {
  assert.ok(paceMatches({ period: "30d" }, "30d") && !paceMatches({ period: "today" }, "30d") && !paceMatches(null, "7d"));
  const range = { from: "2026-10-22", to: "2026-11-20" };
  assert.ok(rangeMatches({ period: { from: "2026-10-22", to: "2026-11-20" } }, range));
  assert.ok(!rangeMatches({ period: { from: "2026-11-20", to: "2026-11-20" } }, range));
  assert.ok(!rangeMatches({}, range));
});
