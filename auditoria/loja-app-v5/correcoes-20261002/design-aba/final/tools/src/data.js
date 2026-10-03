"use strict";
/* ═══════════════ DATA — pilot store "Fishop · Design", read from the public payload of 01/10 (analise-20261001/design-public.json) ═══════════════
   Every value the preview shows comes from that payload (name "Design", branchLabel "Fishop", tagline, FISHSHOP logo, salmon cover,
   3 gradient banners, 6 gradient stories, the opening hours exactly as published, BEMVINDO10, the Clube teaser colours).
   The admin-only values (coupon usage, funnel, tables, reviews list) are labelled samples — see SPEC.md §9 for the real source of each. */
const NOW0 = new Date(2026, 9, 2, 19, 42); // sexta-feira 02/10/2026 19:42 — fixed so captures are deterministic
const NOW_ISO = "2026-10-02T19:42";
const IMG = { cover: "img/cover.jpg", logo: "img/logo.jpg", club: "img/club-rewards-v1.webp" };
const PRODUCTS = [
  { id: "traira", name: "Traíra na brasa", price: 4200, img: "img/p-traira.jpg", cat: "pratos", eta: 25, top: true, desc: "Traíra inteira aberta na grelha, farofa de manteiga e vinagrete da casa." },
  { id: "cerveja", name: "Cerveja lata 350ml", price: 800, img: "img/p-cerveja.jpg", cat: "bebidas", eta: 2, top: true },
  { id: "salmao", name: "Salmão grelhado", price: 5600, img: "img/p-salmao.jpg", cat: "pratos", eta: 30, top: true },
  { id: "caldinho", name: "Caldinho de peixe", price: 1200, img: "img/p-caldinho.jpg", cat: "petiscos", eta: 10 },
  { id: "mandioca", name: "Porção de mandioca frita", price: 1800, img: "img/p-mandioca.jpg", cat: "petiscos", eta: 15 },
  { id: "pudim", name: "Pudim de leite", price: 1000, img: "img/p-pudim.jpg", cat: "doces", eta: 2 },
  { id: "tilapia", name: "Tilápia grelhada", price: 3800, img: "img/p-tilapia.jpg", cat: "pratos", eta: 25 },
  { id: "petiscos", name: "Dueto de petiscos", price: 3000, img: "img/p-petiscos.jpg", cat: "meio", eta: 20, isNew: true },
  { id: "camarao", name: "Peixe ao molho de camarão", price: 6400, img: "img/p-camarao.jpg", cat: "pratos", eta: 30 },
  { id: "empanada", name: "Tilápia empanada", price: 3600, img: "img/p-empanada.jpg", cat: "pratos", eta: 20 },
];
const P = Object.fromEntries(PRODUCTS.map((p) => [p.id, p]));
const CATEGORIES = [
  { id: "pratos", name: "Pratos da casa", img: "img/p-traira.jpg", n: 9 },
  { id: "meio", name: "Meio a Meio", img: "img/p-tilapia.jpg", n: 8 },
  { id: "petiscos", name: "Petiscos", img: "img/p-mandioca.jpg", n: 7 },
  { id: "bebidas", name: "Bebidas", img: "img/p-cerveja.jpg", n: 6 },
  { id: "doces", name: "Doces", img: "img/p-pudim.jpg", n: 3 },
];
/* the 9 gradient arts the store ships (apps/menu storefront gradient presets) */
const ARTS = [
  ["fry", "Fritura dourada", "🍤"], ["ember", "Brasa", "🔥"], ["shrimp", "Camarão", "🦐"], ["beer", "Cerveja", "🍺"], ["soda", "Refrigerante", "🥤"],
  ["broth", "Caldo", "🥣"], ["flan", "Pudim", "🍮"], ["mand", "Mandioca", "🍟"], ["sea", "Mar", "🐟"],
];
const SETTINGS_SECTIONS = [
  ["Minha segurança", "shield"], ["Geral", "settings"], ["Financeiro", "banknote"], ["Caixa", "wallet"], ["Estoque", "package"], ["Pedidos", "receipt"],
  ["Produção", "chef"], ["Reservas", "calendar"], ["Mesas", "utensils"], ["Mapa do salão", "map"], ["Impressão", "printer"], ["Segurança e alertas", "siren"],
  ["Personalização", "palette"], ["Aviso de alerta", "bell"], ["Loja pública", "link"], ["Recebimento", "landmark"], ["Sinapse Chegada", "map"],
  ["Usuários e cargos", "users"], ["Plano e uso", "card"],
];

