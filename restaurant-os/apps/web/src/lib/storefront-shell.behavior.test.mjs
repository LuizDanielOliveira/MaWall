import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { createRequire } from "node:module";
import { act, click, flush, input, loadComponent, mount, waitFor, React } from "./test-support/component-harness.mjs";

/*
 * A CASA NOVA DA ABA LOJA PUBLICA (R2, Onda 0) — o contrato da fundacao que
 * os Agentes B e C vao preencher.
 *
 * Tres coisas que, se quebrarem, quebram em silencio:
 *  1. o REGISTRO (`areas.ts`): todo painel tem area, componente, textos nos
 *     dois idiomas e abas que o indice consegue abrir — um painel fora dele
 *     nao tem casa, e uma aba fora dele nunca e alcancada;
 *  2. os SINAIS: a situacao que o trilho, o Inicio e os cabecalhos mostram
 *     sai de uma funcao pura, e a frase "no ar" nao pode mentir;
 *  3. o RASCUNHO COMPOSTO: fechar, trocar de painel ou de area com um objeto
 *     nao salvo PERGUNTA no rodape antes de descartar — nunca perde calado.
 */
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const t = (key) => key;
const translation = { __esModule: true, default: { t } };
const formatting = loadComponent("ui/formatters.ts", { "../i18n": translation });
formatting.configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });
const areas = loadComponent("components/settings/storefront/areas.ts");
const signals = loadComponent("components/settings/storefront/signals.ts");
const { settingsIndexEntries } = loadComponent("components/settings/storefront/index/settings-index.ts");
const pt = loadComponent("i18n/locales/parts/pt-BR.storefrontV5.ts").default.storefrontV5;
const en = loadComponent("i18n/locales/parts/en-US.storefrontV5.ts").default.storefrontV5;
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

const SCREENS = new Set(["home", "welcome", "info", "product", "cart", "checkout", "register", "payment", "sent", "coupons", "account", "track", "rate", "table", "notfound"]);
const ANCHORS = new Set(["notice", "banners", "stories", "upsell", "rail", "modes", "table", "pay", "club"]);

// Leituras de exemplo que os testes de sinais, indice, Inicio e celular dividem.
const config = (patch = {}) => ({ enabled: true, slug: "design", logoUrl: "https://x/logo.webp", coverUrl: "https://x/cover.webp", acceptsPickup: true, acceptsDelivery: true, acceptsTable: false,
  customerLoginEnabled: true, requireCustomerAccountBeforePayment: false, hourlyCap: 120, autoAccept: false, maxChangeCents: 10000, changeHourlyCapCents: 30000,
  rating: { average: null, count: 0 }, theme: "light", homeVariant: "CAPA", productVariant: "PAGE", checkoutVariant: "SINGLE", ...patch });
const published = (patch = {}) => ({ capabilities: { coupon: true, customerLogin: true }, fulfillment: { pickup: true, delivery: true, table: false }, welcomeCoupon: null, ...patch });
const hours = { timezone: "America/Sao_Paulo", windows: [1, 2, 3, 4, 5, 6, 0].map((weekday) => ({ weekday, opensAt: "11:00", closesAt: "23:00" })), exceptions: [], pause: null };
const active = { onlinePix: "active", onlineCard: "active", voucher: "off", cashOnDelivery: "active", cardOnDelivery: "off", pixOnDelivery: "off" };
const inputs = (patch = {}) => ({ data: config(), hours, published: published(), coupons: undefined, catalogCount: 12, paymentStates: active, now: new Date("2026-10-02T22:42:00.000Z"), ...patch });


test("every panel of the registry has an area, a component file and valid preview screens", () => {
  const registry = read("../components/settings/storefront/panels/registry.ts");
  // 32 no desenho; o de "Codigos por SMS" saiu com o SMS (decisao do dono de
  // 02/10/2026, D-R3-1).
  assert.equal(areas.STOREFRONT_PANEL_IDS.length, 32, "o desenho tem 32 paineis");
  for (const id of areas.STOREFRONT_PANEL_IDS) {
    const def = areas.STOREFRONT_PANELS[id];
    assert.equal(def.id, id);
    assert.ok(areas.STOREFRONT_AREA_IDS.includes(def.area), `${id} sem area`);
    assert.ok(["A", "B", "C"].includes(def.owner));
    // Cada painel e um chunk proprio: o registro carrega o arquivo do painel.
    const component = new RegExp(`^  ${id}: \\(\\) =>\\s*import\\("\\./([A-Za-z]+Panel)"\\)\\.then\\(pick\\("\\1"\\)\\),$`, "m").exec(registry);
    assert.ok(component, `${id} sem componente no registro de paineis`);
    assert.ok(existsSync(new URL(`../components/settings/storefront/panels/${component[1]}.tsx`, import.meta.url)), `${component[1]}.tsx nao existe`);
    for (const tab of [null, ...def.tabs]) {
      assert.ok(SCREENS.has(def.preview(tab)), `${id}:${tab} tela da previa invalida`);
      const anchor = def.anchor(tab);
      assert.ok(anchor === null || ANCHORS.has(anchor), `${id}:${tab} ancora invalida`);
    }
    assert.equal(areas.resolvePanelTab(id, "nao-existe"), def.tabs[0] ?? null);
    for (const tab of def.tabs) assert.ok(["simple", "draft", "list"].includes(areas.panelSaveModel(id, tab)));
  }
  // Nenhuma area passa de 6 cartoes (SPEC §12.3) e toda area tem painel.
  for (const area of areas.STOREFRONT_AREA_IDS) {
    const count = areas.panelsOfArea(area).length;
    assert.ok(count >= 2 && count <= 6, `${area} tem ${count} paineis`);
  }
});

