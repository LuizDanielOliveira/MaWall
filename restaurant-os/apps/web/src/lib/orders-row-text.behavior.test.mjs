import assert from "node:assert/strict";
import test from "node:test";
import { initPtBrI18n, registerTsxHooks, staticMarkup } from "./testing/mount-tsx.mjs";

/**
 * O QUE A LINHA DE PEDIDOS ESCREVE — montada com o catalogo pt-BR de verdade.
 *
 * Tres frases que a captura do dono mostrou erradas:
 *  - "0 item · R$ 27,00": em pt, 0 cai na categoria "one" e o pedido CANCELADO
 *    inteiro nao contava item nenhum ao lado de um total de dinheiro;
 *  - "ha 128 min": acima de uma hora o tempo vira horas;
 *  - "Pago no aplicativo — NAO cobrar na entrega." (a linha gravada pelo
 *    servidor, sem til) num chip AMARELO. Virou chip neutro e, no acabamento
 *    da Onda 1, saiu da linha: o carimbo da comanda ja diz "PAGO", e o selo
 *    abria uma terceira faixa em quase todo pedido do iFood. A linha crua
 *    continua nunca virando texto de tela nem selo amarelo. O "A receber na
 *    entrega" continua literal e com tom de aviso.
 */
registerTsxHooks();

const { createElement } = await import("react");
const { configureFormatting } = await import("../ui/formatters.ts");
configureFormatting({
  locale: "pt-BR",
  currency: "BRL",
  timeZone: "America/Sao_Paulo",
});
const i18n = await initPtBrI18n();
const { OrderCard } = await import("../components/orders/OrderCard.tsx");
const { getOrderRowItemsCount } = await import("../components/orders/orders.utils.ts");

const AGORA = Date.parse("2026-09-12T19:18:30.000Z");

const pedido = (extra = {}) => ({
  id: "ord-8208",
  code: "8208",
  origin: "IFOOD",
  channel: "DELIVERY",
  status: "DELIVERED",
  createdAt: new Date(AGORA - 5 * 60_000).toISOString(),
  items: [],
  totalCents: 2700,
  delivery: null,
  channelLink: null,
  fulfillmentNote: null,
  ...extra,
});

const item = (quantity, status) => ({
  id: `i-${quantity}-${status}`,
  quantity,
  status,
  unitPriceCents: 1000,
});

function linha(order) {
  return staticMarkup(
    createElement(OrderCard, {
      order,
      selected: false,
      now: AGORA,
      onSelect: () => {},
    }),
  );
}

const semTags = (html) => html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&");

test("pedido cancelado inteiro conta o que foi pedido; zero le '0 itens'", async () => {
  const cancelado = pedido({
    status: "CANCELLED",
    items: [item(1, "CANCELLED"), item(2, "CANCELLED")],
  });
  assert.equal(getOrderRowItemsCount(cancelado), 3);
  assert.ok(semTags(await linha(cancelado)).includes("3 itens"));

  // Nos demais, o item cancelado continua de fora.
  const vivo = pedido({ status: "IN_PREPARATION", items: [item(1, "CANCELLED"), item(2, "PENDING")] });
  assert.equal(getOrderRowItemsCount(vivo), 2);

  const vazio = semTags(await linha(pedido({ status: "CANCELLED", items: [] })));
  assert.ok(vazio.includes("0 itens"), `"0 item" voltou: ${vazio}`);
  assert.doesNotMatch(vazio, /\b0 item\b(?!s)/);
});

