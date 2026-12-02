/**
 * Roteiro da aba HOJE para a sonda de celular (`../check-owner-app-mobile.mjs`).
 *
 * Dados com os nomes do cliente real (tres marcas, uma operacao) e nomes longos
 * de verdade, para provar que nada corta. As vendas sao inventadas e
 * conhecidas: cada verificacao compara a tela com a conta feita aqui.
 *
 * Cenarios: dono com tudo e 3 marcas; uma marca na lente; dia sem venda; so
 * `order.view`; so `alert.view`; erro 500 em `reports/channels`; o ritmo
 * (F5: comparacao acima, abaixo, igual, sem base e sem venda; a curva com
 * ponteiro, dedo e teclado; servidor antigo 404; erro 500 com tentar de novo);
 * carregando (resposta atrasada, sem pulo de layout).
 */

/* ---------------------------------------------------------------- dados */

const svg = (body, bg) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" fill="${bg}"/>${body}</svg>`,
  )}`;

const LOGO_CASERITTA = svg(
  '<circle cx="48" cy="48" r="30" fill="#f4d35e"/><text x="48" y="58" font-size="30" font-family="Georgia" font-weight="700" text-anchor="middle" fill="#7a1f12">C</text>',
  "#7a1f12",
);
const LOGO_SABOR = svg(
  '<path d="M18 62c10-30 50-30 60 0z" fill="#ffb703"/><rect x="18" y="64" width="60" height="10" rx="5" fill="#fb8500"/>',
  "#023047",
);
const PHOTO_COCA = svg(
  '<rect x="36" y="14" width="24" height="70" rx="10" fill="#b5121b"/><rect x="36" y="40" width="24" height="12" fill="#f5f5f5"/>',
  "#f1e7d8",
);
const PHOTO_PIZZA = svg(
  '<circle cx="48" cy="48" r="38" fill="#e9a23b"/><circle cx="48" cy="48" r="31" fill="#d1462f"/><circle cx="36" cy="40" r="6" fill="#fff3d6"/><circle cx="58" cy="54" r="6" fill="#fff3d6"/><circle cx="50" cy="32" r="4" fill="#2f6b2f"/>',
  "#3a2a1e",
);

export const BRANDS = [
  { id: "b-cas", name: "Caseritta Pizzaria", slug: "caseritta", logoUrl: LOGO_CASERITTA, coverUrl: null, description: null, accentColor: null, isActive: true, categoryCount: 8, createdAt: "2026-01-01T00:00:00.000Z" },
  { id: "b-sab", name: "Sabor que Vicia", slug: "sabor", logoUrl: LOGO_SABOR, coverUrl: null, description: null, accentColor: null, isActive: true, categoryCount: 4, createdAt: "2026-01-01T00:00:00.000Z" },
  { id: "b-dom", name: "Dom Vitório", slug: "dom", logoUrl: null, coverUrl: null, description: null, accentColor: null, isActive: true, categoryCount: 3, createdAt: "2026-01-01T00:00:00.000Z" },
];

/** Vendas por marca e canal: [centavos, pedidos, itens]. `none` = loja principal. */
const SALES = {
  "b-cas": { IFOOD: [124050, 19, 41], PUBLIC_LINK: [68290, 11, 22], NINETYNINE_FOOD: [31000, 5, 9], INTERNAL: [102400, 15, 38] },
  "b-sab": { IFOOD: [53420, 14, 25], PUBLIC_LINK: [24630, 7, 12], NINETYNINE_FOOD: [18860, 5, 8], INTERNAL: [9600, 3, 5] },
  "b-dom": { IFOOD: [38800, 5, 9], PUBLIC_LINK: [15200, 2, 3] },
  none: { INTERNAL: [4500, 1, 2] },
};

const PRODUCT_SALES = {
  "b-cas": [
    { productId: "p-pizza", name: "Pizza Tradicional Grande (8 pedaços) - 1 ou 2 sabores", category: "Pizzas", quantitySold: 23, revenueCents: 160000 },
    { productId: "p-gourmet", name: "Pizza Gourmet Grande (8 pedaços) - Bovina York com cheddar", category: "Pizzas", quantitySold: 11, revenueCents: 128700 },
    { productId: "p-coca", name: "Coca-Cola 2 litros", category: "Bebidas", quantitySold: 31, revenueCents: 43400 },
  ],
  "b-sab": [
    { productId: "p-xsalada", name: "X-Salada", category: "Lanches", quantitySold: 23, revenueCents: 55200 },
    { productId: "p-xbacon", name: "X-Bacon", category: "Lanches", quantitySold: 12, revenueCents: 33600 },
  ],
  "b-dom": [{ productId: "p-dom", name: "Pizza Doce Grande (8 pedaços) - Prestígio", category: "Pizzas", quantitySold: 4, revenueCents: 22400 }],
  none: [],
};

const PRODUCTS = [
  { id: "p-pizza", name: "Pizza Tradicional Grande (8 pedaços) - 1 ou 2 sabores", imageUrl: PHOTO_PIZZA },
  { id: "p-gourmet", name: "Pizza Gourmet Grande (8 pedaços) - Bovina York com cheddar", imageUrl: PHOTO_PIZZA },
  { id: "p-coca", name: "Coca-Cola 2 litros", imageUrl: PHOTO_COCA },
  { id: "p-xsalada", name: "X-Salada", imageUrl: null },
  { id: "p-xbacon", name: "X-Bacon", imageUrl: "" },
  { id: "p-dom", name: "Pizza Doce Grande (8 pedaços) - Prestígio", imageUrl: null },
].map((product) => ({ tenantId: "t1", branchId: "b1", categoryId: null, priceCents: 0, isActive: true, isAvailable: true, ...product }));

// O agora da sonda: o mesmo `asOf` do ritmo (20:14 de sexta em Sao Paulo).
const now = new Date("2026-11-20T23:14:05.000Z");
const minutesAgo = (minutes) => new Date(now.getTime() - minutes * 60_000).toISOString();
const alert = (fields) => ({
  status: "OPEN", entity: null, entityId: null, metadata: null, target: { section: "orders", entity: null, entityId: null, label: "" },
  acknowledgedAt: null, acknowledgedBy: null, resolvedAt: null, resolvedBy: null, assignedTo: null, assignedAt: null,
  snoozedUntil: null, snoozedBy: null, note: null, resolvedReason: null, autoResolved: false, message: "", ...fields,
});
export const ALERTS = [
  alert({ id: "al-ifood", severity: "CRITICAL", type: "PARTNER_STORE_CLOSED", module: "SYSTEM", title: "iFood da Dom Vitório fechou e não recebe pedido novo desde 20:08", createdAt: minutesAgo(20), metadata: { brandId: "b-dom" } }),
  alert({ id: "al-late", severity: "WARNING", type: "ORDER_LATE", module: "KITCHEN", title: "Pedido 1048 atrasado na cozinha", createdAt: minutesAgo(7) }),
  alert({ id: "al-stock", severity: "WARNING", type: "STOCK_OUT", module: "INVENTORY", title: "Coca-Cola 2 litros acabou no estoque", createdAt: minutesAgo(18) }),
];

const ACTIVE = { "b-cas": [4, 1, 3, 0], "b-sab": [1, 1, 1, 0], "b-dom": [0, 0, 1, 0], none: [1, 0, 0, 0] };

/* ------------------------------------------------------------- respostas */

const ORIGINS = ["IFOOD", "PUBLIC_LINK", "NINETYNINE_FOOD", "INTERNAL"];
const brandsIn = (url) => {
  const brandId = url.searchParams.get("brandId");
  return brandId ? [brandId] : Object.keys(SALES);
};

/**
 * O pedido interno por canal (servidor da S1 manda `revenueCents`): mesa 60%,
 * balcao 25%, o resto retirada por telefone. `oldServer` = so a contagem.
 */
const internalByChannel = (cents, count, oldServer) => {
  const dine = Math.round(cents * 0.6);
  const counter = Math.round(cents * 0.25);
  const dineOrders = Math.round(count * 0.6);
  const counterOrders = Math.round(count * 0.25);
  const lines = [
    { channel: "DINE_IN", orders: dineOrders, revenueCents: dine },
    { channel: "COUNTER", orders: counterOrders, revenueCents: counter },
    { channel: "TAKEAWAY", orders: count - dineOrders - counterOrders, revenueCents: cents - dine - counter },
  ].filter((line) => line.orders > 0);
  return oldServer ? lines.map(({ channel, orders }) => ({ channel, orders })) : lines;
};

export function channelsFor(url, { empty = false, oldServer = false } = {}) {
  const keys = brandsIn(url);
  const channels = ORIGINS.map((origin) => {
    let revenueCents = 0;
    let orders = 0;
    let itemsSold = 0;
    if (!empty) {
      for (const key of keys) {
        const [cents, count, items] = SALES[key]?.[origin] ?? [0, 0, 0];
        revenueCents += cents;
        orders += count;
        itemsSold += items;
      }
    }
    const byChannel =
      orders === 0
        ? []
        : origin === "INTERNAL"
          ? internalByChannel(revenueCents, orders, oldServer)
          : oldServer
            ? [{ channel: "DELIVERY", orders }]
            : [{ channel: "DELIVERY", orders, revenueCents }];
    return { origin, orders, cancelledOrders: 0, cancellationRate: 0, revenueCents, costCents: 0, marginCents: revenueCents, marginPercent: 100, itemsSold, averageTicketCents: orders ? Math.round(revenueCents / orders) : 0, revenueSharePercent: 0, medianAcceptanceSeconds: null, medianFulfillmentSeconds: null, finance: null, byChannel, topProducts: [] };
  }).filter((row) => row.orders > 0);
  const totalOf = (key) => Object.values(SALES[key] ?? {}).reduce((sum, [cents]) => sum + cents, 0);
  const ordersOf = (key) => Object.values(SALES[key] ?? {}).reduce((sum, [, count]) => sum + count, 0);
  const byBrand = empty
    ? []
    : keys.filter((key) => key !== "none").map((key) => ({ brandId: key, name: BRANDS.find((brand) => brand.id === key)?.name ?? key, orders: ordersOf(key), totalCents: totalOf(key) }));
  const withoutBrand = !empty && keys.includes("none") ? { orders: ordersOf("none"), totalCents: totalOf("none") } : { orders: 0, totalCents: 0 };
  return {
    byBrand,
    withoutBrand,
    period: { from: "2026-11-20", to: "2026-11-20" },
    totals: {
      orders: channels.reduce((sum, row) => sum + row.orders, 0),
      cancelledOrders: 0,
      revenueCents: channels.reduce((sum, row) => sum + row.revenueCents, 0),
    },
    channels,
  };
}

function productSalesFor(url, { empty = false } = {}) {
  const products = empty ? [] : brandsIn(url).flatMap((key) => PRODUCT_SALES[key] ?? []);
  return { period: { from: "2026-11-20", to: "2026-11-20" }, products: [...products].sort((a, b) => b.revenueCents - a.revenueCents) };
}

function summaryFor(url) {
  const activeByOrigin = { INTERNAL: 0, PUBLIC_LINK: 0, IFOOD: 0, NINETYNINE_FOOD: 0 };
  for (const key of brandsIn(url)) {
    const [internal, link, ifood, ninetynine] = ACTIVE[key] ?? [0, 0, 0, 0];
    activeByOrigin.INTERNAL += internal;
    activeByOrigin.PUBLIC_LINK += link;
    activeByOrigin.IFOOD += ifood;
    activeByOrigin.NINETYNINE_FOOD += ninetynine;
  }
  return { asOf: new Date().toISOString(), total: 0, byStatus: {}, byOrigin: {}, activeByOrigin, awaitingChannel: 0, lateCount: 0 };
}

/*
 * O RITMO (`/reports/sales-pace?period=today`), com o desenho de uma pizzaria:
 * abre as 18h, pico as 19h-20h, fecha as 23h30 e a cauda da noite anterior cai
 * depois da meia-noite (0h e 1h do dia de calendario). Agora = 20:14 de sexta
 * em Sao Paulo; o dia comparado e a sexta 13/11, INTEIRO (24 baldes), como o
 * servidor manda. A soma de hoje fecha no centavo com `channels` (mesma marca).
 */
export const PACE_AS_OF = "2026-11-20T23:14:05.000Z";
const NOW_MINUTE = 14;
const spHour = (day, hour) => new Date(Date.parse(`${day}T00:00:00.000-03:00`) + hour * 3_600_000).toISOString();
const TODAY_SHAPE = { 0: 0.03, 1: 0.01, 18: 0.3, 19: 0.46, 20: 0.2 };
const PREVIOUS_SHAPE = { 0: 0.02, 1: 0.01, 18: 0.14, 19: 0.24, 20: 0.22, 21: 0.19, 22: 0.12, 23: 0.06 };
const UNTIL_SHARE = 0.02 + 0.01 + 0.14 + 0.24 + (0.22 * NOW_MINUTE) / 60;
/** hoje / dia comparado ate a mesma hora, por marca (o "Todas" mistura). */
const PACE_RATIO = { "b-cas": 1.1, "b-sab": 0.82, "b-dom": 1.04, none: 1 };

const spread = (total, shape) => {
  const hours = new Array(24).fill(0);
  const keys = Object.keys(shape).map(Number);
  let left = total;
  keys.forEach((hour, index) => {
    const cents = index === keys.length - 1 ? left : Math.floor(total * shape[hour]);
    hours[hour] += cents;
    left -= cents;
  });
  return hours;
};

export function paceFor(url, { ratio = null, previousZero = false, todayZero = false } = {}) {
  const today = new Array(24).fill(0);
  const previous = new Array(24).fill(0);
  for (const key of brandsIn(url)) {
    const total = totalFor([key]);
    if (!todayZero) spread(total, TODAY_SHAPE).forEach((cents, hour) => (today[hour] += cents));
    if (!previousZero) {
      const previousTotal = Math.round(total / ((ratio ?? PACE_RATIO[key] ?? 1) * UNTIL_SHARE));
      spread(previousTotal, PREVIOUS_SHAPE).forEach((cents, hour) => (previous[hour] += cents));
    }
  }
  const sold = (hours) => hours.reduce((sum, cents) => sum + cents, 0);
  const first = [...Array(24).keys()].find((hour) => today[hour] > 0 || previous[hour] > 0);
  const current = first === undefined ? [] : [...Array(21 - first).keys()].map((i) => first + i);
  const until = previous.slice(0, 20).reduce((sum, cents) => sum + cents, 0) + Math.round((previous[20] * NOW_MINUTE) / 60);
  const orders = (cents) => Math.round(cents / 5600);
  return {
    asOf: PACE_AS_OF,
    timeZone: "America/Sao_Paulo",
    period: "today",
    bucket: "hour",
    current: {
      buckets: current.map((hour) => ({ start: spHour("2026-11-20", hour), revenueCents: today[hour], orders: orders(today[hour]) })),
      totalCents: sold(today),
      orders: orders(sold(today)),
    },
    previous: {
      buckets: [...Array(24).keys()].map((hour) => ({ start: spHour("2026-11-13", hour), revenueCents: previous[hour], orders: orders(previous[hour]) })),
      totalCents: sold(previous),
      orders: orders(sold(previous)),
      totalUntilSameTimeCents: until,
      ordersUntilSameTime: orders(until),
    },
  };
}

const alertSummary = (list) => ({
  totalOpen: list.length,
  totalCritical: list.filter((item) => item.severity === "CRITICAL").length,
  totalWarning: list.filter((item) => item.severity === "WARNING").length,
  byModule: {},
  bySeverity: {},
});

export const fixtures = {
  "/api/reports/channels": (url) => channelsFor(url),
  "/api/reports/products": (url) => productSalesFor(url),
  "/api/reports/sales-pace": (url) => paceFor(url),
  "/api/orders/summary": (url) => summaryFor(url),
  "/api/operational-alerts": ALERTS,
  "/api/operational-alerts/summary": alertSummary(ALERTS),
  "/api/products": PRODUCTS,
  "/api/v1/storefront/brands": BRANDS,
};

/* ---------------------------------------------------------------- contas */

const brl = (cents) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
const totalFor = (keys) =>
  keys.reduce((sum, key) => sum + Object.values(SALES[key] ?? {}).reduce((acc, [cents]) => acc + cents, 0), 0);
const ALL_KEYS = Object.keys(SALES);
const LENS_KEY = "ros.dono.marca.t1.b1.u1";
const norm = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

/* ---------------------------------------------------------------- roteiro */

/** Leitura da tela inteira da aba Hoje, para as verificacoes. */
const readToday = (page) =>
  page.evaluate(() => {
    const q = (selector, root = document) => [...root.querySelectorAll(selector)];
    const text = (element) => (element ? element.textContent.replace(/\s+/g, " ").trim() : null);
    const box = (element) => {
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return { top: Math.round(rect.top * 10) / 10, height: Math.round(rect.height * 10) / 10 };
    };
    const view = document.querySelector(".ow-view");
    const scroll = view ? view.scrollTop : 0;
    const where = document.querySelector('[aria-labelledby="ow-where-title"]');
    return {
      url: location.pathname + location.search,
      lens: text(document.querySelector(".ow-lens__name")),
      lensButton: Boolean(document.querySelector("button.ow-lens")),
      bell: document.querySelector(".ow-bell")?.getAttribute("aria-label") ?? null,
      badge: text(document.querySelector(".ow-badge")),
      eyebrow: text(document.querySelector(".ow-eyebrow")),
      liveOn: Boolean(document.querySelector(".ow-live:not(.ow-live--off)")),
      stale: {
        big: Boolean(document.querySelector(".ow-big.ow-stale")),
        cells: q(".ow-stat .ow-stale").length,
        hot: Boolean(document.querySelector(".ow-hot-card.ow-stale")),
        where: Boolean(document.querySelector('[aria-labelledby="ow-where-title"] .ow-bars.ow-stale')),
        any: q(".ow-stale").length,
      },
      hotRetry: Boolean(document.querySelector(".ow-hot-card .ow-btn-soft")),
      hero: text(document.querySelector(".ow-big .ow-money--big > .ow-sr")),
      heroRetry: Boolean(document.querySelector(".ow-big .ow-btn-soft")),
      reserved: text(document.querySelector(".ow-reserved p")),
      pace: (() => {
        const block = document.querySelector("[data-ow-pace]");
        const delta = document.querySelector(".ow-delta");
        const curve = document.querySelector(".ow-curve");
        const plot = document.querySelector(".ow-curve__plot");
        const keys = q(".ow-curve__key").map(text);
        return {
          state: block?.dataset.owPace ?? null,
          compare: block?.dataset.owCompare ?? null,
          box: box(block),
          delta: text(delta),
          tone: delta ? [...delta.classList].find((name) => name.startsWith("ow-delta--"))?.slice(10) ?? null : null,
          keys,
          until: text(document.querySelector(".ow-curve__until")),
          on: curve?.classList.contains("ow-curve--on") ?? false,
          valueText: curve?.getAttribute("aria-valuetext") ?? null,
          role: curve?.getAttribute("role") ?? null,
          axis: q(".ow-curve__axis span").map(text),
          viewBox: plot?.getAttribute("viewBox") ?? null,
          plotHeight: plot ? plot.getBoundingClientRect().height : null,
          today: document.querySelector(".ow-curve__today")?.getAttribute("d") ?? null,
          previous: document.querySelector(".ow-curve__previous")?.getAttribute("d") ?? null,
          retry: Boolean(block?.querySelector(".ow-btn-soft")),
          message: text(block?.querySelector("[data-ow-message]")),
        };
      })(),
      needTitle: text(document.querySelector(".ow-need__title")),
      needSub: text(document.querySelector(".ow-need__sub")),
      needCritical: Boolean(document.querySelector(".ow-need--critical")),
      cells: q(".ow-stat").map((cell) => ({
        label: text(cell.querySelector(".ow-stat__label")),
        value: text(cell.querySelector(".ow-sr")) ?? text(cell.querySelector(".ow-stat__value")),
        retry: cell.classList.contains("ow-stat--retry"),
      })),
      hot: q(".ow-hot-row:not(.ow-hot-row--loading)").map((row) => ({
        name: text(row.querySelector(".ow-hot-row__name")),
        qty: text(row.querySelector(".ow-hot-row__qty .ow-sr")),
        unit: row.querySelector(".ow-hot-row__qty")?.lastChild?.textContent?.trim() ?? null,
        noPhoto: text(row.querySelector(".ow-thumb--none small")),
        photo: Boolean(row.querySelector(".ow-thumb img")),
        tag: row.tagName,
      })),
      hotEmpty: text(document.querySelector(".ow-hot-card .ow-empty p")),
      fine: text(document.querySelector(".ow-fine")),
      whereRows: where
        ? q(".ow-bar-row:not(.ow-bar-row--loading)", where).map((row) => ({
            name: text(row.querySelector(".ow-bar-row__name > span:last-child")),
            value: text(row.querySelector(".ow-bar-row__value")),
            share: text(row.querySelector(".ow-bar-row__value em")),
            empty: row.classList.contains("ow-bar-row--empty"),
            sub: text(row.querySelector(".ow-bar-row__sub")),
            monogram: text(row.querySelector(".ow-logo--monogram")),
            logo: Boolean(row.querySelector(".ow-logo img")),
          }))
        : [],
      whereRetry: where ? Boolean(where.querySelector(".ow-btn-soft")) : false,
      segmented: q(".ow-seg__btn").map((button) => text(button)),
      sections: {
        hero: box(document.querySelector(".ow-hero")),
        pace: box(document.querySelector("[data-ow-pace]")),
        need: box(document.querySelector("[data-ow-need]")),
        stats: box(document.querySelector(".ow-stats")),
        hot: box(document.querySelector(".ow-hot-card")),
        where: box(where),
      },
      tabs: q(".ow-tab").length,
      scroll,
    };
  });

const scrollView = (page, where) =>
  page.evaluate((to) => {
    const view = document.querySelector(".ow-view");
    if (view) view.scrollTop = to === "end" ? view.scrollHeight : 0;
  }, where);

const shares = (rows) => rows.reduce((sum, row) => sum + (row.share ? Number(row.share.replace(/\D/g, "")) : 0), 0);

/* ------------------------------------------------- o ritmo, conta propria */

// Conta INDEPENDENTE da do app: hora local de Sao Paulo (UTC-3) direto do ISO.
const spHourOf = (iso) => (new Date(iso).getUTCHours() + 21) % 24;
const cumBefore = (buckets, hour) =>
  buckets.filter((bucket) => spHourOf(bucket.start) < hour).reduce((sum, bucket) => sum + bucket.revenueCents, 0);
const paceAt = (body, hour) => ({ today: cumBefore(body.current.buckets, hour), previous: cumBefore(body.previous.buckets, hour) });

/** A frase da pilula, escrita a mao (sexta passada; sem "ate esta hora"). */
function sentenceFor(current, previous) {
  if (current <= 0 && previous <= 0) return { text: "Nenhuma venda até esta hora nos dois dias", tone: "flat" };
  if (previous <= 0) return { text: "Nada vendido na sexta passada", tone: "up" };
  const percent = Math.round(((current - previous) / previous) * 100);
  if (percent === 0) return { text: "No mesmo valor da sexta passada", tone: "flat" };
  return { text: `${Math.abs(percent)}% ${percent > 0 ? "acima" : "abaixo"} da sexta passada`, tone: percent > 0 ? "up" : "down" };
}
const paceSentence = (body) => sentenceFor(body.current.totalCents, body.previous.totalUntilSameTimeCents);

/** Os pontos de um `d` ("M x y L x y ..."). */
const pointsOf = (d) => [...String(d ?? "").matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);

/** Prova a curva: dois tracos, todo ponto dentro da caixa, hoje para em agora. */
function checkCurve(h, s, label = "curva") {
  const [, , width, height] = String(s.pace.viewBox ?? "").split(" ").map(Number);
  const today = pointsOf(s.pace.today);
  const previous = pointsOf(s.pace.previous);
  const inside = (points) => points.every(([x, y]) => x >= 0 && x <= width + 0.01 && y >= 0 && y <= height + 0.01);
  h.check(`${label}: dois tracos desenhados`, today.length >= 2 && previous.length >= 2, `${today.length} / ${previous.length}`);
  h.check(`${label}: pontos dentro da caixa`, width > 200 && inside(today) && inside(previous), `viewBox ${s.pace.viewBox}`);
  // Recorte 17h-24h (a cauda da madrugada fica no acumulado): agora = 20:14.
  const nowX = ((20 * 60 + NOW_MINUTE - 17 * 60) / (7 * 60)) * width;
  h.check(`${label}: hoje termina em agora`, Math.abs((today.at(-1)?.[0] ?? -1) - nowX) < 1, `${today.at(-1)?.[0]} x ${nowX.toFixed(1)}`);
  h.check(`${label}: o dia comparado vai ate o fim do dia dele`, Math.abs((previous.at(-1)?.[0] ?? -1) - width) < 0.5, `${previous.at(-1)?.[0]} x ${width}`);
  h.check(`${label}: a linha de hoje nunca desce`, today.every((point, i) => i === 0 || point[1] <= today[i - 1][1] + 0.01));
  h.check(`${label}: eixo com poucas horas`, s.pace.axis.join("|") === "18h|20h|22h|0h", s.pace.axis.join("|"));
}

/** Centavos do primeiro "R$ 1.234,56" de um texto (`null` se nao houver). */
const centsIn = (value) => {
  const match = /R\$\s?([\d.]+),(\d{2})/.exec(norm(value));
  return match ? Number(match[1].replace(/\./g, "")) * 100 + Number(match[2]) : null;
};

/**
 * COERENCIA, como no servidor de verdade: o numero grande (`channels`), a soma
 * dos baldes de hoje do `sales-pace`, o fim da curva (leitura de agora), o
 * relogio do topo e a soma de "Onde vendeu" contam o MESMO dinheiro e a mesma hora.
 */
function checkCoherent(h, s, query = "", paceOptions = {}) {
  const channels = channelsFor(new URL(`http://x/api/reports/channels?from=2026-11-20&to=2026-11-20${query}`)).totals.revenueCents;
  const pace = paceFor(new URL(`http://x/api/reports/sales-pace?period=today${query}`), paceOptions);
  const buckets = pace.current.buckets.reduce((sum, bucket) => sum + bucket.revenueCents, 0);
  h.check("coerente: baldes de hoje = channels no centavo", buckets === channels && pace.current.totalCents === channels, `${buckets} / ${pace.current.totalCents} x ${channels}`);
  h.check("coerente: numero grande = channels", centsIn(s.hero) === channels, `${s.hero} x ${channels}`);
  h.check("coerente: a curva termina no numero grande", centsIn(s.pace.valueText) === channels, `${s.pace.valueText}`);
  h.check("coerente: topo e legenda na mesma hora", s.eyebrow === "Vendido hoje até 20:14" && (s.pace.keys[1] ?? "").endsWith("até 20:14"), `${s.eyebrow} / ${s.pace.keys[1]}`);
  if (s.whereRows.length > 0) {
    const where = s.whereRows.reduce((sum, row) => sum + (row.empty ? 0 : centsIn(row.value) ?? Number.NaN), 0);
    h.check("coerente: Onde vendeu soma o numero grande", where === channels, `${where} x ${channels}`);
  }
}

