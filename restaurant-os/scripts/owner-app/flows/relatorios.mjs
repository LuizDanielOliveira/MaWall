/**
 * Roteiro da aba RELATORIOS para a sonda de celular (`../check-owner-app-mobile.mjs`).
 *
 * Dados com os nomes do cliente real (Caseritta Pizzaria, Sabor que Vicia, Dom
 * Vitorio) e nomes de produto longos de verdade (mais de 60 letras). As vendas
 * sao inventadas e CONHECIDAS: 60 dias por hora, com fim de semana forte e um
 * dia parado (3 dias atras, a casa fechou), e o mesmo gerador responde
 * `sales-pace`, `channels`, `products`, `payments` e `production`. Cada
 * verificacao compara a tela com a conta feita aqui.
 *
 * Cenarios: dono com tudo (7 dias, toque e teclado nas barras, 30 dias, Hoje,
 * o periodo sobrevive a troca de aba); uma marca na lente ("Toda a casa");
 * erro por bloco com "Tentar de novo"; servidor antigo (404 no `sales-pace`,
 * sem `lateTickets`); periodo vazio; carregando sem pulo.
 */

/* ---------------------------------------------------------------- relogio */

const TZ = "America/Sao_Paulo";
// O RELOGIO DA SONDA: um instante VIVO, o mesmo da aba Hoje (sexta 20/11/2026,
// 20:14:05 em Sao Paulo). O relogio da PAGINA comeca nele (`page.clock.install`,
// no inicio do fluxo) e o tempo corre dali; as respostas e as contas usam este
// mesmo "agora". O cenario "hoje ainda sem venda" troca para 00:47 do sabado.
export const LIVE_AT = "2026-11-20T23:14:05.000Z";
export const LATE_AT = "2026-11-21T03:47:00.000Z";
const dayKeyOf = (instant) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(instant));
let NOW;
let TODAY;
let NOW_HOUR;
let NOW_FRACTION;
let ZERO_DAY;
function setClock(iso) {
  NOW = Date.parse(iso);
  TODAY = dayKeyOf(NOW);
  NOW_HOUR = Number(new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", hourCycle: "h23" }).format(new Date(NOW))) % 24;
  NOW_FRACTION = new Date(NOW).getUTCMinutes() / 60;
  // O dia parado: 3 dias atras (a casa fechou).
  ZERO_DAY = shift(TODAY, -3);
}

const shift = (day, delta) => {
  const at = new Date(`${day}T12:00:00.000Z`);
  at.setUTCDate(at.getUTCDate() + delta);
  return at.toISOString().slice(0, 10);
};
// Sao Paulo e UTC-3 o ano inteiro.
const hourStart = (day, hour) => new Date(Date.parse(`${day}T03:00:00.000Z`) + hour * 3_600_000).toISOString();
const dayStart = (day) => hourStart(day, 0);
setClock(LIVE_AT);

/* ---------------------------------------------------------------- dados */

const svg = (body, bg) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" fill="${bg}"/>${body}</svg>`,
  )}`;
const LOGO_CASERITTA = svg('<circle cx="48" cy="48" r="30" fill="#f4d35e"/><text x="48" y="58" font-size="30" font-family="Georgia" font-weight="700" text-anchor="middle" fill="#7a1f12">C</text>', "#7a1f12");
const LOGO_SABOR = svg('<path d="M18 62c10-30 50-30 60 0z" fill="#ffb703"/><rect x="18" y="64" width="60" height="10" rx="5" fill="#fb8500"/>', "#023047");
const PHOTO_PIZZA = svg('<circle cx="48" cy="48" r="38" fill="#e9a23b"/><circle cx="48" cy="48" r="31" fill="#d1462f"/><circle cx="36" cy="40" r="6" fill="#fff3d6"/><circle cx="58" cy="54" r="6" fill="#fff3d6"/><circle cx="50" cy="32" r="4" fill="#2f6b2f"/>', "#3a2a1e");
const PHOTO_COCA = svg('<rect x="36" y="14" width="24" height="70" rx="10" fill="#b5121b"/><rect x="36" y="40" width="24" height="12" fill="#f5f5f5"/>', "#f1e7d8");

const BRANDS = [
  { id: "b-cas", name: "Caseritta Pizzaria", slug: "caseritta", logoUrl: LOGO_CASERITTA, coverUrl: null, description: null, accentColor: null, isActive: true, categoryCount: 8, createdAt: "2026-01-01T00:00:00.000Z" },
  { id: "b-sab", name: "Sabor que Vicia", slug: "sabor", logoUrl: LOGO_SABOR, coverUrl: null, description: null, accentColor: null, isActive: true, categoryCount: 4, createdAt: "2026-01-01T00:00:00.000Z" },
  { id: "b-dom", name: "Dom Vitório", slug: "dom", logoUrl: null, coverUrl: null, description: null, accentColor: null, isActive: true, categoryCount: 3, createdAt: "2026-01-01T00:00:00.000Z" },
];
const LENS_KEY = "ros.dono.marca.t1.b1.u1";

/** Venda de um dia NORMAL inteiro (centavos) por marca; `none` = loja principal. */
const BASE = { "b-cas": 340000, "b-sab": 110000, "b-dom": 70000, none: 4500 };
/** Custo sobre a receita por marca (a Dom Vitorio nao tem ficha tecnica). */
const COST = { "b-cas": 0.41, "b-sab": 0.46, "b-dom": 0, none: 0 };
/** Domingo a sabado: fim de semana forte. */
const WEEKDAY_WEIGHT = [1.2, 0.55, 0.7, 0.75, 0.85, 1.25, 1.35];
/** Peso de cada hora no dia (11h a 23h; soma 1). */
const HOUR_WEIGHT = { 11: 0.03, 12: 0.08, 13: 0.07, 14: 0.03, 15: 0.02, 16: 0.02, 17: 0.04, 18: 0.09, 19: 0.16, 20: 0.18, 21: 0.14, 22: 0.09, 23: 0.05 };
const TICKET = 5650;
const KEYS = Object.keys(BASE);

const PRODUCT_MIX = {
  "b-cas": [
    { productId: "p-trad", name: "Pizza Tradicional Grande (8 pedaços) - Meia Calabresa e Meia Frango", category: "Pizzas", price: 6990, share: 0.4 },
    { productId: "p-gourmet", name: "Pizza Gourmet Grande (8 pedaços) - Bovina York com cheddar e bacon", category: "Pizzas", price: 8990, share: 0.25 },
    { productId: "p-coca", name: "Coca-Cola 2 litros", category: "Bebidas", price: 1400, share: 0.08 },
    { productId: "p-borda", name: "Borda recheada de catupiry", category: "Adicionais", price: 1200, share: 0.03 },
  ],
  "b-sab": [
    { productId: "p-xsalada", name: "X-Salada", category: "Lanches", price: 2400, share: 0.45 },
    { productId: "p-xbacon", name: "X-Bacon", category: "Lanches", price: 2800, share: 0.35 },
  ],
  "b-dom": [{ productId: "p-dom", name: "Pizza Doce Grande (8 pedaços) - Prestígio com morango", category: "Pizzas", price: 5600, share: 0.6 }],
  none: [],
};
const PRODUCTS = [
  { id: "p-trad", imageUrl: PHOTO_PIZZA },
  { id: "p-gourmet", imageUrl: PHOTO_PIZZA },
  { id: "p-coca", imageUrl: PHOTO_COCA },
  { id: "p-borda", imageUrl: null },
  { id: "p-xsalada", imageUrl: null },
  { id: "p-xbacon", imageUrl: "" },
  { id: "p-dom", imageUrl: null },
].map((product) => ({
  tenantId: "t1", branchId: "b1", categoryId: null, priceCents: 0, isActive: true, isAvailable: true,
  name: Object.values(PRODUCT_MIX).flat().find((row) => row.productId === product.id)?.name ?? product.id,
  ...product,
}));

/* ---------------------------------------------------------------- gerador */

/** Centavos de UMA hora de um dia de uma marca. Hoje so ate agora; a hora de agora pela metade que passou. */
function hourCents(key, day, hour, { cut = day === TODAY } = {}) {
  if (day === ZERO_DAY || day > TODAY) return 0;
  const weight = HOUR_WEIGHT[hour] ?? 0;
  if (weight === 0) return 0;
  if (key === "none" && ![0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay())) return 0;
  const dayNumber = Number(day.slice(8, 10));
  const wobble = 1 + (((dayNumber * 37) % 11) - 5) / 50;
  const full = Math.round(BASE[key] * WEEKDAY_WEIGHT[new Date(`${day}T12:00:00Z`).getUTCDay()] * wobble * weight);
  if (!cut) return full;
  if (hour > NOW_HOUR) return 0;
  return hour === NOW_HOUR ? Math.round(full * NOW_FRACTION) : full;
}
const ordersOf = (cents) => (cents > 0 ? Math.max(1, Math.round(cents / TICKET)) : 0);

function bucket(keys, day, hours, options) {
  let cents = 0;
  let orders = 0;
  for (const key of keys) {
    for (const hour of hours) {
      const value = hourCents(key, day, hour, options);
      cents += value;
      orders += ordersOf(value);
    }
  }
  return { cents, orders };
}
const ALL_HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const dayTotal = (keys, day, options) => bucket(keys, day, ALL_HOURS, options);

const keysFor = (brandId) => (brandId ? [brandId] : KEYS);
const daysBetween = (from, to) => {
  const out = [];
  for (let day = from; day <= to; day = shift(day, 1)) out.push(day);
  return out;
};
const rangeTotal = (keys, from, to) =>
  daysBetween(from, to).reduce(
    (sum, day) => {
      const value = dayTotal(keys, day);
      return { cents: sum.cents + value.cents, orders: sum.orders + value.orders };
    },
    { cents: 0, orders: 0 },
  );

/** A resposta de `GET /reports/sales-pace`, como o servidor monta. */
export function paceFor(period, brandId, { empty = false } = {}) {
  const keys = empty ? [] : keysFor(brandId);
  const asOf = new Date(NOW).toISOString();
  const out = (start, value) => ({ start, revenueCents: value.cents, orders: value.orders });
  if (period === "today") {
    const previousDay = shift(TODAY, -7);
    const previous = ALL_HOURS.map((hour) => out(hourStart(previousDay, hour), bucket(keys, previousDay, [hour], { cut: false })));
    const today = ALL_HOURS.map((hour) => out(hourStart(TODAY, hour), bucket(keys, TODAY, [hour])));
    const sold = [...today, ...previous].map((row, index) => ({ row, hour: index % 24 })).filter(({ row }) => row.orders > 0).map(({ hour }) => hour);
    const first = Math.min(NOW_HOUR, ...sold);
    const current = today.filter((_, hour) => hour >= first && hour <= NOW_HOUR);
    const until = bucket(keys, previousDay, ALL_HOURS, { cut: true });
    return {
      asOf, timeZone: TZ, period, bucket: "hour",
      current: { buckets: current, totalCents: current.reduce((s, r) => s + r.revenueCents, 0), orders: current.reduce((s, r) => s + r.orders, 0) },
      previous: { buckets: previous, totalCents: previous.reduce((s, r) => s + r.revenueCents, 0), orders: previous.reduce((s, r) => s + r.orders, 0), totalUntilSameTimeCents: until.cents, ordersUntilSameTime: until.orders },
    };
  }
  const n = period === "30d" ? 30 : 7;
  const currentDays = Array.from({ length: n }, (_, index) => shift(TODAY, index - (n - 1)));
  const previousDays = Array.from({ length: n }, (_, index) => shift(TODAY, index - (2 * n - 1)));
  const current = currentDays.map((day) => out(dayStart(day), dayTotal(keys, day)));
  const previous = previousDays.map((day) => out(dayStart(day), dayTotal(keys, day, { cut: false })));
  const lastPrevious = previousDays[n - 1];
  const until = previousDays.slice(0, n - 1).reduce((sum, day) => sum + dayTotal(keys, day, { cut: false }).cents, 0) + dayTotal(keys, lastPrevious, { cut: true }).cents;
  return {
    asOf, timeZone: TZ, period, bucket: "day",
    current: { buckets: current, totalCents: current.reduce((s, r) => s + r.revenueCents, 0), orders: current.reduce((s, r) => s + r.orders, 0) },
    previous: { buckets: previous, totalCents: previous.reduce((s, r) => s + r.revenueCents, 0), orders: previous.reduce((s, r) => s + r.orders, 0), totalUntilSameTimeCents: until, ordersUntilSameTime: 0 },
  };
}

const ORIGIN_SPLIT = [["IFOOD", 0.45], ["PUBLIC_LINK", 0.25], ["NINETYNINE_FOOD", 0.1], ["INTERNAL", 0.2]];

/** `GET /reports/channels` do intervalo, com o custo de cada marca. */
export function channelsFor(url, { empty = false } = {}) {
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  const keys = empty ? [] : keysFor(url.searchParams.get("brandId"));
  const rows = new Map(ORIGIN_SPLIT.map(([origin]) => [origin, { origin, revenueCents: 0, costCents: 0, orders: 0 }]));
  let totalOrders = 0;
  for (const key of keys) {
    const total = rangeTotal([key], from, to);
    totalOrders += total.orders;
    let left = total.cents;
    let leftOrders = total.orders;
    ORIGIN_SPLIT.forEach(([origin, part], index) => {
      const last = index === ORIGIN_SPLIT.length - 1;
      const cents = last ? left : Math.round(total.cents * part);
      const orders = last ? leftOrders : Math.round(total.orders * part);
      left -= cents;
      leftOrders -= orders;
      const row = rows.get(origin);
      row.revenueCents += cents;
      row.orders += orders;
      row.costCents += Math.round(cents * COST[key]);
    });
  }
  const channels = [...rows.values()]
    .filter((row) => row.orders > 0)
    .map((row) => ({
      ...row,
      cancelledOrders: Math.round(row.orders * 0.025),
      cancellationRate: 2.5,
      marginCents: row.revenueCents - row.costCents,
      marginPercent: 0,
      itemsSold: row.orders * 2,
      averageTicketCents: 0,
      revenueSharePercent: 0,
      medianAcceptanceSeconds: null,
      medianFulfillmentSeconds: null,
      finance: null,
      byChannel: [],
      topProducts: [],
    }));
  return {
    byBrand: keys.filter((key) => key !== "none").map((key) => ({ brandId: key, name: BRANDS.find((b) => b.id === key)?.name ?? key, ...(({ cents, orders }) => ({ totalCents: cents, orders }))(rangeTotal([key], from, to)) })),
    withoutBrand: { orders: 0, totalCents: 0 },
    period: { from, to },
    totals: {
      orders: totalOrders,
      cancelledOrders: channels.reduce((sum, row) => sum + row.cancelledOrders, 0),
      revenueCents: channels.reduce((sum, row) => sum + row.revenueCents, 0),
    },
    channels,
  };
}

function productsFor(url, { empty = false } = {}) {
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  const keys = empty ? [] : keysFor(url.searchParams.get("brandId"));
  const products = keys.flatMap((key) => {
    const total = rangeTotal([key], from, to).cents;
    return PRODUCT_MIX[key].map((row) => {
      const quantitySold = Math.round((total * row.share) / row.price);
      return { productId: row.productId, name: row.name, category: row.category, quantitySold, revenueCents: quantitySold * row.price, costCents: 0, marginCents: 0, marginPercent: 0 };
    });
  });
  return { period: { from, to }, products: products.sort((a, b) => b.revenueCents - a.revenueCents) };
}

const PAYMENT_SPLIT = [["PIX_EXTERNAL", 0.3], ["PIX_ONLINE", 0.08], ["CREDIT_MACHINE", 0.18], ["CARD_TERMINAL_CREDIT", 0.06], ["DEBIT_MACHINE", 0.12], ["CASH", 0.08], ["CHANNEL_PREPAID", 0.18]];

/** `GET /reports/payments`: a casa inteira (a rota nao aceita marca). */
function paymentsFor(url, { empty = false } = {}) {
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  const total = empty ? 0 : rangeTotal(KEYS, from, to).cents;
  const reversedCents = empty || from === to ? 0 : 4590;
  let left = total - reversedCents;
  const methods = empty
    ? []
    : PAYMENT_SPLIT.map(([method, part], index) => {
        const last = index === PAYMENT_SPLIT.length - 1;
        const amountCents = last ? left : Math.round((total - reversedCents) * part);
        left -= amountCents;
        // Como o servidor: metodo sem valor e sem pagamento nao vira linha.
        return { method, count: amountCents > 0 ? Math.max(1, Math.round(amountCents / TICKET)) : 0, amountCents, grossCents: amountCents, reversedCents: 0, percent: 0 };
      }).filter((row) => row.amountCents !== 0 || row.count > 0);
  return {
    period: { from, to },
    totalCents: total - reversedCents,
    grossCents: total,
    reversedCents,
    reversedCount: reversedCents ? 1 : 0,
    gateway: {},
    reconciliation: { receivedCents: total, inCashRegisterCents: 0, outsideCashCents: 0, reviewedOutsideCents: 0, inWalletCents: 0, pendingOutsideCents: 0 },
    methods,
  };
}

const PREP = { today: [22.6, 3], week: [23.8, 18], month: [25.1, 71] };
function productionFor(url, { empty = false, withLate = true } = {}) {
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  const days = daysBetween(from, to).length;
  const [avg, late] = PREP[days === 1 ? "today" : days === 7 ? "week" : "month"];
  const summary = {
    ticketsCreated: empty ? 0 : days * 60,
    ticketsDelivered: empty ? 0 : days * 58,
    avgPrepMinutes: empty ? null : avg,
    avgToReadyMinutes: null,
    avgToDeliverMinutes: null,
    prepSampleCount: 0,
    prepExcludedCount: 0,
    toReadySampleCount: 0,
    toReadyExcludedCount: 0,
    toDeliverSampleCount: 0,
    toDeliverExcludedCount: 0,
  };
  if (withLate) summary.lateTickets = empty ? 0 : late;
  return { period: { from, to }, cohort: "created-in-period", observedUntil: new Date(NOW).toISOString(), summary, stations: [] };
}

export const fixtures = {
  "/api/reports/sales-pace": (url) => paceFor(url.searchParams.get("period"), url.searchParams.get("brandId")),
  "/api/reports/channels": (url) => channelsFor(url),
  "/api/reports/products": (url) => productsFor(url),
  "/api/reports/payments": (url) => paymentsFor(url),
  "/api/reports/production": (url) => productionFor(url),
  "/api/products": PRODUCTS,
  "/api/v1/storefront/brands": BRANDS,
  "/api/operational-alerts": [],
  "/api/operational-alerts/summary": { totalOpen: 0, totalCritical: 0, totalWarning: 0, byModule: {}, bySeverity: {} },
  "/api/orders/summary": { asOf: new Date(NOW).toISOString(), total: 0, byStatus: {}, byOrigin: {}, activeByOrigin: { INTERNAL: 0, PUBLIC_LINK: 0, IFOOD: 0, NINETYNINE_FOOD: 0 }, awaitingChannel: 0, lateCount: 0 },
};

/* ---------------------------------------------------------------- contas */

const brl = (cents) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
const norm = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
const WEEKDAY_OF = ["do domingo passado", "da segunda passada", "da terça passada", "da quarta passada", "da quinta passada", "da sexta passada", "do sábado passado"];

/** A frase que a tela DEVE mostrar, feita aqui pela mesma regra do servidor. */
function expectedCompare(period, brandId) {
  // A MESMA frase da aba Hoje: sem "ate esta hora" (o rotulo de cima diz a hora).
  const pace = paceFor(period, brandId);
  const current = pace.current.totalCents;
  const previous = pace.previous.totalUntilSameTimeCents;
  const ref = period === "today" ? WEEKDAY_OF[new Date(`${shift(TODAY, -7)}T12:00:00Z`).getUTCDay()] : `dos ${period === "30d" ? 30 : 7} dias anteriores`;
  if (current <= 0 && previous <= 0) return { text: "Nenhuma venda nos dois períodos", tone: "flat" };
  if (previous <= 0) return null;
  const percent = Math.round(((current - previous) / previous) * 100);
  if (percent === 0) return { text: `No mesmo valor ${ref}`, tone: "flat" };
  return { text: `${Math.abs(percent)}% ${percent > 0 ? "acima" : "abaixo"} ${ref}`, tone: percent > 0 ? "up" : "down" };
}
/** A pilula na tela bate com a conta: frase E cor (descer e ambar, como na aba Hoje). */
const deltaOk = (s, period, brandId = null) => {
  const want = expectedCompare(period, brandId);
  return want !== null && norm(s.delta) === want.text && s.deltaTone === want.tone;
};
const deltaWant = (period, brandId = null) => JSON.stringify(expectedCompare(period, brandId));

const range = (period) => {
  const n = period === "30d" ? 30 : period === "7d" ? 7 : 1;
  return { from: shift(TODAY, -(n - 1)), to: TODAY };
};
const salesOf = (period, brandId) => {
  const { from, to } = range(period);
  return channelsFor(new URL(`http://x/?from=${from}&to=${to}${brandId ? `&brandId=${brandId}` : ""}`));
};