function baseConfig() {
  return {
    enabled: true, slug: "design", retiredSlugs: ["fishop-design"],
    logoUrl: IMG.logo, coverUrl: IMG.cover,
    branchName: "Design", networkName: "Fishop Peixaria", branchLabel: "Fishop", tagline: "O melhor peixe da cidade.",
    description: "Peixaria & petiscaria — brasa, mar e gelada no ponto.", contactPhone: "(15) 99124-1933", contactWhatsApp: true,
    address: "Rua Francisco Furlan 111, Sorocaba - São Paulo",
    theme: "light", accentColor: "#4f52b8", homeVariant: "CAPA", notice: "Retire na loja ou receba em casa.",
    featuredCategoryId: "pratos", upsellProductIds: ["caldinho", "mandioca", "pudim", "cerveja", "salmao", "petiscos"], newBadgeDays: 14,
    productVariant: "PAGE", checkoutVariant: "STEPS", showRating: true, ratingMinReviews: 5, showDistance: false, showBranchSwitcher: true,
    acceptsPickup: true, acceptsDelivery: true, acceptsTable: true, autoAccept: false,
    minOrderCents: 0, prepMinutesMin: 20, prepMinutesMax: 40, deliveryExtraMinutes: 15, freeDeliveryAboveCents: null,
    trackingShowsItems: true, trackingShowsCourier: true, trackingShowsMap: false, trackingMapMonthlyCap: 2000,
    onlinePixMode: "OFFERED", prepayAboveCents: 0, acceptsOnlineCard: true, cardMaxInstallments: 1, cardMinInstallmentCents: 500,
    acceptsCashOnDelivery: true, acceptsCardOnDelivery: false, acceptsDebitOnDelivery: true, acceptsPixOnDelivery: false, acceptsVoucher: true,
    reviewsEnabled: true, reviewWindowDays: 7,
    customerLoginEnabled: true, requireCustomerAccountBeforePayment: true, customerSavedCardsEnabled: true,
    scheduleEnabled: false, scheduleMinLeadMinutes: 30, scheduleMaxDays: 7, scheduleSlotMinutes: 30, scheduleSlotCapacity: 0,
    hourlyCap: 120, autoAcceptHourlyCap: 20, hourlyValueCapCents: 0, changeHourlyCapCents: 30000,
    maxOrderCents: 10000000, maxItems: 30, maxChangeCents: 10000, quoteHourlyCap: 240, otpHourlyCap: 30,
    loyaltyTeaser: { enabled: true, eyebrow: "CLUBE DA CASA", title: "Seu pedido vale recompensas", description: "Peça o que você gosta e troque seus pontos por recompensas.",
      imageUrl: null, backgroundFrom: "#173F36", backgroundTo: "#0C2B25", textColor: "#FFFFFF", accentColor: "#F8CD81", buttonLabel: "Conhecer o Clube", destination: "ACCOUNT", showPoints: true, showRate: true },
  };
}
const TEASER_DEFAULT = JSON.parse(JSON.stringify(baseConfig().loyaltyTeaser));

