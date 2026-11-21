import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  OWNER_CHANNEL_ROWS,
  OWNER_CHANNEL_SPLIT_ROWS,
  activeOrdersCount,
  alertIcon,
  alertTone,
  averageTicketCents,
  barPercents,
  branchClock,
  branchDateKey,
  brandRows,
  channelRows,
  channelSplitAvailable,
  queryView,
  formatCount,
  monogram,
  needCopy,
  openTablesPending,
  pickUrgentAlert,
  pluralSuffix,
  sharesOf,
  showBrandSplit,
  splitMoney,
  todayLayout,
  topProducts,
} from "./owner-today-model.js";
import {
  ownerLensOptions,
  ownerLensSelectable,
  ownerLensStorageKey,
  resolveOwnerLens,
} from "./owner-lens.js";

/*
 * O contrato da aba HOJE. Cada teste nomeia o defeito que ele pega: um teste
 * que passaria com o codigo errado nao prova nada.
 */

const BR = { locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" };
const sum = (values) => values.reduce((total, value) => total + value, 0);

test("o dia e a hora sao os da FILIAL, nao os do aparelho", () => {
  // 02:30 UTC de 21/11 ainda e 20/11 em Sao Paulo (UTC-3): quem usasse o dia
  // UTC pediria o relatorio de amanha e mostraria zero a noite toda.
  const lateNight = Date.UTC(2026, 10, 21, 2, 30);
  assert.ok(branchDateKey(lateNight, "America/Sao_Paulo") === "2026-11-20");
  assert.ok(branchDateKey(lateNight, "UTC") === "2026-11-21");
  assert.ok(branchClock(lateNight, BR) === "23:30");
  assert.ok(branchClock(Date.UTC(2026, 10, 20, 23, 14), BR) === "20:14");
  // Meia-noite e "00", nunca "24".
  assert.ok(branchClock(Date.UTC(2026, 10, 21, 3, 5), BR) === "00:05");
});

test("o dinheiro em tres pecas: simbolo, inteiro e centavos colados", () => {
  const parts = splitMoney(486250, BR);
  assert.ok(parts.currency === "R$");
  assert.ok(parts.integer === "4.862", parts.integer);
  assert.ok(parts.fraction === ",50", parts.fraction);
  // Defeito que pega: somar centavos como float (0,1 + 0,2) ou perder o zero.
  assert.ok(splitMoney(5, BR).fraction === ",05");
  assert.ok(splitMoney(0, BR).integer === "0" && splitMoney(0, BR).fraction === ",00");
  assert.ok(splitMoney(123456789, BR).integer === "1.234.567");
  // Outra moeda e outro idioma vem da filial, nao fixos em reais.
  const us = splitMoney(486250, { locale: "en-US", currency: "USD" });
  assert.ok(us.currency === "$" && us.integer === "4,862" && us.fraction === ".50");
  assert.ok(formatCount(1234, "pt-BR") === "1.234");
});

test("a participacao SOMA 100 pelo maior resto, e linha sem venda fica em 0", () => {
  // 1/3 cada: arredondar cada um daria 33+33+33 = 99.
  const thirds = sharesOf([100, 100, 100]);
  assert.ok(sum(thirds) === 100, thirds.join());
  assert.deepEqual(thirds, [34, 33, 33]);
  // Arredondamento simples daria 101 (2 x 50,5).
  const shares = sharesOf([5050, 4950, 0]);
  assert.ok(sum(shares) === 100);
  assert.ok(shares[2] === 0, "linha sem venda nunca recebe o ponto que sobra");
  for (const values of [[1, 1, 1, 1, 1, 1, 1], [999, 1, 0, 0], [3, 7, 11, 13], [1240, 683, 310, 1024]]) {
    assert.ok(sum(sharesOf(values)) === 100, values.join());
  }
  assert.deepEqual(sharesOf([0, 0, 0]), [0, 0, 0]);
  assert.deepEqual(sharesOf([-5, Number.NaN, 0]), [0, 0, 0]);
  // A barra e relativa ao MAIOR, nao ao total: o maior enche a trilha.
  assert.deepEqual(barPercents([50, 100, 0]), [50, 100, 0]);
});

test("por canal: as quatro linhas na ordem fixa, INTERNAL vira Balcao e salao", () => {
  const report = {
    channels: [
      { origin: "INTERNAL", revenueCents: 102400, orders: 15, itemsSold: 30 },
      { origin: "IFOOD", revenueCents: 124050, orders: 19, itemsSold: 40 },
    ],
  };
  const rows = channelRows(report);
  assert.deepEqual(
    rows.map((row) => row.key),
    ["ifood", "link", "ninetynine", "house"],
    "a ordem e da tela, nao do faturamento (o servidor manda por faturamento)",
  );
  assert.ok(rows[3].origin === "INTERNAL" && rows[3].revenueCents === 102400);
  assert.ok(rows[1].empty && rows[1].share === 0 && rows[1].bar === 0);
  assert.ok(rows[0].bar === 100);
  assert.ok(sum(rows.map((row) => row.share)) === 100);
  // Dia sem venda: tudo vazio, nenhuma linha some.
  const empty = channelRows({ channels: [] });
  assert.ok(empty.length === 4 && empty.every((row) => row.empty && row.share === 0));
  assert.ok(channelRows(null).length === OWNER_CHANNEL_ROWS.length);
});

test("Salao x Balcao: com o VALOR por canal, cinco linhas que fecham no centavo; sem o valor, a linha unica de antes", () => {
  const internal = (byChannel, revenueCents = 102400, orders = 15) => ({
    origin: "INTERNAL", revenueCents, orders, itemsSold: 30, byChannel,
  });
  const ifood = { origin: "IFOOD", revenueCents: 124050, orders: 19, itemsSold: 40, byChannel: [{ channel: "DELIVERY", orders: 19, revenueCents: 124050 }] };
  const novo = {
    channels: [
      internal([
        { channel: "DINE_IN", orders: 6, revenueCents: 61200 },
        { channel: "COUNTER", orders: 5, revenueCents: 21000 },
        { channel: "TAKEAWAY", orders: 3, revenueCents: 14200 },
        { channel: "DELIVERY", orders: 1, revenueCents: 6000 },
      ]),
      ifood,
    ],
  };
  assert.ok(channelSplitAvailable(novo) === true);
  const rows = channelRows(novo, { split: true });
  assert.deepEqual(rows.map((row) => row.key), ["ifood", "link", "ninetynine", "counter", "dining"]);
  // Balcao = balcao + retirada + entrega do painel; Salao = mesa.
  assert.ok(rows[3].revenueCents === 21000 + 14200 + 6000 && rows[3].orders === 9, JSON.stringify(rows[3]));
  assert.ok(rows[4].revenueCents === 61200 && rows[4].orders === 6);
  assert.ok(sum(rows.map((row) => row.revenueCents)) === 102400 + 124050, "a soma das linhas e o total do dia");
  assert.ok(sum(rows.map((row) => row.share)) === 100);

  // Servidor antigo: contagem sem valor. Nao divide e nao inventa.
  const antigo = { channels: [internal([{ channel: "DINE_IN", orders: 6 }, { channel: "COUNTER", orders: 9 }]), { ...ifood, byChannel: [{ channel: "DELIVERY", orders: 19 }] }] };
  assert.ok(channelSplitAvailable(antigo) === false);
  assert.ok(channelSplitAvailable(antigo, true) === false, "valor ausente no interno vence o sales-pace");
  assert.deepEqual(channelRows(antigo).map((row) => row.key), ["ifood", "link", "ninetynine", "house"]);

  // Sem pedido interno hoje (nenhum byChannel para olhar): decide pelo sales-pace.
  const semInterno = { channels: [{ origin: "PUBLIC_LINK", revenueCents: 5000, orders: 1, itemsSold: 1, byChannel: [] }] };
  assert.ok(channelSplitAvailable(semInterno) === false);
  assert.ok(channelSplitAvailable(semInterno, true) === true);
  const vazio = channelRows(semInterno, { split: true });
  assert.ok(vazio[3].empty && vazio[4].empty && vazio[3].share === 0);
  // Interno com pedido e sem byChannel nenhum: servidor que nao separa.
  assert.ok(channelSplitAvailable({ channels: [internal(undefined)] }, true) === false);
  // Salao maior que o interno (dado incoerente): limitado, nunca negativo.
  const torto = channelRows({ channels: [internal([{ channel: "DINE_IN", orders: 99, revenueCents: 999999 }])] }, { split: true });
  assert.ok(torto[4].revenueCents === 102400 && torto[3].revenueCents === 0 && torto[3].orders === 0);
});

test("dado de OUTRA marca ou dia (placeholder) nunca aparece como atual; falha nova vira Tentar de novo", () => {
  const other = { totals: { revenueCents: 490750 } };
  // Trocou a marca: so ha o dado de "Todas" e a leitura da Sabor esta indo.
  const updating = queryView({ data: other, isPlaceholderData: true, isError: false });
  assert.deepEqual(updating, { state: "updating", show: true, stale: true, live: false, retry: false });
  // A leitura nova falhou com o placeholder ainda na mao: erro, nunca o numero da outra marca.
  const failedNew = queryView({ data: other, isPlaceholderData: true, isError: true });
  assert.ok(failedNew.state === "error" && failedNew.show === false && failedNew.retry === true);
  // Dado PROPRIO e a renovacao falhou: o dado fica, o "ao vivo" apaga, sem botao.
  const refreshFailed = queryView({ data: other, isPlaceholderData: false, isError: true });
  assert.deepEqual(refreshFailed, { state: "ready", show: true, stale: false, live: false, retry: false });
  // Sem dado nenhum: carregando; sem dado e com erro: erro.
  assert.ok(queryView({ data: undefined, isPlaceholderData: false, isError: false }).state === "loading");
  assert.ok(queryView({ data: undefined, isError: true }).state === "error");
  assert.ok(queryView(null).state === "loading" && queryView(null).show === false);
  // Dado proprio e saudavel: o unico caso com "ao vivo".
  assert.deepEqual(queryView({ data: other, isPlaceholderData: false, isError: false }), { state: "ready", show: true, stale: false, live: true, retry: false });
});

test("por marca: ordem da lista, logo da lista, loja principal por ultimo", () => {
  const brands = [
    { id: "b-cas", name: "Caseritta Pizzaria", logoUrl: "/c.webp", isActive: true },
    { id: "b-sab", name: "Sabor que Vicia", logoUrl: null, isActive: true },
    { id: "b-off", name: "Marca desligada", logoUrl: null, isActive: false },
    { id: "none", name: "Principal", isActive: true },
  ];
  const report = {
    byBrand: [
      { brandId: "b-sab", name: "Sabor que Vicia", orders: 29, totalCents: 106510 },
      { brandId: "b-cas", name: "Caseritta Pizzaria", orders: 50, totalCents: 352740 },
      { brandId: "b-dom", name: "Dom Vitório", orders: 7, totalCents: 54000 },
    ],
    withoutBrand: { orders: 3, totalCents: 9000 },
  };
  const rows = brandRows(report, brands);
  assert.deepEqual(
    rows.map((row) => row.id),
    ["b-cas", "b-sab", "b-dom", "none"],
  );
  assert.ok(rows[0].logoUrl === "/c.webp", "logo vem da lista de marcas");
  assert.ok(rows[2].logoUrl === null, "marca so do relatorio fica com monograma");
  assert.ok(rows[3].main === true && rows[3].name === null);
  assert.ok(sum(rows.map((row) => row.share)) === 100);
  assert.ok(!rows.some((row) => row.id === "b-off"), "marca desligada sem venda nao ocupa linha");
  // Sem pedido sem marca, a loja principal nao aparece com zero.
  const noMain = brandRows({ byBrand: report.byBrand, withoutBrand: { orders: 0, totalCents: 0 } }, brands);
  assert.ok(!noMain.some((row) => row.main));
  // Marca ativa sem venda hoje aparece com "Sem venda hoje".
  const quiet = brandRows({ byBrand: [], withoutBrand: { orders: 0, totalCents: 0 } }, brands);
  assert.deepEqual(quiet.map((row) => row.empty), [true, true]);
});

test("o seletor Por marca so com a lente em Todas e duas marcas ou mais", () => {
  assert.ok(showBrandSplit(null, [{}, {}]) === true);
  assert.ok(showBrandSplit(null, [{}]) === false);
  assert.ok(showBrandSplit("b-cas", [{}, {}, {}]) === false, "com uma marca na lente nao ha o que dividir");
  assert.ok(showBrandSplit(null, null) === false);
});

test("precisa de voce: CRITICO primeiro, depois o mais recente", () => {
  const alerts = [
    { id: "a", severity: "WARNING", status: "OPEN", title: "Pedido 1048 atrasado", createdAt: "2026-11-20T23:10:00Z", metadata: null },
    { id: "b", severity: "WARNING", status: "OPEN", title: "Mais novo", createdAt: "2026-11-20T23:12:00Z", metadata: null },
    { id: "c", severity: "CRITICAL", status: "OPEN", title: "iFood fechou", createdAt: "2026-11-20T22:00:00Z", metadata: { brandId: "b-dom" } },
  ];
  const pick = pickUrgentAlert(alerts, null);
  assert.ok(pick.alert.id === "c", "o critico vence o mais recente");
  assert.ok(pick.others === 2 && pick.critical && !pick.wholeHouse);
  const noCritical = pickUrgentAlert(alerts.slice(0, 2), null);
  assert.ok(noCritical.alert.id === "b", "sem critico, o mais recente");
  assert.ok(pickUrgentAlert([], null) === null);
  // "Aberto" e ativo (aberto ou assumido), como no sino e na folha: um aviso
  // assumido continua contando. Ele so nao e o destaque enquanto houver outro
  // sem ninguem cuidando.
  const soAssumido = pickUrgentAlert([{ ...alerts[0], status: "ACKNOWLEDGED" }], null);
  assert.ok(soAssumido !== null && soAssumido.cared === true && soAssumido.others === 0);
  assert.ok(needCopy(soAssumido).subKey === "owner.today.need.caredOnly");
  const criticoAssumido = alerts.map((alert) =>
    alert.severity === "CRITICAL" ? { ...alert, status: "ACKNOWLEDGED" } : alert,
  );
  const comAssumido = pickUrgentAlert(criticoAssumido, null);
  assert.ok(comAssumido.cared === false, "o destaque e quem ainda nao tem ninguem cuidando");
  assert.ok(comAssumido.alert.severity !== "CRITICAL", "o critico assumido cede o destaque");
  assert.ok(comAssumido.others === pickUrgentAlert(alerts, null).others, "assumir nao muda a contagem de abertos");
  const todosAssumidos = pickUrgentAlert(alerts.map((alert) => ({ ...alert, status: "ACKNOWLEDGED" })), null);
  assert.ok(todosAssumidos.cared === true && todosAssumidos.alert.severity === "CRITICAL");
  assert.ok(/^owner\.today\.need\.caredMore(One|Many)$/.test(needCopy(todosAssumidos).subKey));
  assert.ok(pickUrgentAlert([{ ...alerts[0], status: "RESOLVED" }, { ...alerts[0], status: "DISMISSED" }], null) === null, "resolvido e dispensado nao sao abertos");
});

test("precisa de voce com marca na lente: a marca e a casa inteira", () => {
  const alerts = [
    { id: "c", severity: "CRITICAL", status: "OPEN", title: "iFood da Dom fechou", createdAt: "2026-11-20T22:00:00Z", metadata: { brandId: "b-dom" } },
    { id: "a", severity: "WARNING", status: "OPEN", title: "Caixa com diferenca", createdAt: "2026-11-20T23:00:00Z", metadata: {} },
  ];
  const caseritta = pickUrgentAlert(alerts, "b-cas");
  assert.ok(caseritta.alert.id === "a", "o aviso de outra marca nao sobe");
  assert.ok(caseritta.wholeHouse === true, "aviso sem marca e da casa inteira");
  assert.ok(caseritta.others === 0);
  const dom = pickUrgentAlert(alerts, "b-dom");
  assert.ok(dom.alert.id === "c" && dom.wholeHouse === false && dom.others === 1);
});

test("o quadradinho do aviso: desenho pelo modulo, cor pela gravidade", () => {
  assert.ok(alertIcon("KITCHEN") === "clock" && alertIcon("INVENTORY") === "box" && alertIcon("CASH") === "cash");
  assert.ok(alertIcon("NOVO_MODULO") === "alert", "modulo desconhecido nunca fica sem desenho");
  assert.ok(alertTone("CRITICAL") === "crit" && alertTone("WARNING") === "warn" && alertTone("INFO") === "info");
});

test("as frases do precisa de voce, com o plural certo", () => {
  assert.ok(needCopy(null).state === "clear");
  const base = { alert: { title: "X" }, critical: false, wholeHouse: false };
  assert.ok(needCopy({ ...base, others: 0 }).subKey === "owner.today.need.only");
  assert.ok(needCopy({ ...base, others: 1 }).subKey === "owner.today.need.moreOne");
  assert.ok(needCopy({ ...base, others: 2 }).subKey === "owner.today.need.moreMany");
  assert.ok(needCopy({ ...base, others: 2, wholeHouse: true }).subKey === "owner.today.need.moreManyHouse");
  assert.ok(needCopy({ ...base, others: 0, critical: true }).state === "critical");
  assert.ok(pluralSuffix(1) === "One" && pluralSuffix(0) === "Many" && pluralSuffix(2) === "Many");
});

test("os tres numeros: ticket sem pedido nao existe, em andamento soma as origens", () => {
  assert.ok(averageTicketCents({ totals: { orders: 86, revenueCents: 486250 } }) === 5654);
  assert.ok(averageTicketCents({ totals: { orders: 0, revenueCents: 0 } }) === null, "0/0 nao vira R$ 0,00 nem NaN");
  assert.ok(activeOrdersCount({ activeByOrigin: { INTERNAL: 4, PUBLIC_LINK: 2, IFOOD: 3, NINETYNINE_FOOD: 0 } }) === 9);
  // Servidor sem o campo novo: soma os estados ativos e ignora entregue/cancelado.
  assert.ok(activeOrdersCount({ byStatus: { SENT: 2, READY: 1, DELIVERED: 40, CANCELLED: 3 } }) === 3);
  assert.ok(activeOrdersCount(null) === 0);
});

test("mais pedidos: os tres por QUANTIDADE, desempate estavel, foto pelo id", () => {
  const report = {
    products: [
      // O servidor ordena por faturamento: a pizza vem primeiro.
      { productId: "p-pizza", name: "Pizza Tradicional Grande (8 pedaços) - 1 ou 2 sabores", quantitySold: 23, revenueCents: 160000 },
      { productId: "p-coca", name: "Coca-Cola 2 litros", quantitySold: 31, revenueCents: 43400 },
      { productId: "p-x", name: "X-Salada", quantitySold: 23, revenueCents: 55200 },
      { productId: "p-agua", name: "Água sem gás", quantitySold: 23, revenueCents: 9200 },
      { productId: "p-zero", name: "Nada vendido", quantitySold: 0, revenueCents: 0 },
    ],
  };
  const products = [{ id: "p-coca", imageUrl: "/coca.webp" }, { id: "p-pizza", imageUrl: "" }];
  const top = topProducts(report, products);
  assert.deepEqual(top.map((row) => row.productId), ["p-coca", "p-pizza", "p-x"]);
  assert.ok(top[0].imageUrl === "/coca.webp");
  assert.ok(top[1].imageUrl === null, "foto vazia vira marcador, nunca imagem quebrada");
  assert.ok(top[2].imageUrl === null, "produto fora da lista fica sem foto");
  // Mesma quantidade e mesmo faturamento: o nome decide, e a ordem nao muda.
  const tie = topProducts({ products: [
    { productId: "2", name: "B", quantitySold: 1, revenueCents: 1 },
    { productId: "1", name: "A", quantitySold: 1, revenueCents: 1 },
  ] }, null);
  assert.deepEqual(tie.map((row) => row.name), ["A", "B"]);
  assert.ok(topProducts({ products: [] }, null).length === 0);
});

test("mesa aberta: produtos contam pela conta fechada, o aviso compara itens", () => {
  const channels = { channels: [{ itemsSold: 40 }, { itemsSold: 12 }] };
  assert.ok(openTablesPending(channels, { products: [{ quantitySold: 50 }] }) === true);
  assert.ok(openTablesPending(channels, { products: [{ quantitySold: 52 }] }) === false);
  assert.ok(openTablesPending({ channels: [] }, { products: [] }) === false, "dia sem venda nao acusa mesa aberta");
});

test("quem ve o que na aba Hoje, por permissao", () => {
  const all = todayLayout({ sales: true, liveOrders: true, alerts: true });
  assert.deepEqual(all.cells, ["orders", "ticket", "live"]);
  assert.ok(all.hero && all.need && all.hot && all.where);
  const orders = todayLayout({ sales: false, liveOrders: true, alerts: false });
  assert.deepEqual(orders.cells, ["live"]);
  assert.ok(!orders.hero && !orders.need && !orders.hot && !orders.where, "sem report.view nenhum valor de venda");
  const alerts = todayLayout({ alerts: true });
  assert.deepEqual(alerts.cells, []);
  assert.ok(alerts.need && !alerts.hero);
  const sales = todayLayout({ sales: true });
  assert.deepEqual(sales.cells, ["orders", "ticket"], "sem order.view, em andamento some e as outras ficam");
});

test("monograma e lente de marca", () => {
  assert.ok(monogram("Sabor que Vicia") === "SV");
  assert.ok(monogram("Caseritta Pizzaria") === "CP");
  assert.ok(monogram("Dom Vitório") === "DV");
  assert.ok(monogram("  ") === "");
  const brands = [
    { id: "b1", name: "Caseritta Pizzaria", isActive: true },
    { id: "b2", name: "Sabor que Vicia", isActive: true },
    { id: "b3", name: "Velha", isActive: false },
  ];
  const options = ownerLensOptions(brands);
  assert.deepEqual(options.map((option) => option.id), [null, "b1", "b2", "none"]);
  assert.ok(ownerLensSelectable(brands, true) === true);
  assert.ok(ownerLensSelectable(brands, false) === false, "sem branch.manage, sem botao");
  assert.ok(ownerLensSelectable([], true) === false);
  assert.ok(resolveOwnerLens("b2", brands, true) === "b2");
  assert.ok(resolveOwnerLens("b3", brands, true) === null, "marca desligada volta para Todas");
  assert.ok(resolveOwnerLens("b2", brands, false) === null, "sem permissao a escolha salva nao vale");
  assert.ok(resolveOwnerLens("none", brands, true) === "none");
  assert.ok(ownerLensStorageKey({ tenantId: "t", branchId: "b", id: "u" }) === "ros.dono.marca.t.b.u");
});

/* ---------------------------------------------------------- o texto */

const src = fileURLToPath(new URL("../", import.meta.url));
const parts = join(src, "i18n/locales/parts");

/** Achata `{ owner: { today: { x: "..." } } }` lido como texto. */
function flatCatalog(file) {
  const out = new Map();
  const stack = [];
  for (const line of readFileSync(join(parts, file), "utf8").replace(/\r\n/g, "\n").split("\n")) {
    const match = /^(\s+)([A-Za-z]+):\s*(.*)$/.exec(line);
    if (!match) continue;
    const depth = match[1].length / 2 - 1;
    stack.length = depth;
    stack[depth] = match[2];
    const value = /^"(.*)",?$/.exec(match[3]);
    if (value) out.set(stack.join("."), value[1]);
  }
  return out;
}

test("toda chave que o modelo devolve existe nos dois idiomas", () => {
  for (const locale of ["pt-BR", "en-US"]) {
    const catalog = flatCatalog(`${locale}.ownerToday.ts`);
    const keys = [
      needCopy(null).titleKey,
      needCopy(null).subKey,
    ];
    for (const others of [0, 1, 2]) {
      for (const wholeHouse of [false, true]) {
        keys.push(needCopy({ alert: { title: "x" }, others, critical: false, wholeHouse }).subKey);
      }
    }
    for (const key of keys) assert.ok(catalog.has(key), `${locale}: ${key}`);
    for (const row of [...OWNER_CHANNEL_ROWS, ...OWNER_CHANNEL_SPLIT_ROWS]) {
      assert.ok(catalog.has(`owner.today.where.channel.${row.key}`), `${locale}: canal ${row.key}`);
    }
    for (const base of ["owner.today.hot.sold", "owner.today.where.orders"]) {
      assert.ok(catalog.has(`${base}One`) && catalog.has(`${base}Many`), `${locale}: plural de ${base}`);
    }
  }
});

test("mensagens da aba Hoje cabem em 2 linhas a 360 px", () => {
  // 360 px - 2 x 16 de margem - 2 x 16 do cartao = 296 px; a 13 px a letra media
  // da Hanken tem ~6,6 px: 44 letras por linha. Com folga: 2 linhas = 80 letras.
  const LIMIT = 80;
  for (const locale of ["pt-BR", "en-US"]) {
    const catalog = flatCatalog(`${locale}.ownerToday.ts`);
    const messages = [...catalog.entries()].filter(([key]) =>
      /\.(need|msg|reserved|hot\.note|state)\./.test(`${key}.`) || /\.(error|empty|note)[A-Za-z]*$/.test(key),
    );
    assert.ok(messages.length >= 8, `${locale}: mensagens encontradas ${messages.length}`);
    for (const [key, value] of messages) {
      const worst = value.replace(/\{\{[a-z]+\}\}/gi, "999");
      assert.ok(worst.length <= LIMIT, `${locale} ${key} tem ${worst.length} letras: "${worst}"`);
    }
  }
});

test("cada area tem o seu par de arquivos de texto, com as mesmas chaves", () => {
  const files = readdirSync(parts).filter((name) => /^(pt-BR|en-US)\.owner[A-Za-z]*\.ts$/.test(name));
  const areas = new Set(files.map((name) => name.replace(/^(pt-BR|en-US)\./, "")));
  for (const area of ["owner.ts", "ownerToday.ts", "ownerAlerts.ts", "ownerMenu.ts", "ownerReports.ts", "ownerStores.ts"]) {
    assert.ok(areas.has(area), `falta o par ${area}`);
  }
  for (const area of areas) {
    const keys = (locale) =>
      [...readFileSync(join(parts, `${locale}.${area}`), "utf8").replace(/\r\n/g, "\n").matchAll(/^(\s+)([A-Za-z]+):/gm)].map(
        (match) => `${match[1].length}:${match[2]}`,
      );
    assert.deepEqual(keys("en-US"), keys("pt-BR"), `chaves diferentes em ${area}`);
  }
});