test("every registry text exists in both catalogs: areas, panels, tabs and short tab labels", () => {
  for (const catalog of [pt, en]) {
    for (const area of areas.STOREFRONT_AREA_IDS) {
      assert.ok(catalog.areas[area]?.label, `areas.${area}.label`);
      assert.ok(catalog.areas[area]?.question, `areas.${area}.question`);
    }
    for (const id of areas.STOREFRONT_PANEL_IDS) {
      const panel = catalog.panels[id];
      for (const key of ["title", "question", "where"]) assert.ok(panel?.[key], `panels.${id}.${key}`);
      for (const tab of areas.STOREFRONT_PANELS[id].tabs) {
        assert.ok(panel.tabs?.[tab], `panels.${id}.tabs.${tab}`);
        assert.ok(panel.tabsShort?.[tab], `panels.${id}.tabsShort.${tab}`);
      }
    }
    for (const kind of ["noslug", "off", "accountDown", "live", "open", "openNow", "closed", "closedNoNext", "paused", "cashier"]) assert.ok(catalog.shell.status[kind], `shell.status.${kind}`);
    for (const kind of ["noslug", "off", "accountDown", "live", "open", "closed", "paused", "cashier"]) assert.ok(catalog.home.hero[kind], `home.hero.${kind}`);
    for (const id of ["endereco", "logo", "capa", "horarios", "recebe", "cardapio", "pagamento", "pagamentoLive", "noar"]) assert.ok(catalog.shell.essentials[id], `shell.essentials.${id}`);
    for (const state of ["session", "error", "saving", "draft", "saved", "savedAt"]) assert.ok(catalog.shell.save[state], `shell.save.${state}`);
  }
});

test("every index entry opens a panel and a tab that exist", () => {
  const entries = settingsIndexEntries();
  // Os 88 ajustes do desenho (SPEC §3): 6 no Inicio, 12 em Aparencia, 11 no
  // Cardapio, 16 em Pedidos, 11 em Pagamentos, 18 em Clientes, 14 em Avancado
  // — menos "Codigos por SMS", que saiu com o SMS (D-R3-1, 02/10/2026) e mais
  // "Marcas desta filial" em Aparencia: 88.
  assert.equal(entries.length, 88, `${entries.length} entradas`);
  const perArea = Object.fromEntries(areas.STOREFRONT_AREA_IDS.map((area) => [area, entries.filter((entry) => entry.area === area).length]));
  assert.deepEqual(perArea, { inicio: 6, aparencia: 13, vitrine: 11, pedidos: 16, pagamentos: 11, clientes: 18, avancado: 13 });
  const keys = new Set();
  for (const entry of entries) {
    assert.ok(!keys.has(entry.key), `entrada repetida ${entry.key}`); keys.add(entry.key);
    for (const catalog of [pt, en]) assert.ok(catalog.shell.index.items[entry.key], `rotulo ${entry.key}`);
    // So "Vendas do link" abre a area (o Inicio) em vez de um painel.
    if (entry.panel === null) { assert.equal(entry.area, "inicio", entry.key); continue; }
    const def = areas.STOREFRONT_PANELS[entry.panel];
    assert.ok(def, entry.key);
    // O Inicio do indice e o painel do dia: dois atalhos dele abrem paineis de
    // outra area (Pausar -> Horarios › Pausa; Aviso do dia -> Aparencia).
    if (entry.area === "inicio") assert.ok(["situacao", "pronta", "horarios", "aviso"].includes(entry.panel), entry.key);
    else assert.equal(entry.area, def.area, entry.key);
    if (entry.tab !== null) assert.ok(def.tabs.includes(entry.tab), entry.key);
  }
  for (const id of areas.STOREFRONT_PANEL_IDS) assert.ok(entries.some((entry) => entry.panel === id), `${id} fora do indice`);
});

const valueTools = { money: (cents) => `R$ ${(cents / 100).toFixed(2)}`, clock: (date) => date.toISOString().slice(11, 16) };
function valueKeys(value, catalog) {
  // Toda chave de valor existe nos dois catalogos (com ou sem plural).
  if (value === null || "text" in value) return;
  const path = value.key.split(".");
  let node = catalog.shell.values;
  for (const part of path.slice(0, -1)) node = node?.[part];
  const last = path.at(-1);
  assert.ok(node && (node[last] !== undefined || node[`${last}_one`] !== undefined), `values.${value.key}`);
}