/* ---------------------------------------------------------------- leitura */

const readReports = (page) =>
  page.evaluate(() => {
    const q = (selector, root = document) => [...root.querySelectorAll(selector)];
    const text = (element) => (element ? element.textContent.replace(/\s+/g, " ").trim() : null);
    const box = (element) => {
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return { top: Math.round(rect.top * 10) / 10, height: Math.round(rect.height * 10) / 10 };
    };
    const section = (id) => document.querySelector(`[aria-labelledby="${id}"]`);
    const cellsOf = (root) =>
      root
        ? q(".ow-stat", root).map((cell) => ({
            label: text(cell.querySelector(".ow-stat__label")),
            value: text(cell.querySelector(".ow-stat__value .ow-sr")) ?? text(cell.querySelector(".ow-stat__value")),
            retry: cell.classList.contains("ow-stat--retry"),
          }))
        : [];
    const chart = document.querySelector("[data-ow-chart]");
    const cols = q(".ow-rp-col:not(span)");
    const best = section("ow-rp-best-title");
    const pay = section("ow-rp-pay-title");
    const kitchen = section("ow-rp-kitchen-title");
    return {
      url: location.pathname + location.search,
      lens: text(document.querySelector(".ow-lens__name")),
      segmented: q(".ow-rp .ow-seg__btn").map((button) => ({ label: text(button), on: button.getAttribute("aria-pressed") === "true" })),
      eyebrow: text(document.querySelector(".ow-rp-eyebrow")),
      hero: text(document.querySelector(".ow-rp-big .ow-money--big > .ow-sr")),
      heroRetry: Boolean(document.querySelector(".ow-rp-big .ow-btn-soft")),
      heroView: document.querySelector(".ow-rp-hero")?.dataset.owView ?? null,
      heroBox: (() => {
        const el = document.querySelector(".ow-rp-hero");
        return el ? Math.round(el.getBoundingClientRect().height) : 0;
      })(),
      delta: text(document.querySelector(".ow-rp-delta")),
      deltaTone: ["up", "down", "flat"].find((tone) => document.querySelector(`.ow-rp-delta--${tone}`)) ?? null,
      deltaColor: (() => {
        const pill = document.querySelector(".ow-rp-delta");
        return pill ? getComputedStyle(pill).backgroundColor : null;
      })(),
      slotHeight: Math.round(document.querySelector(".ow-rp-delta-slot")?.getBoundingClientRect().height ?? 0),
      chartState: chart?.dataset.owChart ?? null,
      chartText: text(chart?.querySelector(".ow-empty p, .ow-error p")),
      chartRetry: Boolean(chart?.querySelector(".ow-btn-soft")),
      cols: cols.length,
      selected: cols.findIndex((col) => col.getAttribute("aria-pressed") === "true"),
      selectedOn: (() => {
        const bar = document.querySelector(".ow-rp-col--on .ow-rp-col__bar");
        const brand = getComputedStyle(document.querySelector(".ow-app")).getPropertyValue("--ros-brand").trim();
        return Boolean(bar) && bar.getBoundingClientRect().height > 8 && getComputedStyle(bar).backgroundColor !== "" && brand !== "";
      })(),
      pageClock: new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date()).slice(0, 4),
      zero: cols.map((col, index) => (col.classList.contains("ow-rp-col--zero") ? index : -1)).filter((index) => index >= 0),
      future: cols.filter((col) => col.classList.contains("ow-rp-col--future")).length,
      colHeight: cols.length ? Math.min(...cols.map((col) => col.getBoundingClientRect().height)) : 0,
      focusIndex: cols.indexOf(document.activeElement),
      readMain: text(document.querySelector(".ow-rp-readout__main")),
      readValue: text(document.querySelector(".ow-rp-readout__main b")),
      readSub: text(document.querySelector(".ow-rp-readout__sub")),
      ticks: q(".ow-rp-tick").map((tick) => text(tick)),
      ticksInside: q(".ow-rp-tick").every((tick) => {
        const rect = tick.getBoundingClientRect();
        const card = tick.closest(".ow-rp-chart").getBoundingClientRect();
        return rect.left >= card.left && rect.right <= card.right;
      }),
      ticksOverlap: q(".ow-rp-tick")
        .map((tick) => tick.getBoundingClientRect())
        .some((rect, index, all) => index > 0 && rect.left < all[index - 1].right + 2),
      sales: cellsOf(document.querySelector(".ow-rp > .ow-stats")),
      kitchen: cellsOf(kitchen),
      kitchenNote: text(kitchen?.querySelector(".ow-rp-fine")),
      best: best
        ? q(".ow-rp-best__row:not(.ow-rp-best__row--loading)", best).map((row) => ({
            name: text(row.querySelector(".ow-rp-best__name")),
            money: text(row.querySelector(".ow-rp-best__money")),
            qty: text(row.querySelector(".ow-rp-best__qty .ow-sr")),
            unit: row.querySelector(".ow-rp-best__qty")?.lastChild?.textContent?.trim() ?? null,
            photo: Boolean(row.querySelector(".ow-thumb img")),
            tag: row.tagName,
            height: Math.round(row.getBoundingClientRect().height),
          }))
        : [],
      bestEmpty: text(best?.querySelector(".ow-empty p")),
      bestRetry: Boolean(best?.querySelector(".ow-btn-soft")),
      bestStale: Boolean(best?.querySelector(".ow-rp-stale, .ow-rp-best__row--loading")),
      bestNote: text(best?.querySelector(".ow-rp-fine")),
      pay: pay
        ? q(".ow-bar-row:not(.ow-rp-bar-loading)", pay).map((row) => ({
            name: text(row.querySelector(".ow-bar-row__name > span:last-child")),
            value: text(row.querySelector(".ow-bar-row__value")),
            share: text(row.querySelector(".ow-bar-row__value em")),
          }))
        : [],
      payHouse: text(pay?.querySelector(".ow-rp-house")),
      payEmpty: text(pay?.querySelector(".ow-empty p")),
      payRetry: Boolean(pay?.querySelector(".ow-btn-soft")),
      payNote: text(pay?.querySelector(".ow-rp-fine")),
      sections: {
        hero: box(document.querySelector(".ow-rp-hero")),
        chart: box(chart),
        stats: box(document.querySelector(".ow-rp > .ow-stats")),
      },
    };
  });

