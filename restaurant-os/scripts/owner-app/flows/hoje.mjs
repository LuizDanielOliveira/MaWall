/**
 * Roteiro da aba HOJE para a sonda de celular (`../check-owner-app-mobile.mjs`).
 *
 * Dados com os nomes do cliente real (tres marcas, uma operacao) e nomes longos
 * de verdade, para provar que nada corta. As vendas sao inventadas e
 * conhecidas: cada verificacao compara a tela com a conta feita aqui.
 *
 * Cenarios: dono com tudo e 3 marcas; uma marca na lente; dia sem venda; so
 * `order.view`; so `alert.view`; erro 500 em `reports/channels`; carregando
 * (resposta atrasada, sem pulo de layout).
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

const now = new Date();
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

export function channelsFor(url, { empty = false } = {}) {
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
    return { origin, orders, cancelledOrders: 0, cancellationRate: 0, revenueCents, costCents: 0, marginCents: revenueCents, marginPercent: 100, itemsSold, averageTicketCents: orders ? Math.round(revenueCents / orders) : 0, revenueSharePercent: 0, medianAcceptanceSeconds: null, medianFulfillmentSeconds: null, finance: null, byChannel: [], topProducts: [] };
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
      hero: text(document.querySelector(".ow-big .ow-money--big > .ow-sr")),
      heroRetry: Boolean(document.querySelector(".ow-big .ow-btn-soft")),
      reserved: text(document.querySelector(".ow-reserved p")),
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

export async function flow(page, h) {
  const all = h.ALL_PERMISSIONS;

  /* ---------- dono com tudo, 3 marcas ---------- */
  await h.open({ name: "dono" });
  let s;
  let needHeight = null;
  await h.step("carregou", async () => {
    s = await readToday(page);
    const total = totalFor(ALL_KEYS);
    h.check("total do dia", norm(s.hero) === norm(brl(total)), `${s.hero} x ${brl(total)}`);
    h.check("vendido ate HH:MM", /^Vendido hoje até \d\d:\d\d$/.test(s.eyebrow ?? ""), s.eyebrow);
    h.check("lugar reservado com texto honesto", s.reserved === "A comparação com a semana passada chega em breve.", s.reserved);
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
    h.check("onde vendeu: 4 canais na ordem", s.whereRows.map((row) => row.name).join("|") === "iFood|Loja online|99Food|Balcão e salão", s.whereRows.map((r) => r.name).join("|"));
    h.check("participacao soma 100", shares(s.whereRows) === 100, String(shares(s.whereRows)));
    h.check("seletor por canal/por marca", s.segmented.join("|") === "Por canal|Por marca", s.segmented.join("|"));
    h.check("sino com 3", s.bell === "Avisos, 3 abertos" && s.badge === "3", `${s.bell} ${s.badge}`);
    h.check("lente em Todas, com botao", s.lens === "Todas as marcas" && s.lensButton, s.lens);
    h.check("pedidos de hoje no dia da filial", h.requests.some((request) => /\/reports\/channels\?from=\d{4}-\d\d-\d\d&to=\d{4}-\d\d-\d\d$/.test(request)), h.requests.filter((r) => r.includes("channels")).join(" "));
    needHeight = s.sections.need?.height ?? null;
  });
  await h.shot("1-topo");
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
    h.check("total da marca", norm(s.hero) === norm(brl(totalFor(["b-dom"]))), s.hero);
    h.check("aviso critico da propria marca", s.needTitle === ALERTS[0].title && s.needSub === "E mais 2 avisos abertos", `${s.needTitle} / ${s.needSub}`);
    h.check("canais sem venda dizem", s.whereRows.filter((row) => row.empty).every((row) => row.value === "Sem venda hoje") && s.whereRows.filter((row) => row.empty).length === 2, JSON.stringify(s.whereRows.map((r) => r.value)));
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
    h.check("quatro canais sem venda", s.whereRows.length === 4 && s.whereRows.every((row) => row.empty && row.value === "Sem venda hoje"), JSON.stringify(s.whereRows.map((r) => r.value)));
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
    h.check("onde vendeu volta", s.whereRows.length === 4, String(s.whereRows.length));
  });

  /* ---------- carregando: nada pula quando o dado chega ---------- */
  const slow = (body) => async (url) => h.reply({ body: typeof body === "function" ? body(url) : body, delayMs: 2600 });
  await h.open({
    name: "carregando",
    fixtures: {
      "/api/reports/channels": slow((url) => channelsFor(url)),
      "/api/reports/products": slow((url) => productSalesFor(url)),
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
  });
  await page.waitForSelector(".ow-big .ow-money--big", { timeout: 15_000 }).catch(() => undefined);
  await page.waitForTimeout(1500);
  await h.step("chegou", async () => {
    const after = await readToday(page);
    for (const key of ["hero", "need", "stats", "hot", "where"]) {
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