test("acima de 60 min o tempo vira horas; abaixo continua em minutos", async () => {
  // Onda 3 (A7): a idade so aparece ao lado de "Atrasado"/"Critico"; a
  // situacao fala sozinha. O pedido na cozinha ha 128 min e o caso com idade.
  const naCozinha = (minutos) => {
    const at = new Date(AGORA - minutos * 60_000).toISOString();
    return pedido({ status: "IN_PREPARATION", createdAt: at, sentAt: at });
  };
  const antigo = semTags(await linha(naCozinha(128)));
  assert.ok(antigo.includes(i18n.t("orders.row.sinceElapsed", { elapsed: "2h08" })), antigo);
  assert.doesNotMatch(antigo, /h[aá] \d{2,} min/);

  // Abaixo de uma hora (o relogio da cozinha, sem atraso): minutos.
  const recente = semTags(await linha(naCozinha(12)));
  assert.ok(recente.includes(i18n.t("orders.row.since", { count: 12 })), recente);
});

test("a linha gravada 'Pago no aplicativo' nunca vira selo nem abre faixa; 'A receber' fica aviso", async () => {
  const nota = [
    "Entrega: Rua A, 10",
    "Pago no aplicativo — NAO cobrar na entrega.",
  ].join("\n");
  const pago = await linha(pedido({ fulfillmentNote: nota }));
  assert.doesNotMatch(pago, /order-row-chip/, "o pago virou selo na linha");
  assert.doesNotMatch(pago, /order-row-chips/, "o pago abriu uma terceira faixa");
  assert.doesNotMatch(semTags(pago), /\bNAO\b/, "a linha crua do servidor voltou para a tela");
  assert.doesNotMatch(semTags(pago), /Pago no aplicativo/);

  const receber = await linha(
    pedido({ fulfillmentNote: "A receber na entrega: R$ 27,00 (troco para R$ 50,00)" }),
  );
  assert.match(
    receber,
    /class="order-row-chip" data-tone="warning">A receber na entrega: R\$ 27,00/,
  );
});

test("o cabecalho da lista vazia le '0 pedidos', nao '0 pedido'", () => {
  // Em pt, 0 cai na categoria "one" do CLDR; sem `_zero` o recorte vazio
  // (ex.: Filtros num status sem pedido) dizia "0 pedido".
  assert.equal(i18n.t("orders.center.ordersCount", { count: 0 }), "0 pedidos");
  assert.equal(i18n.t("orders.center.ordersCount", { count: 1 }), "1 pedido");
  assert.equal(i18n.t("orders.center.ordersCount", { count: 12 }), "12 pedidos");
});

test("a linha tem duas faixas: #codigo, nome e tempo; origem, tipo, itens e total", async () => {
  const html = await linha(
    pedido({
      status: "IN_PREPARATION",
      sentAt: new Date(AGORA - 5 * 60_000).toISOString(),
      customerName: "Marina Couto",
    }),
  );
  const faixas = html.match(/class="order-row-line[^"]*"/g) ?? [];
  assert.equal(faixas.length, 2, `a linha tem ${faixas.length} faixas`);
  assert.doesNotMatch(html, /order-row-chips/, "sem selo, nao ha terceira faixa");
  // O codigo leva o "#", como na comanda; a esquerda corta, a direita nao.
  assert.match(html, /class="order-row-code">#8208</);
  assert.match(html, /class="order-row-lead">/);
  assert.match(html, /class="order-row-trail">/);
  // "N itens" continua no HTML, e o total fica na faixa 2.
  assert.match(semTags(html), /0 itens/);
  assert.match(html, /class="order-row-total">R\$\s27,00</);
});

test("ao lado da situacao a idade vai para a direita da faixa 1, e sai da faixa 2", async () => {
  const atrasado = await linha(
    pedido({
      status: "IN_PREPARATION",
      createdAt: new Date(AGORA - 25 * 60_000).toISOString(),
      sentAt: new Date(AGORA - 25 * 60_000).toISOString(),
    }),
  );
  const meta = atrasado.indexOf('class="order-row-line is-meta"');
  const direita = atrasado.slice(atrasado.indexOf('class="order-row-right"'), meta);
  assert.match(direita, /Atrasado/);
  assert.match(direita, /class="order-row-age">h[aá] 25 min</);
  assert.doesNotMatch(semTags(atrasado.slice(meta)), /h[aá] \d+ min/, "a idade continuou na faixa 2");
});