function baseWorld() {
  /* opening hours exactly as the public payload publishes them (weekday 0 = domingo) */
  const live = [["11:00", "23:00"], ["11:00", "23:00"], ["11:00", "23:00"], ["01:00", "23:58"], ["01:00", "23:00"], ["11:00", "23:00"], ["11:00", "23:00"]];
  return {
    hours: { timezone: "America/Sao_Paulo", windows: live.map((r, d) => ({ d, r: [r] })),
      exceptions: [{ date: "2026-10-12", closed: false, opens: "11:00", closes: "18:00", note: "Dia das Crianças" }, { date: "2026-11-02", closed: true, note: "Finados" }, { date: "2026-12-25", closed: true, note: "Natal" }],
      pause: null },
    banners: [
      { id: "b1", eyebrow: "CUPOM BEMVINDO10", title: "30% OFF no primeiro pedido", subtitle: "Use BEMVINDO10 em pedidos a partir de R$ 20", imageUrl: null, art: "sea", emoji: "🐟", target: "COUPON", ref: "BEMVINDO10", active: true, startsAt: "", endsAt: "2026-10-31T23:59" },
      { id: "b2", eyebrow: "SABOR DA CASA", title: "Traíra na brasa", subtitle: "Na grelha, com farofa de manteiga e vinagrete da casa", imageUrl: null, art: "ember", emoji: "🔥", target: "PRODUCT", ref: "traira", active: true, startsAt: "", endsAt: "" },
      { id: "b3", eyebrow: "PEÇA E APROVEITE", title: "Petiscos para compartilhar", subtitle: "Iscas, mandioca e caldinho para completar a mesa", imageUrl: null, art: "fry", emoji: "🍤", target: "CATEGORY", ref: "petiscos", active: true, startsAt: "", endsAt: "" },
      { id: "b4", eyebrow: "SÓ NO FERIADO", title: "Família na mesa: travessa meio a meio", subtitle: "Monte a sua com dois peixes", imageUrl: "img/p-traira.jpg", focalX: 0.5, focalY: 0.45, art: "sea", emoji: "🐟", target: "HALF", ref: null, active: true, startsAt: "2026-10-10T11:00", endsAt: "2026-10-12T23:00" },
    ],
    stories: [
      { id: "s1", label: "Na brasa", imageUrl: null, art: "ember", emoji: "🔥", target: "PRODUCT", ref: "traira", active: true, startsAt: "", endsAt: "" },
      { id: "s2", label: "Petiscos", imageUrl: null, art: "fry", emoji: "🍤", target: "PRODUCT", ref: "petiscos", active: true, startsAt: "", endsAt: "" },
      { id: "s3", label: "Caldinho", imageUrl: null, art: "broth", emoji: "🥣", target: "PRODUCT", ref: "caldinho", active: true, startsAt: "", endsAt: "" },
      { id: "s4", label: "Mandioca", imageUrl: null, art: "mand", emoji: "🍟", target: "PRODUCT", ref: "mandioca", active: true, startsAt: "", endsAt: "" },
      { id: "s5", label: "Doces", imageUrl: null, art: "flan", emoji: "🍮", target: "PRODUCT", ref: "pudim", active: true, startsAt: "", endsAt: "" },
      { id: "s6", label: "Bebidas", imageUrl: null, art: "soda", emoji: "🥤", target: "PRODUCT", ref: "cerveja", active: true, startsAt: "", endsAt: "" },
    ],
    coupons: [
      { id: "c1", code: "BEMVINDO10", type: "PERCENT", pct: 30, amt: null, min: 2000, max: 200, used: 37, perPhone: 1, pickup: true, delivery: true, isPublic: true, headline: "30% OFF no primeiro pedido", description: "Boas-vindas à casa: vale no seu primeiro pedido.", startsAt: "2026-09-25T00:00", endsAt: "2026-10-31T23:59", firstOrderOnly: true, isWelcome: true, active: true, lastUse: "hoje 18:57" },
      { id: "c2", code: "SEXTOU15", type: "AMOUNT", pct: null, amt: 1500, min: 8000, max: 100, used: 22, perPhone: 1, pickup: true, delivery: true, isPublic: true, headline: "R$ 15 off na sexta", description: "Pedidos a partir de R$ 80 às sextas.", startsAt: "", endsAt: "2026-12-31T23:59", firstOrderOnly: false, isWelcome: false, active: true, lastUse: "hoje 19:31" },
      { id: "c3", code: "ENTREGA0", type: "FREE", pct: null, amt: null, min: 6000, max: 0, used: 54, perPhone: 0, pickup: false, delivery: true, isPublic: false, headline: "", description: "", startsAt: "", endsAt: "", firstOrderOnly: false, isWelcome: false, active: true, lastUse: "ontem 21:10" },
      { id: "c4", code: "PEIXE10", type: "PERCENT", pct: 10, amt: null, min: 0, max: 50, used: 12, perPhone: 1, pickup: true, delivery: false, isPublic: false, headline: "", description: "", startsAt: "", endsAt: "", firstOrderOnly: false, isWelcome: false, active: false, lastUse: "12/09" },
      { id: "c5", code: "FERIADO20", type: "PERCENT", pct: 20, amt: null, min: 5000, max: 80, used: 0, perPhone: 1, pickup: true, delivery: true, isPublic: true, headline: "20% no feriado", description: "Só no dia 12.", startsAt: "2026-10-12T00:00", endsAt: "2026-10-12T23:59", firstOrderOnly: false, isWelcome: false, active: true, lastUse: "—" },
      { id: "c6", code: "CALDO5", type: "AMOUNT", pct: null, amt: 500, min: 3000, max: 30, used: 30, perPhone: 1, pickup: true, delivery: true, isPublic: false, headline: "", description: "", startsAt: "", endsAt: "2026-09-20T23:59", firstOrderOnly: false, isWelcome: false, active: true, lastUse: "20/09" },
    ],
    loyalty: { enabled: true, name: "Clube", pointsPerReal: 1, ratingBonusPoints: 20, maxPointsPerDay: 500, pointsExpireMonths: 12, levels: [{ name: "Maré", min: 0 }, { name: "Onda", min: 500 }] },
    rewards: [
      { id: "r1", name: "Caldinho de peixe", cost: 300, product: "caldinho", active: true, position: 0, emoji: "", imageUrl: null },
      { id: "r2", name: "Pudim de leite", cost: 250, product: "pudim", active: true, position: 1, emoji: "", imageUrl: null },
      { id: "r3", name: "Cerveja lata", cost: 150, product: "cerveja", active: true, position: 2, emoji: "", imageUrl: null },
    ],
    reviews: { avg: 4.6, count: 5, dist: [3, 2, 0, 0, 0], tags: [["Sabor", 4], ["Temperatura", 3], ["Embalagem", 2], ["Rapidez", 2], ["Demorou", 1, true]],
      list: [
        { code: "#3712", n: 5, tags: ["Sabor", "Temperatura"], text: "Traíra perfeita, chegou quentinha.", when: "hoje 13:20" },
        { code: "#3698", n: 5, tags: ["Sabor", "Embalagem"], text: "Caldinho muito bom!", when: "ontem 20:41" },
        { code: "#3690", n: 4, tags: ["Demorou"], text: "Gostoso, mas atrasou 15 min.", when: "29/09 21:02" },
        { code: "#3655", n: 5, tags: ["Rapidez", "Sabor"], text: "", when: "27/09 12:10" },
        { code: "#3641", n: 4, tags: ["Temperatura"], text: "Mandioca sequinha.", when: "26/09 19:55" },
      ] },
    tables: Array.from({ length: 10 }, (_, i) => ({ n: i + 1, qr: i < 8, since: i < 8 ? ["12/09", "12/09", "12/09", "12/09", "12/09", "14/09", "14/09", "30/09"][i] : null })),
    mp: { linked: true, cardReady: true, renewDays: 54, account: "Fishop Peixaria · conta 7712" },
    caps: { coupon: true, table: true, voucher: true, customerLogin: true, reviews: true, loyalty: true },
    published: "ok", // ok | fail — the anonymous read of /api/public/v1/s/:slug
    funnel: { hours: 24, visits: 182, orders: 23 },
    quote: { limit: 240, used: 38, resetMin: 22 },
    defense: { snapshot: null },
    productsActive: 32,
    deliveryZonesReady: true,
  };
}