test("every index entry shows the CURRENT value, never an invented one", () => {
  const entries = settingsIndexEntries();
  const context = (patch = {}) => ({ data: { ...config(), funnel: { windowHours: 24, visits: 10, orders: 2, conversionPercent: 20 }, retiredSlugs: [], upsellProductIds: [], newBadgeDays: 14, productVariant: "PAGE", checkoutVariant: "STEPS", homeVariant: "CAPA", theme: "light",
    deliveryExtraMinutes: 15, prepMinutesMin: 20, prepMinutesMax: 40, minOrderCents: 0, freeDeliveryAboveCents: null, activeTableQrCount: 3, trackingMapMonthlyCap: 2000, onlinePixMode: "REQUIRED", prepayAboveCents: 5000, cardMaxInstallments: 3, cardMinInstallmentCents: 500,
    reviewWindowDays: 7, ratingMinReviews: 5, rating: { average: 4.6, count: 5 }, otpHourlyCap: 30, quoteHourlyCap: 240, autoAcceptHourlyCap: 20, hourlyValueCapCents: 0, maxOrderCents: 100000, maxItems: 30, scheduleEnabled: false, clientIpTrusted: false, ...patch.data },
    hours, published: published({ banners: [{}, {}], stories: [{}] }), coupons: { data: [{ code: "BEMVINDO10", isWelcome: true, active: true, status: "ACTIVE" }], total: 1, capabilities: { coupon: true } },
    loyalty: { enabled: true, levels: [{}, {}], rewards: [] }, paymentStates: active, storeName: "Design", accentColor: null, essentialsDone: 8, now: new Date("2026-10-02T22:42:00.000Z"), ...patch.rest });
  const read = (key, patch) => entries.find((entry) => entry.key === key).value(context(patch), valueTools);
  for (const entry of entries) for (const catalog of [pt, en]) valueKeys(entry.value(context(), valueTools), catalog);
  assert.deepEqual(read("noar"), { key: "live" });
  assert.deepEqual(read("noar", { data: { slug: null } }), { key: "noAddress" });
  assert.deepEqual(read("link"), { key: "link", params: { slug: "design" } });
  assert.deepEqual(read("vendas"), { key: "ordersIn", params: { count: 2, hours: 24 } });
  assert.deepEqual(read("telefone"), null, "sem telefone: um traco, nunca um telefone inventado");
  assert.deepEqual(read("pixAcima"), { key: "above", params: { value: "R$ 50.00" } });
  assert.deepEqual(read("banners"), { key: "inStore", params: { count: 2 } });
  assert.deepEqual(read("banners", { rest: { published: undefined } }), null, "loja publicada nao lida: nao conferido");
  assert.deepEqual(read("presente"), { text: "BEMVINDO10" });
  // "Mesma internet" so aparece quando a API ve o IP real do cliente (c3).
  assert.deepEqual(read("quemGanha"), { key: "rulePhone" });
  assert.deepEqual(read("quemGanha", { data: { clientIpTrusted: true } }), { key: "rulePhoneNetwork" });
  assert.deepEqual(read("quemGanha", { data: { requireCustomerAccountBeforePayment: true } }), { key: "ruleAccount" });
  assert.deepEqual(read("exigirConta", { data: { requireCustomerAccountBeforePayment: true, requireAccountBlockedReason: "LOGIN_UNAVAILABLE" } }), { key: "requiredBlocked" });
  assert.deepEqual(read("pausar", { rest: { hours: { ...hours, pause: { until: "2026-10-02T23:30:00.000Z", reason: null } } } }), { key: "pausedUntil", params: { time: "23:30" } });
  assert.deepEqual(read("defesa"), { key: "normal" });
  assert.deepEqual(read("pix"), { key: "pay.active" });
});

test("the index search ignores accents and case, and marks the matched slice", () => {
  const { normalizeSearch, matchRange } = loadComponent("components/settings/storefront/index/settings-index.ts");
  assert.equal(normalizeSearch("  HORÁRIO "), "horario");
  assert.deepEqual(matchRange("Troco máximo", "troco"), [0, 5]);
  assert.deepEqual(matchRange("Horário da semana", "horario"), [0, 7]);
  assert.deepEqual(matchRange("Valor máximo de um pedido", "maximo"), [6, 12]);
  assert.equal(matchRange("Pix pelo site", "troco"), null);
});

/*
 * M5 (revisao de fidelidade da R1+R2): a busca falhava na palavra que o proprio
 * placeholder sugere ("cupom" nao achava Cupons nem o Presente) e devolvia zero
 * para as palavras que o dono usa. Cada termo abaixo precisa achar o item certo.
 */