/** O centro vertical do desenho e o x de uma hora local (recorte 17h-24h). */
const plotPoint = async (page, hour, minute = 0) => {
  const rect = await page.locator(".ow-curve__plot").boundingBox();
  return { x: rect.x + ((hour * 60 + minute - 17 * 60) / (7 * 60)) * rect.width, y: rect.y + rect.height / 2 };
};

/** Arrastar com o ponteiro, com o dedo (CDP), rolar por cima e o teclado. */
async function paceGestures(page, h) {
  const body = paceFor(new URL("http://x/api/reports/sales-pace?period=today"));
  const at19 = paceAt(body, 19);
  const at20 = paceAt(body, 20);
  const at17 = paceAt(body, 17);
  let s;

  await h.step("arrastar com o ponteiro", async () => {
    const start = await plotPoint(page, 20);
    const target = await plotPoint(page, 19, 10);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(target.x, target.y, { steps: 6 });
    await page.waitForTimeout(250);
    s = await readToday(page);
    h.check("arrastando: leitura na hora certa", s.pace.on && s.pace.until === "até 19h", `${s.pace.until} on=${s.pace.on}`);
    h.check("arrastando: os dois valores daquela hora", norm(s.pace.keys[0]) === norm(brl(at19.today)) && norm(s.pace.keys[1]) === norm(brl(at19.previous)), `${s.pace.keys.join(" | ")} x ${brl(at19.today)} | ${brl(at19.previous)}`);
    const expected = sentenceFor(at19.today, at19.previous);
    h.check("arrastando: a frase acompanha a hora", s.pace.delta === expected.text, `${s.pace.delta} x ${expected.text}`);
    h.check("arrastando: o numero grande nao muda de fonte", norm(s.hero) === norm(brl(totalFor(ALL_KEYS))), s.hero);
  });
  await h.shot("1b-arrastando");
  await h.step("soltou volta para agora", async () => {
    await page.mouse.up();
    await page.waitForTimeout(250);
    s = await readToday(page);
    h.check("solto: legenda de volta", !s.pace.on && s.pace.keys.join("|") === "Hoje|Sexta passada até 20:14", s.pace.keys.join("|"));
    h.check("solto: frase de agora", s.pace.delta === paceSentence(body).text, s.pace.delta);
  });

  const cdp = await page.context().newCDPSession(page);
  const touch = (type, points) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(({ x, y }) => ({ x: Math.round(x), y: Math.round(y) })) });
  await h.step("arrastar com o dedo", async () => {
    const start = await plotPoint(page, 20, 10);
    const target = await plotPoint(page, 18, 5);
    await touch("touchStart", [start]);
    for (let i = 1; i <= 6; i += 1) {
      await touch("touchMove", [{ x: start.x + ((target.x - start.x) * i) / 6, y: start.y }]);
      await page.waitForTimeout(16);
    }
    await page.waitForTimeout(200);
    s = await readToday(page);
    const at18 = paceAt(body, 18);
    h.check("dedo: arrasto lateral move o marcador", s.pace.on && s.pace.until === "até 18h", `${s.pace.until} on=${s.pace.on}`);
    h.check("dedo: valores das 18h", norm(s.pace.keys[0]) === norm(brl(at18.today)) && norm(s.pace.keys[1]) === norm(brl(at18.previous)), s.pace.keys.join(" | "));
    await touch("touchEnd", []);
    await page.waitForTimeout(250);
    s = await readToday(page);
    h.check("dedo: soltou volta para agora", !s.pace.on, s.pace.keys.join("|"));
  });

  await h.step("rolar a pagina com o dedo em cima da curva", async () => {
    const before = await page.evaluate(() => {
      const view = document.querySelector(".ow-view");
      return { top: view.scrollTop, room: view.scrollHeight - view.clientHeight };
    });
    const start = await plotPoint(page, 19);
    await touch("touchStart", [start]);
    for (let i = 1; i <= 8; i += 1) {
      await touch("touchMove", [{ x: start.x, y: start.y - i * 22 }]);
      await page.waitForTimeout(16);
    }
    await touch("touchEnd", []);
    await page.waitForTimeout(700);
    const after = await page.evaluate(() => document.querySelector(".ow-view").scrollTop);
    s = await readToday(page);
    h.check("a pagina rolou (touch-action pan-y)", before.room <= 0 || after > before.top + 20, `scrollTop ${before.top} -> ${after} (folga ${before.room})`);
    h.check("rolar nao deixa o marcador preso", !s.pace.on, s.pace.until);
    await scrollView(page, "top");
  });

  await h.step("teclado move o marcador", async () => {
    await page.locator(".ow-curve").focus();
    await page.keyboard.press("ArrowLeft");
    await page.waitForTimeout(150);
    s = await readToday(page);
    h.check("seta para a esquerda: 20h", s.pace.until === "até 20h" && norm(s.pace.keys[0]) === norm(brl(at20.today)), `${s.pace.until} ${s.pace.keys[0]}`);
    h.check("aria-valuetext acompanha", norm(s.pace.valueText) === norm(`Até 20h, hoje ${brl(at20.today)} contra ${brl(at20.previous)} da sexta passada`), s.pace.valueText);
    await page.keyboard.press("Home");
    await page.waitForTimeout(150);
    s = await readToday(page);
    h.check("Home: a primeira hora (17h, com a madrugada no acumulado)", s.pace.until === "até 17h" && norm(s.pace.keys[0]) === norm(brl(at17.today)) && at17.today > 0, `${s.pace.until} ${s.pace.keys[0]}`);
    await page.keyboard.press("End");
    await page.waitForTimeout(150);
    s = await readToday(page);
    h.check("End: agora", s.pace.until === "até 20:14" && norm(s.pace.keys[0]) === norm(brl(body.current.totalCents)) && norm(s.pace.keys[1]) === norm(brl(body.previous.totalUntilSameTimeCents)), `${s.pace.until} ${s.pace.keys.join(" | ")}`);
  });
  await h.shot("1c-teclado");
  await h.step("Esc volta para agora", async () => {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(150);
    s = await readToday(page);
    h.check("Esc: legenda de volta", !s.pace.on && s.pace.keys[0] === "Hoje", s.pace.keys.join("|"));
    await page.evaluate(() => document.activeElement?.blur());
  });
}