/* "Dados longos" state: proves the 1280 stage with the worst real case — 6 banners, 8 stories, 23 coupons, 5 club levels, long names */
function makeLongWorld(w, c) {
  const longNames = ["Moqueca capixaba de badejo com pirão de peixe e arroz branco", "Porção grande de iscas de tilápia empanadas no fubá com molho tártaro"];
  w.banners = [
    ...w.banners,
    { id: "b5", eyebrow: "ALMOÇO EXECUTIVO DE SEGUNDA A SEXTA", title: "Peixe do dia com arroz, feijão e salada", subtitle: "De segunda a sexta, das 11h às 15h, enquanto durar a pescaria", imageUrl: null, art: "broth", emoji: "🥣", target: "CATEGORY", ref: "pratos", active: true, startsAt: "", endsAt: "" },
    { id: "b6", eyebrow: "CERVEJA GELADA", title: "Balde com 6 long necks", subtitle: "Só para retirada", imageUrl: null, art: "beer", emoji: "🍺", target: "PRODUCT", ref: "cerveja", active: false, startsAt: "", endsAt: "" },
  ];
  w.stories = [...w.stories, { id: "s7", label: "Camarão", imageUrl: "img/p-camarao.jpg", art: "shrimp", emoji: "🦐", target: "PRODUCT", ref: "camarao", active: true, startsAt: "", endsAt: "" },
    { id: "s8", label: "Empanados", imageUrl: "img/p-empanada.jpg", art: "fry", emoji: "🍤", target: "PRODUCT", ref: "empanada", active: true, startsAt: "", endsAt: "" }];
  const extra = ["QUARTAFRITA", "MOQUECA25", "PEIXEDODIA", "CERVEJAGELADA", "ANIVERSARIO", "VOLTEI15", "DOMINGOFAMILIA", "ALMOCO10", "SOBREMESA", "BAIRRO5", "FRETEZERO", "AMIGOS20", "CLIENTEVIP", "NATAL2026", "TILAPIA12", "CALDINHO2", "PRIMAVERA"];
  extra.forEach((code, i) => w.coupons.push({ id: "cx" + i, code, type: i % 3 === 0 ? "AMOUNT" : i % 3 === 1 ? "PERCENT" : "FREE", pct: i % 3 === 1 ? 5 + i : null, amt: i % 3 === 0 ? 500 + i * 100 : null, min: 2000 + i * 500, max: 50 + i * 10, used: i * 3, perPhone: 1, pickup: true, delivery: i % 4 !== 0, isPublic: i % 2 === 0, headline: i % 2 === 0 ? "Promoção " + code.toLowerCase() : "", description: "", startsAt: "", endsAt: i % 5 === 0 ? "2026-09-30T23:59" : "2026-12-31T23:59", firstOrderOnly: false, isWelcome: false, active: i % 6 !== 0, lastUse: "28/09" }));
  w.loyalty.levels = [{ name: "Maré", min: 0 }, { name: "Onda", min: 500 }, { name: "Correnteza", min: 1500 }, { name: "Mar aberto", min: 4000 }, { name: "Oceano", min: 9000 }];
  w.rewards.push({ id: "r4", name: longNames[0], cost: 2400, product: "camarao", active: true, position: 3, emoji: "", imageUrl: null }, { id: "r5", name: "Tilápia empanada", cost: 900, product: "empanada", active: true, position: 4, emoji: "", imageUrl: null }, { id: "r6", name: "Salmão grelhado", cost: 1600, product: "salmao", active: false, position: 5, emoji: "", imageUrl: null });
  P.camarao.name = longNames[0]; P.empanada.name = longNames[1];
  c.upsellProductIds = ["camarao", "empanada", "caldinho", "mandioca", "pudim", "cerveja"];
  c.notice = "Hoje tem música ao vivo a partir das 20h e a cozinha fecha às 23h. Pedidos de entrega podem atrasar uns minutos.";
  c.tagline = "Peixaria de família desde 1998 · Sorocaba";
}