test("the index search finds plurals, accents and the owner's own words", () => {
  const { matchesSearch, searchStem } = loadComponent("components/settings/storefront/index/settings-index.ts");
  assert.equal(searchStem("cupons"), "cupom");
  assert.equal(searchStem("avaliacoes"), "avaliacao");
  assert.equal(searchStem("imagens"), "imagem");
  assert.equal(searchStem("cartoes"), "cartao");
  const items = pt.shell.index.items;
  const keywords = pt.shell.index.keywords;
  const found = (term) =>
    settingsIndexEntries()
      .filter((entry) => matchesSearch([items[entry.key], keywords[entry.key] ?? ""], term))
      .map((entry) => entry.key);
  for (const [term, expected] of [
    ["cupom", ["cupons", "presente"]],
    ["sábado", ["semana"]],
    ["foto", ["logo", "capa"]],
    ["entrega grátis", ["frete"]],
    ["taxa", ["frete"]],
    ["primeiro pedido", ["presente", "quemGanha"]],
    ["senha", ["conta", "exigirConta"]],
    ["apagar", ["lgpd"]],
    ["fechar a loja", ["noar"]],
    ["tirar do ar", ["noar"]],
    ["tema escuro", ["tema"]],
    ["story", ["stories"]],
    ["agendar", ["agendados"]],
    ["avaliação", ["avaliar", "recebidas"]],
    ["pontos", ["clube", "recompensas"]],
    ["cartão salvo", ["cartoesSalvos"]],
    ["aceitar sozinho", ["aceite"]],
  ]) {
    const result = found(term);
    for (const key of expected)
      assert.ok(result.includes(key), `"${term}" precisa achar ${key} (achou: ${result.join(", ")})`);
  }
  // Toda entrada tem palavras-chave nos DOIS catalogos.
  for (const entry of settingsIndexEntries()) {
    assert.ok(keywords[entry.key], `pt-BR sem palavras-chave para ${entry.key}`);
    assert.ok(en.shell.index.keywords[entry.key], `en-US sem palavras-chave para ${entry.key}`);
  }
});

const home = loadComponent("components/settings/storefront/home/home-model.ts");
const mobileSummary = loadComponent("components/settings/storefront/mobile/panel-summary.ts", { "../status-text": loadComponent("components/settings/storefront/status-text.ts") });

test("loja ligada com toda a producao desligada: o aviso vem primeiro e leva a quem liga", () => {
  const product = (overrides) => ({
    id: "p",
    isActive: true,
    type: "SIMPLE",
    kitchenStationId: null,
    kitchenStation: null,
    fallbackStation: null,
    ...overrides,
  });
  const alertas = (products, data = config()) =>
    home.homeAlerts({ data, published: published(), coupons: undefined, publishedFailed: false, products });
  // Sem nenhuma praca ativa, e com a propria praca desligada.
  assert.deepEqual(
    alertas([
      product(),
      product({ kitchenStationId: "s", kitchenStation: { isActive: false } }),
    ]).map((alert) => [alert.id, alert.key, alert.tone, alert.action.kind, alert.action.key]),
    [["stationsOff", "stationsOff", "bad", "stations", "turnOnStation"]],
  );
  // Um prato ainda vende: a loja nao esta toda esgotada.
  assert.deepEqual(
    alertas([
      product(),
      product({ kitchenStationId: "s", kitchenStation: { isActive: true } }),
    ]),
    [],
  );
  assert.deepEqual(alertas([product({ fallbackStation: { id: "s", name: "Cozinha" } })]), []);
  // Servico nao passa pela cozinha, lista por carregar e loja desligada nao contam.
  assert.deepEqual(alertas([product({ type: "SERVICE" })]), []);
  assert.deepEqual(alertas(undefined), []);
  assert.deepEqual(alertas([product()], config({ enabled: false })), []);
});

test("the Home says what is wrong first, and every alert leads to the place that fixes it", () => {
  const coupons = (capability) => ({ data: [{ code: "BEMVINDO10", isWelcome: true, active: true }], total: 1, capabilities: { coupon: capability } });
  assert.deepEqual(home.homeAlerts({ data: config(), published: published(), coupons: coupons(true), publishedFailed: false }), []);
  const off = home.homeAlerts({ data: config(), published: published({ capabilities: { coupon: false, customerLogin: true } }), coupons: coupons(false), publishedFailed: false });
  assert.deepEqual(off.map((alert) => [alert.id, alert.key, alert.params?.code, alert.action.panel]), [["couponsOff", "couponsOffWelcome", "BEMVINDO10", "boasvindas"]]);
  // Contrato c6: exigir conta sem login nao zera a loja — o alerta diz o motivo (c3).
  const down = home.homeAlerts({ data: config({ requireCustomerAccountBeforePayment: true, requireAccountBlockedReason: "LOGIN_DISABLED" }), published: published(), coupons: undefined, publishedFailed: false });
  assert.deepEqual(down.map((alert) => [alert.key, alert.action.panel]), [["accountDownDisabled", "contacliente"]]);
  const platform = home.homeAlerts({ data: config({ requireCustomerAccountBeforePayment: true, requireAccountBlockedReason: "LOGIN_UNAVAILABLE" }), published: published(), coupons: undefined, publishedFailed: false });
  assert.equal(platform[0].key, "accountDownUnavailable");
  // Leitura publica que falhou: "nao conferido", com o gesto de conferir de novo.
  assert.deepEqual(home.homeAlerts({ data: config(), published: undefined, coupons: undefined, publishedFailed: true }).map((alert) => [alert.id, alert.action.kind]), [["unverified", "recheck"]]);
  assert.deepEqual(home.homeAlerts({ data: config({ imageStorageActive: false }), published: published(), coupons: undefined, publishedFailed: false }).map((alert) => alert.id), ["storage"]);
  for (const catalog of [pt, en]) for (const key of ["couponsOff", "couponsOffWelcome", "seeGift", "seeCoupons", "accountDownDisabled", "accountDownUnavailable", "resolve", "storage", "seePhotos", "unverified", "retry"]) assert.ok(catalog.home.alerts[key], `home.alerts.${key}`);
});