export async function flow(page, h) {
  const all = h.ALL_PERMISSIONS;
  // O relogio da PAGINA no mesmo instante do `asOf` das fixtures: o topo
  // ("Vendido hoje ate 20:14") e a legenda da curva dizem a mesma hora.
  // `setFixedTime` so prende `Date`; setTimeout, setInterval,
  // requestAnimationFrame e as animacoes CSS seguem correndo (os passos que
  // esperam tempo e o motion nao congelam). Vale para todas as navegacoes.
  await page.clock.setFixedTime(new Date(PACE_AS_OF));

  /* ---------- dono com tudo, 3 marcas ---------- */
  await h.open({ name: "dono" });
  let s;
  let needHeight = null;
  let paceHeight = null;
  await h.step("carregou", async () => {
    s = await readToday(page);
    const total = totalFor(ALL_KEYS);
    h.check("total do dia", norm(s.hero) === norm(brl(total)), `${s.hero} x ${brl(total)}`);
    h.check("vendido ate HH:MM (relogio da pagina = asOf)", s.eyebrow === "Vendido hoje até 20:14", s.eyebrow);
    checkCoherent(h, s);
    const body = paceFor(new URL("http://x/api/reports/sales-pace?period=today"));
    const expected = paceSentence(body);
    h.check("ritmo pronto, sem o lugar reservado", s.pace.state === "ready" && s.reserved === null, `${s.pace.state} ${s.reserved}`);
    h.check("comparacao ate esta hora", s.pace.delta === expected.text && s.pace.tone === expected.tone, `${s.pace.delta} (${s.pace.tone}) x ${expected.text}`);
    h.check("a soma do ritmo fecha com o numero grande", body.current.totalCents === totalFor(ALL_KEYS));
    h.check("legenda Hoje e Sexta passada ate 20:14", s.pace.keys.join("|") === "Hoje|Sexta passada até 20:14" && s.pace.until === null, s.pace.keys.join("|"));
    h.check("curva e um slider com leitura", s.pace.role === "slider" && /^Até 20:14, hoje R\$/.test(s.pace.valueText ?? ""), s.pace.valueText);
    checkCurve(h, s);
    h.check("leitura do ritmo pedida", h.requests.some((request) => request === "/api/reports/sales-pace?period=today"), h.requests.filter((r) => r.includes("pace")).join(" "));
    h.check("aviso critico primeiro", s.needTitle === ALERTS[0].title && s.needCritical, s.needTitle);
    h.check("e mais 2 avisos", s.needSub === "E mais 2 avisos abertos", s.needSub);
    h.check("tres celulas na ordem", s.cells.map((cell) => cell.label).join("|") === "Pedidos|Ticket médio|Em andamento", s.cells.map((c) => c.label).join("|"));
    const orders = 87;
    h.check("pedidos", s.cells[0]?.value === String(orders), s.cells[0]?.value);
    h.check("ticket medio", norm(s.cells[1]?.value) === norm(brl(Math.round(total / orders))), `${s.cells[1]?.value}`);
    h.check("em andamento", s.cells[2]?.value === "13", s.cells[2]?.value);
    h.check("mais pedidos por QUANTIDADE", s.hot.map((row) => row.name).join("|") === "Coca-Cola 2 litros|Pizza Tradicional Grande (8 pedaços) - 1 ou 2 sabores|X-Salada", s.hot.map((r) => r.name).join("|"));
    h.check("N vendidos com plural", s.hot[0]?.qty === "31" && s.hot[0]?.unit === "vendidos", `${s.hot[0]?.qty} ${s.hot[0]?.unit}`);
    h.check("sem foto vira marcador", s.hot[2]?.noPhoto === "Sem foto" && s.hot[0]?.photo === true, JSON.stringify(s.hot[2]));
    h.check("linha da mesa aberta", s.fine === "Mesas abertas entram quando a conta fecha.", s.fine);
    h.check("onde vendeu: 5 linhas, Salao e Balcao separados", s.whereRows.map((row) => row.name).join("|") === "iFood|Loja online|99Food|Balcão e telefone|Salão", s.whereRows.map((r) => r.name).join("|"));
    const internalCents = ALL_KEYS.reduce((sum, key) => sum + (SALES[key].INTERNAL?.[0] ?? 0), 0);
    const dine = Math.round(internalCents * 0.6);
    h.check("Salao com o valor do servidor", norm(s.whereRows[4]?.value).startsWith(norm(brl(dine))), `${s.whereRows[4]?.value} x ${brl(dine)}`);
    h.check("Balcao e telefone = interno menos Salao", norm(s.whereRows[3]?.value).startsWith(norm(brl(internalCents - dine))), `${s.whereRows[3]?.value} x ${brl(internalCents - dine)}`);
    h.check("participacao soma 100", shares(s.whereRows) === 100, String(shares(s.whereRows)));
    h.check("seletor por canal/por marca", s.segmented.join("|") === "Por canal|Por marca", s.segmented.join("|"));
    h.check("sino com 3", s.bell === "Avisos, 3 abertos" && s.badge === "3", `${s.bell} ${s.badge}`);
    h.check("lente em Todas, com botao", s.lens === "Todas as marcas" && s.lensButton, s.lens);
    h.check("pedidos de hoje no dia da filial", h.requests.some((request) => /\/reports\/channels\?from=\d{4}-\d\d-\d\d&to=\d{4}-\d\d-\d\d$/.test(request)), h.requests.filter((r) => r.includes("channels")).join(" "));
    needHeight = s.sections.need?.height ?? null;
    paceHeight = s.sections.pace?.height ?? null;
  });
  await h.shot("1-topo");
  await paceGestures(page, h);
  await scrollView(page, "end");
  await h.step("rolou ate o fim");
  await h.shot("2-fim");

  await h.step("por marca", async () => {
    await page.locator(".ow-seg__btn", { hasText: "Por marca" }).click();
    await page.waitForTimeout(400);
    s = await readToday(page);
    h.check("marcas na ordem da lista e loja principal por ultimo", s.whereRows.map((row) => row.name).join("|") === "Caseritta Pizzaria|Sabor que Vicia|Dom Vitório|Loja principal", s.whereRows.map((r) => r.name).join("|"));
    h.check("participacao por marca soma 100", shares(s.whereRows) === 100, String(shares(s.whereRows)));
    h.check("logo da lista e monograma sem logo", s.whereRows[0]?.logo === true && s.whereRows[2]?.monogram === "DV", JSON.stringify(s.whereRows[2]));
    const byBrand = s.whereRows.reduce((sum, row) => sum + (centsIn(row.value) ?? Number.NaN), 0);
    h.check("coerente: Por marca soma o numero grande", byBrand === totalFor(ALL_KEYS) && centsIn(s.hero) === byBrand, `${byBrand} x ${totalFor(ALL_KEYS)}`);
    h.check("pedidos por marca com plural", s.whereRows[3]?.sub === "1 pedido" && s.whereRows[0]?.sub === "50 pedidos", `${s.whereRows[3]?.sub} / ${s.whereRows[0]?.sub}`);
  });
  await h.shot("3-por-marca");

  await scrollView(page, "top");
  await h.step("lente aberta", async () => {
    await page.locator("button.ow-lens").click();
    await page.waitForSelector(".ow-sheet-layer[data-phase=open]");
    const options = await page.locator(".ow-option").allTextContents();
    h.check("cinco opcoes na lente", options.length === 5, options.map(norm).join(" | "));
    h.check("vendas de hoje em cada opcao", norm(options[1]).includes(brl(totalFor(["b-cas"])).replace(/\s/g, " ").slice(0, 6)), norm(options[1]));
    h.check("foco dentro da folha", await page.evaluate(() => Boolean(document.activeElement?.closest(".ow-sheet"))));
  });
  await h.shot("4-lente");

  await h.step("esc fecha e devolve o foco", async () => {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500);
    const state = await page.evaluate(() => ({
      open: Boolean(document.querySelector(".ow-sheet-layer")),
      focus: document.activeElement?.classList.contains("ow-lens") ?? false,
    }));
    h.check("Esc fecha a folha", !state.open);
    h.check("foco volta ao botao da lente", state.focus);
  });

  await h.step("lente Sabor que Vicia", async () => {
    await page.locator("button.ow-lens").click();
    await page.waitForSelector(".ow-sheet-layer[data-phase=open]");
    h.requests.length = 0;
    await page.locator(".ow-option", { hasText: "Sabor que Vicia" }).click();
    await page.waitForTimeout(1400);
    s = await readToday(page);
    h.check("lente mostra a marca", s.lens === "Sabor que Vicia", s.lens);
    h.check("leitura com brandId", h.requests.some((request) => request.includes("brandId=b-sab")), h.requests.join(" "));
    h.check("total da marca", norm(s.hero) === norm(brl(totalFor(["b-sab"]))), s.hero);
    h.check("sem seletor com uma marca na lente", s.segmented.length === 0, s.segmented.join("|"));
    h.check("aviso sem marca e da casa inteira", (s.needSub ?? "").startsWith("Toda a casa"), s.needSub);
    h.check("aviso de outra marca nao sobe", s.needTitle !== ALERTS[0].title, s.needTitle);
    h.check("troca de marca refaz o ritmo", h.requests.some((request) => request === "/api/reports/sales-pace?period=today&brandId=b-sab"), h.requests.filter((r) => r.includes("pace")).join(" "));
    const sabor = paceSentence(paceFor(new URL("http://x/api/reports/sales-pace?period=today&brandId=b-sab")));
    h.check("comparacao da marca (abaixo)", s.pace.delta === sabor.text && s.pace.tone === "down", `${s.pace.delta} (${s.pace.tone}) x ${sabor.text}`);
    checkCurve(h, s, "curva da marca");
    checkCoherent(h, s, "&brandId=b-sab");
  });
  await h.shot("5-lente-sabor");

  await h.step("sino leva a ?aviso=todos", async () => {
    await page.locator(".ow-bell").click();
    await page.waitForTimeout(300);
    h.check("url da lista de avisos", (await readToday(page)).url === "/dono?aviso=todos", page.url());
    await page.goBack();
    await page.waitForTimeout(300);
    h.check("voltar fecha", (await readToday(page)).url === "/dono", page.url());
  });
  await h.step("tocar no aviso e no produto", async () => {
    await page.locator("button.ow-need").click();
    await page.waitForTimeout(300);
    h.check("url do aviso", /^\/dono\?aviso=al-/.test((await readToday(page)).url), page.url());
    await page.goBack();
    await page.waitForTimeout(300);
    await page.locator("button.ow-hot-row").first().click();
    await page.waitForTimeout(300);
    h.check("url do produto", /^\/dono\?produto=p-/.test((await readToday(page)).url), page.url());
    await page.goBack();
  });

  /* ---------- uma marca na lente (escolha salva no aparelho) ---------- */
  await h.open({ name: "uma-marca", storage: { [LENS_KEY]: "b-dom" } });
  await h.step("carregou", async () => {
    s = await readToday(page);
    h.check("a marca salva volta ao abrir", s.lens === "Dom Vitório", s.lens);
    checkCoherent(h, s, "&brandId=b-dom");
    h.check("total da marca", norm(s.hero) === norm(brl(totalFor(["b-dom"]))), s.hero);
    h.check("aviso critico da propria marca", s.needTitle === ALERTS[0].title && s.needSub === "E mais 2 avisos abertos", `${s.needTitle} / ${s.needSub}`);
    h.check("canais sem venda dizem", s.whereRows.filter((row) => row.empty).every((row) => row.value === "Sem venda hoje") && s.whereRows.filter((row) => row.empty).length === 3, JSON.stringify(s.whereRows.map((r) => r.value)));
    h.check("um vendido no singular nao aparece com plural errado", s.hot.every((row) => (row.qty === "1" ? row.unit === "vendido" : row.unit === "vendidos")));
  });
  await h.shot("6-uma-marca");

  /* ---------- dia sem venda ---------- */
  await h.open({
    name: "sem-venda",
    fixtures: {
      "/api/reports/channels": (url) => channelsFor(url, { empty: true }),
      "/api/reports/products": (url) => productSalesFor(url, { empty: true }),
      "/api/operational-alerts": [],
      "/api/operational-alerts/summary": alertSummary([]),
      "/api/reports/sales-pace": (url) => paceFor(url, { todayZero: true, previousZero: true }),
      "/api/orders/summary": () => ({ asOf: new Date().toISOString(), total: 0, byStatus: {}, byOrigin: {}, activeByOrigin: { INTERNAL: 0, PUBLIC_LINK: 0, IFOOD: 0, NINETYNINE_FOOD: 0 }, awaitingChannel: 0, lateCount: 0 }),
    },
  });
  await h.step("carregou", async () => {
    s = await readToday(page);
    h.check("total zero", norm(s.hero) === norm(brl(0)), s.hero);
    h.check("tudo em ordem", s.needTitle === "Tudo em ordem" && s.needSub === "Nenhum aviso aberto agora.", s.needTitle);
    h.check("tudo em ordem com a MESMA altura do aviso", needHeight !== null && Math.abs((s.sections.need?.height ?? 0) - needHeight) <= 1, `${s.sections.need?.height} x ${needHeight}`);
    h.check("ticket sem pedido e traco", s.cells[1]?.value === "Sem pedido", s.cells[1]?.value);
    h.check("vazio honesto nos mais pedidos", s.hotEmpty === "Nenhum pedido hoje ainda.", s.hotEmpty);
    h.check("sem venda nos dois dias: estado honesto, sem percentual", s.pace.state === "ready" && s.pace.delta === "Nenhuma venda até esta hora nos dois dias" && s.pace.tone === "flat" && !/%/.test(s.pace.delta ?? ""), `${s.pace.delta} (${s.pace.tone})`);
    h.check("cinco canais sem venda (o ritmo respondeu: servidor novo)", s.whereRows.length === 5 && s.whereRows.every((row) => row.empty && row.value === "Sem venda hoje"), JSON.stringify(s.whereRows.map((r) => r.value)));
    h.check("nota padrao (sem mesa aberta)", s.fine === "Pela quantidade vendida hoje.", s.fine);
    h.check("sino sem numero", s.bell === "Avisos, nenhum aberto", s.bell);
  });
  await h.shot("7-sem-venda");

  /* ---------- so order.view ---------- */
  await h.open({ name: "so-pedidos", permissions: ["system.access", "order.view"] });
  await h.step("carregou", async () => {
    s = await readToday(page);
    h.check("so a celula Em andamento", s.cells.length === 1 && s.cells[0].label === "Em andamento" && s.cells[0].value === "13", JSON.stringify(s.cells));
    h.check("nenhum valor de venda", s.hero === null && s.hot.length === 0 && s.whereRows.length === 0 && s.sections.where === null);
    h.check("sem sino e sem aviso", s.bell === null && s.needTitle === null);
    h.check("lente fixa sem botao", s.lens === "Todas as marcas" && !s.lensButton, `${s.lens} ${s.lensButton}`);
    h.check("nenhuma leitura sem permissao", !h.requests.some((request) => /reports|operational-alerts|storefront\/brands|\/products/.test(request)), h.requests.join(" "));
  });
  await h.shot("8-so-pedidos");

  /* ---------- so alert.view ---------- */
  await h.open({ name: "so-avisos", permissions: ["system.access", "alert.view"] });
  await h.step("carregou", async () => {
    s = await readToday(page);
    h.check("so o precisa de voce", s.needTitle === ALERTS[0].title && s.cells.length === 0 && s.hero === null, `${s.needTitle} cells=${s.cells.length}`);
    h.check("sino presente", s.bell === "Avisos, 3 abertos", s.bell);
    h.check("sem leitura de venda nem de pedido", !h.requests.some((request) => /reports|orders\/summary/.test(request)), h.requests.join(" "));
  });
  await h.shot("9-so-avisos");

  /* ---------- erro 500 em reports/channels ---------- */
  let channelsFail = true;
  await h.open({
    name: "erro-500",
    fixtures: {
      "/api/reports/channels": (url) => (channelsFail ? h.reply({ status: 500, body: { message: "falha simulada" } }) : channelsFor(url)),
    },
    wait: false,
  });
  await page.waitForSelector(".ow-big .ow-btn-soft", { timeout: 15_000 }).catch(() => undefined);
  await h.step("falhou", async () => {
    s = await readToday(page);
    h.check("Tentar de novo no lugar do numero", s.heroRetry && s.hero === null);
    h.check("celulas de venda viram tentar de novo", s.cells[0]?.retry && s.cells[1]?.retry && !s.cells[2]?.retry, JSON.stringify(s.cells));
    h.check("onde vendeu com tentar de novo", s.whereRetry);
    h.check("o resto da tela segue", s.needTitle === ALERTS[0].title && s.hot.length === 3 && s.cells[2]?.value === "13", `${s.needTitle} hot=${s.hot.length}`);
  });
  await h.shot("10-erro");
  await h.step("tentou de novo", async () => {
    channelsFail = false;
    await page.locator(".ow-big .ow-btn-soft").click();
    await page.waitForSelector(".ow-big .ow-money--big", { timeout: 10_000 }).catch(() => undefined);
    await page.waitForTimeout(800);
    s = await readToday(page);
    h.check("o numero volta depois de tentar de novo", norm(s.hero) === norm(brl(totalFor(ALL_KEYS))), s.hero);
    h.check("onde vendeu volta", s.whereRows.length === 5, String(s.whereRows.length));
  });

  /* ---------- comparacao: acima, abaixo, igual e sem base ---------- */
  const compareCases = [
    { name: "ritmo-acima", options: { ratio: 1.25 }, tone: "up", pattern: /^\d+% acima da sexta passada$/ },
    { name: "ritmo-abaixo", options: { ratio: 0.8 }, tone: "down", pattern: /^\d+% abaixo da sexta passada$/ },
    { name: "ritmo-igual", options: { ratio: 1 }, tone: "flat", pattern: /^No mesmo valor da sexta passada$/ },
    { name: "ritmo-sem-base", options: { previousZero: true }, tone: "up", pattern: /^Nada vendido na sexta passada$/ },
  ];
  for (const item of compareCases) {
    await h.open({ name: item.name, fixtures: { "/api/reports/sales-pace": (url) => paceFor(url, item.options) } });
    await h.step("carregou", async () => {
      s = await readToday(page);
      const expected = paceSentence(paceFor(new URL("http://x/api/reports/sales-pace?period=today"), item.options));
      h.check("frase certa", s.pace.delta === expected.text && item.pattern.test(s.pace.delta ?? ""), `${s.pace.delta} x ${expected.text}`);
      checkCoherent(h, s, "", item.options);
      h.check("cor e seta certas", s.pace.tone === item.tone && s.pace.compare !== null, `${s.pace.tone} ${s.pace.compare}`);
      const pill = await page.locator(".ow-delta").evaluate((el) => el.getBoundingClientRect().height);
      h.check("a pilula numa linha so", pill > 0 && pill <= 29, String(pill));
      if (item.options.previousZero) {
        const height = Number(String(s.pace.viewBox).split(" ")[3]);
        h.check("sem base: o dia comparado fica no chao", pointsOf(s.pace.previous).every(([, y]) => Math.abs(y - (height - 2)) < 0.2), s.pace.previous);
      } else {
        checkCurve(h, s);
      }
    });
    await h.shot(item.name);
  }

  /* ---------- servidor antigo: sem sales-pace (404) e byChannel so com contagem ---------- */
  await h.open({
    name: "servidor-antigo",
    fixtures: {
      "/api/reports/sales-pace": h.reply({ status: 404, body: { message: "Cannot GET /api/reports/sales-pace" } }),
      "/api/reports/channels": (url) => channelsFor(url, { oldServer: true }),
    },
  });
  await h.step("carregou", async () => {
    s = await readToday(page);
    h.check("estado quieto e honesto", s.pace.state === "unavailable" && s.reserved === "A comparação com a semana passada ainda não está disponível.", `${s.pace.state} ${s.reserved}`);
    h.check("sem botao que nunca vai funcionar", !s.pace.retry);
    h.check("a MESMA altura da curva", paceHeight !== null && Math.abs((s.sections.pace?.height ?? 0) - paceHeight) <= 1, `${s.sections.pace?.height} x ${paceHeight}`);
    // O modo estrito do React (servidor de desenvolvimento) monta duas vezes e
    // cada leitura sai duas vezes; a prova e o 404 nao sair MAIS que a leitura
    // de vendas (com nova tentativa, sairia uma a mais, ~1 s depois).
    const paceReads = h.requests.filter((r) => r.startsWith("/api/reports/sales-pace")).length;
    const salesReads = h.requests.filter((r) => r.startsWith("/api/reports/channels")).length;
    h.check("404 nao repete na hora", paceReads >= 1 && paceReads <= salesReads, `ritmo ${paceReads} x vendas ${salesReads}`);
    h.check("onde vendeu como antes (Balcao e salao)", s.whereRows.map((row) => row.name).join("|") === "iFood|Loja online|99Food|Balcão e salão", s.whereRows.map((r) => r.name).join("|"));
    h.check("o numero grande segue", norm(s.hero) === norm(brl(totalFor(ALL_KEYS))), s.hero);
  });
  await h.shot("12-servidor-antigo");

  /* ---------- erro 500 no ritmo, com tentar de novo ---------- */
  let paceFail = true;
  await h.open({
    name: "ritmo-erro",
    fixtures: { "/api/reports/sales-pace": (url) => (paceFail ? h.reply({ status: 500, body: { message: "falha simulada" } }) : paceFor(url)) },
    wait: false,
  });
  await page.waitForSelector("[data-ow-pace=error]", { timeout: 15_000 }).catch(() => undefined);
  await h.step("falhou", async () => {
    s = await readToday(page);
    h.check("tentar de novo no lugar da curva", s.pace.state === "error" && s.pace.retry && s.pace.message === "Não deu para carregar a curva do dia.", `${s.pace.state} ${s.pace.message}`);
    h.check("a MESMA altura da curva", paceHeight !== null && Math.abs((s.sections.pace?.height ?? 0) - paceHeight) <= 1, `${s.sections.pace?.height} x ${paceHeight}`);
    h.check("o numero grande nao depende do ritmo", norm(s.hero) === norm(brl(totalFor(ALL_KEYS))), s.hero);
  });
  await h.shot("13-ritmo-erro");
  await h.step("tentou de novo", async () => {
    paceFail = false;
    await page.locator("[data-ow-pace=error] .ow-btn-soft").click();
    await page.waitForSelector("[data-ow-pace=ready]", { timeout: 10_000 }).catch(() => undefined);
    await page.waitForTimeout(900);
    s = await readToday(page);
    checkCoherent(h, s);
    h.check("a curva volta", s.pace.state === "ready" && s.pace.delta === paceSentence(paceFor(new URL("http://x/api/reports/sales-pace?period=today"))).text, `${s.pace.state} ${s.pace.delta}`);
    checkCurve(h, s);
  });

  /* ---------- troca de marca: dado da marca anterior nunca passa por atual ---------- */
  // Onde um texto aparece FORA de um bloco esmaecido (`.ow-stale`) ou da folha:
  // e o que a pessoa leria como atual.
  const shownAsCurrent = (needles) =>
    page.evaluate((list) => {
      const out = [];
      const walker = document.createTreeWalker(document.querySelector(".ow-view") ?? document.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const value = node.textContent.replace(/\s+/g, " ").trim();
        if (!value) continue;
        const element = node.parentElement;
        if (element.closest(".ow-stale, .ow-odo__col, .ow-sheet-layer")) continue;
        for (const needle of list) if (value.includes(needle)) out.push(`${needle} em ${element.className || element.tagName}`);
      }
      return out;
    }, needles);
  const allTotal = norm(brl(totalFor(ALL_KEYS))).replace(/^R\$ /, "");
  const allTicket = norm(brl(Math.round(totalFor(ALL_KEYS) / 87))).replace(/^R\$ /, "");
  const pickBrand = async (name) => {
    await page.locator("button.ow-lens").click();
    await page.waitForSelector(".ow-sheet-layer[data-phase=open]");
    await page.locator(".ow-option", { hasText: name }).click();
  };

  // (a) Resposta da marca nova atrasada.
  let sabSlow = true;
  const late = (build) => async (url) =>
    url.searchParams.get("brandId") === "b-sab" && sabSlow ? h.reply({ body: build(url), delayMs: 7000 }) : build(url);
  await h.open({
    name: "troca-lenta",
    fixtures: {
      "/api/reports/channels": late((url) => channelsFor(url)),
      "/api/reports/products": late((url) => productSalesFor(url)),
      "/api/reports/sales-pace": late((url) => paceFor(url)),
      "/api/orders/summary": late((url) => summaryFor(url)),
    },
  });
  await h.step("trocou para Sabor e espera", async () => {
    await pickBrand("Sabor que Vicia");
    await page.waitForTimeout(900);
    s = await readToday(page);
    await h.shot("14-atualizando");
    h.check("a lente ja diz a marca nova", s.lens === "Sabor que Vicia", s.lens);
    h.check("topo diz Atualizando, sem ponto ao vivo", s.eyebrow === "Atualizando…" && !s.liveOn, `${s.eyebrow} live=${s.liveOn}`);
    h.check("hora do topo nunca inventada", !/\d\d:\d\d/.test(s.eyebrow ?? ""), s.eyebrow);
    h.check("numero grande da marca anterior esmaecido", s.stale.big, JSON.stringify(s.stale));
    h.check("as tres celulas esmaecidas", s.stale.cells === 3, JSON.stringify(s.stale));
    h.check("mais pedidos esmaecido", s.stale.hot, JSON.stringify(s.stale));
    h.check("onde vendeu esmaecido", s.stale.where, JSON.stringify(s.stale));
    h.check("ritmo esmaecido", s.pace.state === "updating", s.pace.state);
    const leaks = await shownAsCurrent([allTotal, allTicket]);
    h.check("nenhum numero de Todas como atual", leaks.length === 0, leaks.join("; "));
    const box = await page.locator(".ow-big").evaluate((el) => getComputedStyle(el).opacity);
    h.check("esmaecido de verdade (opacidade)", Number(box) < 0.6, box);
  });
  await h.step("a marca nova chegou", async () => {
    await page.waitForFunction(() => !document.querySelector(".ow-stale"), null, { timeout: 15_000 }).catch(() => undefined);
    await page.waitForTimeout(900);
    s = await readToday(page);
    h.check("numero da Sabor, sem esmaecer", norm(s.hero) === norm(brl(totalFor(["b-sab"]))) && s.stale.any === 0, `${s.hero} stale=${s.stale.any}`);
    h.check("topo com a hora de verdade e ao vivo", s.eyebrow === "Vendido hoje até 20:14" && s.liveOn, `${s.eyebrow} live=${s.liveOn}`);
    h.check("ritmo da Sabor pronto", s.pace.state === "ready", s.pace.state);
    checkCoherent(h, s, "&brandId=b-sab");
  });
  sabSlow = false;

  // (b) Leitura nova com 500: erro com "Tentar de novo", nunca o numero de Todas.
  let sabFail = true;
  const failing = (build) => async (url) =>
    url.searchParams.get("brandId") === "b-sab" && sabFail ? h.reply({ status: 500, body: { message: "falha simulada" } }) : build(url);
  await h.open({
    name: "troca-erro",
    fixtures: {
      "/api/reports/channels": failing((url) => channelsFor(url)),
      "/api/reports/products": failing((url) => productSalesFor(url)),
      "/api/reports/sales-pace": failing((url) => paceFor(url)),
    },
  });
  await h.step("trocou para Sabor e falhou", async () => {
    await pickBrand("Sabor que Vicia");
    await page.waitForSelector(".ow-big .ow-btn-soft", { timeout: 15_000 }).catch(() => undefined);
    await page.waitForSelector("[data-ow-pace=error]", { timeout: 15_000 }).catch(() => undefined);
    await page.waitForTimeout(600);
    s = await readToday(page);
    h.check("Tentar de novo no lugar do numero grande", s.heroRetry && s.hero === null, `${s.hero}`);
    h.check("celulas de venda viram tentar de novo", s.cells[0]?.retry && s.cells[1]?.retry, JSON.stringify(s.cells));
    h.check("mais pedidos e onde vendeu com tentar de novo", s.hotRetry && s.whereRetry);
    h.check("ritmo com tentar de novo", s.pace.state === "error" && s.pace.retry, s.pace.state);
    h.check("topo sem hora e sem ao vivo", s.eyebrow === "Vendido hoje" && !s.liveOn, s.eyebrow);
    const leaks = await shownAsCurrent([allTotal, allTicket]);
    h.check("nenhum numero de Todas na tela", leaks.length === 0 && s.stale.any === 0, leaks.join("; "));
  });
  await h.shot("15-troca-erro");
  await h.step("servidor voltou e tocou em Tentar de novo", async () => {
    sabFail = false;
    await page.locator(".ow-big .ow-btn-soft").click();
    await page.locator("[data-ow-pace=error] .ow-btn-soft").click();
    await page.locator(".ow-hot-card .ow-btn-soft").click();
    await page.waitForSelector(".ow-big .ow-money--big", { timeout: 10_000 }).catch(() => undefined);
    await page.waitForSelector("[data-ow-pace=ready]", { timeout: 10_000 }).catch(() => undefined);
    await page.waitForTimeout(1200);
    s = await readToday(page);
    h.check("numero certo da Sabor", norm(s.hero) === norm(brl(totalFor(["b-sab"]))), s.hero);
    h.check("topo com a hora de verdade", s.eyebrow === "Vendido hoje até 20:14", s.eyebrow);
    checkCoherent(h, s, "&brandId=b-sab");
  });

  /* ---------- carregando: nada pula quando o dado chega ---------- */
  const slow = (body) => async (url) => h.reply({ body: typeof body === "function" ? body(url) : body, delayMs: 2600 });
  await h.open({
    name: "carregando",
    fixtures: {
      "/api/reports/channels": slow((url) => channelsFor(url)),
      "/api/reports/products": slow((url) => productSalesFor(url)),
      "/api/reports/sales-pace": slow((url) => paceFor(url)),
      "/api/orders/summary": slow((url) => summaryFor(url)),
      "/api/operational-alerts": slow(ALERTS),
    },
    wait: false,
  });
  await page.waitForSelector(".ow-hero", { timeout: 15_000 });
  await page.waitForTimeout(900);
  const before = await readToday(page);
  await h.shot("11-carregando");
  await h.step("carregando", async () => {
    h.check("carregando mostra os tracos", before.hero === null && before.hot.length === 0, `${before.hero}`);
    h.check("ritmo carregando com a altura final", before.pace.state === "loading" && paceHeight !== null && Math.abs((before.sections.pace?.height ?? 0) - paceHeight) <= 1, `${before.pace.state} ${before.sections.pace?.height} x ${paceHeight}`);
  });
  await page.waitForSelector(".ow-big .ow-money--big", { timeout: 15_000 }).catch(() => undefined);
  await page.waitForTimeout(1500);
  await h.step("chegou", async () => {
    const after = await readToday(page);
    h.check("ritmo chegou", after.pace.state === "ready", after.pace.state);
    for (const key of ["hero", "pace", "need", "stats", "hot", "where"]) {
      const a = before.sections[key];
      const b = after.sections[key];
      h.check(
        `sem pulo: ${key}`,
        a && b && Math.abs(a.top - b.top) <= 1 && Math.abs(a.height - b.height) <= 1,
        `antes ${JSON.stringify(a)} depois ${JSON.stringify(b)}`,
      );
    }
  });

  void all;
}
