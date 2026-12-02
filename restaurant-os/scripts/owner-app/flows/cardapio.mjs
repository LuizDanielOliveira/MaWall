/**
 * Roteiro do CARDAPIO (aba e folha do produto) para a sonda de celular
 * (`../check-owner-app-mobile.mjs`).
 *
 * O servidor e SIMULADO com estado: a chave, o preco e os sabores que a tela
 * grava mudam o que as leituras devolvem depois, como no servidor real. As
 * rotas do cardapio passam por um `page.route` DESTE roteiro, que guarda
 * metodo, rota, corpo e `Idempotency-Key` de cada escrita e injeta 403, 409,
 * 400, erro de rede e atraso quando o passo pede.
 *
 * Cardapio de teste: 3 marcas (uma com capa, uma sem capa, uma sem logo);
 * pizza meio a meio com 75 sabores (2 pausados); pizza pequena com sabores de
 * escolha unica; produtos simples; produto sem foto; nome de 60 caracteres;
 * o mesmo nome em duas marcas; item pausado; categoria de nome longo.
 */

/* ---------------------------------------------------------------- dados */

const svg = (body, bg) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" fill="${bg}"/>${body}</svg>`,
  )}`;
const wide = (body, bg) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 120"><rect width="320" height="120" fill="${bg}"/>${body}</svg>`,
  )}`;

const LOGO_CASERITTA = svg(
  '<circle cx="48" cy="48" r="30" fill="#f4d35e"/><text x="48" y="58" font-size="30" font-family="Georgia" font-weight="700" text-anchor="middle" fill="#7a1f12">C</text>',
  "#7a1f12",
);
const LOGO_SABOR = svg(
  '<path d="M18 62c10-30 50-30 60 0z" fill="#ffb703"/><rect x="18" y="64" width="60" height="10" rx="5" fill="#fb8500"/>',
  "#023047",
);
const COVER_CASERITTA = wide(
  '<circle cx="70" cy="60" r="70" fill="#d1462f"/><circle cx="250" cy="40" r="60" fill="#e9a23b"/><circle cx="190" cy="110" r="40" fill="#2f6b2f"/>',
  "#5a2a1a",
);
const pizza = (sauce, crust = "#e9a23b") =>
  svg(
    `<circle cx="48" cy="48" r="38" fill="${crust}"/><circle cx="48" cy="48" r="31" fill="${sauce}"/><circle cx="36" cy="40" r="6" fill="#fff3d6"/><circle cx="58" cy="54" r="6" fill="#fff3d6"/><circle cx="50" cy="32" r="4" fill="#2f6b2f"/>`,
    "#3a2a1e",
  );
const PHOTO_PIZZA = pizza("#d1462f");
const PHOTO_SMALL = pizza("#b8432b", "#d89a3a");
const PHOTO_DOCE = pizza("#5b2a17", "#c58a4a");
const PHOTO_COCA = svg(
  '<rect x="36" y="14" width="24" height="70" rx="10" fill="#b5121b"/><rect x="36" y="40" width="24" height="12" fill="#f5f5f5"/>',
  "#f1e7d8",
);
const PHOTO_BURGER = svg(
  '<path d="M18 46c4-18 56-18 60 0z" fill="#d89a3a"/><rect x="16" y="48" width="64" height="8" rx="4" fill="#3d7a2a"/><rect x="18" y="56" width="60" height="10" rx="5" fill="#6b3b1e"/><path d="M18 68h60c0 8-60 8-60 0z" fill="#d89a3a"/>',
  "#f3e9da",
);

const BRANDS = [
  { id: "b-cas", name: "Caseritta Pizzaria", slug: "caseritta", logoUrl: LOGO_CASERITTA, coverUrl: COVER_CASERITTA, description: null, accentColor: null, isActive: true, categoryCount: 3, createdAt: "2026-01-01T00:00:00.000Z" },
  { id: "b-sab", name: "Sabor que Vicia", slug: "sabor", logoUrl: LOGO_SABOR, coverUrl: null, description: null, accentColor: null, isActive: true, categoryCount: 2, createdAt: "2026-01-01T00:00:00.000Z" },
  { id: "b-dom", name: "Dom Vitório", slug: "dom", logoUrl: null, coverUrl: null, description: null, accentColor: null, isActive: true, categoryCount: 1, createdAt: "2026-01-01T00:00:00.000Z" },
];

const cat = (id, name, sortOrder, brandId) => ({ id, name, sortOrder, isActive: true, mainStoreHidden: true, brands: [{ brandId }] });
const C_TRAD = cat("c-trad", "Pizzas Tradicionais", 1, "b-cas");
const C_PEQ = cat("c-peq", "Pizzas Pequenas", 2, "b-cas");
const C_BEB_CAS = cat("c-beb-cas", "Bebidas", 5, "b-cas");
const C_LANCHE = cat("c-lanche", "Lanches artesanais da casa no pão brioche com molho especial", 1, "b-sab");
const C_BEB_SAB = cat("c-beb-sab", "Bebidas", 2, "b-sab");
const C_DOCE = cat("c-doce", "Pizzas Doces", 1, "b-dom");

/** Exatamente 60 caracteres (o maior nome real do cliente). */
export const LONG_NAME = "Pizza Gourmet Grande (8 pedaços) - Bovina York com cheddar e";

const FLAVOR_NAMES = [
  "Calabresa", "Muçarela", "Portuguesa", "Frango com Catupiry", "Marguerita", "Quatro Queijos", "Napolitana",
  "Toscana", "Bacon", "Atum", "Palmito", "Milho", "Brócolis com Bacon", "Lombo Canadense", "Peperoni",
  "Alho e Óleo", "Abobrinha", "Escarola", "Rúcula com Tomate Seco", "Carne Seca com Catupiry",
  "Frango com Catupiry e Bacon Crocante", "Moda da Casa", "Baiana", "Caipira", "Vegetariana", "Siciliana",
  "Romana", "Mexicana", "Cinco Queijos", "Champignon", "Lombo com Catupiry", "Strogonoff de Carne",
  "Strogonoff de Frango", "Costela Desfiada", "Picanha com Cheddar", "Frango Barbecue", "Calabresa Acebolada",
  "Calabresa com Cheddar", "Bauru", "Americana",
];
/** 75 sabores: os 40 de cima e 35 "especiais" (o cardapio real tem nomes repetidos com variante). */
const FLAVORS = Array.from({ length: 75 }, (_, index) => {
  const base = FLAVOR_NAMES[index % FLAVOR_NAMES.length];
  const name = index < FLAVOR_NAMES.length ? base : `${base} Especial`;
  return {
    id: `f-${String(index + 1).padStart(2, "0")}`,
    name,
    // Muçarela (f-02) e a mais barata, mas esta PAUSADA: o "a partir de" e o da Calabresa.
    priceCents: index === 1 ? 4290 : index === 0 ? 4790 : 4890 + (index % 7) * 200,
    isActive: !(index === 1 || index === 10),
    imageUrl: index % 3 === 2 ? null : pizza(["#d1462f", "#c0392b", "#e67e22", "#a0522d"][index % 4]),
    sortOrder: index,
    description: null,
  };
});
const SMALL_FLAVORS = ["Calabresa", "Muçarela", "Portuguesa", "Frango com Catupiry", "Marguerita", "Bacon", "Milho", "Atum"].map(
  (name, index) => ({ id: `s-${index + 1}`, name, priceCents: 2990 + index * 100, isActive: true, imageUrl: null, sortOrder: index, description: null }),
);

const group = (fields) => ({
  tenantId: "t1", branchId: "b1", description: null, isActive: true, sortOrder: 0,
  createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", products: [], ...fields,
  modifiers: fields.modifiers.map((option) => ({ tenantId: "t1", branchId: "b1", modifierGroupId: fields.id, createdAt: "", updatedAt: "", ...option })),
});
const GROUPS = () => [
  group({ id: "g-halves", name: "Sabores tradicionais (grande)", builderRole: "HALVES", pricingMode: "MAX_OF_SELECTED", minSelected: 1, maxSelected: 2, isRequired: true, modifiers: FLAVORS, _count: { modifiers: 75, products: 1 } }),
  group({ id: "g-small", name: "Sabor da pizza pequena", builderRole: "STANDARD", pricingMode: "ADDITIVE", minSelected: 1, maxSelected: 1, isRequired: true, modifiers: SMALL_FLAVORS, _count: { modifiers: 8, products: 1 } }),
  group({ id: "g-borda", name: "Borda recheada", builderRole: "STANDARD", pricingMode: "ADDITIVE", minSelected: 0, maxSelected: 1, isRequired: false, modifiers: [
    { id: "bo-1", name: "Catupiry", priceCents: 900, isActive: true, imageUrl: null, sortOrder: 0, description: null },
    { id: "bo-2", name: "Cheddar", priceCents: 900, isActive: true, imageUrl: null, sortOrder: 1, description: null },
    { id: "bo-3", name: "Chocolate", priceCents: 1200, isActive: false, imageUrl: null, sortOrder: 2, description: null },
  ], _count: { modifiers: 3, products: 2 } }),
];

const link = (id, name) => ({ modifierGroup: { id, name, minSelected: 0, maxSelected: 1, isRequired: false } });
const prod = (id, name, category, fields = {}) => ({
  id, name, category, categoryId: category.id, tenantId: "t1", branchId: "b1", description: null, imageUrl: null,
  priceCents: 1000, isActive: true, isAvailable: true, sortOrder: 0, builderKind: "NONE", tags: [], modifierGroups: [],
  type: "FOOD", sku: null, costCents: 0, preparationTimeMinutes: null, kitchenStationId: null,
  createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", ...fields,
});
const PRODUCTS = () => [
  prod("p-grande", "Pizza Tradicional Grande (8 pedaços) - 1 ou 2 sabores", C_TRAD, {
    priceCents: 0, builderKind: "HALF_AND_HALF", imageUrl: PHOTO_PIZZA,
    description: "Massa de fermentação natural, assada no forno a lenha.\nEscolha 1 ou 2 sabores.",
    modifierGroups: [link("g-halves", "Sabores tradicionais (grande)"), link("g-borda", "Borda recheada")],
  }),
  prod("p-gourmet", LONG_NAME, C_TRAD, { priceCents: 6890, imageUrl: PHOTO_PIZZA, sortOrder: 1, modifierGroups: [link("g-borda", "Borda recheada")] }),
  prod("p-pequena", "Pizza Pequena (4 pedaços) - 1 sabor", C_PEQ, { priceCents: 0, imageUrl: PHOTO_SMALL, modifierGroups: [link("g-small", "Sabor da pizza pequena")] }),
  prod("p-coca-cas", "Coca-Cola 2 litros", C_BEB_CAS, { priceCents: 1400, imageUrl: PHOTO_COCA, isAvailable: false }),
  prod("p-guarana", "Guaraná Antarctica lata 350 ml", C_BEB_CAS, { priceCents: 600, sortOrder: 1 }),
  prod("p-xsalada", "X-Salada", C_LANCHE, { priceCents: 2400, imageUrl: PHOTO_BURGER }),
  prod("p-xbacon", "X-Bacon Duplo com Cheddar", C_LANCHE, { priceCents: 3200, sortOrder: 1 }),
  prod("p-coca-sab", "Coca-Cola 2 litros", C_BEB_SAB, { priceCents: 1500, imageUrl: PHOTO_COCA }),
  prod("p-dom", "Pizza Doce Grande (8 pedaços) - Prestígio", C_DOCE, { priceCents: 5600, imageUrl: PHOTO_DOCE }),
];

const SALES_TODAY = [
  { productId: "p-grande", name: "Pizza Tradicional Grande", category: "Pizzas", quantitySold: 23, revenueCents: 160000 },
  { productId: "p-xbacon", name: "X-Bacon Duplo com Cheddar", category: "Lanches", quantitySold: 1, revenueCents: 3200 },
  { productId: "p-coca-cas", name: "Coca-Cola 2 litros", category: "Bebidas", quantitySold: 31, revenueCents: 43400 },
];
const SALES_WEEK = [
  { productId: "p-grande", name: "Pizza Tradicional Grande", category: "Pizzas", quantitySold: 142, revenueCents: 980000 },
  { productId: "p-xbacon", name: "X-Bacon Duplo com Cheddar", category: "Lanches", quantitySold: 1, revenueCents: 3200 },
];

/* ------------------------------------------------- servidor com estado */

/*
 * ONDA F6, os dois servidores:
 *  - `priceFrom`: "absent" (o parametro e ignorado e o campo nao vem), "server"
 *    (servidor novo: `priceFromCents` OFICIAL, de proposito DIFERENTE da
 *    reserva do cliente, como o multiplicador de tamanho faz) ou "old" (400 ao
 *    `withPriceFrom`, como o `forbidNonWhitelisted` do servidor antigo);
 *  - `expected`: "new" (honra `expectedPriceCents`: 409 PRICE_CHANGED com o
 *    preco atual) ou "old" (400 ao campo desconhecido);
 *  - `channels`: `null` = campo ausente na resposta (servidor antigo); lista =
 *    o `channels` que a proxima escrita devolve.
 */
let S = null;
function reset() {
  S = {
    products: PRODUCTS(), groups: GROUPS(), writes: [], fail: [], delay: 0, productsDelay: 0, productsFail: 0, groupsFail: 0,
    priceFrom: "absent", expected: "new", channels: null, reads: [], dropAfterApply: null,
  };
}

/** O "a partir de" do servidor simulado: sabor a venda mais barato + o "tamanho". */
const serverPriceFrom = (product) => {
  const group = S.groups.find((item) => item.id === product.modifierGroups[0]?.modifierGroup.id);
  const onSale = (group?.modifiers ?? []).filter((option) => option.isActive !== false);
  if (product.id === "p-grande" && onSale.length) return Math.min(...onSale.map((option) => option.priceCents)) + 480;
  if (product.id === "p-pequena" && onSale.length) return Math.min(...onSale.map((option) => option.priceCents)) + 200;
  return product.priceCents;
};
const BAD_FIELD = (field) => ({ message: [`property ${field} should not exist`], error: "Bad Request", statusCode: 400 });
reset();

const clone = (value) => JSON.parse(JSON.stringify(value));
const productLinks = (product) =>
  product.modifierGroups.map((entry) => {
    const full = S.groups.find((item) => item.id === entry.modifierGroup.id);
    return { modifierGroup: { ...entry.modifierGroup, minSelected: full?.minSelected ?? 0, maxSelected: full?.maxSelected ?? 1, isRequired: full?.isRequired ?? false } };
  });
const productOut = (product) => clone({ ...product, modifierGroups: productLinks(product) });

/** As escritas pedidas por um passo: o proximo que casar falha com o status (0 = rede). */
const failNext = (match, status) => S.fail.push({ match, status });

async function handle(route) {
  const request = route.request();
  const url = new URL(request.url());
  const method = request.method();
  if (method === "OPTIONS") return route.fallback();
  const path = url.pathname;
  const json = (status, body) =>
    route.fulfill({ status, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => {});

  if (method === "GET" && path === "/api/products") {
    const wantsFrom = url.searchParams.get("withPriceFrom") === "true";
    S.reads.push(wantsFrom ? "withPriceFrom" : "plain");
    if (S.productsDelay) await new Promise((resolve) => setTimeout(resolve, S.productsDelay));
    if (S.productsFail > 0) {
      S.productsFail -= 1;
      return json(500, { message: "falhou" });
    }
    if (wantsFrom && S.priceFrom === "old") return json(400, BAD_FIELD("withPriceFrom"));
    const list = S.products.map(productOut);
    if (wantsFrom && S.priceFrom === "server") for (const item of list) item.priceFromCents = serverPriceFrom(item);
    return json(200, list);
  }
  if (method === "GET" && path === "/api/modifier-groups") {
    if (S.groupsFail > 0) {
      S.groupsFail -= 1;
      return json(500, { message: "falhou" });
    }
    return json(200, clone(S.groups));
  }
  if (method === "GET" && path === "/api/reports/products") {
    const week = url.searchParams.get("from") !== url.searchParams.get("to");
    return json(200, { period: { from: url.searchParams.get("from"), to: url.searchParams.get("to") }, products: week ? SALES_WEEK : SALES_TODAY });
  }

  let match = /^\/api\/products\/([^/]+)(\/availability)?$/.exec(path);
  const flavorMatch = /^\/api\/modifier-groups\/([^/]+)(?:\/modifiers\/([^/]+))?$/.exec(path);
  if (!match && !flavorMatch) return route.fallback();

  if (method === "GET") {
    if (match && !match[2]) {
      S.reads.push(`one:${match[1]}`);
      const product = S.products.find((item) => item.id === match[1]);
      return product ? json(200, productOut(product)) : json(404, { message: "Produto não encontrado" });
    }
    if (flavorMatch && !flavorMatch[2]) {
      const found = S.groups.find((item) => item.id === flavorMatch[1]);
      return found ? json(200, clone(found)) : json(404, { message: "Grupo não encontrado" });
    }
    return route.fallback();
  }

  // Escrita: registra tudo e aplica (ou falha, se o passo pediu).
  const body = JSON.parse(request.postData() || "{}");
  const key = request.headers()["idempotency-key"] ?? null;
  const write = { method, path, body, key, at: Date.now(), status: 200 };
  S.writes.push(write);
  if (S.delay) await new Promise((resolve) => setTimeout(resolve, S.delay));
  const failIndex = S.fail.findIndex((item) => item.match(method, path, body));
  if (failIndex >= 0) {
    const [failure] = S.fail.splice(failIndex, 1);
    write.status = failure.status;
    if (failure.status === 0) return route.abort("failed").catch(() => {});
    const messages = { 400: "priceCents must not be greater than 100000000", 403: "Sem permissão", 409: "O produto mudou enquanto a alteração era aplicada." };
    return json(failure.status, { message: messages[failure.status] ?? "falhou" });
  }
  const { expectedPriceCents, ...change } = body;
  const expects = expectedPriceCents !== undefined;
  if (expects && S.expected === "old") {
    write.status = 400;
    return json(400, BAD_FIELD("expectedPriceCents"));
  }
  const withChannels = (out) => (S.channels ? { ...out, channels: clone(S.channels) } : out);
  const priceChanged = (current) => {
    write.status = 409;
    return json(409, { code: "PRICE_CHANGED", message: "O preço já foi alterado por outra pessoa. Confira antes de desfazer.", currentPriceCents: current });
  };
  if (match && method === "PATCH") {
    const product = S.products.find((item) => item.id === match[1]);
    if (!product) return json(404, { message: "Produto não encontrado" });
    if (expects && product.priceCents !== expectedPriceCents) return priceChanged(product.priceCents);
    if (match[2]) product.isAvailable = Boolean(change.isAvailable);
    else Object.assign(product, change);
    product.updatedAt = new Date().toISOString();
    if (S.dropAfterApply?.(method, path, change)) {
      // Gravou, mas a resposta se perdeu na rede.
      S.dropAfterApply = null;
      write.status = 0;
      return route.abort("failed").catch(() => {});
    }
    return json(200, withChannels(productOut(product)));
  }
  if (flavorMatch && flavorMatch[2] && method === "PATCH") {
    const found = S.groups.find((item) => item.id === flavorMatch[1]);
    const option = found?.modifiers.find((item) => item.id === flavorMatch[2]);
    if (!option) return json(404, { message: "Modificador não encontrado" });
    if (expects && option.priceCents !== expectedPriceCents) return priceChanged(option.priceCents);
    Object.assign(option, change);
    return json(200, withChannels(clone(option)));
  }
  return route.fallback();
}

export const fixtures = {
  "/api/v1/storefront/brands": BRANDS,
  "/api/operational-alerts": [],
  "/api/operational-alerts/summary": { totalOpen: 0, totalCritical: 0, totalWarning: 0, byModule: {}, bySeverity: {} },
  "/api/orders/summary": { asOf: new Date().toISOString(), total: 0, byStatus: {}, byOrigin: {}, activeByOrigin: { INTERNAL: 2, PUBLIC_LINK: 1, IFOOD: 3, NINETYNINE_FOOD: 0 }, awaitingChannel: 0, lateCount: 0 },
  "/api/reports/channels": {
    byBrand: [], withoutBrand: { orders: 0, totalCents: 0 }, period: { from: "2026-11-20", to: "2026-11-20" },
    totals: { orders: 55, cancelledOrders: 0, revenueCents: 206600 },
    channels: [{ origin: "INTERNAL", orders: 55, cancelledOrders: 0, cancellationRate: 0, revenueCents: 206600, costCents: 0, marginCents: 0, marginPercent: 0, itemsSold: 55, averageTicketCents: 3756, revenueSharePercent: 100, medianAcceptanceSeconds: null, medianFulfillmentSeconds: null, finance: null, byChannel: [], topProducts: [] }],
  },
};

/* ---------------------------------------------------------------- contas */

const brl = (cents) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
const norm = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
const squash = (text) => String(text ?? "").replace(/\s+/g, "");
const LENS_KEY = "ros.dono.marca.t1.b1.u1";
const MENU = "/dono?aba=cardapio";
const NO_MANAGE = ["system.access", "report.view", "order.view", "alert.view", "product.view", "settings.view", "branch.manage"];
const NO_REPORT = ["system.access", "order.view", "alert.view", "product.view", "product.manage", "settings.view", "branch.manage"];

/* ---------------------------------------------------------------- leituras */

const readMenu = (page) =>
  page.evaluate(() => {
    const text = (element) => (element ? element.textContent.replace(/\s+/g, " ").trim() : null);
    const q = (selector, root = document) => [...root.querySelectorAll(selector)];
    return {
      url: location.pathname + location.search,
      segments: q(".ow-menu-tab .ow-seg__btn").map((button) => ({ text: text(button), pressed: button.getAttribute("aria-pressed") === "true" })),
      bands: q(".ow-mgroup").map((group) => ({
        name: text(group.querySelector(".ow-mband h2")),
        line: text(group.querySelector(".ow-mband p")),
        cover: Boolean(group.querySelector(".ow-mband--cover")),
        logo: Boolean(group.querySelector(".ow-mband .ow-logo img")),
        monogram: text(group.querySelector(".ow-mband .ow-logo--monogram")),
        height: Math.round(group.querySelector(".ow-mband")?.getBoundingClientRect().height ?? 0),
        categories: q(".ow-mcat", group).map((category) => ({
          title: text(category.querySelector(".ow-mcat__title")),
          rows: q(".ow-mrow", category).map((row) => row.dataset.owProduct),
        })),
      })),
      rows: q(".ow-mrow:not(.ow-mrow--loading)").map((row) => ({
        id: row.dataset.owProduct,
        name: text(row.querySelector(".ow-mrow__name")),
        sub: text(row.querySelector(".ow-mrow__sub")),
        height: Math.round(row.getBoundingClientRect().height * 10) / 10,
        off: row.classList.contains("ow-mrow--off"),
        leaving: row.classList.contains("ow-mrow--leaving"),
        noPhoto: text(row.querySelector(".ow-thumb--none small")),
        photo: Boolean(row.querySelector(".ow-thumb img")),
        switch: row.querySelector('[role="switch"]')?.getAttribute("aria-checked") ?? null,
        busy: row.querySelector('[role="switch"]')?.getAttribute("aria-busy") ?? null,
        state: text(row.querySelector(".ow-mrow__state")),
      })),
      hits: q(".ow-mhit").map((hit) => text(hit)),
      empty: text(document.querySelector(".ow-menu-tab .ow-empty p")),
      note: text(document.querySelector(".ow-menu-note")),
      error: Boolean(document.querySelector(".ow-menu-tab .ow-error")),
      loading: q(".ow-mrow--loading").length,
    };
  });

const readSheet = (page) =>
  page.evaluate(() => {
    const text = (element) => (element ? element.textContent.replace(/\s+/g, " ").trim() : null);
    const q = (selector, root = document) => [...root.querySelectorAll(selector)];
    const sheet = document.querySelector(".ow-sheet");
    const layer = document.querySelector(".ow-sheet-layer");
    return {
      url: location.pathname + location.search,
      open: Boolean(layer) && layer.dataset.phase === "open",
      present: Boolean(layer),
      title: text(document.querySelector(".ow-sheet__titles h2")),
      lead: text(document.querySelector(".ow-sheet__lead")),
      hero: Boolean(document.querySelector(".ow-sheet__hero img")),
      heroClose: Boolean(document.querySelector(".ow-sheet__onimg")),
      headClose: q(".ow-sheet__head .ow-round").length,
      back: Boolean(document.querySelector(".ow-sheet__head--back")),
      scrolled: Boolean(sheet?.classList.contains("ow-sheet--scrolled")),
      scrollTop: sheet ? Math.round(sheet.scrollTop) : 0,
      desc: text(document.querySelector(".ow-pdesc")),
      sale: text(document.querySelector(".ow-prow h3")),
      saleSub: text(document.querySelector(".ow-prow p")),
      saleSwitch: document.querySelector(".ow-pcard [role=switch]")?.getAttribute("aria-checked") ?? null,
      price: text(document.querySelector(".ow-pprice__value .ow-sr")),
      changePrice: Boolean(q(".ow-pcard .ow-btn-soft").find((button) => /Mudar preço/.test(button.textContent))),
      facts: q('dl[aria-label="Vendas deste item"] .ow-pfacts__row').map((row) => `${text(row.querySelector("dt"))}=${text(row.querySelector("dd .ow-sr")) ?? text(row.querySelector("dd"))}`),
      flavorTitle: text(document.querySelector(".ow-flavors")?.closest(".ow-psec")?.querySelector(".ow-psec__title") ?? null),
      flavorSearch: Boolean(document.querySelector(".ow-psec .ow-search input")),
      flavors: q(".ow-flavor").map((row) => ({
        id: row.dataset.owFlavor,
        name: text(row.querySelector(".ow-flavor__name")),
        price: text(row.querySelector(".ow-flavor__price")),
        off: row.classList.contains("ow-flavor--off"),
        switch: row.querySelector("[role=switch]")?.getAttribute("aria-checked") ?? null,
        button: Boolean(row.querySelector("button.ow-flavor__open")),
      })),
      fine: q(".ow-pfine").map(text),
      extras: q(".ow-psec").filter((section) => /Complementos/.test(text(section.querySelector(".ow-psec__title")) ?? "")).flatMap((section) => q(".ow-pfacts__row", section).map((row) => `${text(row.querySelector("dt"))}=${text(row.querySelector("dd"))}`)),
      saved: text(document.querySelector(".ow-saved__text")),
      savedUndo: Boolean(document.querySelector(".ow-saved__undo")),
      savedChannels: q(".ow-saved__channel").map(text),
      saleNotes: q(".ow-prow__note").map(text),
      flavorSubs: Object.fromEntries(q(".ow-flavor").map((row) => [row.dataset.owFlavor, text(row.querySelector(".ow-flavor__sub"))])),
      empty: text(document.querySelector(".ow-sheet .ow-empty p")),
      // folha de preco
      old: text(document.querySelector(".ow-pdisp__old")),
      big: text(document.querySelector(".ow-pdisp__big .ow-sr")),
      delta: text(document.querySelector(".ow-pdelta")),
      deltaTone: document.querySelector(".ow-pdelta")?.className.replace(/.*ow-pdelta--/, "") ?? null,
      note: text(document.querySelector(".ow-pnote")),
      noteTone: document.querySelector(".ow-pnote")?.className.replace(/.*ow-pnote--/, "") ?? null,
      save: text(document.querySelector(".ow-psave")),
      saveDisabled: document.querySelector(".ow-psave")?.disabled ?? null,
      saveArmed: Boolean(document.querySelector(".ow-psave--arm")),
      saveSaved: Boolean(document.querySelector(".ow-psave--saved")),
      saveHolding: Boolean(document.querySelector(".ow-psave--holding")),
      saveAriaDisabled: document.querySelector(".ow-psave")?.getAttribute("aria-disabled") ?? null,
      steps: q(".ow-pstep").map(text),
      keys: q(".ow-key").length,
    };
  });

const writesSince = (index) => S.writes.slice(index);
const lastWrite = () => S.writes[S.writes.length - 1] ?? null;
const switchOf = (page, id) => page.locator(`[data-ow-product="${id}"] [role="switch"]`);
const openOf = (page, id) => page.locator(`[data-ow-product="${id}"] .ow-mrow__open`);
const pressKeys = async (page, keys) => {
  for (const key of keys) {
    if (key === "del") await page.locator(".ow-key[aria-label='Apagar']").click();
    else await page.locator(".ow-key", { hasText: new RegExp(`^${key}$`) }).click();
  }
};
const waitSheet = (page) => page.waitForSelector(".ow-sheet-layer[data-phase=open]", { timeout: 5000 });
const waitClosed = (page) => page.waitForFunction(() => !document.querySelector(".ow-sheet-layer"), null, { timeout: 5000 });
const waitPrice = (page) => page.waitForSelector(".ow-pdisp", { timeout: 5000 });
const waitProductPage = (page) => page.waitForSelector(".ow-product", { timeout: 5000 });
const flavorRow = (page, id) => page.locator(`[data-ow-flavor="${id}"]`);

/* ---------------------------------------------------------------- roteiro */

export async function flow(page, h) {
  await page.route(
    (url) => url.pathname.startsWith("/api/products") || url.pathname.startsWith("/api/modifier-groups") || url.pathname === "/api/reports/products",
    handle,
  );

  /* ================= dono com tudo, 3 marcas ================= */
  reset();
  await h.open({ name: "dono", url: MENU });
  let m;
  await h.step("lista em Todas", async () => {
    m = await readMenu(page);
    h.check("tres faixas na ordem das marcas", m.bands.map((band) => band.name).join("|") === "Caseritta Pizzaria|Sabor que Vicia|Dom Vitório", m.bands.map((b) => b.name).join("|"));
    h.check("faixa com capa, faixa lisa e monograma sem logo", m.bands[0]?.cover && !m.bands[1]?.cover && m.bands[1]?.logo && m.bands[2]?.monogram === "DV", JSON.stringify(m.bands.map((b) => [b.cover, b.logo, b.monogram])));
    h.check("faixas da mesma altura", new Set(m.bands.map((band) => band.height)).size === 1, m.bands.map((b) => b.height).join("/"));
    h.check("N itens e M pausados", m.bands[0]?.line === "5 itens · 1 pausado" && m.bands[1]?.line === "3 itens · tudo à venda" && m.bands[2]?.line === "1 item · tudo à venda", m.bands.map((b) => b.line).join(" | "));
    h.check("categorias na ordem do cardapio", m.bands[0]?.categories.map((c) => c.title).join("|") === "Pizzas Tradicionais|Pizzas Pequenas|Bebidas", m.bands[0]?.categories.map((c) => c.title).join("|"));
    h.check("produtos na ordem do servidor", m.bands[0]?.categories[0]?.rows.join("|") === "p-grande|p-gourmet");
    h.check("contadores com plural", squash(m.segments.map((s) => s.text).join("|")) === squash("9 Todos|8 À venda|1 Pausado"), m.segments.map((s) => s.text).join("|"));
    const heights = [...new Set(m.rows.map((row) => row.height))];
    h.check("todas as linhas com a MESMA altura (112 px)", heights.length === 1 && heights[0] === 112, heights.join("/"));
    const cocas = m.bands.flatMap((band) => band.categories.flatMap((c) => c.rows.filter((id) => id.startsWith("p-coca")).map((id) => `${band.name}:${id}`)));
    h.check("mesmo nome em duas marcas, cada um na sua", cocas.join("|") === "Caseritta Pizzaria:p-coca-cas|Sabor que Vicia:p-coca-sab", cocas.join("|"));
    const long = m.rows.find((row) => row.id === "p-gourmet");
    h.check("nome de 60 caracteres inteiro", LONG_NAME.length === 60 && long?.name === LONG_NAME, `${LONG_NAME.length} ${long?.name}`);
    h.check("sem foto vira marcador do mesmo tamanho", m.rows.find((row) => row.id === "p-guarana")?.noPhoto === "Sem foto");
    h.check("A partir de: o sabor A VENDA mais barato", norm(m.rows.find((row) => row.id === "p-grande")?.sub) === norm(`A partir de ${brl(4790)}`), m.rows.find((r) => r.id === "p-grande")?.sub);
    h.check("escolha unica: a partir de", norm(m.rows.find((row) => row.id === "p-pequena")?.sub) === norm(`A partir de ${brl(2990)}`), m.rows.find((r) => r.id === "p-pequena")?.sub);
    h.check("preco simples", norm(m.rows.find((row) => row.id === "p-xsalada")?.sub) === norm(brl(2400)));
    h.check("item pausado em palavras e chave desligada", m.rows.find((row) => row.id === "p-coca-cas")?.sub === "Pausado" && m.rows.find((row) => row.id === "p-coca-cas")?.switch === "false" && m.rows.find((row) => row.id === "p-coca-cas")?.off);
  });
  await h.shot("1-lista");
  await page.evaluate(() => {
    const view = document.querySelector(".ow-view");
    view.scrollTop = view.scrollHeight;
  });
  await h.step("rolou ate o fim", async () => {
    m = await readMenu(page);
    h.check("categoria de nome longo inteira", m.bands[1]?.categories[0]?.title === "Lanches artesanais da casa no pão brioche com molho especial");
  });
  await h.shot("2-fim");
  await page.evaluate(() => {
    document.querySelector(".ow-view").scrollTop = 0;
  });

  await h.step("busca sem acento, com e sem resultado", async () => {
    // A linha que continua na lista nao e recriada a cada letra.
    await page.evaluate(() => {
      document.querySelector('[data-ow-product="p-coca-cas"]').owMark = "same";
    });
    const box = page.locator(".ow-menu-tab .ow-search input");
    await box.fill("COCA");
    await page.waitForTimeout(300);
    m = await readMenu(page);
    h.check("busca acha as duas cocas", m.rows.map((row) => row.id).join("|") === "p-coca-cas|p-coca-sab", m.rows.map((r) => r.id).join("|"));
    h.check("contadores da busca", squash(m.segments.map((s) => s.text).join("|")) === squash("2 Todos|1 À venda|1 Pausado"), m.segments.map((s) => s.text).join("|"));
    h.check("a linha nao foi recriada pela busca", await page.evaluate(() => document.querySelector('[data-ow-product="p-coca-cas"]')?.owMark === "same"));
    await box.fill("guarana");
    await page.waitForTimeout(300);
    m = await readMenu(page);
    h.check("sem acento acha Guaraná", m.rows.map((row) => row.id).join("|") === "p-guarana", m.rows.map((r) => r.id).join("|"));
    await box.fill("portuguesa");
    await page.waitForTimeout(300);
    m = await readMenu(page);
    h.check("tem o sabor X", m.hits.length === 2 && m.hits[0].includes("Tem o sabor Portuguesa"), m.hits.join(" | "));
    await box.fill("zzzz");
    await page.waitForTimeout(300);
    m = await readMenu(page);
    h.check("vazio honesto", m.empty === "Nada com esse nome no cardápio." && m.rows.length === 0, m.empty);
  });
  await h.shot("3-busca-vazia");
  await page.locator(".ow-search__clear").click();
  await page.locator(".ow-menu-tab .ow-search input").fill("portuguesa");
  await page.waitForTimeout(300);
  await h.step("busca de sabor");
  await h.shot("3-busca-sabor");
  await page.locator(".ow-search__clear").click();

  await h.step("filtros e contadores", async () => {
    await page.locator(".ow-seg__btn", { hasText: "Pausado" }).click();
    await page.waitForTimeout(350);
    m = await readMenu(page);
    h.check("Pausados mostra so o pausado", m.rows.map((row) => row.id).join("|") === "p-coca-cas" && m.bands.length === 1, m.rows.map((r) => r.id).join("|"));
    await page.locator(".ow-seg__btn", { hasText: "À venda" }).click();
    await page.waitForTimeout(350);
    m = await readMenu(page);
    h.check("A venda tira o pausado", m.rows.length === 8 && !m.rows.some((row) => row.id === "p-coca-cas"), String(m.rows.length));
    h.check("seletor marca o escolhido", m.segments[1]?.pressed === true);
  });
  await h.shot("4-a-venda");
  await page.locator(".ow-seg__btn", { hasText: "Todos" }).click();
  await page.waitForTimeout(300);

  await h.step("desligar e ligar pela linha", async () => {
    const before = S.writes.length;
    await switchOf(page, "p-xsalada").click();
    await page.waitForTimeout(500);
    let w = writesSince(before);
    h.check("PATCH da chave com corpo e chave", w.length === 1 && w[0].method === "PATCH" && w[0].path === "/api/products/p-xsalada/availability" && JSON.stringify(w[0].body) === '{"isAvailable":false}' && Boolean(w[0].key), JSON.stringify(w));
    m = await readMenu(page);
    const row = m.rows.find((item) => item.id === "p-xsalada");
    h.check("linha pausada em palavras", row?.sub === "Pausado" && row?.switch === "false" && row?.off, JSON.stringify(row));
    h.check("contadores acompanham com plural", squash(m.segments.map((s) => s.text).join("|")) === squash("9 Todos|7 À venda|2 Pausados"), m.segments.map((s) => s.text).join("|"));
    h.check("faixa acompanha", m.bands[1]?.line === "3 itens · 1 pausado", m.bands[1]?.line);
    const firstKey = w[0].key;
    await switchOf(page, "p-xsalada").click();
    await page.waitForTimeout(500);
    w = writesSince(before);
    h.check("ligar de novo e outra intencao: chave nova", w.length === 2 && JSON.stringify(w[1].body) === '{"isAvailable":true}' && w[1].key !== firstKey, JSON.stringify(w.map((x) => x.key)));
  });
  await h.shot("5-chave");

  await h.step("chave ocupada em voo: segundo toque nao grava", async () => {
    const before = S.writes.length;
    S.delay = 1500;
    await switchOf(page, "p-guarana").click();
    await page.waitForTimeout(250);
    m = await readMenu(page);
    const row = m.rows.find((item) => item.id === "p-guarana");
    h.check("otimista: ja mostra pausado e ocupada", row?.switch === "false" && row?.busy === "true", JSON.stringify(row));
    await switchOf(page, "p-guarana").click();
    await page.waitForTimeout(1800);
    S.delay = 0;
    h.check("um toque so gravou uma vez", writesSince(before).length === 1, String(writesSince(before).length));
    await switchOf(page, "p-guarana").click();
    await page.waitForTimeout(500);
  });

  await h.step("recusa 403 e rede na chave: volta e explica", async () => {
    failNext((method, path) => path === "/api/products/p-xbacon/availability", 403);
    await switchOf(page, "p-xbacon").click();
    await page.waitForTimeout(600);
    m = await readMenu(page);
    let row = m.rows.find((item) => item.id === "p-xbacon");
    h.check("403: a chave voltou e a linha diz por que", row?.switch === "true" && row?.sub === "Sem permissão para mudar isto.", JSON.stringify(row));
    const before = S.writes.length;
    failNext((method, path) => path === "/api/products/p-xbacon/availability", 0);
    await switchOf(page, "p-xbacon").click();
    await page.waitForTimeout(600);
    m = await readMenu(page);
    row = m.rows.find((item) => item.id === "p-xbacon");
    h.check("rede: volta e explica", row?.switch === "true" && row?.sub === "Sem conexão. Toque de novo.", JSON.stringify(row));
    const failedKey = S.writes[before]?.key;
    await switchOf(page, "p-xbacon").click();
    await page.waitForTimeout(600);
    const retry = writesSince(before);
    h.check("nova tentativa repete a MESMA chave", retry.length === 2 && retry[1].key === failedKey && retry[1].status === 200, JSON.stringify(retry.map((x) => [x.key, x.status])));
    m = await readMenu(page);
    h.check("depois de gravar, a linha mostra o servidor", m.rows.find((item) => item.id === "p-xbacon")?.sub === "Pausado");
  });
  await h.shot("6-recusa");
  await switchOf(page, "p-xbacon").click();
  await page.waitForTimeout(600);

  await h.step("item sai do filtro com animacao", async () => {
    await page.locator(".ow-seg__btn", { hasText: "À venda" }).click();
    await page.waitForTimeout(350);
    S.delay = 400;
    await switchOf(page, "p-xsalada").click();
    await page.waitForTimeout(520);
    m = await readMenu(page);
    const leaving = m.rows.find((item) => item.id === "p-xsalada");
    h.check("a linha esta saindo (animacao)", leaving?.leaving === true, JSON.stringify(leaving));
    h.check("contadores ja acompanharam", squash(m.segments[2]?.text) === "2Pausados", m.segments[2]?.text);
    await page.waitForTimeout(600);
    S.delay = 0;
    m = await readMenu(page);
    h.check("a linha saiu da lista", !m.rows.some((item) => item.id === "p-xsalada"));
    await page.locator(".ow-seg__btn", { hasText: "Todos" }).click();
    await page.waitForTimeout(300);
    await switchOf(page, "p-xsalada").click();
    await page.waitForTimeout(600);
  });

  /* ---------- folha do produto com foto e sabores ---------- */
  let s;
  await h.step("folha do produto com foto e 75 sabores", async () => {
    await openOf(page, "p-grande").click();
    await waitSheet(page);
    await page.waitForTimeout(600);
    s = await readSheet(page);
    h.check("rota ?produto=", s.url === "/dono?aba=cardapio&produto=p-grande", s.url);
    h.check("foto no topo com o fechar por cima", s.hero && s.heroClose && s.headClose === 0);
    h.check("nome inteiro e marca · categoria", s.title === "Pizza Tradicional Grande (8 pedaços) - 1 ou 2 sabores" && s.lead === "Caseritta Pizzaria · Pizzas Tradicionais", `${s.title} / ${s.lead}`);
    h.check("descricao real", (s.desc ?? "").startsWith("Massa de fermentação natural"), s.desc);
    h.check("a venda com a chave", s.sale === "À venda" && s.saleSwitch === "true");
    h.check("sem 'Mudar preco' no produto com sabores", !s.changePrice);
    h.check("fatos de venda", norm(s.facts.join("|")) === norm(`Vendidos hoje=23|Faturou hoje=${brl(160000)}|Nos últimos 7 dias=142 vendidos`), s.facts.join("|"));
    h.check("titulo dos sabores com contagem", s.flavorTitle === "Sabores tradicionais (grande) · 75 (2 pausados)", s.flavorTitle);
    h.check("busca de sabor (mais de 12)", s.flavorSearch);
    h.check("75 sabores, 2 pausados", s.flavors.length === 75 && s.flavors.filter((f) => f.off).length === 2, `${s.flavors.length}`);
    h.check("regra do mais caro", s.fine.some((line) => line.includes("Na pizza de dois sabores vale o mais caro.")), s.fine.join(" | "));
    h.check("complementos listados", s.extras.join("|") === "Borda recheada=2 opções", s.extras.join("|"));
  });
  await h.shot("7-produto");

  await h.step("foto rola para fora: barra fixa com o fechar", async () => {
    await page.evaluate(() => {
      document.querySelector(".ow-sheet").scrollTop = 420;
    });
    await page.waitForTimeout(400);
    s = await readSheet(page);
    h.check("barra fixa aparece", s.scrolled);
  });
  await h.shot("8-sabores");

  await h.step("sabores: busca e pausar sabor", async () => {
    const input = page.locator(".ow-psec .ow-search input");
    await input.fill("frango");
    await page.waitForTimeout(300);
    s = await readSheet(page);
    const frangos = FLAVORS.filter((flavor) => /frango/i.test(flavor.name)).length;
    h.check("busca de sabor", frangos > 3 && s.flavors.length === frangos && s.flavors.every((f) => /Frango/.test(f.name)), `${s.flavors.length}/${frangos}`);
    await input.fill("");
    await page.waitForTimeout(300);
    const before = S.writes.length;
    await flavorRow(page, "f-01").locator("[role=switch]").click();
    await page.waitForTimeout(600);
    const w = writesSince(before);
    h.check("PATCH do sabor so com isActive", w.length === 1 && w[0].path === "/api/modifier-groups/g-halves/modifiers/f-01" && JSON.stringify(w[0].body) === '{"isActive":false}' && Boolean(w[0].key), JSON.stringify(w));
    s = await readSheet(page);
    h.check("contagem de pausados acompanha", s.flavorTitle === "Sabores tradicionais (grande) · 75 (3 pausados)", s.flavorTitle);
  });

  await h.step("rolagem dos sabores volta ao lugar (seta, Esc e voltar do celular)", async () => {
    const target = flavorRow(page, "f-41");
    await target.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    const before = await page.evaluate(() => Math.round(document.querySelector(".ow-sheet").scrollTop));
    await target.locator(".ow-flavor__open").click();
    await waitPrice(page);
    await page.waitForTimeout(500);
    s = await readSheet(page);
    h.check("folha filha de preco do sabor", s.title === "Novo preço" && s.lead === "Calabresa Especial · Pizza Tradicional Grande (8 pedaços) - 1 ou 2 sabores" && s.back, `${s.title} / ${s.lead}`);
    h.check("pilha no historico (mesmo endereco)", (await page.evaluate(() => window.history.state?.owPrice ?? null)) !== null);
    await page.locator(".ow-sheet__head--back > .ow-round").first().click();
    await waitProductPage(page);
    await page.waitForTimeout(600);
    let after = await page.evaluate(() => Math.round(document.querySelector(".ow-sheet").scrollTop));
    h.check("seta: a rolagem voltou", before > 1000 && Math.abs(after - before) <= 4, `${before} -> ${after}`);
    await target.locator(".ow-flavor__open").click();
    await waitPrice(page);
    await page.waitForTimeout(400);
    await page.keyboard.press("Escape");
    await waitProductPage(page);
    await page.waitForTimeout(600);
    after = await page.evaluate(() => Math.round(document.querySelector(".ow-sheet").scrollTop));
    h.check("Esc: volta ao produto e a rolagem voltou", Math.abs(after - before) <= 4, `${before} -> ${after}`);
    await target.locator(".ow-flavor__open").click();
    await waitPrice(page);
    await page.waitForTimeout(400);
    await page.goBack();
    await waitProductPage(page);
    await page.waitForTimeout(600);
    after = await page.evaluate(() => Math.round(document.querySelector(".ow-sheet").scrollTop));
    s = await readSheet(page);
    h.check("voltar do celular: volta ao produto (nao fecha) e a rolagem voltou", s.open && s.url.includes("produto=p-grande") && Math.abs(after - before) <= 4, `${before} -> ${after} ${s.url}`);
  });

  await h.step("mudar preco de um sabor", async () => {
    await flavorRow(page, "f-41").locator(".ow-flavor__open").click();
    await waitPrice(page);
    await page.waitForTimeout(500);
    s = await readSheet(page);
    const was = FLAVORS[40].priceCents;
    h.check("hoje custa", norm(s.old) === norm(`Hoje custa ${brl(was)}`), s.old);
    await pressKeys(page, ["5", "2", "9", "0"]);
    await page.waitForTimeout(300);
    s = await readSheet(page);
    const pct = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 1 }).format((was - 5290) / was);
    h.check("valor digitado em centavos", norm(s.big) === norm(brl(5290)), s.big);
    h.check("pilula a menos com %", norm(s.delta) === norm(`${brl(was - 5290)} a menos (${pct})`) && s.deltaTone === "down", `${s.delta} ${s.deltaTone}`);
    h.check("botao diz o valor", norm(s.save) === norm(`Salvar ${brl(5290)}`) && s.saveDisabled === false, s.save);
    const before = S.writes.length;
    await page.locator(".ow-psave").click();
    await page.waitForTimeout(250);
    s = await readSheet(page);
    h.check("Salvo no proprio botao (com a resposta)", s.saveSaved && s.save === "Salvo", s.save);
    await waitProductPage(page);
    await page.waitForTimeout(700);
    const w = writesSince(before);
    h.check("PATCH do sabor so com priceCents", w.length === 1 && w[0].path === "/api/modifier-groups/g-halves/modifiers/f-41" && JSON.stringify(w[0].body) === '{"priceCents":5290}', JSON.stringify(w));
    s = await readSheet(page);
    h.check("faixa Preco salvo com Desfazer", norm(s.saved) === norm(`Preço salvo. Antes era ${brl(was)}.`) && s.savedUndo, s.saved);
    h.check("o sabor mostra o preco do servidor", norm(s.flavors.find((f) => f.id === "f-41")?.price) === norm(brl(5290)));
  });
  await h.shot("9-sabor-salvo");

  await h.step("fechar pelo X volta a lista com o A partir de do servidor", async () => {
    await page.locator(".ow-sheet__onimg").click();
    await waitClosed(page);
    await page.waitForTimeout(400);
    m = await readMenu(page);
    // Calabresa (47,90) pausada: o menor a venda agora e Portuguesa/Frango... (48,90).
    h.check("rota limpa", m.url === "/dono?aba=cardapio", m.url);
    h.check("A partir de reflete o sabor pausado", norm(m.rows.find((row) => row.id === "p-grande")?.sub) === norm(`A partir de ${brl(4890)}`), m.rows.find((r) => r.id === "p-grande")?.sub);
  });

  /* ---------- produto simples, sem foto ---------- */
  await h.step("folha do produto sem foto", async () => {
    await openOf(page, "p-xbacon").click();
    await waitSheet(page);
    await page.waitForTimeout(500);
    s = await readSheet(page);
    h.check("sem foto: titulo com o fechar normal", !s.hero && s.headClose === 1 && s.title === "X-Bacon Duplo com Cheddar", JSON.stringify([s.hero, s.headClose]));
    h.check("preco com Mudar preco", norm(s.price) === norm(brl(3200)) && s.changePrice, s.price);
    h.check("fatos de venda com singular", s.facts[2] === "Nos últimos 7 dias=1 vendido", s.facts.join("|"));
  });
  await h.shot("10-produto-sem-foto");

  await h.step("novo preco normal", async () => {
    await page.locator(".ow-pcard .ow-btn-soft").click();
    await waitPrice(page);
    await page.waitForTimeout(500);
    s = await readSheet(page);
    h.check("sem mudanca: salvar bloqueado", s.saveDisabled === true && s.save === "Salvar" && s.delta === "Sem mudança" && s.deltaTone === "same", `${s.save} ${s.delta}`);
    h.check("12 teclas e 4 atalhos", s.keys === 12 && s.steps.map(norm).join("|") === "− R$ 1|+ R$ 1|+ 5%|+ 10%", s.steps.join("|"));
    h.check("linha de regra", s.noteTone === "rule" && s.note === "Vale na hora na loja online e no balcão. No iFood, se o item foi publicado pelo MaWall.", s.note);
    await pressKeys(page, ["3", "4", "9", "0"]);
    await page.waitForTimeout(300);
    s = await readSheet(page);
    h.check("pilula a mais", norm(s.delta) === norm(`${brl(290)} a mais (9,1%)`), s.delta);
  });
  await h.shot("11-preco");

  await h.step("salvar com 409, 403, 400 e rede: mesma chave, valor fica", async () => {
    const before = S.writes.length;
    for (const [status, message] of [
      [409, "O item mudou no sistema agora. Confira e salve de novo."],
      [403, "Sem permissão para mudar preço."],
      [400, "O sistema recusou este valor. Confira e tente de novo."],
      [0, "Sem conexão: o preço não foi salvo. Tente de novo."],
    ]) {
      failNext((method, path) => path === "/api/products/p-xbacon" && method === "PATCH", status);
      await page.locator(".ow-psave").click();
      await page.waitForTimeout(700);
      s = await readSheet(page);
      h.check(`falha ${status || "rede"}: frase no lugar e valor na tela`, s.note === message && s.noteTone === "fail" && norm(s.big) === norm(brl(3490)) && norm(s.save) === norm(`Salvar ${brl(3490)}`) && !s.saveSaved, `${s.note} / ${s.save}`);
    }
    S.delay = 900;
    await page.locator(".ow-psave").click();
    await page.waitForTimeout(300);
    s = await readSheet(page);
    h.check("em voo: Salvando, nunca Salvo antes da resposta", s.save === "Salvando" && !s.saveSaved, s.save);
    await waitProductPage(page);
    S.delay = 0;
    await page.waitForTimeout(700);
    const w = writesSince(before);
    h.check("todas as tentativas com a MESMA chave", w.length === 5 && new Set(w.map((x) => x.key)).size === 1 && w.every((x) => JSON.stringify(x.body) === '{"priceCents":3490}'), JSON.stringify(w.map((x) => [x.status, x.key?.slice(0, 8)])));
    s = await readSheet(page);
    h.check("faixa e preco novo", norm(s.saved) === norm(`Preço salvo. Antes era ${brl(3200)}.`) && norm(s.price) === norm(brl(3490)), `${s.saved} ${s.price}`);
  });
  await h.shot("12-preco-salvo");

  await h.step("Desfazer seguro: grava o antigo com chave nova e o preco esperado", async () => {
    const saveKey = lastWrite()?.key;
    const before = S.writes.length;
    const readsBefore = S.reads.length;
    await page.locator(".ow-saved__undo").click();
    await page.waitForTimeout(800);
    const w = writesSince(before);
    h.check("desfazer e um PATCH do preco antigo com chave nova e o preco que ESTA tela gravou", w.length === 1 && JSON.stringify(w[0].body) === '{"priceCents":3200,"expectedPriceCents":3490}' && w[0].key && w[0].key !== saveKey, JSON.stringify(w));
    h.check("o Desfazer seguro nao rele antes (o servidor confere)", !S.reads.slice(readsBefore).includes("one:p-xbacon"), S.reads.slice(readsBefore).join(","));
    s = await readSheet(page);
    h.check("faixa diz que voltou", norm(s.saved) === norm(`Pronto: voltou para ${brl(3200)}.`) && !s.savedUndo, s.saved);
    h.check("preco voltou", norm(s.price) === norm(brl(3200)), s.price);
  });

  await h.step("Desfazer com o preco mudado no servidor: 409 e nada gravado", async () => {
    await page.locator(".ow-pcard .ow-btn-soft").click();
    await waitPrice(page);
    await pressKeys(page, ["3", "5", "0", "0"]);
    await page.locator(".ow-psave").click();
    await waitProductPage(page);
    await page.waitForTimeout(700);
    S.products.find((item) => item.id === "p-xbacon").priceCents = 3790; // outro aparelho
    const before = S.writes.length;
    await page.locator(".ow-saved__undo").click();
    await page.waitForTimeout(800);
    s = await readSheet(page);
    const w = writesSince(before);
    h.check("uma escrita, com o preco esperado, recusada com 409", w.length === 1 && w[0].status === 409 && JSON.stringify(w[0].body) === '{"priceCents":3200,"expectedPriceCents":3500}', JSON.stringify(w));
    h.check("o servidor continua com o preco da outra pessoa", S.products.find((item) => item.id === "p-xbacon").priceCents === 3790);
    h.check("diz que outra pessoa mudou e mostra o atual", norm(s.saved) === norm(`Outra pessoa já mudou o preço. Agora é ${brl(3790)}.`) && !s.savedUndo, s.saved);
    h.check("o preco da folha e o do servidor", norm(s.price) === norm(brl(3790)), s.price);
  });
  await h.shot("13-desfazer-mudou");

  await h.step("Desfazer: um 400 qualquer mostra falha e o seguinte ainda manda expectedPriceCents", async () => {
    await page.locator(".ow-pcard .ow-btn-soft").click();
    await waitPrice(page);
    await page.waitForTimeout(400);
    await pressKeys(page, ["3", "6", "0", "0"]);
    await page.locator(".ow-psave").click();
    await waitProductPage(page);
    await page.waitForTimeout(800);
    const before = S.writes.length;
    failNext((method, path, body) => method === "PATCH" && path === "/api/products/p-xbacon" && body.expectedPriceCents !== undefined, 400);
    await page.locator(".ow-saved__undo").click();
    await page.waitForTimeout(800);
    s = await readSheet(page);
    let w = writesSince(before);
    h.check("o 400 veio no Desfazer seguro", w.length === 1 && w[0].status === 400 && JSON.stringify(w[0].body) === '{"priceCents":3790,"expectedPriceCents":3600}', JSON.stringify(w.map((x) => [x.status, x.body])));
    h.check("a faixa mostra a falha e ainda oferece Desfazer", s.saved === "O sistema recusou este valor. Confira e tente de novo." && s.savedUndo, s.saved);
    await page.locator(".ow-saved__undo").click();
    await page.waitForTimeout(800);
    w = writesSince(before);
    h.check("a nova tentativa CONTINUA com expectedPriceCents (nao caiu no jeito antigo)", w.length === 2 && w[1].status === 200 && JSON.stringify(w[1].body) === '{"priceCents":3790,"expectedPriceCents":3600}' && w[1].key === w[0].key, JSON.stringify(w.map((x) => [x.status, x.body, x.key?.slice(0, 8)])));
    s = await readSheet(page);
    h.check("voltou", norm(s.saved) === norm(`Pronto: voltou para ${brl(3790)}.`), s.saved);
  });

  await h.step("fechar a folha durante o Salvo nao perde o Desfazer", async () => {
    await page.waitForTimeout(2000);
    await page.locator(".ow-pcard .ow-btn-soft").click();
    await waitPrice(page);
    await page.waitForTimeout(400);
    await pressKeys(page, ["3", "6", "5", "0"]);
    const before = S.writes.length;
    await page.locator(".ow-psave").click();
    await page.waitForSelector(".ow-psave--saved", { timeout: 4000 });
    await page.locator(".ow-sheet__head .ow-round[aria-label='Fechar']").click();
    await waitClosed(page);
    h.check("gravou uma vez", writesSince(before).length === 1 && writesSince(before)[0].status === 200, JSON.stringify(writesSince(before)));
    await page.waitForTimeout(400);
    await openOf(page, "p-xbacon").click();
    await waitSheet(page);
    await page.waitForTimeout(600);
    s = await readSheet(page);
    h.check("reabriu com a faixa Preco salvo e o Desfazer", norm(s.saved) === norm(`Preço salvo. Antes era ${brl(3790)}.`) && s.savedUndo, s.saved);
    await page.locator(".ow-saved__undo").click();
    await page.waitForTimeout(800);
    s = await readSheet(page);
    h.check("o Desfazer funciona", norm(s.price) === norm(brl(3790)), s.price);
  });

  await h.step("mudanca de 30% ou mais: dois toques, tecla desarma", async () => {
    await page.locator(".ow-pcard .ow-btn-soft").click();
    await waitPrice(page);
    await page.waitForTimeout(400);
    await pressKeys(page, ["5", "5"]);
    await page.waitForTimeout(300);
    s = await readSheet(page);
    h.check("pilula de alerta", s.deltaTone === "alarm" && norm(s.delta) === norm(`${brl(3735)} a menos (98,5%)`), `${s.delta} ${s.deltaTone}`);
    h.check("linha vira aviso", s.noteTone === "warn" && s.note === "Atenção: o preço cai 98,5%. Confira o valor antes de salvar.", s.note);
    const before = S.writes.length;
    await page.locator(".ow-psave").click();
    await page.waitForTimeout(300);
    s = await readSheet(page);
    h.check("primeiro toque arma, nao grava", s.saveArmed && norm(s.save) === norm(`Confirmar ${brl(55)}`) && writesSince(before).length === 0, s.save);
  });
  await h.shot("14-preco-alerta");
  await h.step("tecla desarma; segundo toque salva", async () => {
    const before = S.writes.length;
    await pressKeys(page, ["0"]);
    await page.waitForTimeout(250);
    s = await readSheet(page);
    h.check("tecla desarmou", !s.saveArmed && norm(s.save) === norm(`Salvar ${brl(550)}`), s.save);
    await page.locator(".ow-psave").click();
    await page.waitForTimeout(250);
    s = await readSheet(page);
    h.check("arma de novo para o valor novo", s.saveArmed && writesSince(before).length === 0);
    await page.waitForTimeout(800);
    await page.locator(".ow-psave").click();
    await waitProductPage(page);
    await page.waitForTimeout(700);
    const w = writesSince(before);
    h.check("segundo toque gravou", w.length === 1 && JSON.stringify(w[0].body) === '{"priceCents":550}', JSON.stringify(w));
    await page.locator(".ow-saved__undo").click();
    await page.waitForTimeout(800);
    s = await readSheet(page);
    h.check("desfez para o preco certo", norm(s.price) === norm(brl(3790)), s.price);
  });

  await h.step("toque DUPLO na mudanca grande nao grava; depois do tempo, grava", async () => {
    await page.locator(".ow-pcard .ow-btn-soft").click();
    await waitPrice(page);
    await page.waitForTimeout(400);
    await pressKeys(page, ["3", "7", "9"]); // R$ 37,90 -> R$ 3,79
    const before = S.writes.length;
    await page.locator(".ow-psave").dblclick();
    await page.waitForTimeout(120);
    s = await readSheet(page);
    h.check("nenhuma escrita saiu", writesSince(before).length === 0, JSON.stringify(writesSince(before)));
    h.check("armado e ainda esperando (visivel)", s.saveArmed && s.saveHolding && s.saveAriaDisabled === "true", JSON.stringify([s.saveArmed, s.saveHolding, s.saveAriaDisabled]));
    await h.shot("14b-armado-esperando");
    await page.waitForTimeout(900);
    s = await readSheet(page);
    h.check("passado o tempo, aceita", s.saveArmed && !s.saveHolding && writesSince(before).length === 0);
    await page.locator(".ow-psave").click();
    await waitProductPage(page);
    await page.waitForTimeout(700);
    const w = writesSince(before);
    h.check("o toque depois do tempo grava", w.length === 1 && JSON.stringify(w[0].body) === '{"priceCents":379}', JSON.stringify(w));
    await page.locator(".ow-saved__undo").click();
    await page.waitForTimeout(800);
    s = await readSheet(page);
    h.check("desfez", norm(s.price) === norm(brl(3790)), s.price);
  });

  await h.step("Enter segurado nao grava (no botao e fora dele)", async () => {
    await page.waitForTimeout(2000);
    await page.locator(".ow-pcard .ow-btn-soft").click();
    await waitPrice(page);
    await page.waitForTimeout(400);
    await pressKeys(page, ["3", "7", "9"]);
    const before = S.writes.length;
    // Fora do botao: o primeiro Enter arma; os repetidos (tecla segurada) nao contam.
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.down("Enter");
    for (let i = 0; i < 12; i += 1) {
      await page.waitForTimeout(100);
      await page.keyboard.down("Enter");
    }
    await page.keyboard.up("Enter");
    await page.waitForTimeout(300);
    s = await readSheet(page);
    h.check("fora do botao: armou e nao gravou", s.saveArmed && writesSince(before).length === 0, JSON.stringify([s.saveArmed, writesSince(before).length]));
    // No botao focado: o Enter repetido viraria clique.
    await pressKeys(page, ["del", "9"]);
    await page.locator(".ow-psave").focus();
    await page.keyboard.down("Enter");
    for (let i = 0; i < 12; i += 1) {
      await page.waitForTimeout(100);
      await page.keyboard.down("Enter");
    }
    await page.keyboard.up("Enter");
    await page.waitForTimeout(300);
    s = await readSheet(page);
    h.check("no botao: armou e nao gravou", s.saveArmed && writesSince(before).length === 0 && s.old !== null, JSON.stringify([s.saveArmed, writesSince(before).length]));
    await page.keyboard.press("Escape");
    await waitProductPage(page);
    await page.waitForTimeout(400);
  });

  await h.step("zero, teto e atalhos", async () => {
    await page.locator(".ow-pcard .ow-btn-soft").click();
    await waitPrice(page);
    await page.waitForTimeout(400);
    await pressKeys(page, ["del", "del", "del", "del"]);
    s = await readSheet(page);
    h.check("zero bloqueado", norm(s.big) === norm(brl(0)) && s.saveDisabled === true && s.save === "Salvar", `${s.big} ${s.save}`);
    await pressKeys(page, ["9", "9", "9", "9", "9", "9", "9", "00"]);
    s = await readSheet(page);
    h.check("teto R$ 9.999,99", norm(s.big) === norm(brl(999999)), s.big);
    await page.locator(".ow-pstep", { hasText: "+ 10%" }).click();
    s = await readSheet(page);
    h.check("atalho nao passa do teto", norm(s.big) === norm(brl(999999)), s.big);
    await pressKeys(page, ["3", "7", "9", "0"]);
    await page.locator(".ow-pstep", { hasText: "+ 10%" }).click();
    s = await readSheet(page);
    h.check("+ 10% arredonda para R$ 0,10", norm(s.big) === norm(brl(4170)), s.big);
    await page.locator(".ow-pstep", { hasText: "+ 5%" }).click();
    s = await readSheet(page);
    h.check("+ 5% arredonda para R$ 0,10", norm(s.big) === norm(brl(4380)), s.big);
    await page.locator(".ow-pstep").first().click();
    s = await readSheet(page);
    h.check("- R$ 1", norm(s.big) === norm(brl(4280)), s.big);
    await pressKeys(page, ["1"]);
    s = await readSheet(page);
    h.check("depois de atalho, o digito recomeca", norm(s.big) === norm(brl(1)), s.big);
  });

  await h.step("Esc, seta, fundo e alca na pilha produto -> preco", async () => {
    await page.keyboard.press("Escape");
    await waitProductPage(page);
    await page.waitForTimeout(400);
    s = await readSheet(page);
    h.check("Esc na filha volta ao produto", s.open && !s.back && s.title === "X-Bacon Duplo com Cheddar");
    await page.keyboard.press("Escape");
    await waitClosed(page);
    s = await readSheet(page);
    h.check("Esc no produto fecha", !s.present && s.url === "/dono?aba=cardapio", s.url);
    await openOf(page, "p-xbacon").click();
    await waitSheet(page);
    await page.waitForTimeout(400);
    await page.locator(".ow-scrim").click({ position: { x: 20, y: 20 } });
    await waitClosed(page);
    h.check("fundo fecha", (await readSheet(page)).url === "/dono?aba=cardapio");
    await openOf(page, "p-xbacon").click();
    await waitSheet(page);
    await page.waitForTimeout(400);
    const grab = await page.locator(".ow-sheet__grab").boundingBox();
    await page.mouse.move(grab.x + grab.width / 2, grab.y + 8);
    await page.mouse.down();
    await page.mouse.move(grab.x + grab.width / 2, grab.y + 80, { steps: 4 });
    await page.mouse.move(grab.x + grab.width / 2, grab.y + 180, { steps: 4 });
    await page.mouse.up();
    await waitClosed(page);
    h.check("alca fecha", (await readSheet(page)).url === "/dono?aba=cardapio");
    await openOf(page, "p-xbacon").click();
    await waitSheet(page);
    await page.locator(".ow-pcard .ow-btn-soft").click();
    await waitPrice(page);
    await page.waitForTimeout(400);
    await page.locator(".ow-sheet__head .ow-round[aria-label='Fechar']").click();
    await waitClosed(page);
    await page.waitForTimeout(500);
    s = await readSheet(page);
    h.check("X na filha fecha tudo", !s.present && s.url === "/dono?aba=cardapio", s.url);
    h.check("historico limpo: nada de preco preso na entrada", (await page.evaluate(() => window.history.state?.owPrice ?? null)) === null);
  });

  await h.step("produto que nao existe mais", async () => {
    await page.goto(`${new URL(page.url()).origin}/dono?aba=cardapio&produto=p-sumiu`);
    await waitSheet(page);
    await page.waitForTimeout(900);
    s = await readSheet(page);
    h.check("diz que nao existe, sem tela vazia", s.title === "Item não encontrado" && s.empty === "Este item não existe mais no cardápio.", `${s.title} / ${s.empty}`);
  });
  await h.shot("15-sumiu");

  /* ================= uma marca na lente ================= */
  reset();
  await h.open({ name: "uma-marca", url: MENU, storage: { [LENS_KEY]: "b-sab" } });
  await h.step("so a marca da lente", async () => {
    m = await readMenu(page);
    h.check("uma faixa so", m.bands.length === 1 && m.bands[0].name === "Sabor que Vicia", m.bands.map((b) => b.name).join("|"));
    h.check("so os itens dela", m.rows.map((row) => row.id).join("|") === "p-xsalada|p-xbacon|p-coca-sab", m.rows.map((r) => r.id).join("|"));
    h.check("contadores da marca", squash(m.segments.map((x) => x.text).join("|")) === squash("3 Todos|3 À venda|0 Pausados"), m.segments.map((x) => x.text).join("|"));
  });
  await h.shot("16-uma-marca");

  /* ================= sem product.manage ================= */
  reset();
  await h.open({ name: "sem-manage", url: MENU, permissions: NO_MANAGE });
  await h.step("tudo leitura", async () => {
    m = await readMenu(page);
    h.check("nenhuma chave na lista", m.rows.every((row) => row.switch === null), "");
    h.check("estado em palavras", m.rows.find((row) => row.id === "p-coca-cas")?.state === "Pausado" && m.rows.find((row) => row.id === "p-xsalada")?.state === "À venda");
    h.check("o preco segue na linha do pausado", norm(m.rows.find((row) => row.id === "p-coca-cas")?.sub) === norm(brl(1400)));
    h.check("aviso de so leitura", m.note === "Só para ver: mudar o cardápio pede a permissão de gerir produtos.", m.note);
  });
  await h.shot("17-sem-manage");
  await h.step("folha so leitura", async () => {
    await openOf(page, "p-grande").click();
    await waitSheet(page);
    await page.waitForTimeout(600);
    s = await readSheet(page);
    h.check("sem chave e sem tocar no preco", s.saleSwitch === null && s.flavors.every((f) => f.switch === null && !f.button), JSON.stringify(s.flavors.slice(0, 2)));
    await page.locator(".ow-sheet__onimg").click();
    await waitClosed(page);
    await openOf(page, "p-xbacon").click();
    await waitSheet(page);
    await page.waitForTimeout(500);
    s = await readSheet(page);
    h.check("sem Mudar preco", !s.changePrice && norm(s.price) === norm(brl(3200)));
  });
  await h.shot("18-sem-manage-folha");

  /* ================= sem report.view ================= */
  reset();
  await h.open({ name: "sem-report", url: `${MENU}&produto=p-xbacon`, permissions: NO_REPORT });
  await h.step("sem os fatos de venda", async () => {
    await waitSheet(page);
    s = await readSheet(page);
    h.check("folha abre sem fatos de venda", s.title === "X-Bacon Duplo com Cheddar" && s.facts.length === 0 && s.changePrice, s.facts.join("|"));
  });

  /* ================= Mais pedidos hoje, sem abrir o Cardapio ================= */
  reset();
  await h.open({ name: "mais-pedidos", url: "/dono" });
  await h.step("folha a partir do Mais pedidos hoje", async () => {
    h.check("o Cardapio nunca abriu", !(await page.locator(".ow-menu-tab").count()));
    await page.locator("button.ow-hot-row", { hasText: "Pizza Tradicional Grande" }).click();
    await waitSheet(page);
    await page.waitForTimeout(800);
    s = await readSheet(page);
    h.check("rota do produto na aba Hoje", s.url === "/dono?produto=p-grande", s.url);
    h.check("carregou sozinha o produto e os sabores", s.title === "Pizza Tradicional Grande (8 pedaços) - 1 ou 2 sabores" && s.flavors.length === 75);
    h.check("a lista leve da aba Hoje foi SEM o withPriceFrom", S.reads[0] === "plain", S.reads.join(","));
  });
  await h.shot("19-de-hoje");

  /* ================= carregando, sem pulo ================= */
  reset();
  S.productsDelay = 2500;
  await h.open({ name: "carregando", url: MENU, wait: false });
  let loadingBox;
  await page.waitForSelector(".ow-mrow--loading", { timeout: 5000 });
  await h.step("carregando com altura fixa", async () => {
    m = await readMenu(page);
    loadingBox = await page.evaluate(() => ({
      seg: Math.round(document.querySelector(".ow-menu-tab .ow-seg").getBoundingClientRect().top),
      band: Math.round(document.querySelector(".ow-mband").getBoundingClientRect().top),
      bandH: Math.round(document.querySelector(".ow-mband").getBoundingClientRect().height),
      row: Math.round(document.querySelector(".ow-mrow").getBoundingClientRect().height),
    }));
    h.check("linhas de carregando com 112 px", m.loading === 4 && loadingBox.row === 112, JSON.stringify(loadingBox));
  });
  await h.shot("20-carregando");
  await page.waitForSelector(".ow-mrow:not(.ow-mrow--loading)", { timeout: 8000 });
  await page.waitForTimeout(1300);
  await h.step("chegou sem pulo", async () => {
    const after = await page.evaluate(() => ({
      seg: Math.round(document.querySelector(".ow-menu-tab .ow-seg").getBoundingClientRect().top),
      band: Math.round(document.querySelector(".ow-mband").getBoundingClientRect().top),
      bandH: Math.round(document.querySelector(".ow-mband").getBoundingClientRect().height),
    }));
    h.check("seletor, faixa e altura da faixa nao pularam", after.seg === loadingBox.seg && after.band === loadingBox.band && after.bandH === loadingBox.bandH, `${JSON.stringify(loadingBox)} -> ${JSON.stringify(after)}`);
  });

  /* ================= erro ao carregar ================= */
  reset();
  S.productsFail = 9;
  await h.open({ name: "erro", url: MENU, wait: false });
  await page.waitForSelector(".ow-menu-tab .ow-error", { timeout: 15_000 }).catch(() => undefined);
  await h.step("erro com Tentar de novo", async () => {
    m = await readMenu(page);
    h.check("erro no lugar da lista", m.error && (await page.locator(".ow-menu-tab .ow-btn-soft", { hasText: "Tentar de novo" }).count()) === 1);
  });
  await h.shot("21-erro");
  await h.step("tentou de novo", async () => {
    S.productsFail = 0;
    await page.locator(".ow-menu-tab .ow-btn-soft", { hasText: "Tentar de novo" }).click();
    await page.waitForTimeout(1200);
    m = await readMenu(page);
    h.check("a lista chegou", m.rows.length === 9 && !m.error, String(m.rows.length));
  });

  await canais(page, h);
  await servidorAntigo(page, h);
}

/* ================= onda F6: servidor NOVO (canais e "a partir de" oficial) ================= */

const CH = {
  cas: (decision, change = "AVAILABILITY") => ({ provider: "ifood", displayName: "iFood Caseritta", brandId: "b-cas", change, decision }),
  sab: (decision, change = "AVAILABILITY") => ({ provider: "ifood", displayName: "iFood Sabor que Vicia", brandId: "b-sab", change, decision }),
  dom: (decision, change = "AVAILABILITY") => ({ provider: "ifood", displayName: "iFood Dom Vitório", brandId: "b-dom", change, decision }),
  n99: (decision, change = "AVAILABILITY") => ({ provider: "ninetynine-food", displayName: "99Food Caseritta", brandId: "b-cas", change, decision }),
};

async function canais(page, h) {
  let m;
  let s;
  reset();
  S.priceFrom = "server";
  await h.open({ name: "canais", url: MENU });
  await h.step("a partir de OFICIAL do servidor (diferente da reserva)", async () => {
    m = await readMenu(page);
    h.check("a lista do cardapio pediu withPriceFrom", S.reads.includes("withPriceFrom") && !S.reads.includes("plain"), S.reads.join(","));
    // Reserva daria 47,90 e 29,90; o servidor diz 52,70 e 31,90.
    h.check("pizza grande mostra o do servidor", norm(m.rows.find((row) => row.id === "p-grande")?.sub) === norm(`A partir de ${brl(5270)}`), m.rows.find((r) => r.id === "p-grande")?.sub);
    h.check("pizza pequena mostra o do servidor", norm(m.rows.find((row) => row.id === "p-pequena")?.sub) === norm(`A partir de ${brl(3190)}`), m.rows.find((r) => r.id === "p-pequena")?.sub);
    h.check("preco simples nao muda", norm(m.rows.find((row) => row.id === "p-xsalada")?.sub) === norm(brl(2400)));
  });
  await h.shot("22-a-partir-oficial");

  // Uma decisao por vez, pela linha da lista (frase curta), e a volta com lista vazia.
  const toggleRow = async (id, channels) => {
    S.channels = channels;
    await switchOf(page, id).click();
    await page.waitForTimeout(650);
    return (await readMenu(page)).rows.find((row) => row.id === id);
  };
  const cases = [
    ["SENT de 3 marcas numa frase so", [CH.cas("SENT"), CH.sab("SENT"), CH.dom("SENT")], "Enviado ao iFood de 3 lojas", "ok"],
    ["SENT de uma loja", [CH.sab("SENT")], "Enviado ao iFood", "ok"],
    ["NOT_PUBLISHED_BY_US", [CH.sab("NOT_PUBLISHED_BY_US")], "No iFood, mude pelo app", "warn"],
    ["NOT_SUPPORTED (99Food)", [CH.n99("NOT_SUPPORTED")], "Na 99Food, mude pelo app", "warn"],
    ["PRODUCTION_GRANT_REQUIRED", [CH.sab("PRODUCTION_GRANT_REQUIRED")], "No iFood, mude pelo app", "warn"],
    ["OSCILLATION_GUARD", [CH.sab("OSCILLATION_GUARD")], "No iFood, mude pelo app", "warn"],
    ["mistura: o que pede acao primeiro", [CH.cas("SENT"), CH.sab("NOT_PUBLISHED_BY_US")], "No iFood de 1 loja, mude pelo app", "warn"],
  ];
  for (const [name, channels, expected, tone] of cases) {
    await h.step(`linha: ${name}`, async () => {
      const row = await toggleRow("p-xsalada", channels);
      h.check(`${name}: a linha diz o canal`, norm(row?.sub) === expected && row?.switch === "false", JSON.stringify(row));
      h.check(`${name}: no tom certo`, (await page.locator(`[data-ow-product="p-xsalada"] .ow-mrow__sub.ow-note--${tone}`).count()) === 1);
      const back = await toggleRow("p-xsalada", []);
      h.check(`${name}: volta com lista vazia nao diz nada (mostra o preco)`, norm(back?.sub) === norm(brl(2400)) && back?.switch === "true", JSON.stringify(back));
    });
    if (name.startsWith("SENT de 3") || name.startsWith("mistura")) {
      await toggleRow("p-xsalada", channels);
      await h.shot(`23-linha-${name.startsWith("mistura") ? "mistura" : "enviado"}`);
      await toggleRow("p-xsalada", []);
    }
  }
  await h.step("linha: ALREADY_IN_STATE nao diz nada; a frase some sozinha", async () => {
    let row = await toggleRow("p-xsalada", [CH.sab("ALREADY_IN_STATE")]);
    h.check("ja estava assim: mostra Pausado, sem canal", row?.sub === "Pausado", JSON.stringify(row));
    row = await toggleRow("p-xsalada", [CH.sab("SENT")]);
    h.check("enviado aparece", norm(row?.sub) === "Enviado ao iFood", JSON.stringify(row));
    await page.waitForTimeout(6300);
    row = (await readMenu(page)).rows.find((item) => item.id === "p-xsalada");
    h.check("depois de uns segundos volta o preco", norm(row?.sub) === norm(brl(2400)), JSON.stringify(row));
  });
  await h.step("linha: campo ausente (servidor antigo) nao diz nada", async () => {
    const row = await toggleRow("p-xsalada", null);
    h.check("so Pausado", row?.sub === "Pausado", JSON.stringify(row));
    await toggleRow("p-xsalada", null);
  });

  /* ---- folha: a chave de venda com mistura, frases longas ---- */
  await h.step("folha: mistura de marcas e canais na chave de venda", async () => {
    await openOf(page, "p-xbacon").click();
    await waitSheet(page);
    await page.waitForTimeout(500);
    S.channels = [CH.cas("SENT"), CH.sab("SENT"), CH.dom("NOT_PUBLISHED_BY_US"), CH.n99("NOT_SUPPORTED")];
    await page.locator(".ow-pcard [role=switch]").click();
    await page.waitForTimeout(700);
    s = await readSheet(page);
    h.check(
      "tres frases, na ordem: acao, 99Food, enviado",
      s.saleNotes.join(" | ") === "No iFood de 1 loja, o item não veio do MaWall: mude pelo app do iFood. | A 99Food não recebe esta troca: mude pelo app da 99Food. | Enviado ao iFood de 2 lojas.",
      s.saleNotes.join(" | "),
    );
    h.check("a chave ficou desligada", s.saleSwitch === "false" && s.sale === "Fora de venda");
  });
  await h.shot("24-folha-mistura");
  await page.locator(".ow-pcard [role=switch]").click();
  await page.waitForTimeout(700);

  /* ---- preco salvo e desfeito com canais ---- */
  await h.step("folha: preco salvo diz para onde foi (enviado e preco proprio)", async () => {
    S.channels = [CH.cas("SENT", "PRICE"), CH.sab("CHANNEL_PRICE_OVERRIDES", "PRICE"), CH.cas("SENT", "AVAILABILITY")];
    await page.locator(".ow-pcard .ow-btn-soft").click();
    await waitPrice(page);
    await page.waitForTimeout(400);
    await pressKeys(page, ["3", "4", "9", "0"]);
    await page.locator(".ow-psave").click();
    await waitProductPage(page);
    await page.waitForTimeout(800);
    s = await readSheet(page);
    h.check("faixa de sempre", norm(s.saved) === norm(`Preço salvo. Antes era ${brl(3200)}.`) && s.savedUndo, s.saved);
    h.check(
      "e o que foi para cada canal (so o PRECO)",
      s.savedChannels.join(" | ") === "Enviado ao iFood de 1 loja. | No iFood de 1 loja o preço é outro e continua o mesmo.",
      s.savedChannels.join(" | "),
    );
  });
  await h.shot("25-preco-canais");
  await h.step("folha: desfazer diz para onde foi", async () => {
    S.channels = [CH.cas("SENT", "PRICE")];
    await page.locator(".ow-saved__undo").click();
    await page.waitForTimeout(800);
    s = await readSheet(page);
    h.check("voltou e enviou", norm(s.saved) === norm(`Pronto: voltou para ${brl(3200)}.`) && s.savedChannels.join("|") === "Enviado ao iFood.", `${s.saved} / ${s.savedChannels.join("|")}`);
    h.check("o servidor tem o preco antigo", S.products.find((item) => item.id === "p-xbacon").priceCents === 3200);
  });
  await page.locator(".ow-sheet__head .ow-round[aria-label='Fechar']").click();
  await waitClosed(page);

  /* ---- sabor: chave com canal e Desfazer com 409 ---- */
  await h.step("sabor: a chave diz para onde foi", async () => {
    await openOf(page, "p-grande").click();
    await waitSheet(page);
    await page.waitForTimeout(600);
    S.channels = [CH.cas("SENT")];
    await flavorRow(page, "f-04").locator("[role=switch]").click();
    await page.waitForTimeout(700);
    s = await readSheet(page);
    h.check("sabor: Enviado ao iFood embaixo do nome", s.flavorSubs["f-04"] === "Enviado ao iFood", JSON.stringify(s.flavorSubs["f-04"]));
  });
  await flavorRow(page, "f-04").scrollIntoViewIfNeeded();
  await h.shot("26-sabor-canal");
  await h.step("sabor: Desfazer com 409 mostra o preco atual e nao grava", async () => {
    S.channels = [];
    await flavorRow(page, "f-05").locator(".ow-flavor__open").click();
    await waitPrice(page);
    await page.waitForTimeout(400);
    await pressKeys(page, ["5", "5", "9", "0"]);
    await page.locator(".ow-psave").click();
    await waitProductPage(page);
    await page.waitForTimeout(800);
    s = await readSheet(page);
    h.check("lista vazia: a faixa nao fala de canal", s.savedChannels.length === 0 && norm(s.saved).startsWith("Preço salvo."), `${s.saved} ${s.savedChannels.join("|")}`);
    S.groups.find((item) => item.id === "g-halves").modifiers.find((item) => item.id === "f-05").priceCents = 6190; // outro aparelho
    const before = S.writes.length;
    await page.locator(".ow-saved__undo").click();
    await page.waitForTimeout(900);
    const w = writesSince(before);
    h.check("uma escrita com o preco esperado, 409", w.length === 1 && w[0].status === 409 && JSON.stringify(w[0].body) === '{"priceCents":5690,"expectedPriceCents":5590}', JSON.stringify(w));
    h.check("o servidor continua com o da outra pessoa", S.groups.find((item) => item.id === "g-halves").modifiers.find((item) => item.id === "f-05").priceCents === 6190);
    s = await readSheet(page);
    h.check("a faixa diz quem mudou e o preco atual", norm(s.saved) === norm(`Outra pessoa já mudou o preço. Agora é ${brl(6190)}.`) && !s.savedUndo, s.saved);
    h.check("o sabor mostra o preco atual", norm(s.flavors.find((f) => f.id === "f-05")?.price) === norm(brl(6190)), s.flavors.find((f) => f.id === "f-05")?.price);
  });
  await page.locator(".ow-saved").scrollIntoViewIfNeeded();
  await h.shot("27-sabor-409");
  await h.step("o a partir de acompanha o sabor (relido do servidor)", async () => {
    await page.locator(".ow-sheet__onimg").click();
    await waitClosed(page);
    await page.waitForTimeout(600);
    m = await readMenu(page);
    // f-01 Calabresa (47,90) segue o mais barato a venda: 47,90 + 4,80.
    h.check("pizza grande com o oficial", norm(m.rows.find((row) => row.id === "p-grande")?.sub) === norm(`A partir de ${brl(5270)}`), m.rows.find((r) => r.id === "p-grande")?.sub);
    h.check("a lista do cardapio foi relida com withPriceFrom", S.reads.filter((read) => read === "withPriceFrom").length >= 2 && !S.reads.includes("plain"), S.reads.join(","));
  });
}

/* ================= onda F6: servidor ANTIGO (400 ao que nao conhece) ================= */

async function servidorAntigo(page, h) {
  let m;
  let s;
  reset();
  S.priceFrom = "old";
  S.expected = "old";
  await h.open({ name: "servidor-antigo", url: MENU });
  await h.step("400 no withPriceFrom cai na reserva sem erro", async () => {
    m = await readMenu(page);
    // A primeira pintura pode disparar mais de uma leitura antes do primeiro 400
    // voltar (cada uma repete sem o parametro); depois do 400, nunca mais.
    const firstPlain = S.reads.indexOf("plain");
    h.check("pediu com o parametro, levou 400 e repetiu sem", firstPlain > 0 && S.reads.slice(0, firstPlain).every((read) => read === "withPriceFrom") && !S.reads.slice(firstPlain).includes("withPriceFrom"), S.reads.join(","));
    h.check("lista sem erro", !m.error && m.rows.length === 9, String(m.rows.length));
    h.check("a partir de da reserva", norm(m.rows.find((row) => row.id === "p-grande")?.sub) === norm(`A partir de ${brl(4790)}`), m.rows.find((r) => r.id === "p-grande")?.sub);
  });
  await h.shot("28-antigo-lista");
  await h.step("lembra ate recarregar: a releitura vai sem o parametro", async () => {
    const mark = S.reads.length;
    await switchOf(page, "p-xsalada").click();
    await page.waitForTimeout(700);
    await switchOf(page, "p-xsalada").click();
    await page.waitForTimeout(700);
    const after = S.reads.slice(mark);
    h.check("releu", after.includes("plain"), after.join(","));
    h.check("nunca mais com withPriceFrom", !after.includes("withPriceFrom"), after.join(","));
  });
  await h.step("Desfazer: 400 no expectedPriceCents volta ao jeito antigo e grava", async () => {
    await openOf(page, "p-xbacon").click();
    await waitSheet(page);
    await page.locator(".ow-pcard .ow-btn-soft").click();
    await waitPrice(page);
    await page.waitForTimeout(400);
    await pressKeys(page, ["3", "4", "9", "0"]);
    await page.locator(".ow-psave").click();
    await waitProductPage(page);
    await page.waitForTimeout(800);
    const saveKey = lastWrite()?.key;
    const before = S.writes.length;
    const readsBefore = S.reads.length;
    await page.locator(".ow-saved__undo").click();
    await page.waitForTimeout(1000);
    const w = writesSince(before);
    h.check(
      "primeiro com expectedPriceCents (400), depois so o preco (200)",
      w.length === 2 && w[0].status === 400 && JSON.stringify(w[0].body) === '{"priceCents":3200,"expectedPriceCents":3490}' && w[1].status === 200 && JSON.stringify(w[1].body) === '{"priceCents":3200}',
      JSON.stringify(w.map((x) => [x.status, x.body])),
    );
    h.check("cada corpo com a sua chave, nenhuma igual a do salvar", new Set([saveKey, w[0]?.key, w[1]?.key]).size === 3, JSON.stringify([saveKey, w[0]?.key, w[1]?.key]));
    h.check("o jeito antigo releu antes de gravar", S.reads.slice(readsBefore).includes("one:p-xbacon"), S.reads.slice(readsBefore).join(","));
    s = await readSheet(page);
    h.check("voltou", norm(s.saved) === norm(`Pronto: voltou para ${brl(3200)}.`) && norm(s.price) === norm(brl(3200)), `${s.saved} ${s.price}`);
    h.check("sem canal (o servidor antigo nao manda)", s.savedChannels.length === 0);
  });
  await h.shot("29-antigo-desfazer");
  await h.step("jeito antigo: Desfazer gravou e a resposta se perdeu; tocar de novo diz que voltou", async () => {
    await page.waitForTimeout(2200);
    await page.locator(".ow-pcard .ow-btn-soft").click();
    await waitPrice(page);
    await page.waitForTimeout(400);
    await pressKeys(page, ["3", "4", "0", "0"]);
    await page.locator(".ow-psave").click();
    await waitProductPage(page);
    await page.waitForTimeout(800);
    S.dropAfterApply = (method, path, change) => path === "/api/products/p-xbacon" && change.priceCents === 3200;
    const before = S.writes.length;
    await page.locator(".ow-saved__undo").click();
    await page.waitForTimeout(1000);
    h.check("o servidor ja voltou para o antigo", S.products.find((item) => item.id === "p-xbacon").priceCents === 3200);
    s = await readSheet(page);
    h.check("a tela viu a rede cair", s.saved === "Sem conexão: o preço não foi salvo. Tente de novo." && s.savedUndo, s.saved);
    const mark = S.writes.length;
    await page.locator(".ow-saved__undo").click();
    await page.waitForTimeout(1000);
    s = await readSheet(page);
    h.check("tocar de novo: 'voltou', nunca 'outra pessoa mudou'", norm(s.saved) === norm(`Pronto: voltou para ${brl(3200)}.`), s.saved);
    h.check("e nao grava de novo", S.writes.length === mark, JSON.stringify(writesSince(before).map((x) => [x.status, x.body])));
  });

  await h.step("Desfazer de novo na mesma pagina: vai direto pelo jeito antigo", async () => {
    await page.waitForTimeout(2200);
    await page.locator(".ow-pcard .ow-btn-soft").click();
    await waitPrice(page);
    await page.waitForTimeout(400);
    await pressKeys(page, ["3", "3", "0", "0"]);
    await page.locator(".ow-psave").click();
    await waitProductPage(page);
    await page.waitForTimeout(800);
    const before = S.writes.length;
    await page.locator(".ow-saved__undo").click();
    await page.waitForTimeout(1000);
    const w = writesSince(before);
    h.check("uma escrita so, sem expectedPriceCents", w.length === 1 && w[0].status === 200 && JSON.stringify(w[0].body) === '{"priceCents":3200}', JSON.stringify(w.map((x) => [x.status, x.body])));
  });
}