test("pausing counts the minutes left up, and the +15 respects the 480-minute ceiling", () => {
  const now = new Date("2026-10-02T22:00:00.000Z");
  const at = (until) => ({ ...hours, pause: until ? { until, reason: null } : null });
  assert.equal(home.pauseRemainingMinutes(at(null), now), null);
  assert.equal(home.pauseRemainingMinutes(at("2026-10-02T21:59:00.000Z"), now), null, "pausa vencida nao e pausa");
  assert.equal(home.pauseRemainingMinutes(at("2026-10-02T22:00:20.000Z"), now), 1, "20 s faltando e 1 min, nunca 0");
  assert.equal(home.pauseRemainingMinutes(at("2026-10-02T22:30:00.000Z"), now), 30);
  assert.equal(home.pauseExtendMinutes(30), 45);
  assert.equal(home.pauseExtendMinutes(470), null);
  assert.deepEqual([...home.PAUSE_PRESETS], [15, 30, 60, 120]);
  assert.equal(home.ringDash(0, 8).split(" ")[0], "0.00");
  assert.equal(home.ringDash(8, 8).split(" ")[0], home.ringDash(8, 8).split(" ")[1]);
});

test("each journey step says what the customer already sees, or what the step solves", () => {
  const list = signals.essentials(inputs({ data: config({ slug: null, enabled: false, logoUrl: null }), catalogCount: 32 }));
  const line = (id, patch = {}) => home.journeyStepLine(list.find((item) => item.id === id), { data: config({ slug: null, enabled: false, logoUrl: null }), hours, catalogCount: 32, paymentStates: active, ...patch });
  assert.deepEqual(line("endereco"), { key: "endereco.todo" });
  assert.deepEqual(line("logo"), { key: "logo.todo" });
  assert.deepEqual(line("horarios"), { key: "horarios.done", params: { count: 7 } });
  assert.deepEqual(line("horarios", { hours: undefined }), { key: "horarios.unknown" });
  assert.deepEqual(line("cardapio"), { key: "cardapio.done", params: { count: 32 } });
  assert.deepEqual(line("cardapio", { catalogCount: undefined }), { key: "cardapio.unknown" });
  assert.deepEqual(line("recebe"), { key: "recebe.done", params: { modes: "pickup,delivery" } });
  assert.deepEqual(line("noar"), { key: "noar.todo" });
  for (const catalog of [pt, en]) {
    for (const key of ["endereco.done", "endereco.todo", "logo.done", "logo.todo", "capa.done", "capa.todo", "horarios.done_one", "horarios.todo", "recebe.done", "cardapio.done_other", "pagamento.done", "pagamento.unknown", "noar.done", "noar.todo"]) {
      const [group, leaf] = key.split(".");
      assert.ok(catalog.journey.steps[group][leaf], `journey.steps.${key}`);
    }
  }
});

test("every phone card says the current value in one line, from the same readings as the index", () => {
  const t = (key, params) => (params ? `${key}|${JSON.stringify(params)}` : key);
  const context = { data: { ...config(), theme: "light", homeVariant: "CAPA", productVariant: "PAGE", rating: { average: 4.6, count: 5 }, prepMinutesMin: 20, prepMinutesMax: 40, deliveryExtraMinutes: 15, activeTableQrCount: 3, otpHourlyCap: 30, contactPhone: null },
    hours, published: published({ banners: [], stories: [] }), coupons: { data: [{ code: "BEMVINDO10", isWelcome: true, active: true, status: "ACTIVE", type: "PERCENT", percentOff: 30 }], total: 1, capabilities: { coupon: true } },
    loyalty: { enabled: true, levels: [], rewards: [] }, paymentStates: active, storeName: "Design", accentColor: null, essentialsDone: 8, now: new Date("2026-10-02T22:42:00.000Z") };
  const tools = { ...valueTools, t, locale: "pt-BR" };
  for (const id of areas.STOREFRONT_PANEL_IDS) {
    const text = mobileSummary.panelSummary(id, context, tools);
    assert.equal(typeof text, "string", id); assert.ok(text.length > 0, id);
  }
  assert.equal(mobileSummary.panelSummary("boasvindas", context, tools), "BEMVINDO10 · 30%");
  assert.equal(mobileSummary.panelSummary("sobre", context, tools), "storefrontV5.shell.mobile.sum.noPhone");
  assert.equal(mobileSummary.panelSummary("recebe", context, tools), "storefrontV5.home.modes.pickup · storefrontV5.home.modes.delivery");
  assert.equal(mobileSummary.panelSummary("horarios", context, tools).startsWith("storefrontV5.shell.status.open"), true);
  for (const catalog of [pt, en]) for (const key of ["photosDone", "photosMissing", "noPhone", "noNotice", "nothingOn", "times", "inReceiving", "couponsHidden", "noGift", "privacy", "chooseAddress", "defense", "diagnostics"]) assert.ok(catalog.shell.mobile.sum[key], `mobile.sum.${key}`);
});

