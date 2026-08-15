import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { resolveOrderTotal } from "../components/orders/orders.money.js";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const utils = read("../components/orders/orders.utils.ts");
const card = read("../components/orders/OrderCard.tsx");
const detail = read("../components/orders/OrderDetailPanel.tsx");

const item = (unitPriceCents, quantity = 1, status = "SENT") => ({
  id: `item-${unitPriceCents}-${quantity}-${status}`,
  unitPriceCents,
  quantity,
  status,
});

/**
 * DEFEITO REAL: todo pedido de mesa mostrava R$ 0,00.
 *
 * `Order.totalCents` e `Int @default(0)` e ninguem a escreve no fluxo dine-in —
 * a autoridade de dinheiro da mesa e a Bill. Como `typeof 0 === "number"`, o
 * curto-circuito `if (typeof order.totalCents === "number") return ...` devolvia
 * zero e a soma dos itens logo abaixo era codigo morto.
 */
test("pedido de mesa soma os itens em vez de acreditar na coluna zerada", () => {
  const total = resolveOrderTotal({
    channel: "DINE_IN",
    totalCents: 0,
    items: [item(3000), item(3000)],
  });

  assert.equal(total.cents, 6000);
  assert.equal(total.source, "items");
});

test("item cancelado nao entra na conta da mesa", () => {
  const total = resolveOrderTotal({
    channel: "DINE_IN",
    totalCents: 0,
    items: [item(3000, 2), item(4500, 1, "CANCELLED")],
  });

  assert.equal(total.cents, 6000);
});

test("mesa sem itens no payload responde DESCONHECIDO, nunca zero", () => {
  const total = resolveOrderTotal({ channel: "DINE_IN", totalCents: 0 });

  assert.equal(total.cents, null);
  assert.equal(total.source, "unknown");
});

/**
 * O outro lado da mesma regra: balcao, retirada e entrega nascem em
 * `DirectOrderService`, que GRAVA `totalCents` com taxa e desconto ja
 * aplicados. Somar itens ali esconderia a taxa de entrega e o cupom.
 */
test("pedido de canal mantem o total do servidor, com taxa e desconto", () => {
  const total = resolveOrderTotal({
    channel: "DELIVERY",
    totalCents: 8500,
    items: [item(7000)],
  });

  assert.equal(total.cents, 8500, "a taxa de entrega nao pode sumir da tela");
  assert.equal(total.source, "server");
});

test("balcao sem total do servidor ainda soma os itens em vez de mentir", () => {
  const total = resolveOrderTotal({
    channel: "COUNTER",
    items: [item(1200, 3)],
  });

  assert.equal(total.cents, 3600);
  assert.equal(total.source, "items");
  assert.deepEqual(resolveOrderTotal({ channel: "COUNTER" }), {
    cents: null,
    source: "unknown",
  });
});

test("zero de verdade continua zero", () => {
  // Mesa com todos os itens cancelados: o total E zero, e dizer "—" ai seria a
  // mentira oposta.
  const total = resolveOrderTotal({
    channel: "DINE_IN",
    totalCents: 0,
    items: [item(3000, 1, "CANCELLED")],
  });

  assert.equal(total.cents, 0);
  assert.equal(total.source, "items");
});

test("as telas leem a autoridade unica e tratam o desconhecido", () => {
  assert.match(utils, /return resolveOrderTotal\(order\)\.cents;/);
  assert.match(utils, /getOrderTotalCents\(order: Order\): number \| null/);
  // A forma antiga do defeito nao pode voltar.
  assert.doesNotMatch(
    utils,
    /if \(typeof order\.totalCents === "number"\) return order\.totalCents;/,
  );

  for (const [name, source] of [
    ["OrderCard", card],
    ["OrderDetailPanel", detail],
  ]) {
    assert.match(
      source,
      /[tT]otalCents === null\s*\?\s*t\("orders\.common\.totalUnknown"\)/,
      `${name} precisa renderizar o total desconhecido como ausencia`,
    );
    assert.match(
      source,
      /t\("orders\.common\.totalUnknownHint"\)/,
      `${name} precisa explicar por que o total nao esta disponivel`,
    );
  }
  // O teto do estorno nao pode virar zero (bloquearia todo estorno) por causa
  // do total desconhecido.
  assert.match(detail, /Math\.max\(1, \(order \? getOrderTotalCents\(order\) : null\) \?\? 1\)/);
});

test("os dois catalogos explicam o total indisponivel", () => {
  for (const locale of ["pt-BR", "en-US"]) {
    const catalog = read(`../i18n/locales/${locale}.ts`);
    assert.match(catalog, /totalUnknown: "—"/, `${locale} sem totalUnknown`);
    assert.match(
      catalog,
      /totalUnknownHint:/,
      `${locale} sem totalUnknownHint`,
    );
  }
});