const scrollView = (page, where) =>
  page.evaluate((to) => {
    const view = document.querySelector(".ow-view");
    if (!view) return;
    if (typeof to === "string" && to.startsWith(".")) {
      const target = document.querySelector(to);
      if (target) view.scrollTop += target.getBoundingClientRect().top - 120;
      return;
    }
    view.scrollTop = to === "end" ? view.scrollHeight : 0;
  }, where);

const shares = (rows) => rows.reduce((sum, row) => sum + (row.share ? Number(row.share.replace(/\D/g, "")) : 0), 0);
const URL_REPORTS = "/dono?aba=relatorios";
const forgetPeriod = (page) => page.evaluate(() => sessionStorage.clear()).catch(() => undefined);
const choosePeriod = async (page, label) => {
  await page.locator(".ow-rp .ow-seg__btn", { hasText: label }).click();
  await page.waitForTimeout(1200);
};

/* ---------------------------------------------------------------- roteiro */

export async function flow(page, h) {
  // O relogio da PAGINA comeca no instante vivo e CORRE dali (`install`, nao
  // `setFixedTime`): temporizadores, quadros e animacoes seguem normais. Vale
  // para todas as navegacoes desta pagina.
  setClock(LIVE_AT);
  await page.clock.install({ time: new Date(LIVE_AT) });
  const weekRange = range("7d");
  const monthRange = range("30d");

  /* ---------- dono com tudo, 3 marcas: 7 dias (o padrao) ---------- */
  await forgetPeriod(page);
  await h.open({ name: "dono", url: URL_REPORTS });
  let s;
  await h.step("7 dias", async () => {
    s = await readReports(page);
    const sales = salesOf("7d", null);
    h.check("tres periodos, 7 dias escolhido", s.segmented.map((b) => b.label).join("|") === "Hoje|7 dias|30 dias" && s.segmented[1]?.on, JSON.stringify(s.segmented));
    h.check("rotulo do periodo", s.eyebrow === "Vendido nos últimos 7 dias", s.eyebrow);
    h.check("total do periodo = soma dos 7 dias", norm(s.hero) === norm(brl(paceFor("7d", null).current.totalCents)) && paceFor("7d", null).current.totalCents === sales.totals.revenueCents, `${s.hero}`);
    h.check("pilula = a da aba Hoje (frase e cor)", deltaOk(s, "7d"), `${s.delta} ${s.deltaTone} x ${deltaWant("7d")}`);
    h.check("7 barras, hoje escolhido", s.cols === 7 && s.selected === 6, `${s.cols} sel=${s.selected}`);
    h.check("hoje com venda parcial, na cor da marca", !s.zero.includes(6) && (s.readValue ?? "").startsWith("R$") && s.selectedOn, `${s.readValue} zero=${s.zero.join(",")} on=${s.selectedOn}`);
    h.check("relogio da pagina = asOf", s.pageClock === "20:1", s.pageClock);
    h.check("dia parado aparece como dia sem venda", s.zero.includes(3) && s.zero.every((i) => i === 3 || paceFor("7d", null).current.buckets[i].revenueCents === 0), s.zero.join(","));
    h.check("coluna inteira e o alvo (>= 48 px)", s.colHeight >= 48, String(s.colHeight));
    h.check("leitura fixa de hoje", (s.readMain ?? "").endsWith("Hoje, até agora") && s.readValue === (paceFor("7d", null).current.buckets[6].revenueCents > 0 ? norm(brl(paceFor("7d", null).current.buckets[6].revenueCents)) : "Sem venda"), s.readMain);
    h.check("leitura com pedidos e o anterior", /\d+ pedidos/.test(s.readSub ?? "") && (s.readSub ?? "").includes(`Em `) && (s.readSub ?? "").includes(norm(brl(paceFor("7d", null).previous.buckets[6].revenueCents))), s.readSub);
    h.check("eixo com 7 dias e hoje no fim", s.ticks.length === 7 && s.ticks[6] === "hoje" && !s.ticksOverlap && s.ticksInside, s.ticks.join("|"));
    h.check("numeros do periodo", s.sales.map((c) => c.label).join("|") === "Pedidos|Ticket médio|Cancelados" && s.sales[0].value === String(sales.totals.orders) && s.sales[2].value === String(sales.totals.cancelledOrders), JSON.stringify(s.sales));
    h.check("ticket do periodo", norm(s.sales[1]?.value) === norm(brl(Math.round(sales.totals.revenueCents / sales.totals.orders))), s.sales[1]?.value);
    const revenue = sales.channels.reduce((a, r) => a + r.revenueCents, 0);
    const margin = Math.round((sales.channels.reduce((a, r) => a + r.marginCents, 0) / revenue) * 100);
    h.check("margem = soma das margens sobre a receita", s.kitchen[0]?.label === "Margem" && norm(s.kitchen[0]?.value) === `${margin}%`, JSON.stringify(s.kitchen[0]));
    h.check("preparo e atrasados", s.kitchen[1]?.value === "24 min" && s.kitchen[2]?.label === "Atrasados" && s.kitchen[2]?.value === "18", JSON.stringify(s.kitchen));
    h.check("sem 'Toda a casa' com todas as marcas", s.payHouse === null && s.kitchenNote === null, `${s.payHouse} ${s.kitchenNote}`);
    h.check("intervalo de 7 dias no dia da filial", h.requests.some((r) => r === `/api/reports/channels?from=${weekRange.from}&to=${weekRange.to}`), h.requests.filter((r) => r.includes("channels")).join(" "));
    h.check("pagamento sem marca", h.requests.some((r) => r === `/api/reports/payments?from=${weekRange.from}&to=${weekRange.to}`), h.requests.filter((r) => r.includes("payments")).join(" "));
  });
  await h.shot("1-sete-dias");
  await scrollView(page, "end");
  await h.step("rolou ate o fim", async () => {
    s = await readReports(page);
    const expectedBest = productsFor(new URL(`http://x/?from=${weekRange.from}&to=${weekRange.to}`))
      .products.filter((row) => row.quantitySold > 0)
      .sort((a, b) => b.quantitySold - a.quantitySold || b.revenueCents - a.revenueCents)
      .slice(0, 5)
      .map((row) => row.name);
    h.check("mais vendidos por quantidade, nomes inteiros", s.best.map((r) => r.name).join("|") === expectedBest.join("|") && s.best.some((row) => row.name.length > 60), `${s.best.map((r) => r.name).join(" | ")} x ${expectedBest.join(" | ")}`);
    h.check("linhas dos mais vendidos iguais", new Set(s.best.map((r) => r.height)).size === 1, s.best.map((r) => r.height).join("/"));
    h.check("faturamento na linha", s.best.every((row) => /^R\$/.test(row.money ?? "")), s.best.map((r) => r.money).join(" "));
    h.check("nota curta da mesa aberta", s.bestNote === "Mesa aberta só entra aqui quando a conta fecha.", s.bestNote);
    h.check("pagamentos agrupados", s.pay.map((r) => r.name).join("|") === "Pix|Crédito|Pago no app de entrega|Débito|Dinheiro", s.pay.map((r) => r.name).join("|"));
    h.check("participacao dos pagamentos soma 100", shares(s.pay) === 100, String(shares(s.pay)));
    h.check("estorno dito numa linha", s.payNote === `Já sem ${norm(brl(4590))} devolvidos a clientes.`, s.payNote);
    h.check("produto abre por botao", s.best.every((row) => row.tag === "BUTTON"));
  });
  await h.shot("2-sete-dias-fim");

  /* ---------- tocar e teclado nas barras ---------- */
  await scrollView(page, "top");
  await h.step("tocar na barra do dia parado", async () => {
    await page.locator("button.ow-rp-col").nth(3).click();
    await page.waitForTimeout(400);
    s = await readReports(page);
    const pace = paceFor("7d", null);
    h.check("o toque escolhe a barra", s.selected === 3, String(s.selected));
    h.check("dia sem venda diz 'Sem venda'", s.readValue === "Sem venda", s.readMain);
    h.check("o anterior do mesmo indice", (s.readSub ?? "").includes(norm(brl(pace.previous.buckets[3].revenueCents))), s.readSub);
  });
  await h.shot("3-toque-dia-parado");
  await h.step("teclado anda entre as barras", async () => {
    await page.keyboard.press("ArrowLeft");
    await page.waitForTimeout(250);
    s = await readReports(page);
    h.check("seta para a esquerda", s.selected === 2 && s.focusIndex === 2, `${s.selected} foco=${s.focusIndex}`);
    await page.keyboard.press("End");
    await page.waitForTimeout(250);
    s = await readReports(page);
    h.check("End vai para hoje", s.selected === 6 && s.focusIndex === 6, `${s.selected} foco=${s.focusIndex}`);
  });
  await h.step("arrastar escolhe pelo dedo", async () => {
    const box = await page.locator(".ow-rp-cols").boundingBox();
    if (box) {
      await page.mouse.move(box.x + box.width * 0.95, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.1, box.y + box.height / 2, { steps: 6 });
      await page.mouse.up();
    }
    await page.waitForTimeout(300);
    s = await readReports(page);
    h.check("arrasto ate a primeira", s.selected === 0, String(s.selected));
  });

  /* ---------- 30 dias ---------- */
  await h.step("30 dias", async () => {
    h.requests.length = 0;
    await choosePeriod(page, "30 dias");
    s = await readReports(page);
    const pace = paceFor("30d", null);
    h.check("30 barras, hoje escolhido", s.cols === 30 && s.selected === 29, `${s.cols} sel=${s.selected}`);
    h.check("total de 30 dias", norm(s.hero) === norm(brl(pace.current.totalCents)), s.hero);
    h.check("pilula de 30 dias", deltaOk(s, "30d"), `${s.delta} ${s.deltaTone} x ${deltaWant("30d")}`);
    h.check("poucos rotulos, legiveis, dentro do cartao", s.ticks.length <= 5 && s.ticks[s.ticks.length - 1] === "hoje" && !s.ticksOverlap && s.ticksInside, s.ticks.join("|"));
    h.check("o dia parado continua no lugar", s.zero.includes(26), s.zero.join(","));
    h.check("alvo de 48 px com 30 barras", s.colHeight >= 48, String(s.colHeight));
    h.check("intervalo de 30 dias", h.requests.some((r) => r === `/api/reports/channels?from=${monthRange.from}&to=${monthRange.to}`), h.requests.join(" "));
    h.check("atrasados do mes", s.kitchen[2]?.value === "71", JSON.stringify(s.kitchen));
  });
  await h.shot("4-trinta-dias");

  /* ---------- Hoje: por hora, com a mesma hora da semana passada ---------- */
  await h.step("hoje", async () => {
    await choosePeriod(page, "Hoje");
    s = await readReports(page);
    const pace = paceFor("today", null);
    const expectedBars = 24 - Math.min(NOW_HOUR, 11);
    h.check("barras por hora ate o fim do dia comparado", s.cols === expectedBars, `${s.cols} x ${expectedBars}`);
    h.check("a hora de agora escolhida", (s.readMain ?? "").includes(`Das ${NOW_HOUR}h até agora`), s.readMain);
    h.check("vendido hoje ate HH:MM", /^Vendido hoje até \d\d:\d\d$/.test(s.eyebrow ?? ""), s.eyebrow);
    h.check("total de hoje", norm(s.hero) === norm(brl(pace.current.totalCents)), s.hero);
    h.check("pilula de hoje = a da aba Hoje", deltaOk(s, "today"), `${s.delta} ${s.deltaTone} x ${deltaWant("today")}`);
    h.check("o anterior pela mesma hora da semana passada", /passad[ao]: R\$/.test(s.readSub ?? ""), s.readSub);
    h.check("horas futuras como 'ainda nao chegou'", s.future === Math.max(0, 23 - NOW_HOUR), String(s.future));
    h.check("rotulos de hora, poucos", s.ticks.length <= 6 && s.ticks.every((tick) => /^\d+h$/.test(tick)), s.ticks.join("|"));
  });
  await h.shot("5-hoje");

  await h.step("o periodo sobrevive a troca de aba", async () => {
    await page.locator(".ow-tab", { hasText: "Hoje" }).click();
    await page.waitForTimeout(900);
    await page.locator(".ow-tab", { hasText: "Relatórios" }).click();
    await page.waitForTimeout(1200);
    s = await readReports(page);
    h.check("volta em Hoje", s.segmented[0]?.on === true, JSON.stringify(s.segmented));
    h.check("sem parametro novo na rota", s.url === URL_REPORTS, s.url);
  });

  /* ---------- uma marca na lente ---------- */
  await forgetPeriod(page);
  await h.open({ name: "uma-marca", url: URL_REPORTS, storage: { [LENS_KEY]: "b-sab" } });
  await h.step("carregou", async () => {
    s = await readReports(page);
    h.check("lente na marca", s.lens === "Sabor que Vicia", s.lens);
    h.check("total da marca", norm(s.hero) === norm(brl(paceFor("7d", "b-sab").current.totalCents)), s.hero);
    h.check("vendas com a marca", h.requests.some((r) => r.includes("/reports/channels?") && r.includes("brandId=b-sab")) && h.requests.some((r) => r.includes("/reports/sales-pace?period=7d&brandId=b-sab")), h.requests.filter((r) => r.includes("brandId")).join(" "));
    h.check("pagamento e producao sem marca", h.requests.filter((r) => /payments|production/.test(r)).every((r) => !r.includes("brandId")), h.requests.filter((r) => /payments|production/.test(r)).join(" "));
    h.check("mais vendidos so da marca", s.best.map((r) => r.name).join("|") === "X-Salada|X-Bacon", s.best.map((r) => r.name).join("|"));
  });
  await scrollView(page, "end");
  await h.step("blocos da casa inteira dizem", async () => {
    s = await readReports(page);
    h.check("'Toda a casa' nas formas de pagamento", s.payHouse === "Toda a casa", s.payHouse);
    h.check("preparo e atrasados da casa", s.kitchenNote === "Preparo e atrasados contam toda a casa.", s.kitchenNote);
  });
  await h.shot("6-marca-fim");

  /* ---------- erro por bloco, com tentar de novo ---------- */
  await forgetPeriod(page);
  let fail = true;
  const failing = (make) => (url) => (fail ? h.reply({ status: 500, body: { message: "falha simulada" } }) : make(url));
  await h.open({
    name: "erro-por-bloco",
    url: URL_REPORTS,
    fixtures: {
      "/api/reports/payments": failing((url) => paymentsFor(url)),
      "/api/reports/products": failing((url) => productsFor(url)),
      "/api/reports/production": failing((url) => productionFor(url)),
    },
    wait: false,
  });
  await page.waitForSelector('[aria-labelledby="ow-rp-pay-title"] .ow-btn-soft', { timeout: 15_000 }).catch(() => undefined);
  await page.waitForTimeout(600);
  await h.step("falhou", async () => {
    s = await readReports(page);
    h.check("grafico e total seguem de pe", s.chartState === "bars" && norm(s.hero) === norm(brl(paceFor("7d", null).current.totalCents)), `${s.chartState} ${s.hero}`);
    h.check("numeros de venda seguem", s.sales.every((c) => !c.retry), JSON.stringify(s.sales));
    h.check("mais vendidos com tentar de novo", s.bestRetry);
    h.check("pagamentos com tentar de novo", s.payRetry);
    h.check("preparo e atrasados viram tentar de novo, margem nao", s.kitchen[0]?.retry === false && s.kitchen[1]?.retry && s.kitchen[2]?.retry, JSON.stringify(s.kitchen));
  });
  await scrollView(page, "end");
  await h.shot("7-erro-por-bloco");
  await h.step("tentou de novo", async () => {
    fail = false;
    await page.locator('[aria-labelledby="ow-rp-pay-title"] .ow-btn-soft').click();
    await page.locator('[aria-labelledby="ow-rp-best-title"] .ow-btn-soft').click();
    await page.locator('[aria-labelledby="ow-rp-kitchen-title"] .ow-stat--retry').first().click();
    await page.waitForTimeout(1500);
    s = await readReports(page);
    h.check("pagamentos voltam", s.pay.length === 5 && !s.payRetry, String(s.pay.length));
    h.check("mais vendidos voltam", s.best.length === 5, String(s.best.length));
    h.check("preparo volta", s.kitchen[1]?.value === "24 min", JSON.stringify(s.kitchen));
  });

  /* ---------- servidor antigo: sales-pace 404, sem lateTickets ---------- */
  await forgetPeriod(page);
  await h.open({
    name: "servidor-antigo",
    url: URL_REPORTS,
    fixtures: {
      "/api/reports/sales-pace": h.reply({ status: 404, body: { message: "Cannot GET" } }),
      "/api/reports/production": (url) => productionFor(url, { withLate: false }),
    },
  });
  await h.step("carregou", async () => {
    s = await readReports(page);
    h.check("grafico quieto, sem vermelho e sem botao", s.chartState === "old" && !s.chartRetry && s.chartText === "O gráfico por período ainda não está disponível.", `${s.chartState} ${s.chartText}`);
    h.check("total vem de channels", norm(s.hero) === norm(brl(salesOf("7d", null).totals.revenueCents)), s.hero);
    h.check("sem frase de comparacao", s.delta === null, s.delta);
    h.check("sem a celula de atrasados", s.kitchen.length === 2 && s.kitchen.every((c) => c.label !== "Atrasados"), JSON.stringify(s.kitchen));
    h.check("o resto funciona", s.best.length === 5 && s.pay.length === 5, `${s.best.length} ${s.pay.length}`);
    // No servidor de desenvolvimento o StrictMode monta duas vezes e toda leitura
    // sai em dobro (a primeira e cancelada). O que se prova: o 404 nao ganha
    // NOVA tentativa (sai tantas vezes quanto `channels`, que nao falhou) e nao
    // volta a ser pedido depois.
    const count = (part) => h.requests.filter((r) => r.includes(part)).length;
    const first = count("sales-pace");
    await page.waitForTimeout(4000);
    h.check("nao repete o 404", first >= 1 && first <= count("/reports/channels") && count("sales-pace") === first, `sales-pace=${first}->${count("sales-pace")} channels=${count("/reports/channels")}`);
  });
  await h.shot("8-servidor-antigo");

  /* ---------- periodo vazio ---------- */
  await forgetPeriod(page);
  await h.open({
    name: "vazio",
    url: URL_REPORTS,
    fixtures: {
      "/api/reports/sales-pace": (url) => paceFor(url.searchParams.get("period"), null, { empty: true }),
      "/api/reports/channels": (url) => channelsFor(url, { empty: true }),
      "/api/reports/products": (url) => productsFor(url, { empty: true }),
      "/api/reports/payments": (url) => paymentsFor(url, { empty: true }),
      "/api/reports/production": (url) => productionFor(url, { empty: true }),
    },
  });
  await h.step("carregou", async () => {
    s = await readReports(page);
    h.check("total zero", norm(s.hero) === norm(brl(0)), s.hero);
    h.check("grafico diz que nao vendeu", s.chartState === "empty" && s.chartText === "Sem venda neste período.", `${s.chartState} ${s.chartText}`);
    h.check("pilula neutra, sem buraco", s.delta === "Nenhuma venda nos dois períodos" && s.deltaTone === "flat", `${s.delta} ${s.deltaTone}`);
    h.check("ticket e margem com traco", s.sales[1]?.value === "Sem pedido" && s.kitchen[0]?.value === "Sem custo cadastrado" && s.kitchen[1]?.value === "Sem comanda no período", JSON.stringify([s.sales[1], s.kitchen]));
    h.check("mais vendidos vazio honesto", s.bestEmpty === "Sem venda neste período.", s.bestEmpty);
    h.check("pagamentos vazio honesto", s.payEmpty === "Nenhum pagamento neste período.", s.payEmpty);
  });
  await scrollView(page, "end");
  await h.step("rolou");
  await h.shot("9-vazio");

  /* ---------- carregando: nada pula quando o dado chega ---------- */
  await forgetPeriod(page);
  const slow = (make) => async (url) => h.reply({ body: make(url), delayMs: 2600 });
  await h.open({
    name: "carregando",
    url: URL_REPORTS,
    fixtures: {
      "/api/reports/sales-pace": slow((url) => paceFor(url.searchParams.get("period"), null)),
      "/api/reports/channels": slow((url) => channelsFor(url)),
      "/api/reports/products": slow((url) => productsFor(url)),
      "/api/reports/payments": slow((url) => paymentsFor(url)),
      "/api/reports/production": slow((url) => productionFor(url)),
    },
    wait: false,
  });
  await page.waitForSelector(".ow-rp-hero", { timeout: 15_000 });
  await page.waitForTimeout(900);
  const before = await readReports(page);
  await h.shot("10-carregando");
  await h.step("carregando", async () => {
    h.check("carregando mostra os tracos", before.hero === null && before.chartState === "loading", `${before.hero} ${before.chartState}`);
  });
  await page.waitForSelector(".ow-rp-big .ow-money--big", { timeout: 15_000 }).catch(() => undefined);
  await page.waitForTimeout(1600);
  await h.step("chegou", async () => {
    const after = await readReports(page);
    for (const key of ["hero", "chart", "stats"]) {
      const a = before.sections[key];
      const b = after.sections[key];
      h.check(`sem pulo: ${key}`, a && b && Math.abs(a.top - b.top) <= 1 && Math.abs(a.height - b.height) <= 1, `antes ${JSON.stringify(a)} depois ${JSON.stringify(b)}`);
    }
  });
  await h.step("trocar de periodo mantem o anterior ate chegar", async () => {
    const a = await readReports(page);
    await page.locator(".ow-rp .ow-seg__btn", { hasText: "30 dias" }).click();
    await page.waitForTimeout(500);
    const mid = await readReports(page);
    h.check("o grafico anterior fica APAGADO (atualizando)", mid.chartState === "updating" && mid.cols === 7, `${mid.chartState} ${mid.cols}`);
    h.check("cabecalho sem o total de 7 dias como se fosse de 30", mid.hero === null && mid.heroView === "updating" && mid.eyebrow === "Vendido nos últimos 30 dias", `${mid.hero} ${mid.heroView} ${mid.eyebrow}`);
    h.check("sem a frase do periodo anterior", mid.delta === null, String(mid.delta));
    h.check("celulas sem o numero de 7 dias", mid.sales.every((c) => !/[0-9]/.test(c.value ?? "")), JSON.stringify(mid.sales));
    h.check("cabecalho sem pulo na troca", Math.abs(mid.heroBox - a.heroBox) <= 1, `${a.heroBox} -> ${mid.heroBox}`);
    h.check("sem pulo na troca", Math.abs((mid.sections.chart?.top ?? 0) - (a.sections.chart?.top ?? 0)) <= 1 && Math.abs((mid.sections.chart?.height ?? 0) - (a.sections.chart?.height ?? 0)) <= 1);
    await page.waitForTimeout(3200);
    const end = await readReports(page);
    h.check("o novo chega", end.cols === 30, String(end.cols));
    h.check("o total novo chega com a frase nova", norm(end.hero) === norm(brl(paceFor("30d", null).current.totalCents)) && deltaOk(end, "30d"), `${end.hero} ${end.delta}`);
  });

  /* ---------- troca de periodo com a leitura nova falhando ---------- */
  await forgetPeriod(page);
  let monthFails = true;
  const failMonth = (make) => (url) => {
    const month = url.searchParams.get("period") === "30d" || url.searchParams.get("from") === shift(TODAY, -29);
    return month && monthFails ? h.reply({ status: 500, body: { message: "falha simulada" } }) : make(url);
  };
  await h.open({
    name: "troca-com-erro",
    url: URL_REPORTS,
    fixtures: {
      "/api/reports/sales-pace": failMonth((url) => paceFor(url.searchParams.get("period"), url.searchParams.get("brandId"))),
      "/api/reports/channels": failMonth((url) => channelsFor(url)),
    },
  });
  await h.step("30 dias falha", async () => {
    await page.locator(".ow-rp .ow-seg__btn", { hasText: "30 dias" }).click();
    await page.waitForSelector(".ow-rp-big .ow-btn-soft", { timeout: 15_000 }).catch(() => undefined);
    await page.waitForTimeout(400);
    s = await readReports(page);
    h.check("erro com Tentar de novo no cabecalho", s.heroRetry && s.hero === null && s.heroView === "error", `${s.heroRetry} ${s.hero} ${s.heroView}`);
    h.check("nunca o total nem a frase de 7 dias", s.delta === null && s.hero === null, String(s.delta));
    h.check("celulas de venda viram Tentar de novo", s.sales.every((c) => c.retry), JSON.stringify(s.sales));
    h.check("grafico com erro, nao as barras de 7 dias", s.chartState === "error", String(s.chartState));
  });
  await h.shot("14-troca-com-erro");
  await h.step("tentar de novo traz o total certo", async () => {
    monthFails = false;
    await page.locator(".ow-rp-big .ow-btn-soft").click();
    await page.waitForSelector(".ow-rp-big .ow-money--big", { timeout: 10_000 }).catch(() => undefined);
    await page.waitForTimeout(1500);
    s = await readReports(page);
    h.check("total de 30 dias depois de tentar de novo", norm(s.hero) === norm(brl(paceFor("30d", null).current.totalCents)), String(s.hero));
    h.check("frase de 30 dias", deltaOk(s, "30d"), `${s.delta} ${s.deltaTone}`);
    h.check("grafico de 30 dias", s.cols === 30, String(s.cols));
  });

  /* ---------- troca de marca: atrasada e depois com erro ---------- */
  await forgetPeriod(page);
  let domFails = true;
  const byBrand = (make) => (url) => {
    const brand = url.searchParams.get("brandId");
    if (brand === "b-sab") return h.reply({ body: make(url), delayMs: 2600 });
    if (brand === "b-dom" && domFails) return h.reply({ status: 500, body: { message: "falha simulada" } });
    return make(url);
  };
  await h.open({
    name: "troca-de-marca",
    url: URL_REPORTS,
    fixtures: {
      "/api/reports/sales-pace": byBrand((url) => paceFor(url.searchParams.get("period"), url.searchParams.get("brandId"))),
      "/api/reports/channels": byBrand((url) => channelsFor(url)),
      "/api/reports/products": byBrand((url) => productsFor(url)),
    },
  });
  const pickBrand = async (name) => {
    await page.locator("button.ow-lens").click();
    await page.waitForSelector(".ow-sheet-layer[data-phase=open]");
    await page.locator(".ow-option", { hasText: name }).click();
  };
  await h.step("marca nova atrasada", async () => {
    const before = await readReports(page);
    await pickBrand("Sabor que Vicia");
    await page.waitForTimeout(900);
    s = await readReports(page);
    h.check("lente ja na marca nova", s.lens === "Sabor que Vicia", s.lens);
    h.check("cabecalho sem o total de todas as marcas", s.hero === null && s.heroView === "updating", `${s.hero} ${s.heroView}`);
    h.check("sem a frase de todas as marcas", s.delta === null, String(s.delta));
    h.check("celulas sem o numero de todas as marcas", s.sales.every((c) => !/[0-9]/.test(c.value ?? "")), JSON.stringify(s.sales));
    h.check("mais vendidos apagados enquanto atualiza", s.bestStale === true, String(s.bestStale));
    h.check("cabecalho sem pulo", Math.abs(s.heroBox - before.heroBox) <= 1, `${before.heroBox} -> ${s.heroBox}`);
    await page.waitForTimeout(3000);
    s = await readReports(page);
    h.check("chega o total da marca", norm(s.hero) === norm(brl(paceFor("7d", "b-sab").current.totalCents)) && deltaOk(s, "7d", "b-sab"), `${s.hero} ${s.delta}`);
  });
  await h.step("marca nova com erro", async () => {
    await pickBrand("Dom Vitório");
    await page.waitForSelector(".ow-rp-big .ow-btn-soft", { timeout: 15_000 }).catch(() => undefined);
    await page.waitForTimeout(400);
    s = await readReports(page);
    h.check("erro no cabecalho, nunca o total da Sabor", s.heroRetry && s.hero === null && s.delta === null, `${s.heroRetry} ${s.hero} ${s.delta}`);
    h.check("mais vendidos com erro, nao a lista da Sabor", s.bestRetry && s.best.length === 0, `${s.bestRetry} ${s.best.length}`);
    domFails = false;
    await page.locator(".ow-rp-big .ow-btn-soft").click();
    await page.waitForSelector(".ow-rp-big .ow-money--big", { timeout: 10_000 }).catch(() => undefined);
    await page.waitForTimeout(1500);
    s = await readReports(page);
    h.check("tentar de novo traz o total da Dom Vitorio", norm(s.hero) === norm(brl(paceFor("7d", "b-dom").current.totalCents)) && deltaOk(s, "7d", "b-dom"), `${s.hero} ${s.delta}`);
  });
  await h.shot("15-troca-de-marca");

  /* ---------- hoje ainda sem venda (00:47 do sabado, real numa pizzaria) ---------- */
  setClock(LATE_AT);
  await page.clock.setSystemTime(new Date(LATE_AT));
  await forgetPeriod(page);
  await h.open({ name: "madrugada", url: URL_REPORTS });
  await h.step("hoje sem venda", async () => {
    await choosePeriod(page, "Hoje");
    s = await readReports(page);
    h.check("rotulo na hora da madrugada", s.eyebrow === "Vendido hoje até 00:47", s.eyebrow);
    h.check("total zero", norm(s.hero) === norm(brl(0)), s.hero);
    h.check("pilula neutra no lugar (sem buraco)", s.delta === "Nenhuma venda nos dois períodos" && s.deltaTone === "flat" && s.slotHeight >= 27, `${s.delta} ${s.deltaTone} h=${s.slotHeight}`);
    h.check("hora de agora sem venda, honesta", s.readValue === "Sem venda" && (s.readMain ?? "").includes("Das 0h até agora"), s.readMain);
    h.check("o resto do dia comparado como futuro", s.future === 23, String(s.future));
    h.check("mais vendidos diz que nao vendeu", s.bestEmpty === "Sem venda neste período.", String(s.bestEmpty));
    h.check("pagamentos dizem que nao houve", s.payEmpty === "Nenhum pagamento neste período." && s.pay.length === 0, `${s.payEmpty} linhas=${s.pay.length}`);
  });
  await h.shot("11-madrugada-hoje");
  await scrollView(page, "end");
  await h.step("madrugada rolou");
  await h.shot("12-madrugada-fim");
  await h.step("madrugada em 7 dias", async () => {
    await scrollView(page, "top");
    await choosePeriod(page, "7 dias");
    s = await readReports(page);
    h.check("7 dias com pilula de verdade", deltaOk(s, "7d"), `${s.delta} ${s.deltaTone} x ${deltaWant("7d")}`);
    h.check("hoje sem venda fica no lugar", s.cols === 7 && s.zero.includes(6), s.zero.join(","));
  });
  await h.shot("13-madrugada-sete-dias");
  setClock(LIVE_AT);
}