test("the status line tells the truth in the order that matters to the owner", () => {
  assert.equal(signals.storeStatus(inputs({ data: config({ slug: null }) })).kind, "noslug");
  assert.equal(signals.storeStatus(inputs({ data: config({ enabled: false }) })).kind, "off");
  // Exigir conta com o login indisponivel na plataforma: vermelho, antes do horario.
  const down = signals.storeStatus(inputs({ data: config({ requireCustomerAccountBeforePayment: true }), published: published({ capabilities: { coupon: true, customerLogin: false } }) }));
  assert.deepEqual([down.kind, down.tone], ["accountDown", "bad"]);
  assert.equal(signals.storeStatus(inputs({ data: config({ requireCustomerAccountBeforePayment: true, requireAccountBlockedReason: "LOGIN_UNAVAILABLE" }) })).kind, "accountDown");
  const open = signals.storeStatus(inputs());
  assert.equal(open.kind, "open"); assert.equal(open.tone, "ok");
  assert.equal(signals.storeStatus(inputs({ now: new Date("2026-10-03T04:00:00.000Z") })).kind, "closed");
  assert.equal(signals.storeStatus(inputs({ hours: { ...hours, pause: { until: "2026-10-02T23:30:00.000Z", reason: null } } })).kind, "paused");
  assert.equal(signals.storeStatus(inputs({ hours: { ...hours, windows: [] } })).kind, "cashier");
  // Horario que nao chegou: "No ar", nunca "Fechada" inventado.
  assert.equal(signals.storeStatus(inputs({ hours: undefined })).kind, "live");
});

test("rail counters count only problems, never optional fractions", () => {
  assert.deepEqual(signals.areaIssues("aparencia", inputs()), { count: 0, tone: null });
  assert.deepEqual(signals.areaIssues("aparencia", inputs({ data: config({ logoUrl: null, coverUrl: null }) })), { count: 2, tone: "warn" });
  assert.deepEqual(signals.areaIssues("pedidos", inputs({ data: config({ acceptsPickup: false, acceptsDelivery: false }) })), { count: 1, tone: "bad" });
  assert.deepEqual(signals.areaIssues("pagamentos", inputs({ paymentStates: { ...active, onlinePix: "pending" } })), { count: 1, tone: "warn" });
  assert.deepEqual(signals.areaIssues("pagamentos", inputs({ paymentStates: { onlinePix: "pending", onlineCard: "off", voucher: "off", cashOnDelivery: "off", cardOnDelivery: "off", pixOnDelivery: "off" } })), { count: 2, tone: "bad" });
  const off = { data: [{ isWelcome: true, active: true }], total: 1, capabilities: { coupon: false } };
  assert.deepEqual(signals.areaIssues("clientes", inputs({ coupons: off })), { count: 1, tone: "bad" });
  assert.deepEqual(signals.couponSignal(published({ welcomeCoupon: null }), { data: [{ isWelcome: true, active: true }], total: 1, capabilities: { coupon: true } }), { platform: "on", welcome: "hidden" });
  assert.deepEqual(signals.areaIssues("avancado", inputs({ data: config({ slug: null }) })), { count: 1, tone: "warn" });
  assert.equal(signals.defenseOn(config({ hourlyCap: 10, autoAccept: false, maxChangeCents: 0, changeHourlyCapCents: 0 })), true);
  assert.equal(signals.defenseOn(config()), false);
  // Os 8 essenciais levam ao painel e a aba que resolvem cada item.
  const list = signals.essentials(inputs({ data: config({ logoUrl: null }) }));
  assert.deepEqual(list.find((item) => item.id === "logo"), { id: "logo", done: false, panel: "marca", tab: "fotos" });
  for (const item of list) assert.ok(areas.STOREFRONT_PANELS[item.panel], item.id);
});

// ── A guarda do rascunho composto, pelo caminho que B e C vao usar ──
const chrome = loadComponent("components/settings/storefront/panel-chrome.ts");
const discarded = [];
function DraftPanel() {
  const [value, setValue] = React.useState("");
  chrome.usePanelChrome({
    tabs: ["lista"],
    footer: { mode: "draft", label: "Salvar cupom", dirty: value !== "", onSave() {}, onDiscard() { discarded.push(value); setValue(""); } },
  });
  return React.createElement("input", { "aria-label": "codigo", value, onChange: (event) => setValue(event.target.value) });
}
const Empty = () => null;
const panelStubs = Object.fromEntries(areas.STOREFRONT_PANEL_IDS.map((id) => [id, id === "cupons" ? DraftPanel : Empty]));

test("closing, switching panel or area with a composite draft asks in the footer before discarding", async () => {
  const data = { ...config(), retiredSlugs: [], imageStorageActive: false, onlinePixMode: "DISABLED", acceptsOnlineCard: false, acceptsVoucher: false, acceptsCashOnDelivery: true, acceptsCardOnDelivery: true, acceptsPixOnDelivery: true, prepayAboveCents: 0, maxOrderCents: 100000 };
  const auth = { user: { id: "op", tenantId: "t", branchId: "b", roles: ["owner"], permissions: ["branch.manage"] }, sessionVersion: 1, authorizationIdentity: 1 };
  const api = { branchesCurrent: async () => ({ name: "Design" }), products: async () => [], storefront: { config: async () => data, openingHours: async () => hours, publishedState: async () => published(), update: async () => data, claimSlug: async () => data } };
  const origin = { STOREFRONT_ORIGIN: "https://store.example.com" };
  // Os quadros das areas (Agentes B e C) e o Inicio importam a API e o acesso
  // de um nivel mais fundo (storefront/cards, storefront/home): o MESMO duble.
  const adminApi = { storefrontAdminApi: { loyalty: async () => ({ enabled: false, rewards: [] }), coupons: async () => ({ data: [], total: 0, capabilities: { coupon: true } }), banners: async () => [], stories: async () => [], reviewSummary: async () => ({ average: null, count: 0, tags: {}, minReviews: 5, enabled: false, windowDays: 7 }), tableQr: async () => ({ activeCount: 0, tables: [] }) } };
  const { StorefrontPanel } = loadComponent("components/settings/StorefrontPanel.tsx", {
    "react-i18next": { useTranslation: () => ({ t, i18n: { language: "pt-BR" } }) }, "../../ui/formatters": formatting, "../../../ui/formatters": formatting, "../../../../ui/formatters": formatting,
    "../../lib/storefront-origin": origin, "../../../lib/storefront-origin": origin, "../../lib/api": { api }, "../../../../lib/api": { api }, "../../auth/use-auth": { useAuth: () => auth },
    "../../app/use-branch-settings-context": { useBranchSettingsContext: () => ({ settings: null }) },
    "../../lib/storefront-admin-api": adminApi, "../../../../lib/storefront-admin-api": adminApi, "../../../../auth/use-auth": { useAuth: () => auth },
    "../../../../lib/storefront-origin": origin, "../../../../../ui/formatters": formatting,
    "./panel-chrome": chrome, "../panel-chrome": chrome, "./panels/registry": { STOREFRONT_PANEL_COMPONENTS: panelStubs },
    "./preview/StorefrontPreview": { __esModule: true, default: Empty },
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const app = await mount(StorefrontPanel, { token: "cookie", canManage: true }, (child) => React.createElement(QueryClientProvider, { client }, child));
  const drawer = () => app.element.querySelector(".sfx-drawer");
  const foot = () => drawer().querySelector(".sfx-foot");
  const button = (text) => [...app.element.querySelectorAll("button")].find((node) => node.textContent === text);
  try {
    await waitFor(() => app.element.querySelector(".sfx-shell"));
    await click([...app.element.querySelectorAll(".sfx-navi")].find((node) => node.textContent.includes("storefrontV5.areas.clientes.label")));
    await click(app.element.querySelector('[data-card="cupons"] .sfx-card__open'));
    await waitFor(() => drawer().dataset.panel === "cupons");
    // O painel estreitou as abas: "Uso" ainda nao existe, entao nao ha aba.
    assert.equal(drawer().querySelectorAll('[role="tab"]').length, 0);
    // Sem rascunho: "Salvar cupom" apagado, "Nada mudou ainda".
    assert.equal(button("Salvar cupom").disabled, true);
    assert.ok(foot().textContent.includes("storefrontV5.shell.footer.draftIdle"));
    await input(drawer().querySelector('input[aria-label="codigo"]'), "BEMVINDO10");
    assert.equal(button("Salvar cupom").disabled, false);
    assert.ok(foot().textContent.includes("storefrontV5.shell.footer.dirty"));
    // O resumo do trilho tambem diz que ha alteracao nao salva.
    assert.ok(app.element.querySelector(".sfx-savesum").textContent.includes("storefrontV5.shell.save.draft"));
    // Fechar pergunta; "Continuar editando" mantem tudo.
    await click(drawer().querySelector(".sfx-drawer__close"));
    assert.equal(drawer().hidden, false);
    assert.ok(foot().textContent.includes("storefrontV5.shell.footer.discardAsk"));
    await waitFor(() => document.activeElement?.textContent === "storefrontV5.shell.footer.keepEditing");
    await click(button("storefrontV5.shell.footer.keepEditing"));
    assert.equal(drawer().querySelector('input[aria-label="codigo"]').value, "BEMVINDO10");
    // Trocar de area tambem pergunta, e "Descartar" descarta e segue.
    await click([...app.element.querySelectorAll(".sfx-navi")].find((node) => node.textContent.includes("storefrontV5.areas.pedidos.label")));
    assert.ok(foot().textContent.includes("storefrontV5.shell.footer.discardAsk"));
    await click(button("storefrontV5.shell.footer.discardConfirm"));
    await flush();
    assert.deepEqual(discarded, ["BEMVINDO10"]);
    assert.equal(drawer().hasAttribute("inert"), true);
    assert.equal(drawer().getAttribute("aria-hidden"), "true");
    await act(() => new Promise((resolve) => setTimeout(resolve, 175)));
    assert.equal(drawer().hidden, true);
    assert.ok(app.element.querySelector(".sfx-navi.is-on").textContent.includes("storefrontV5.areas.pedidos.label"));
    // Esc com rascunho: pergunta de novo (nunca fecha calado).
    await click([...app.element.querySelectorAll(".sfx-navi")].find((node) => node.textContent.includes("storefrontV5.areas.clientes.label")));
    await click(app.element.querySelector('[data-card="cupons"] .sfx-card__open'));
    await input(drawer().querySelector('input[aria-label="codigo"]'), "OUTRO");
    await act(async () => drawer().dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await flush();
    assert.ok(foot().textContent.includes("storefrontV5.shell.footer.discardAsk"));
    await act(async () => drawer().dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await flush();
    assert.equal(drawer().hidden, false, "o segundo Esc so desiste da pergunta");
    assert.equal(drawer().querySelector('input[aria-label="codigo"]').value, "OUTRO");
  } finally { await app.unmount(); client.clear(); }
});

/*
 * O botao flutuante da Sinapse saiu do painel (decisao do dono, 03/10/2026):
 * a aba nao cede nem guarda mais o canto de baixo, e o paginador da previa
 * ("‹ Inicio da loja ›") fica no eixo do celular. Ate entao a folha cheia do
 * celular cedia o canto (`sinapseLauncherYieldRef`) e o paginador, os rodapes
 * e a faixa do Inicio recuavam ~5,75rem a direita.
 */
test("the storefront tab neither yields nor reserves the Sinapse corner, and the preview pager shares the phone axis", () => {
  for (const path of [
    "../components/settings/SettingsCenter.tsx",
    "../components/settings/storefront/StorefrontShell.tsx",
    "../components/settings/storefront/StorefrontDrawer.tsx",
    "../components/settings/storefront/index/SettingsIndex.tsx",
  ])
    assert.doesNotMatch(read(path), /sinapseLauncherYieldRef|sinapse-launcher-yield/, `${path}: ainda cede o canto`);
  const panels = read("../components/settings/storefront/storefront-panels.css");
  const pager = panels.match(/\n\.sfx-pvnav \{([^}]*)\}/);
  assert.ok(pager, "a regra base do paginador existe");
  assert.doesNotMatch(pager[1], /padding-(?:right|inline-end)/, "o paginador nao recua para canto nenhum");
  assert.doesNotMatch(panels, /\.sfx-pvnav \{\s*padding-right/, "nem no celular nem no tablet");
  assert.doesNotMatch(panels, /\.sfx-foot \{\s*padding-right: 5rem;/, "o rodape do tablet nao guarda o canto");
  // As duas setas tem o mesmo tamanho e o rotulo cresce entre elas: o centro
  // do rotulo e o centro da coluna, que e onde o celular esta.
  const preview = read("../components/settings/storefront/preview/StorefrontPreview.tsx");
  const nav = preview.slice(preview.indexOf('<div className="sfx-pvnav">'), preview.indexOf("</div>", preview.indexOf('<div className="sfx-pvnav">')));
  assert.equal((nav.match(/className="sfx-btn sfx-btn--icon sfx-btn--ghost"/g) ?? []).length, 2);
  assert.match(panels, /\.sfx-pvnav__scr \{\s*flex: 1;/);
  const home = read("../components/settings/storefront/storefront-home.css");
  assert.doesNotMatch(home, /\.sfx-mfoot \{[^}]*padding-right/, "o rodape do Inicio no celular usa a largura inteira");
  assert.doesNotMatch(home, /\.sfx-strip \{\s*margin-right: 5\.5rem;/);
  assert.doesNotMatch(home, /\.sfx-journey \{\s*padding-bottom: 4\.5rem;/);
});

/*
 * M-A e m-A (revisao de pagamento da R1+R2). Loja que recusa todo pedido abre
 * a lista de alertas do Inicio, levando ao Pix (onde mora a saida); e, com o
 * cartao online ativo, a frase do Pix exigido nunca diz "so Pix".
 */
test("a store refusing every order leads the Home alerts to Pix, and the Pix copy never says Pix-only when the card is live", () => {
  const blocked = home.homeAlerts({
    data: config({ onlinePixMode: "REQUIRED" }),
    published: published({ onlinePayment: { pix: "required", unavailable: true } }),
    coupons: undefined,
    publishedFailed: false,
  });
  assert.deepEqual(blocked[0], { id: "paymentBlocked", tone: "bad", key: "paymentBlocked", action: { kind: "panel", panel: "pix", key: "seePix" } });
  assert.ok(pt.home.alerts.paymentBlocked && en.home.alerts.paymentBlocked && pt.home.alerts.accountDownCapped);
  // Teto de cadastro fechado (seguranca M1): o alerta diz o motivo certo.
  const capped = home.homeAlerts({
    data: config({ requireCustomerAccountBeforePayment: true, customerLoginEnabled: true, requireAccountBlockedReason: "REGISTRATION_CAPPED" }),
    published: published(),
    coupons: undefined,
    publishedFailed: false,
  });
  assert.equal(capped.find((alert) => alert.id === "accountDown")?.key, "accountDownCapped");
  for (const catalog of [pt, en]) {
    for (const key of ["aboveHintCard", "aboveExampleCard", "requiredHintCard"])
      assert.doesNotMatch(catalog.ops.pix[key], /só Pix|Pix only|only go through with Pix/i, key);
  }
  const panel = read("../components/settings/storefront/panels/PixPanel.tsx");
  assert.match(panel, /engine\.paymentStates\.onlineCard === "active"/);
  assert.match(panel, /"storefrontV5\.ops\.pix\.aboveHintCard"/);
  assert.match(panel, /"storefrontV5\.ops\.pix\.aboveExampleCard"/);
});
