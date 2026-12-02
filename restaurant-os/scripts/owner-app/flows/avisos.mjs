/**
 * Roteiro da area AVISOS (onda F2) para a sonda de celular
 * (`../check-owner-app-mobile.mjs`).
 *
 * Mundo simulado com estado (assumir muda a lista que a proxima leitura
 * devolve), titulos reais do servidor (67 e 20 letras), as tres marcas do
 * cliente e o "Avisar no celular" com `Notification`, `PushManager` e
 * `navigator.serviceWorker` FALSOS (script de inicio do Playwright, lido de
 * `localStorage["ow-sonda-push"]`), para provar cada estado da chave sem
 * depender do navegador da sonda.
 *
 * Cenarios: dono com tudo (lista, 3 filtros, cartoes iguais, detalhe, pilha da
 * folha: seta, Esc, fundo, alca; foco; assumir com sucesso; ligar e desligar o
 * push); assumir com 403; assumir sem rede e de novo (MESMA chave); sem
 * `alert.manage`; link direto para aviso aberto, resolvido e sumido; os tres
 * vazios; uma marca na lente; push sem suporte, negado, sem configuracao,
 * ligado e iPhone sem instalar.
 *
 * F6: "iFood da <marca> fechou" (fechada com motivo e logo, em pausa com e sem
 * hora, 99Food, metadata ausente, lente na marca, "Ver em Lojas" trocando de
 * aba e pondo a lente na marca, sem `settings.view` sem o botao) e o ajuste do
 * push da filial (`/settings/branch` com rota propria por metodo: ler, mudar a
 * gravidade com otimismo, ligar o silencio atravessando a meia-noite, trocar
 * as horas, inicio = fim recusado, 403 vira leitura, 400 do servidor antigo,
 * rede com volta e a MESMA chave, quem nao pode editar, servidor sem o campo).
 */

/* ---------------------------------------------------------------- dados */

const BRANDS = [
  { id: "b-cas", name: "Caseritta Pizzaria", slug: "caseritta", logoUrl: null, coverUrl: null, description: null, accentColor: null, isActive: true, categoryCount: 8, createdAt: "2026-01-01T00:00:00.000Z" },
  { id: "b-sab", name: "Sabor que Vicia", slug: "sabor", logoUrl: null, coverUrl: null, description: null, accentColor: null, isActive: true, categoryCount: 4, createdAt: "2026-01-01T00:00:00.000Z" },
  { id: "b-dom", name: "Dom Vitório", slug: "dom", logoUrl: null, coverUrl: null, description: null, accentColor: null, isActive: true, categoryCount: 3, createdAt: "2026-01-01T00:00:00.000Z" },
];

const TITLE_67 = "Pedido do iFood retido: “Pizza Gourmet Grande (8 pedaços) - Bovina”";
const TITLE_20 = "Pedido 1048 atrasado";
const VAPID = "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U";
const ENDPOINT = "https://fcm.googleapis.com/fcm/send/sonda-dono-0001";
const LENS_KEY = "ros.dono.marca.t1.b1.u1";
const PUSH_KEY = "ow-sonda-push";

const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const alert = (fields) => ({
  status: "OPEN", entity: null, entityId: null, metadata: null,
  target: { section: "alerts", entity: null, entityId: null, label: "" },
  acknowledgedAt: null, acknowledgedBy: null, resolvedAt: null, resolvedBy: null, assignedTo: null, assignedAt: null,
  snoozedUntil: null, snoozedBy: null, note: null, resolvedReason: null, autoResolved: false, ...fields,
});

function activeAlerts() {
  return [
    alert({ id: "al-late", severity: "WARNING", type: "KITCHEN_TICKET_LATE", module: "KITCHEN", title: TITLE_20, message: "O ticket do pedido 1048 está há 34 min na cozinha. O limite da casa é 25 min.", createdAt: ago(7) }),
    alert({ id: "al-held", severity: "CRITICAL", type: "CHANNEL_ORDER_HELD", module: "SYSTEM", title: TITLE_67, message: "Sabor que Vicia: “Pizza Gourmet Grande (8 pedaços) - Bovina” sem produto daqui. O pedido só entra na fila depois do vínculo, e o iFood cancela em 8 minutos. Vincule em Integrações › iFood › Preparar os pedidos reais.", createdAt: ago(3) }),
    alert({ id: "al-sab", severity: "WARNING", type: "CHANNEL_POLLING_SILENT", module: "SYSTEM", title: "Loja online da Sabor que Vicia sem pedido há 2 horas", message: "Nenhum pedido novo entrou pela loja online desde as 18:30. Confira se a loja está aberta.", createdAt: ago(45), metadata: { brandId: "b-sab" } }),
    alert({ id: "al-dom", severity: "CRITICAL", type: "PARTNER_STORE_CLOSED", module: "SYSTEM", title: "iFood da Dom Vitório fechou e não recebe pedido novo desde 20:08", message: "O iFood fechou a loja da Dom Vitório às 20:08. Reabra no app do iFood ou pela aba Lojas.", createdAt: ago(20), metadata: { brandId: "b-dom" } }),
    alert({ id: "al-ack", status: "ACKNOWLEDGED", severity: "WARNING", type: "INGREDIENT_OUT", module: "INVENTORY", title: "Ingrediente zerado: Mussarela ralada", message: "O saldo da mussarela ralada chegou a zero. Registre a entrada da compra.", createdAt: ago(50), acknowledgedBy: "u1", acknowledgedAt: ago(10) }),
    alert({ id: "al-bruna", status: "ACKNOWLEDGED", severity: "INFO", type: "TABLE_OCCUPIED_TOO_LONG", module: "TABLES", title: "Mesa 12 ocupada há muito tempo", message: "A mesa 12 está ocupada há 2 h 10 min.", createdAt: ago(130), acknowledgedBy: "u2", acknowledgedAt: ago(30) }),
  ];
}
const EXPECTED_ORDER = "al-held,al-dom,al-late,al-sab,al-ack,al-bruna";

function resolvedAlerts() {
  return [
    alert({ id: "al-old", status: "RESOLVED", severity: "WARNING", type: "CASH_REGISTER_DIFFERENCE", module: "CASH", title: "Caixa 1 fechado com diferença de R$ 12,50", message: "O caixa 1 fechou com R$ 12,50 a menos. Confira o fechamento.", createdAt: ago(90), resolvedAt: ago(2) }),
    alert({ id: "al-ontem", status: "RESOLVED", severity: "WARNING", type: "TABLE_DIRTY_TOO_LONG", module: "TABLES", title: "Mesa suja", message: "A mesa 3 ficou suja por 20 min.", createdAt: ago(60 * 30), resolvedAt: ago(60 * 26) }),
  ];
}

/** Um mundo novo por cenario: assumir muda o que a proxima leitura devolve. */
function makeWorld(h, { ack = "ok", active = activeAlerts(), resolved = resolvedAlerts(), push = {}, brands = BRANDS } = {}) {
  const devices = push.registered ? [{ endpoint: ENDPOINT, deviceLabel: "Android", lastSuccessAt: null, createdAt: ago(60) }] : [];
  const world = { active, resolved, devices, ack, acks: 0, devicesFail: Boolean(push.devicesFail), devicesReads: 0 };
  const contextOf = (item) => ({
    alert: item,
    conditionActive: item.status !== "RESOLVED",
    target: item.target,
    message:
      item.id === "al-late"
        ? "O ticket continua atrasado. Abra a fila destacada e avance o preparo até retirar a pendência."
        : "Abra o módulo indicado e conclua a ação operacional.",
    details:
      item.id === "al-late"
        ? { status: "IN_PREPARATION", station: "Cozinha", stationType: "KITCHEN", elapsedMinutes: 34, thresholdMinutes: 25 }
        : item.id === "al-ack"
          ? { ingredient: "Mussarela ralada", current: 0, minimum: 2.5, unit: "kg" }
          : {},
  });
  const fixtures = {
    "/api/operational-alerts": (url) => {
      const status = url.searchParams.get("status");
      if (status === "RESOLVED") return world.resolved;
      if (status) return world.active.filter((item) => item.status === status);
      return world.active;
    },
    "/api/operational-alerts/summary": () => ({ totalOpen: world.active.length, totalCritical: 0, totalWarning: 0, byModule: {}, bySeverity: {} }),
    "/api/operational-alerts/assignable-users": [{ id: "u1", name: "Luiz Daniel" }, { id: "u2", name: "Bruna Carvalho" }],
    "/api/alerts/push/public-key": push.unconfigured ? { configured: false, publicKey: null } : { configured: true, publicKey: VAPID },
    "/api/alerts/push/devices": () => {
      world.devicesReads += 1;
      return world.devicesFail ? h.reply({ status: 500, body: { message: "erro interno" } }) : { devices: world.devices };
    },
    "/api/alerts/push/subscribe": () => {
      world.devices = [{ endpoint: ENDPOINT, deviceLabel: "Android", lastSuccessAt: null, createdAt: new Date().toISOString() }];
      return { subscribed: true };
    },
    "/api/alerts/push/unsubscribe": () => {
      world.devices = [];
      return { unsubscribed: true };
    },
    "/api/v1/storefront/brands": brands,
    "/api/products": [],
  };
  for (const item of [...world.active, ...world.resolved]) {
    fixtures[`/api/operational-alerts/${item.id}/context`] = () => contextOf(item);
  }
  fixtures["/api/operational-alerts/al-late/acknowledge"] = () => {
    world.acks += 1;
    if (world.ack === "403") return h.reply({ status: 403, body: { message: "Sem permissão" } });
    const item = world.active.find((entry) => entry.id === "al-late");
    item.status = "ACKNOWLEDGED";
    item.acknowledgedBy = "u1";
    item.acknowledgedAt = new Date().toISOString();
    return item;
  };
  // A aba Hoje (F1) le os mesmos avisos; o resto dela nao importa aqui.
  fixtures["/api/reports/channels"] = { byBrand: [], withoutBrand: { orders: 0, totalCents: 0 }, period: { from: "", to: "" }, totals: { orders: 0, cancelledOrders: 0, revenueCents: 0 }, channels: [] };
  fixtures["/api/reports/products"] = { period: { from: "", to: "" }, products: [] };
  fixtures["/api/orders/summary"] = { asOf: new Date().toISOString(), total: 0, byStatus: {}, byOrigin: {}, activeByOrigin: {}, awaitingChannel: 0, lateCount: 0 };
  world.fixtures = fixtures;
  return world;
}

/* ------------------------------------------ F6: loja do parceiro fechada */

// Logo de verdade (imagem), sem rede: um SVG em data URI.
const DOM_LOGO =
  "data:image/svg+xml;charset=utf-8," +
  encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="#7a1f1f"/><text x="20" y="26" font-size="16" text-anchor="middle" fill="#ffffff">DV</text></svg>');
const BRANDS_WITH_LOGO = BRANDS.map((brand) => (brand.id === "b-dom" ? { ...brand, logoUrl: DOM_LOGO } : brand));

const REASON_CLOSED = "Loja fora da área de entrega cadastrada e sem cardápio publicado para o horário de agora no iFood";

function partnerAlerts() {
  const until = new Date(Date.now() + 95 * 60_000).toISOString();
  return [
    alert({ id: "ps-closed", severity: "CRITICAL", type: "PARTNER_STORE_CLOSED", module: "SYSTEM", entity: "IntegrationConnection", entityId: "c1", title: "iFood da Dom Vitório fechou", message: `O iFood fechou a loja no horário em que ela deveria estar vendendo. Motivo informado: ${REASON_CLOSED}. Pedidos novos não chegam por este canal.`, createdAt: ago(12), metadata: { module: "SYSTEM", brandId: "b-dom", provider: "ifood", publicId: "p-dom", state: "CLOSED", reason: REASON_CLOSED, pausedUntil: null } }),
    alert({ id: "ps-paused", severity: "CRITICAL", type: "PARTNER_STORE_CLOSED", module: "SYSTEM", entity: "IntegrationConnection", entityId: "c2", title: "iFood da Sabor que Vicia está em pausa", message: "A loja foi pausada fora do MaWall, no horário em que deveria estar vendendo. Pedidos novos não chegam por este canal.", createdAt: ago(8), metadata: { module: "SYSTEM", brandId: "b-sab", provider: "ifood", publicId: "p-sab", state: "PAUSED", reason: "Pausa feita no app do iFood", pausedUntil: until } }),
    alert({ id: "ps-99", severity: "CRITICAL", type: "PARTNER_STORE_CLOSED", module: "SYSTEM", entity: "IntegrationConnection", entityId: "c3", title: "99Food da Caseritta Pizzaria está em pausa", message: "A loja foi pausada fora do MaWall, no horário em que deveria estar vendendo. Pedidos novos não chegam por este canal.", createdAt: ago(30), metadata: { module: "SYSTEM", brandId: "b-cas", provider: "ninetynine-food", publicId: "p-cas", state: "PAUSED", reason: null, pausedUntil: null } }),
    alert({ id: "ps-bare", severity: "CRITICAL", type: "PARTNER_STORE_CLOSED", module: "SYSTEM", title: "iFood fechou", message: "O iFood fechou a loja no horário em que ela deveria estar vendendo.", createdAt: ago(40), metadata: null }),
    alert({ id: "al-late", severity: "WARNING", type: "KITCHEN_TICKET_LATE", module: "KITCHEN", title: TITLE_20, message: "O ticket do pedido 1048 está há 34 min na cozinha. O limite da casa é 25 min.", createdAt: ago(7) }),
  ];
}

/* --------------------------------------------- F6: ajuste do push da filial */

/**
 * `GET/PATCH /api/settings/branch` com estado: a sonda generica so ve o
 * caminho (nao o metodo), entao esta rota e propria, registrada depois da
 * dela (a ultima registrada vence) e com `fallback` para o resto.
 */
function makeBranch() {
  return {
    settings: { timezone: "America/Sao_Paulo", currency: "BRL", locale: "pt-BR", alertDeliveryMinSeverity: "CRITICAL", alertQuietHoursStart: null, alertQuietHoursEnd: null },
    mode: "ok",
    delayMs: 0,
    gets: 0,
    patches: [],
  };
}

async function installBranchRoute(page, state) {
  await page.route((target) => target.pathname === "/api/settings/branch", async (route) => {
    const request = route.request();
    const method = request.method();
    const headers = await request.allHeaders();
    const origin = headers.origin ?? "http://127.0.0.1:5199";
    const cors = {
      "access-control-allow-origin": origin,
      "access-control-allow-credentials": "true",
      "access-control-allow-headers": "content-type, x-csrf-token, idempotency-key, accept",
      "access-control-allow-methods": "GET, PATCH, OPTIONS",
    };
    const branch = state.current;
    if (method === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const send = (status, body) =>
      route.fulfill({ status, headers: { ...cors, "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => undefined);
    if (method === "GET") {
      branch.gets += 1;
      return send(200, branch.settings);
    }
    if (method !== "PATCH") return route.fallback();
    let body = null;
    try {
      body = JSON.parse(request.postData() ?? "null");
    } catch {
      body = null;
    }
    branch.patches.push({ body, key: headers["idempotency-key"] ?? null });
    if (branch.delayMs) await new Promise((resolve) => setTimeout(resolve, branch.delayMs));
    if (branch.mode === "network") return route.abort("internetdisconnected");
    if (branch.mode === "403") return send(403, { statusCode: 403, message: "Sem permissão" });
    if (branch.mode === "400") {
      const names = Object.keys(body ?? {});
      return send(400, { statusCode: 400, message: names.map((name) => `property ${name} should not exist`), error: "Bad Request" });
    }
    branch.settings = { ...branch.settings, ...body };
    return send(200, branch.settings);
  });
}

const readPolicy = (page) =>
  page.evaluate(() => {
    const text = (element) => (element ? element.textContent.replace(/\s+/g, " ").trim() : null);
    const root = document.querySelector(".ow-policy");
    const save = document.querySelector(".ow-policy__save");
    return {
      mode: root?.dataset.owPolicy ?? null,
      scope: text(document.querySelector(".ow-policy__scope")),
      options: [...document.querySelectorAll(".ow-policy__option")].map((button) => ({
        value: button.dataset.owSeverity,
        pressed: button.getAttribute("aria-pressed"),
        busy: button.getAttribute("aria-busy"),
        text: text(button),
      })),
      pressed: document.querySelector('.ow-policy__option[aria-pressed="true"]')?.dataset.owSeverity ?? null,
      severityMsg: text(document.querySelector('[data-ow-policy-msg="severity"]')),
      quietMsg: text(document.querySelector('[data-ow-policy-msg="quiet"]')),
      switch: document.querySelector(".ow-policy .ow-switch")?.getAttribute("aria-checked") ?? null,
      start: document.querySelector('[data-ow-quiet="start"]')?.value ?? null,
      end: document.querySelector('[data-ow-quiet="end"]')?.value ?? null,
      inputHeights: [...document.querySelectorAll(".ow-policy__time input")].map((input) => Math.round(input.getBoundingClientRect().height)),
      range: text(document.querySelector("[data-ow-policy-range]")),
      nothing: Boolean(document.querySelector("[data-ow-policy-nothing]")),
      save: text(save),
      saveDisabled: save ? save.getAttribute("aria-disabled") === "true" : null,
      facts: [...document.querySelectorAll(".ow-policy .ow-facts__row")].map((row) => `${text(row.querySelector("dt"))}=${text(row.querySelector("dd"))}`),
      note: text(document.querySelector(".ow-policy > .ow-policy__note")),
      buttons: root ? root.querySelectorAll("button").length : 0,
      adjust: text(document.querySelector("[data-ow-push-adjust] small")),
      adjustExists: Boolean(document.querySelector("[data-ow-push-adjust]")),
    };
  });

const readPartner = (page) =>
  page.evaluate(() => {
    const text = (element) => (element ? element.textContent.replace(/\s+/g, " ").trim() : null);
    const card = document.querySelector(".ow-partner");
    return {
      state: card?.dataset.owPartner ?? null,
      name: text(document.querySelector(".ow-partner__name strong")),
      sub: text(document.querySelector(".ow-partner__name small")),
      logo: Boolean(document.querySelector(".ow-partner__mark .ow-logo--image")),
      facts: [...document.querySelectorAll(".ow-partner__facts .ow-facts__row")].map((row) => `${text(row.querySelector("dt"))}=${text(row.querySelector("dd"))}`),
      go: text(document.querySelector(".ow-partner__go")),
      where: text(document.querySelector(".ow-partner__where")),
      sheetText: text(document.querySelector(".ow-sheet")) ?? "",
    };
  });

/* ------------------------------------------------- push falso no navegador */

function installFakePush() {
  let config = null;
  try {
    config = JSON.parse(window.localStorage.getItem("ow-sonda-push") || "null");
  } catch {
    config = null;
  }
  if (!config || !location.pathname.startsWith("/dono")) return;
  const KEYS = {
    p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
    auth: "tBHItJI5svbpez7KI4CCXg",
  };
  if (config.mode === "ios") {
    Object.defineProperty(navigator, "userAgent", {
      configurable: true,
      get: () => "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1",
    });
    delete window.PushManager;
    return;
  }
  if (config.mode === "unsupported") {
    delete window.PushManager;
    return;
  }
  let permission = config.permission || "default";
  const state = { requested: 0 };
  window.__owPush = state;
  window.Notification = class {
    static get permission() {
      return permission;
    }
    static async requestPermission() {
      state.requested += 1;
      permission = config.answer || "granted";
      return permission;
    }
  };
  if (!("PushManager" in window)) window.PushManager = function PushManager() {};
  const makeSubscription = () => ({
    endpoint: config.endpoint,
    toJSON() {
      return { endpoint: this.endpoint, keys: KEYS };
    },
    async unsubscribe() {
      subscription = null;
      return true;
    },
  });
  let subscription = config.subscribed ? makeSubscription() : null;
  const registration = {
    pushManager: {
      async getSubscription() {
        return subscription;
      },
      async subscribe() {
        subscription = makeSubscription();
        return subscription;
      },
    },
  };
  const worker = {
    ready: Promise.resolve(registration),
    controller: null,
    async getRegistration() {
      return registration;
    },
    async getRegistrations() {
      return [registration];
    },
    async register() {
      return registration;
    },
    addEventListener() {},
    removeEventListener() {},
  };
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, get: () => worker });
}

/* ---------------------------------------------------------------- leituras */

const norm = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

const readSheet = (page) =>
  page.evaluate(() => {
    const text = (element) => (element ? element.textContent.replace(/\s+/g, " ").trim() : null);
    // O numero e o rotulo sao pecas separadas (sem espaco no texto): junta com um.
    const seg = (button) => (button ? [...button.children].map((child) => text(child)).join(" ") : null);
    const sheet = document.querySelector(".ow-sheet");
    const layer = document.querySelector(".ow-sheet-layer");
    const cards = [...document.querySelectorAll(".ow-sheet .ow-alert")].map((card) => {
      const rect = card.getBoundingClientRect();
      const title = card.querySelector("h3");
      const style = getComputedStyle(title);
      return {
        id: card.dataset.owAlert,
        title: text(title),
        titleLines: Math.round(title.getBoundingClientRect().height / parseFloat(style.lineHeight)),
        text: text(card.querySelector("p")),
        meta: text(card.querySelector(".ow-alert__meta")),
        button: text(card.querySelector("button")),
        crit: card.classList.contains("ow-alert--crit"),
        iterations: getComputedStyle(card).animationIterationCount,
        height: Math.round(rect.height * 10) / 10,
        icon: Boolean(card.querySelector(".ow-alert__sq")),
      };
    });
    const switchEl = document.querySelector(".ow-push .ow-switch");
    return {
      url: location.pathname + location.search,
      open: layer?.dataset.phase ?? null,
      title: text(document.querySelector(".ow-sheet__titles h2")),
      lead: text(document.querySelector(".ow-sheet__lead")),
      back: Boolean(document.querySelector(".ow-sheet__head--back")),
      segments: [...document.querySelectorAll(".ow-sheet .ow-seg__btn")].map(seg),
      pressed: seg(document.querySelector('.ow-sheet .ow-seg__btn[aria-pressed="true"]')),
      cards,
      empty: text(document.querySelector(".ow-sheet .ow-empty p")),
      facts: [...document.querySelectorAll(".ow-facts__row")].map((row) => `${text(row.querySelector("dt"))}=${text(row.querySelector("dd"))}`),
      advice: text(document.querySelector(".ow-advice p")),
      ackButton: text(document.querySelector(".ow-ack__btn")),
      ackDisabled: document.querySelector(".ow-ack__btn") ? document.querySelector(".ow-ack__btn").getAttribute("aria-disabled") === "true" : null,
      ackError: text(document.querySelector(".ow-ack__error")),
      notes: [...document.querySelectorAll(".ow-alert-detail__note")].map((note) => text(note)),
      fine: text(document.querySelector(".ow-alert-detail__fine")),
      pushState: document.querySelector(".ow-push")?.dataset.owPush ?? null,
      pushText: text(document.querySelector(".ow-push__state")),
      pushLines: [...document.querySelectorAll(".ow-push__line")].map((line) => text(line)),
      pushRetry: Boolean(document.querySelector(".ow-push .ow-btn-soft")),
      switch: switchEl
        ? {
            checked: switchEl.getAttribute("aria-checked"),
            width: switchEl.getBoundingClientRect().width,
            height: switchEl.getBoundingClientRect().height,
          }
        : null,
      bell: document.querySelector(".ow-bell")?.getAttribute("aria-label") ?? null,
      badge: text(document.querySelector(".ow-badge")),
      focus: document.activeElement
        ? `${document.activeElement.className || document.activeElement.tagName}|${document.activeElement.closest("[data-ow-alert]")?.dataset.owAlert ?? ""}`
        : "",
      sheetScroll: sheet ? sheet.scrollTop : 0,
    };
  });

/** Contraste da trilha da chave DESLIGADA contra o cartao (componente de UI: 3:1). */
const switchContrast = (page) =>
  page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    const rgba = (color) => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
      return [r, g, b, a / 255];
    };
    const over = (top, bottom) => [0, 1, 2].map((i) => top[i] * top[3] + bottom[i] * (1 - top[3])).concat(1);
    const lum = ([r, g, b]) => {
      const c = (v) => {
        const x = v / 255;
        return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
    };
    const track = document.querySelector(".ow-push .ow-switch__track");
    const card = document.querySelector(".ow-push");
    const sheet = document.querySelector(".ow-sheet");
    if (!track || !card || !sheet) return null;
    const base = over(rgba(getComputedStyle(sheet).backgroundColor), [255, 255, 255, 1]);
    const cardColor = over(rgba(getComputedStyle(card).backgroundColor), base);
    const trackColor = over(rgba(getComputedStyle(track).backgroundColor), cardColor);
    const [hi, lo] = [lum(trackColor), lum(cardColor)].sort((a, b) => b - a);
    return (hi + 0.05) / (lo + 0.05);
  });

const cacheDestination = (page) =>
  page.evaluate(async () => {
    try {
      const cache = await caches.open("mawall-preferencias");
      const hit = await cache.match("/__push-destino");
      return hit ? await hit.text() : null;
    } catch (error) {
      return `erro: ${error}`;
    }
  });

const waitPhase = (page, phase) =>
  phase === null
    ? page.waitForSelector(".ow-sheet-layer", { state: "detached", timeout: 5000 }).catch(() => undefined)
    : page.waitForSelector(`.ow-sheet-layer[data-phase="${phase}"]`, { timeout: 5000 }).catch(() => undefined);

/* ---------------------------------------------------------------- roteiro */

export const fixtures = {};

export async function flow(page, h) {
  const all = h.ALL_PERMISSIONS;
  const noManage = all.filter((permission) => permission !== "alert.manage");
  const sent = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (!url.pathname.startsWith("/api/") || request.method() === "GET" || request.method() === "OPTIONS") return;
    sent.push({ method: request.method(), path: url.pathname, key: request.headers()["idempotency-key"] ?? null });
  });
  await page.addInitScript(installFakePush);
  const branchState = { current: makeBranch() };
  await installBranchRoute(page, branchState);
  const push = (config) => ({ [PUSH_KEY]: JSON.stringify({ mode: "fake", permission: "default", answer: "granted", endpoint: ENDPOINT, ...config }) });
  let s;

  /* ---------- dono com tudo ---------- */
  let world = makeWorld(h);
  await h.open({ name: "dono", fixtures: world.fixtures, storage: push({}) });
  await h.step("sino", async () => {
    s = await readSheet(page);
    h.check("sino conta os 6 ativos (abertos + assumidos)", s.bell === "Avisos, 6 abertos" && s.badge === "6", `${s.bell} ${s.badge}`);
    const need = norm(await page.locator(".ow-need__sub").textContent().catch(() => ""));
    // Medicao para o relatorio (a aba Hoje nao e desta onda): ela le so OPEN.
    console.log(`[avisos ${h.combo.width}-${h.combo.theme}] aba Hoje diz: "${need}" (sino: 6 abertos)`);
  });
  await page.locator(".ow-bell").click();
  await waitPhase(page, "open");
  await h.step("lista aberta", async () => {
    s = await readSheet(page);
    h.check("url da lista", s.url === "/dono?aviso=todos", s.url);
    h.check("titulo Avisos", s.title === "Avisos", s.title);
    h.check("seletor com contagem e plural", s.segments.join("|") === "6 abertos|2 críticos|1 resolvido", s.segments.join("|"));
    h.check("sino = filtro Abertos", Number(s.badge) === s.cards.length, `${s.badge} x ${s.cards.length}`);
    h.check("critico primeiro, depois o mais recente", s.cards.map((card) => card.id).join(",") === EXPECTED_ORDER, s.cards.map((c) => c.id).join(","));
    const long = s.cards.find((card) => card.id === "al-held");
    const short = s.cards.find((card) => card.id === "al-late");
    h.check("titulo de 67 letras inteiro", long?.title === TITLE_67, long?.title);
    h.check("titulo de 67 letras em ate 3 linhas", (long?.titleLines ?? 9) <= 3, String(long?.titleLines));
    h.check("cartoes de 20 e de 67 letras com a MESMA altura", long && short && Math.abs(long.height - short.height) <= 1, `${long?.height} x ${short?.height}`);
    h.check("todos os cartoes iguais", new Set(s.cards.map((card) => Math.round(card.height))).size === 1, s.cards.map((c) => c.height).join("/"));
    h.check("texto do cartao e a primeira frase", long?.text === "Sabor que Vicia: “Pizza Gourmet Grande (8 pedaços) - Bovina” sem produto daqui.", long?.text);
    h.check("ha N min + Toda a casa", short?.meta === "há 7 min · Toda a casa", short?.meta);
    h.check("aviso de marca mostra a marca", s.cards.find((card) => card.id === "al-dom")?.meta === "há 20 min · Dom Vitório", s.cards.find((c) => c.id === "al-dom")?.meta);
    h.check("assumido por voce", s.cards.find((card) => card.id === "al-ack")?.meta === "Você está cuidando · Toda a casa", s.cards.find((c) => c.id === "al-ack")?.meta);
    h.check("assumido por outra pessoa, com o nome", s.cards.find((card) => card.id === "al-bruna")?.meta === "Bruna Carvalho está cuidando · Toda a casa", s.cards.find((c) => c.id === "al-bruna")?.meta);
    h.check("critico com destaque que respira 3 vezes", long?.crit && long.iterations.split(",").map((v) => v.trim()).pop() === "3", `${long?.crit} ${long?.iterations}`);
    h.check("botao Ver em todos os abertos", s.cards.every((card) => card.button === "Ver"));
    h.check("foco dentro da folha", s.focus.length > 0 && (await page.evaluate(() => Boolean(document.activeElement?.closest(".ow-sheet")))), s.focus);
    h.check("chave do push com 56 x 48", s.switch && Math.round(s.switch.width) === 56 && Math.round(s.switch.height) === 48, JSON.stringify(s.switch));
    const contrast = await switchContrast(page);
    h.check("chave desligada com contraste >= 3:1", contrast !== null && contrast >= 3, contrast?.toFixed(2));
    h.check("push desligado diz em palavras", s.pushText === "Desligado neste aparelho." && s.switch?.checked === "false", s.pushText);
    h.check("so aviso critico, em uma linha", s.pushLines.includes("O celular só toca para aviso crítico."), s.pushLines.join(" | "));
  });
  await h.shot("1-lista");
  await page.evaluate(() => {
    const sheet = document.querySelector(".ow-sheet");
    if (sheet) sheet.scrollTop = sheet.scrollHeight;
  });
  await h.step("lista rolada ate o fim");
  await h.shot("2-lista-fim");
  await page.evaluate(() => {
    const sheet = document.querySelector(".ow-sheet");
    if (sheet) sheet.scrollTop = 0;
  });

  await h.step("filtro criticos", async () => {
    await page.locator(".ow-sheet .ow-seg__btn", { hasText: "crítico" }).click();
    await page.waitForTimeout(400);
    s = await readSheet(page);
    h.check("so os criticos", s.cards.map((card) => card.id).join(",") === "al-held,al-dom", s.cards.map((c) => c.id).join(","));
  });
  await h.step("filtro resolvidos", async () => {
    await page.locator(".ow-sheet .ow-seg__btn", { hasText: "resolvido" }).click();
    await page.waitForTimeout(400);
    s = await readSheet(page);
    h.check("so o resolvido de HOJE (o de ontem fica de fora)", s.cards.map((card) => card.id).join(",") === "al-old", s.cards.map((c) => c.id).join(","));
    h.check("resolvido sem botao, com a hora em que fechou", s.cards[0] && s.cards[0].button === null && /^Fechou às \d\d:\d\d · Toda a casa$/.test(s.cards[0].meta ?? ""), JSON.stringify(s.cards[0]));
  });
  await h.shot("3-resolvidos");
  await page.locator(".ow-sheet .ow-seg__btn", { hasText: "abertos" }).click();
  await page.waitForTimeout(300);

  /* pilha da folha: Ver -> detalhe; seta volta; Esc volta; foco no Ver */
  await h.step("detalhe", async () => {
    await page.locator('[data-ow-alert="al-late"] .ow-alert__go').click();
    await page.waitForTimeout(600);
    s = await readSheet(page);
    h.check("url do aviso", s.url === "/dono?aviso=al-late", s.url);
    h.check("titulo do aviso", s.title === TITLE_20, s.title);
    h.check("texto inteiro no detalhe", s.lead === "O ticket do pedido 1048 está há 34 min na cozinha. O limite da casa é 25 min.", s.lead);
    h.check("seta de voltar", s.back);
    h.check("fatos do servidor (e so eles)", s.facts.join(" | ") === "Gravidade=Atenção | Abriu=" + s.facts[1]?.split("=")[1] + " | Onde=Toda a casa | Praça=Cozinha | Esperando há=34 min | Limite=25 min", s.facts.join(" | "));
    h.check("ha quanto tempo", /^Abriu=há 7 min, às \d\d:\d\d$/.test(s.facts[1] ?? ""), s.facts[1]);
    h.check("o que fazer", (s.advice ?? "").startsWith("O ticket continua atrasado."), s.advice);
    h.check("botao Estou cuidando", s.ackButton === "Estou cuidando", s.ackButton);
    h.check("fecha sozinho", s.fine === "O aviso fecha sozinho quando o problema acabar.", s.fine);
  });
  await h.shot("4-detalhe");
  await h.step("seta volta para a lista", async () => {
    await page.locator(".ow-sheet__head--back > .ow-round").first().click();
    await page.waitForTimeout(600);
    s = await readSheet(page);
    h.check("lista de volta", s.url === "/dono?aviso=todos" && s.title === "Avisos" && !s.back, `${s.url} ${s.title}`);
    h.check("foco volta ao Ver de quem abriu", s.focus.endsWith("|al-late") && s.focus.includes("ow-alert__go"), s.focus);
    h.check("o filtro continua em Abertos", s.pressed === "6 abertos", s.pressed);
  });
  await h.step("Esc volta para a lista", async () => {
    await page.locator('[data-ow-alert="al-ack"] .ow-alert__go').click();
    await page.waitForTimeout(600);
    s = await readSheet(page);
    h.check("detalhe do assumido", s.url === "/dono?aviso=al-ack" && s.notes.some((note) => /^Você está cuidando desde \d\d:\d\d\.$/.test(note)), s.notes.join(" | "));
    h.check("assumido nao mostra o botao de novo", s.ackButton === null, s.ackButton);
    h.check("estoque com unidade", s.facts.includes("Saldo agora=0 kg") && s.facts.includes("Mínimo=2,5 kg"), s.facts.join(" | "));
    await page.keyboard.press("Escape");
    await page.waitForTimeout(600);
    s = await readSheet(page);
    h.check("Esc voltou a lista", s.url === "/dono?aviso=todos" && s.open === "open", `${s.url} ${s.open}`);
  });
  await h.step("assumir com sucesso", async () => {
    await page.locator('[data-ow-alert="al-late"] .ow-alert__go').click();
    await page.waitForTimeout(600);
    const before = sent.length;
    await page.locator(".ow-ack__btn").click();
    await page.waitForTimeout(350);
    s = await readSheet(page);
    h.check("Anotado no proprio botao", s.ackButton === "Anotado", s.ackButton);
    const request = sent.slice(before).find((item) => item.path.endsWith("/al-late/acknowledge"));
    h.check("PATCH com Idempotency-Key", request?.method === "PATCH" && Boolean(request?.key), JSON.stringify(request));
  });
  await h.shot("5-anotado");
  await h.step("depois de assumir", async () => {
    await page.waitForTimeout(1600);
    s = await readSheet(page);
    h.check("detalhe diz que voce assumiu e desde quando", s.notes.some((note) => /^Você está cuidando desde \d\d:\d\d\.$/.test(note)), s.notes.join(" | "));
    h.check("botao sumiu (ja assumido)", s.ackButton === null, s.ackButton);
  });
  await h.shot("6-assumido");
  await h.step("X fecha tudo", async () => {
    await page.locator('.ow-sheet__head button[aria-label="Fechar"]').click();
    await waitPhase(page, null);
    await page.waitForTimeout(400);
    s = await readSheet(page);
    h.check("folha fechada e url limpa", s.open === null && s.url === "/dono", `${s.open} ${s.url}`);
    h.check("foco volta ao sino", s.focus.startsWith("ow-round ow-bell"), s.focus);
    h.check("assumido continua aberto no sino", s.badge === "6", s.badge);
  });
  await h.step("fecha pelo fundo", async () => {
    await page.locator(".ow-bell").click();
    await waitPhase(page, "open");
    await page.waitForTimeout(300);
    await page.mouse.click(h.combo.width / 2, 12);
    await waitPhase(page, null);
    await page.waitForTimeout(300);
    s = await readSheet(page);
    h.check("fundo fecha", s.open === null && s.url === "/dono", `${s.open} ${s.url}`);
    h.check("foco volta ao sino (fundo)", s.focus.startsWith("ow-round ow-bell"), s.focus);
  });
  await h.step("fecha arrastando a alca", async () => {
    await page.locator(".ow-bell").click();
    await waitPhase(page, "open");
    await page.waitForTimeout(400);
    const grab = await page.locator(".ow-sheet__grab").boundingBox();
    const x = grab.x + grab.width / 2;
    const y = grab.y + grab.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 40, { steps: 4 });
    const midway = await page.evaluate(() => document.querySelector(".ow-sheet")?.style.transform ?? "");
    await page.mouse.move(x, y + 220, { steps: 6 });
    await page.mouse.up();
    await waitPhase(page, null);
    await page.waitForTimeout(300);
    s = await readSheet(page);
    h.check("a folha segue o dedo", /translateY\(\d/.test(midway), midway);
    h.check("arrastar fecha", s.open === null && s.url === "/dono", `${s.open} ${s.url}`);
    h.check("foco volta ao sino (alca)", s.focus.startsWith("ow-round ow-bell"), s.focus);
  });
  await h.step("arrasto curto nao fecha", async () => {
    await page.locator(".ow-bell").click();
    await waitPhase(page, "open");
    await page.waitForTimeout(400);
    const grab = await page.locator(".ow-sheet__grab").boundingBox();
    const x = grab.x + grab.width / 2;
    const y = grab.y + grab.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 50, { steps: 4 });
    await page.mouse.up();
    await page.waitForTimeout(700);
    s = await readSheet(page);
    h.check("arrasto curto volta para cima", s.open === "open" && (await page.evaluate(() => document.querySelector(".ow-sheet")?.style.transform ?? "x")) === "", s.open);
  });
  await h.step("ligar o push", async () => {
    const before = sent.length;
    await page.locator(".ow-push .ow-switch").click();
    await page.waitForSelector('.ow-push[data-ow-push="on"]', { timeout: 5000 }).catch(() => undefined);
    s = await readSheet(page);
    h.check("ligado neste aparelho", s.pushState === "on" && s.pushText === "Ligado neste aparelho." && s.switch?.checked === "true", `${s.pushState} ${s.pushText}`);
    h.check("pediu a permissao", (await page.evaluate(() => window.__owPush?.requested ?? 0)) === 1);
    const request = sent.slice(before).find((item) => item.path === "/api/alerts/push/subscribe");
    h.check("inscricao com Idempotency-Key", request?.method === "POST" && Boolean(request?.key), JSON.stringify(request));
    h.check("destino do toque gravado para o app do dono", (await cacheDestination(page)) === "/dono", String(await cacheDestination(page)));
  });
  await h.shot("7-push-ligado");
  await h.step("desligar o push", async () => {
    await page.locator(".ow-push .ow-switch").click();
    await page.waitForSelector('.ow-push[data-ow-push="off"]', { timeout: 5000 }).catch(() => undefined);
    s = await readSheet(page);
    h.check("desligado de novo", s.pushState === "off" && s.switch?.checked === "false", s.pushState);
    h.check("cancelou no servidor", sent.some((item) => item.path === "/api/alerts/push/unsubscribe" && item.key));
    h.check("destino do toque apagado", (await cacheDestination(page)) === null, String(await cacheDestination(page)));
  });

  /* ---------- assumir com 403 (link direto) ---------- */
  world = makeWorld(h, { ack: "403" });
  await h.open({ name: "assumir-403", fixtures: world.fixtures, storage: push({}), url: "/dono?aviso=al-late" });
  await h.step("link direto abre o detalhe sobre a lista", async () => {
    s = await readSheet(page);
    h.check("detalhe pelo link", s.title === TITLE_20 && s.back && s.open === "open", `${s.title} ${s.back}`);
  });
  await h.step("403", async () => {
    await page.locator(".ow-ack__btn").click();
    await page.waitForTimeout(600);
    s = await readSheet(page);
    h.check("mensagem curta no lugar", s.ackError === "Seu acesso não pode marcar avisos.", s.ackError);
    h.check("botao volta ao normal", s.ackButton === "Estou cuidando" && s.ackDisabled === false, `${s.ackButton} ${s.ackDisabled}`);
  });
  await h.shot("8-assumir-403");
  await h.step("seta no link direto volta para a lista (sem sair do app)", async () => {
    await page.locator(".ow-sheet__head--back > .ow-round").first().click();
    await page.waitForTimeout(600);
    s = await readSheet(page);
    h.check("lista depois do link direto", s.url === "/dono?aviso=todos" && s.title === "Avisos", `${s.url} ${s.title}`);
    await page.locator('.ow-sheet__head button[aria-label="Fechar"]').click();
    await waitPhase(page, null);
    s = await readSheet(page);
    h.check("fechar a lista do link direto limpa a url", s.url === "/dono" && s.open === null, s.url);
  });

  /* ---------- assumir sem rede e de novo ---------- */
  world = makeWorld(h);
  await h.open({ name: "assumir-rede", fixtures: world.fixtures, storage: push({}), url: "/dono?aviso=al-late" });
  await h.step("sem rede", async () => {
    await page.route("**/api/operational-alerts/al-late/acknowledge", (route) => route.abort("internetdisconnected"));
    sent.length = 0;
    await page.locator(".ow-ack__btn").click();
    await page.waitForTimeout(900);
    s = await readSheet(page);
    h.check("sem conexao no lugar", s.ackError === "Sem conexão. Tente de novo.", s.ackError);
    h.check("botao volta ao normal (rede)", s.ackButton === "Estou cuidando" && s.ackDisabled === false, s.ackButton);
  });
  await h.shot("9-sem-rede");
  await h.step("tentar de novo com a mesma chave", async () => {
    await page.unroute("**/api/operational-alerts/al-late/acknowledge");
    await page.locator(".ow-ack__btn").click();
    await page.waitForTimeout(400);
    s = await readSheet(page);
    const keys = sent.filter((item) => item.path.endsWith("/al-late/acknowledge")).map((item) => item.key);
    h.check("duas tentativas, a MESMA Idempotency-Key", keys.length >= 2 && keys.every((key) => key && key === keys[0]), keys.join(" "));
    h.check("a segunda deu certo", s.ackButton === "Anotado" && world.acks === 1, `${s.ackButton} acks=${world.acks}`);
  });

  /* ---------- sem alert.manage ---------- */
  world = makeWorld(h);
  await h.open({ name: "sem-manage", permissions: noManage, fixtures: world.fixtures, storage: push({}), url: "/dono?aviso=al-late" });
  await h.step("so leitura", async () => {
    s = await readSheet(page);
    h.check("sem botao Estou cuidando", s.ackButton === null && s.title === TITLE_20, `${s.ackButton} ${s.title}`);
    h.check("ainda diz que fecha sozinho", s.fine === "O aviso fecha sozinho quando o problema acabar.", s.fine);
    h.check("nao pede a lista de nomes (exige alert.manage)", !h.requests.some((request) => request.includes("assignable-users")), h.requests.filter((r) => r.includes("assignable")).join(" "));
  });
  await h.step("push sem papel", async () => {
    await page.locator(".ow-sheet__head--back > .ow-round").first().click();
    await page.waitForTimeout(600);
    s = await readSheet(page);
    h.check("push diz que este acesso nao recebe, sem chave", s.pushState === "no-role" && s.switch === null && s.pushText === "Este acesso não recebe: só quem cuida dos avisos.", `${s.pushState} ${s.pushText}`);
    h.check("assumido por outra pessoa sem nome", s.cards.find((card) => card.id === "al-bruna")?.meta === "Alguém da equipe está cuidando · Toda a casa", s.cards.find((c) => c.id === "al-bruna")?.meta);
  });
  await h.shot("10-sem-manage");

  /* ---------- link direto: resolvido e sumido ---------- */
  world = makeWorld(h);
  await h.open({ name: "link-resolvido", fixtures: world.fixtures, storage: push({}), url: "/dono?aviso=al-old" });
  await h.step("resolvido", async () => {
    s = await readSheet(page);
    h.check("diz que ja foi resolvido, com a hora", s.notes.some((note) => /^Este aviso já foi resolvido às \d\d:\d\d\.$/.test(note)), s.notes.join(" | "));
    h.check("titulo do aviso resolvido", s.title === "Caixa 1 fechado com diferença de R$ 12,50", s.title);
    h.check("sem botao no resolvido", s.ackButton === null);
  });
  await h.shot("11-link-resolvido");
  await h.open({ name: "link-sumido", fixtures: world.fixtures, storage: push({}), url: "/dono?aviso=al-nao-existe" });
  await h.step("sumido", async () => {
    s = await readSheet(page);
    h.check("diz que nao existe mais", s.empty === "Este aviso não existe mais.", s.empty);
    h.check("titulo generico, sem tela vazia", s.title === "Aviso" && s.back, s.title);
  });
  await h.shot("12-link-sumido");

  /* ---------- os tres vazios ---------- */
  world = makeWorld(h, { active: [], resolved: [] });
  await h.open({ name: "vazio", fixtures: world.fixtures, storage: push({}), url: "/dono?aviso=todos" });
  await h.step("vazio abertos", async () => {
    s = await readSheet(page);
    h.check("Nada esperando voce", s.empty === "Nada esperando você.", s.empty);
    h.check("zero no plural", s.segments.join("|") === "0 abertos|0 críticos|0 resolvidos", s.segments.join("|"));
    h.check("sino zerado", s.bell === "Avisos, nenhum aberto", s.bell);
  });
  await h.shot("13-vazio");
  await h.step("vazio criticos", async () => {
    await page.locator(".ow-sheet .ow-seg__btn", { hasText: "críticos" }).click();
    await page.waitForTimeout(300);
    s = await readSheet(page);
    h.check("Nenhum aviso critico agora", s.empty === "Nenhum aviso crítico agora.", s.empty);
  });
  await h.step("vazio resolvidos", async () => {
    await page.locator(".ow-sheet .ow-seg__btn", { hasText: "resolvidos" }).click();
    await page.waitForTimeout(300);
    s = await readSheet(page);
    h.check("Nada resolvido hoje ainda", s.empty === "Nada resolvido hoje ainda.", s.empty);
  });

  /* ---------- uma marca na lente ---------- */
  world = makeWorld(h);
  await h.open({ name: "marca", fixtures: world.fixtures, storage: { ...push({}), [LENS_KEY]: "b-dom" } });
  await h.step("sino da marca", async () => {
    s = await readSheet(page);
    h.check("sino conta a marca e a casa (5)", s.bell === "Avisos, 5 abertos", s.bell);
  });
  await page.locator(".ow-bell").click();
  await waitPhase(page, "open");
  await h.step("lista da marca", async () => {
    s = await readSheet(page);
    h.check("lead diz a lente", s.lead === "Dom Vitório e Toda a casa.", s.lead);
    h.check("aviso de outra marca fica de fora", !s.cards.some((card) => card.id === "al-sab") && s.cards.length === 5, s.cards.map((c) => c.id).join(","));
    h.check("sino = Abertos na lente", s.segments[0] === `${s.badge} abertos`, `${s.segments[0]} x ${s.badge}`);
    h.check("sem marca vira Toda a casa", s.cards.find((card) => card.id === "al-late")?.meta?.endsWith("· Toda a casa"), s.cards.find((c) => c.id === "al-late")?.meta);
  });
  await h.shot("14-marca");

  /* ---------- push: cada estado ---------- */
  const pushCase = async (name, storage, fixturesPush, expect) => {
    world = makeWorld(h, { push: fixturesPush });
    await h.open({ name, fixtures: world.fixtures, storage, url: "/dono?aviso=todos" });
    await h.step("estado", async () => {
      s = await readSheet(page);
      h.check(`push ${expect.state}`, s.pushState === expect.state && s.pushText === expect.text, `${s.pushState} | ${s.pushText}`);
      h.check("chave so quando da para ligar", (s.switch !== null) === Boolean(expect.toggle), JSON.stringify(s.switch));
      if (expect.how) h.check("como resolver em uma linha", s.pushLines.includes(expect.how), s.pushLines.join(" | "));
    });
    await h.shot(`15-${name}`);
  };
  await pushCase("push-sem-suporte", { [PUSH_KEY]: JSON.stringify({ mode: "unsupported" }) }, {}, { state: "unsupported", text: "Este navegador não recebe aviso fora da tela." });
  await pushCase("push-iphone", { [PUSH_KEY]: JSON.stringify({ mode: "ios" }) }, {}, { state: "ios-install", text: "No iPhone, o aviso só chega com o app instalado.", how: "Compartilhar › Adicionar à Tela de Início." });
  await pushCase("push-negado", push({ permission: "denied" }), {}, { state: "denied", text: "As notificações estão bloqueadas neste navegador.", how: "Libere em Configurações do site › Notificações." });
  await pushCase("push-sem-config", push({}), { unconfigured: true }, { state: "unconfigured", text: "O envio de avisos ainda não está ligado nesta conta." });
  await pushCase("push-ligado", push({ permission: "granted", subscribed: true }), { registered: true }, { state: "on", text: "Ligado neste aparelho.", toggle: true });
  await pushCase("push-so-no-navegador", push({ permission: "granted", subscribed: true }), { registered: false }, { state: "off", text: "Desligado neste aparelho.", toggle: true });

  /* ---------- lista de aparelhos sem resposta: nunca "Ligado" ---------- */
  world = makeWorld(h, { push: { registered: true, devicesFail: true } });
  await h.open({ name: "push-lista-500", fixtures: world.fixtures, storage: push({ permission: "granted", subscribed: true }), url: "/dono?aviso=todos" });
  await h.step("devices com 500", async () => {
    s = await readSheet(page);
    h.check("leu a lista e ela falhou", world.devicesReads >= 1, String(world.devicesReads));
    h.check("nao diz Ligado (nem Desligado): nao deu para conferir", s.pushState === "check-failed" && s.pushText === "Não deu para conferir agora.", `${s.pushState} | ${s.pushText}`);
    h.check("sem chave, com Tentar de novo no lugar", s.switch === null && s.pushRetry === true, `${JSON.stringify(s.switch)} ${s.pushRetry}`);
  });
  await h.shot("15b-push-lista-500");
  await h.step("Tentar de novo com o servidor de volta", async () => {
    world.devicesFail = false;
    await page.locator(".ow-push .ow-btn-soft").click();
    await page.waitForSelector('.ow-push[data-ow-push="on"]', { timeout: 5000 }).catch(() => undefined);
    s = await readSheet(page);
    h.check("agora sim: Ligado neste aparelho", s.pushState === "on" && s.pushText === "Ligado neste aparelho." && s.switch?.checked === "true", `${s.pushState} | ${s.pushText}`);
  });

  /* ---------- ligado pelo painel: o destino do toque passa a ser o app do dono ---------- */
  // Cache do contexto sobrevive entre cenarios: apaga o destino antes de abrir.
  await page.evaluate(async () => {
    const cache = await caches.open("mawall-preferencias");
    await cache.delete("/__push-destino");
  });
  world = makeWorld(h, { push: { registered: true } });
  const sentBefore = sent.length;
  await h.open({ name: "push-ligado-pelo-painel", fixtures: world.fixtures, storage: push({ permission: "granted", subscribed: true }), url: "/dono" });
  await h.step("aparelho ja inscrito, sem destino gravado", async () => {
    const before = await cacheDestination(page);
    await page.locator(".ow-bell").click();
    await waitPhase(page, "open");
    await page.waitForSelector('.ow-push[data-ow-push="on"]', { timeout: 5000 }).catch(() => undefined);
    await page.waitForTimeout(300);
    s = await readSheet(page);
    const after = await cacheDestination(page);
    h.check("conferido como ligado", s.pushState === "on", s.pushState);
    h.check("antes de abrir os avisos nao havia destino", before === null, String(before));
    h.check("destino gravado para o app do dono", after === "/dono", `antes=${before} depois=${after}`);
    h.check("nao pediu permissao nem reinscreveu", (await page.evaluate(() => window.__owPush?.requested ?? 0)) === 0 && !sent.slice(sentBefore).some((item) => item.path === "/api/alerts/push/subscribe"), sent.slice(sentBefore).map((i) => i.path).join(" "));
  });

  /* ================= F6: "iFood da <marca> fechou" ================= */
  const noStores = all.filter((permission) => permission !== "settings.view" && permission !== "settings.manage");
  branchState.current = makeBranch();
  world = makeWorld(h, { active: partnerAlerts(), resolved: [], brands: BRANDS_WITH_LOGO });
  await h.open({ name: "parceiro", fixtures: world.fixtures, storage: push({}), url: "/dono?aviso=todos" });
  await h.step("lista com a loja do parceiro", async () => {
    s = await readSheet(page);
    const cards = Object.fromEntries(s.cards.map((card) => [card.id, card]));
    h.check("os quatro avisos de loja sao criticos e vem antes do atraso", s.cards.map((card) => card.id).slice(-1)[0] === "al-late" && ["ps-closed", "ps-paused", "ps-99", "ps-bare"].every((id) => cards[id]?.crit), s.cards.map((c) => `${c.id}:${c.crit}`).join(","));
    const marks = await page.evaluate(() =>
      Object.fromEntries(
        [...document.querySelectorAll(".ow-sheet .ow-alert")].map((card) => [
          card.dataset.owAlert,
          card.querySelector(".ow-alert__brand .ow-logo--image") ? "logo" : card.querySelector(".ow-alert__brand") ? "monograma" : card.querySelector(".ow-alert__sq--crit") ? "icone-critico" : "outro",
        ]),
      ),
    );
    h.check("marca com logo mostra o logo", marks["ps-closed"] === "logo", JSON.stringify(marks));
    h.check("marca sem logo mostra o monograma", marks["ps-paused"] === "monograma" && marks["ps-99"] === "monograma", JSON.stringify(marks));
    h.check("sem marca: icone de critico", marks["ps-bare"] === "icone-critico", JSON.stringify(marks));
    h.check("o aviso de loja diz a marca", cards["ps-closed"]?.meta === "há 12 min · Dom Vitório" && cards["ps-paused"]?.meta === "há 8 min · Sabor que Vicia", `${cards["ps-closed"]?.meta} | ${cards["ps-paused"]?.meta}`);
    h.check("sem marca: Toda a casa", cards["ps-bare"]?.meta === "há 40 min · Toda a casa", cards["ps-bare"]?.meta);
    h.check("nenhum undefined na lista", !(await page.locator(".ow-sheet").textContent()).includes("undefined"));
  });
  await h.shot("16-parceiro-lista");

  await h.step("detalhe da loja fechada", async () => {
    await page.locator('[data-ow-alert="ps-closed"] .ow-alert__go').click();
    await page.waitForTimeout(700);
    s = await readSheet(page);
    const p = await readPartner(page);
    h.check("titulo do servidor", s.title === "iFood da Dom Vitório fechou", s.title);
    h.check("topo curto sem repetir o motivo (o cartao mostra)", s.lead === "Fechou no horário em que deveria estar vendendo. Pedidos novos não chegam por este canal." && !s.lead.includes(REASON_CLOSED), s.lead);
    h.check("o motivo aparece UMA vez na folha", p.sheetText.split(REASON_CLOSED).length - 1 === 1, String(p.sheetText.split(REASON_CLOSED).length - 1));
    h.check("cartao da loja: fechada", p.state === "CLOSED" && p.facts.includes("Situação=Fechada"), `${p.state} ${p.facts.join(" | ")}`);
    h.check("marca com nome, logo e canal", p.name === "Dom Vitório" && p.sub === "iFood" && p.logo, `${p.name} ${p.sub} ${p.logo}`);
    h.check("motivo inteiro, quebrando", p.facts.includes(`Motivo=${REASON_CLOSED}`), p.facts.join(" | "));
    h.check("fechada nao tem 'Volta'", !p.facts.some((fact) => fact.startsWith("Volta=")), p.facts.join(" | "));
    h.check("acao honesta: Ver em Lojas (nada de Reabrir aqui)", p.go === "Ver em Lojas" && !/Reabrir/.test(p.sheetText.replace("reabrir, o aviso", "")), p.go);
    h.check("a verdade do tempo", s.fine === "Depois de reabrir, o aviso some sozinho em até uns 5 minutos.", s.fine);
    h.check("Estou cuidando continua valendo", s.ackButton === "Estou cuidando", s.ackButton);
    h.check("sem 'Onde' repetido", !s.facts.some((fact) => fact.startsWith("Onde=")), s.facts.join(" | "));
    h.check("nenhum undefined no detalhe", !p.sheetText.includes("undefined"));
  });
  await h.shot("17-parceiro-fechada");
  await h.step("Ver em Lojas troca de aba e poe a lente na marca", async () => {
    await page.locator(".ow-partner__go").click();
    await waitPhase(page, null);
    await page.waitForTimeout(500);
    const after = await page.evaluate((key) => ({ url: location.pathname + location.search, lens: localStorage.getItem(key), sheet: Boolean(document.querySelector(".ow-sheet-layer")) }), LENS_KEY);
    h.check("foi para a aba Lojas", after.url === "/dono?aba=lojas" || /[?&][a-z]+=lojas\b/.test(after.url), after.url);
    h.check("a folha fechou", after.sheet === false, String(after.sheet));
    h.check("a lente foi para a marca do aviso", after.lens === "b-dom", String(after.lens));
    h.check("nao gravou nada no servidor (nao 'resolveu' o aviso)", !sent.some((item) => item.path.includes("/operational-alerts/ps-closed")), sent.map((i) => i.path).join(" "));
  });
  await h.shot("18-parceiro-lojas");

  await h.open({ name: "parceiro-pausa", fixtures: world.fixtures, storage: push({}), url: "/dono?aviso=ps-paused" });
  await h.step("loja em pausa com hora", async () => {
    const p = await readPartner(page);
    const top = (await readSheet(page)).lead;
    h.check("topo curto da pausa (hora e motivo ficam no cartao)", top === "Foi pausada fora do MaWall no horário em que deveria estar vendendo. Pedidos novos não chegam por este canal.", top);
    h.check("em pausa", p.state === "PAUSED" && p.facts.includes("Situação=Em pausa"), p.facts.join(" | "));
    h.check("volta na hora da filial", p.facts.some((fact) => /^Volta=às \d\d:\d\d$/.test(fact)), p.facts.join(" | "));
    h.check("motivo da pausa", p.facts.includes("Motivo=Pausa feita no app do iFood"), p.facts.join(" | "));
    h.check("sem logo: monograma, com o nome", p.name === "Sabor que Vicia" && !p.logo, `${p.name} ${p.logo}`);
  });
  await h.shot("19-parceiro-pausa");
  await h.open({ name: "parceiro-99", fixtures: world.fixtures, storage: push({}), url: "/dono?aviso=ps-99" });
  await h.step("99Food em pausa sem hora", async () => {
    const p = await readPartner(page);
    h.check("99Food pelo nome", p.sub === "99Food" && p.name === "Caseritta Pizzaria", `${p.name} ${p.sub}`);
    h.check("sem hora: diz que nao veio", p.facts.includes("Volta=Sem hora informada"), p.facts.join(" | "));
    h.check("sem motivo: sem a linha", !p.facts.some((fact) => fact.startsWith("Motivo=")), p.facts.join(" | "));
    const top = (await readSheet(page)).lead;
    h.check("sem motivo: topo e a message do servidor inteira", top === "A loja foi pausada fora do MaWall, no horário em que deveria estar vendendo. Pedidos novos não chegam por este canal.", top);
  });
  await h.open({ name: "parceiro-incompleto", fixtures: world.fixtures, storage: push({}), url: "/dono?aviso=ps-bare" });
  await h.step("metadata ausente", async () => {
    const p = await readPartner(page);
    h.check("cartao existe sem quebrar", p.state === "unknown" && p.facts.join(" | ") === "Situação=Sem pedido novo", `${p.state} ${p.facts.join(" | ")}`);
    h.check("sem metadata: nao chuta 'Loja principal', diz so o canal", p.name === "Parceiro" && p.sub === null, `${p.name} ${p.sub}`);
    const top = (await readSheet(page)).lead;
    h.check("metadata incompleto: topo e a message do servidor", top === "O iFood fechou a loja no horário em que ela deveria estar vendendo.", top);
    h.check("nenhum undefined nem null", !/undefined|null/.test(p.sheetText), p.sheetText.slice(0, 200));
    h.check("Ver em Lojas tambem aqui", p.go === "Ver em Lojas", p.go);
  });
  await h.shot("20-parceiro-incompleto");
  const mainWorld = makeWorld(h, {
    active: [alert({ id: "ps-main", severity: "CRITICAL", type: "PARTNER_STORE_CLOSED", module: "SYSTEM", title: "iFood fechou", message: "O iFood fechou a loja no horário em que ela deveria estar vendendo. Pedidos novos não chegam por este canal.", createdAt: ago(5), metadata: { brandId: null, provider: "ifood", publicId: "p-main", state: "CLOSED", reason: null, pausedUntil: null } })],
    resolved: [],
  });
  await h.open({ name: "parceiro-principal", fixtures: mainWorld.fixtures, storage: push({}), url: "/dono?aviso=ps-main" });
  await h.step("loja principal (brandId null do servidor)", async () => {
    const p = await readPartner(page);
    h.check("Loja principal + iFood", p.name === "Loja principal" && p.sub === "iFood", `${p.name} ${p.sub}`);
  });

  await h.open({ name: "parceiro-marca", fixtures: world.fixtures, storage: { ...push({}), [LENS_KEY]: "b-dom" }, url: "/dono?aviso=todos" });
  await h.step("lente na Dom Vitorio", async () => {
    s = await readSheet(page);
    h.check("so o da Dom e os da casa", s.cards.map((card) => card.id).sort().join(",") === "al-late,ps-bare,ps-closed", s.cards.map((c) => c.id).join(","));
    h.check("lead da lente", s.lead === "Dom Vitório e Toda a casa.", s.lead);
  });
  await h.shot("21-parceiro-lente");

  branchState.current = makeBranch();
  await h.open({ name: "parceiro-sem-lojas", permissions: noStores, fixtures: world.fixtures, storage: push({}), url: "/dono?aviso=ps-closed" });
  await h.step("sem settings.view", async () => {
    const p = await readPartner(page);
    h.check("sem botao Ver em Lojas", p.go === null, p.go);
    h.check("diz onde reabrir", p.where === "Reabra no app do iFood ou peça a quem cuida das lojas.", p.where);
    h.check("nao le o ajuste da filial sem settings.view", branchState.current.gets === 0, `GET /settings/branch x${branchState.current.gets}`);
  });
  await h.shot("22-parceiro-sem-lojas");
  await h.step("sem settings.view, sem a entrada do ajuste", async () => {
    await page.locator(".ow-sheet__head--back > .ow-round").first().click();
    await page.waitForTimeout(600);
    const policy = await readPolicy(page);
    h.check("cartao do push sem 'Quando o celular toca'", policy.adjustExists === false);
  });

  /* ================= F6: ajuste do push da filial ================= */
  const openPolicy = async () => {
    await page.locator("[data-ow-push-adjust]").click();
    await page.waitForTimeout(700);
  };
  const branch = () => branchState.current;

  branchState.current = makeBranch();
  world = makeWorld(h);
  await h.open({ name: "ajuste", fixtures: world.fixtures, storage: push({}), url: "/dono?aviso=todos" });
  await h.step("entrada no cartao do push", async () => {
    const policy = await readPolicy(page);
    s = await readSheet(page);
    h.check("resumo do silencio no cartao", policy.adjust === "Sem horário de silêncio", policy.adjust);
    h.check("linha da gravidade segue o servidor (critico)", s.pushLines.includes("O celular só toca para aviso crítico."), s.pushLines.join(" | "));
  });
  await h.shot("23-ajuste-entrada");
  await h.step("abre a pagina do ajuste", async () => {
    await openPolicy();
    s = await readSheet(page);
    const policy = await readPolicy(page);
    h.check("titulo e seta", s.title === "Quando o celular toca" && s.back, `${s.title} ${s.back}`);
    h.check("mesmo endereco (sem rota nova)", s.url === "/dono?aviso=todos", s.url);
    h.check("diz que vale para a filial inteira", policy.scope === "Vale para a filial inteira: todos que recebem aviso, não só este celular.", policy.scope);
    h.check("tres opcoes, Só o crítico marcado", policy.options.map((o) => o.value).join(",") === "CRITICAL,WARNING,INFO" && policy.pressed === "CRITICAL", JSON.stringify(policy.options.map((o) => [o.value, o.pressed])));
    h.check("cada opcao diz o que muda", policy.options[0].text === "Só o críticoToca só para aviso crítico, como o iFood fechado." || policy.options[0].text === "Só o crítico Toca só para aviso crítico, como o iFood fechado.", policy.options[0].text);
    h.check("silencio desligado", policy.switch === "false" && policy.start === null, `${policy.switch} ${policy.start}`);
  });
  await h.shot("24-ajuste-pagina");
  await h.step("liga o silencio atravessando a meia-noite", async () => {
    const before = branch().patches.length;
    await page.locator(".ow-policy .ow-switch").click();
    await page.waitForTimeout(700);
    const policy = await readPolicy(page);
    const patch = branch().patches[before];
    h.check("PATCH com 23:00 a 08:00 em minutos", patch?.body?.alertQuietHoursStart === 1380 && patch?.body?.alertQuietHoursEnd === 480 && Object.keys(patch.body).length === 2, JSON.stringify(patch));
    h.check("PATCH com Idempotency-Key", Boolean(patch?.key));
    h.check("chave ligada e as horas na tela", policy.switch === "true" && policy.start === "23:00" && policy.end === "08:00", `${policy.switch} ${policy.start} ${policy.end}`);
    h.check("diz que passa da meia-noite", policy.range === "Das 23:00 às 08:00 do dia seguinte, na hora da filial.", policy.range);
    h.check("com 'Só o crítico' diz que o silêncio nao segura nada", policy.nothing === true);
    h.check("controles de hora com 48 px ou mais", policy.inputHeights.length === 2 && policy.inputHeights.every((value) => value >= 48), policy.inputHeights.join("/"));
    h.check("Salvo no proprio elemento", policy.quietMsg === "Salvo para a filial.", policy.quietMsg);
  });
  await h.shot("25-ajuste-silencio");
  await h.step("muda a gravidade (otimista, Salvando, Salvo)", async () => {
    branch().delayMs = 900;
    const gets = branch().gets;
    await page.locator('.ow-policy__option[data-ow-severity="WARNING"]').click();
    await page.waitForTimeout(250);
    const during = await readPolicy(page);
    h.check("anda na hora (otimista)", during.pressed === "WARNING" && during.options.find((o) => o.value === "WARNING")?.busy === "true", JSON.stringify(during.options.map((o) => [o.value, o.pressed, o.busy])));
    h.check("Salvando no proprio elemento", during.severityMsg === "Salvando", during.severityMsg);
    await h.shot("26-ajuste-salvando");
    await page.waitForTimeout(1100);
    branch().delayMs = 0;
    const policy = await readPolicy(page);
    const patch = branch().patches.at(-1);
    h.check("PATCH so com a gravidade", JSON.stringify(patch?.body) === '{"alertDeliveryMinSeverity":"WARNING"}' && Boolean(patch?.key), JSON.stringify(patch));
    h.check("Salvo e marcado", policy.pressed === "WARNING" && policy.severityMsg === "Salvo para a filial.", `${policy.pressed} ${policy.severityMsg}`);
    h.check("releu do servidor depois de gravar", branch().gets > gets, `${gets} -> ${branch().gets}`);
    h.check("com atencao o silencio vale: sem a nota", policy.nothing === false);
  });
  await h.step("troca as horas e salva (01:00 as 10:00)", async () => {
    await page.locator('[data-ow-quiet="start"]').fill("01:00");
    await page.locator('[data-ow-quiet="end"]').fill("10:00");
    await page.waitForTimeout(200);
    let policy = await readPolicy(page);
    h.check("botao Salvar horario aparece", policy.save === "Salvar horário" && policy.saveDisabled === false, `${policy.save} ${policy.saveDisabled}`);
    h.check("faixa sem meia-noite", policy.range === "Das 01:00 às 10:00, na hora da filial.", policy.range);
    await page.locator(".ow-policy__save").click();
    await page.waitForTimeout(700);
    policy = await readPolicy(page);
    const patch = branch().patches.at(-1);
    h.check("PATCH 60 e 600", patch?.body?.alertQuietHoursStart === 60 && patch?.body?.alertQuietHoursEnd === 600, JSON.stringify(patch));
    h.check("botao some depois de salvar", policy.save === null && policy.quietMsg === "Salvo para a filial.", `${policy.save} ${policy.quietMsg}`);
  });
  await h.step("inicio igual ao fim nao sai", async () => {
    const count = branch().patches.length;
    await page.locator('[data-ow-quiet="end"]').fill("01:00");
    await page.waitForTimeout(200);
    const policy = await readPolicy(page);
    h.check("diz o porque no lugar", policy.quietMsg === "Começo e fim precisam ser horas diferentes.", policy.quietMsg);
    h.check("Salvar travado", policy.saveDisabled === true);
    // O botao travado e `aria-disabled` (segue focavel); o toque vai mesmo assim.
    await page.locator(".ow-policy__save").click({ force: true });
    await page.waitForTimeout(300);
    h.check("nada foi enviado", branch().patches.length === count, `${count} -> ${branch().patches.length}`);
  });
  await h.shot("27-ajuste-igual");
  await h.step("seta volta e a lista mostra o novo ajuste", async () => {
    await page.locator('[data-ow-quiet="end"]').fill("10:00");
    await page.locator(".ow-sheet__head--back > .ow-round").first().click();
    await page.waitForTimeout(700);
    s = await readSheet(page);
    const policy = await readPolicy(page);
    h.check("lista de volta", s.title === "Avisos" && s.url === "/dono?aviso=todos" && !s.back, `${s.title} ${s.url}`);
    h.check("resumo novo no cartao", policy.adjust === "Silêncio das 01:00 às 10:00", policy.adjust);
    h.check("linha da gravidade nova", s.pushLines.includes("O celular toca para aviso crítico e de atenção."), s.pushLines.join(" | "));
    h.check("foco volta a entrada", await page.evaluate(() => document.activeElement?.hasAttribute("data-ow-push-adjust") ?? false));
  });
  await h.step("voltar do celular volta a lista", async () => {
    await openPolicy();
    await page.goBack();
    await page.waitForTimeout(700);
    s = await readSheet(page);
    h.check("voltar do celular: lista aberta", s.title === "Avisos" && s.open === "open" && s.url === "/dono?aviso=todos", `${s.title} ${s.open} ${s.url}`);
  });
  await h.step("X na pagina do ajuste fecha tudo", async () => {
    await openPolicy();
    await page.locator('.ow-sheet__head button[aria-label="Fechar"]').click();
    await waitPhase(page, null);
    await page.waitForTimeout(500);
    s = await readSheet(page);
    h.check("fechou e a url limpou", s.open === null && s.url === "/dono", `${s.open} ${s.url}`);
  });

  /* 403 */
  branchState.current = makeBranch();
  branchState.current.mode = "403";
  world = makeWorld(h);
  await h.open({ name: "ajuste-403", fixtures: world.fixtures, storage: push({}), url: "/dono?aviso=todos" });
  await h.step("403 vira leitura e volta", async () => {
    await openPolicy();
    await page.locator('.ow-policy__option[data-ow-severity="INFO"]').click();
    await page.waitForTimeout(800);
    const policy = await readPolicy(page);
    h.check("virou leitura", policy.mode === "read" && policy.options.length === 0, policy.mode);
    h.check("diz o porque", policy.note === "Seu acesso só pode ver este ajuste.", policy.note);
    h.check("voltou ao que o servidor tem", policy.facts.includes("Toca para=Só o crítico"), policy.facts.join(" | "));
  });
  await h.shot("28-ajuste-403");

  /* 400: servidor antigo */
  branchState.current = makeBranch();
  branchState.current.mode = "400";
  world = makeWorld(h);
  await h.open({ name: "ajuste-400", fixtures: world.fixtures, storage: push({}), url: "/dono?aviso=todos" });
  await h.step("400 diz ainda nao disponivel e volta", async () => {
    await openPolicy();
    await page.locator('.ow-policy__option[data-ow-severity="WARNING"]').click();
    await page.waitForTimeout(700);
    let policy = await readPolicy(page);
    h.check("gravidade voltou", policy.pressed === "CRITICAL", policy.pressed);
    h.check("ainda nao disponivel, no lugar", policy.severityMsg === "Este ajuste ainda não está disponível. Tente mais tarde.", policy.severityMsg);
    await page.locator(".ow-policy .ow-switch").click();
    await page.waitForTimeout(700);
    policy = await readPolicy(page);
    h.check("silencio voltou a desligado", policy.switch === "false" && policy.start === null, `${policy.switch} ${policy.start}`);
    h.check("silencio: ainda nao disponivel", policy.quietMsg === "Este ajuste ainda não está disponível. Tente mais tarde.", policy.quietMsg);
  });
  await h.shot("29-ajuste-400");

  /* rede: volta, e a nova tentativa repete a chave */
  branchState.current = makeBranch();
  branchState.current.mode = "network";
  world = makeWorld(h);
  await h.open({ name: "ajuste-rede", fixtures: world.fixtures, storage: push({}), url: "/dono?aviso=todos" });
  await h.step("sem rede volta", async () => {
    await openPolicy();
    await page.locator('.ow-policy__option[data-ow-severity="WARNING"]').click();
    await page.waitForTimeout(900);
    const policy = await readPolicy(page);
    h.check("gravidade voltou (rede)", policy.pressed === "CRITICAL", policy.pressed);
    h.check("sem conexao no lugar", policy.severityMsg === "Sem conexão. Tente de novo.", policy.severityMsg);
  });
  await h.shot("30-ajuste-rede");
  await h.step("de novo com a mesma chave", async () => {
    branch().mode = "ok";
    await page.locator('.ow-policy__option[data-ow-severity="WARNING"]').click();
    await page.waitForTimeout(800);
    const policy = await readPolicy(page);
    const keys = branch().patches.map((patch) => patch.key);
    h.check("duas tentativas, a MESMA chave", keys.length === 2 && keys[0] && keys[0] === keys[1], keys.join(" "));
    h.check("a segunda gravou", policy.pressed === "WARNING" && branch().settings.alertDeliveryMinSeverity === "WARNING", policy.pressed);
    await page.locator('.ow-policy__option[data-ow-severity="INFO"]').click();
    await page.waitForTimeout(800);
    const third = branch().patches.at(-1)?.key;
    h.check("opcao nova, chave nova", third && third !== keys[0], `${third} x ${keys[0]}`);
  });

  /* quem nao pode editar ve em leitura */
  branchState.current = makeBranch();
  Object.assign(branchState.current.settings, { alertDeliveryMinSeverity: "WARNING", alertQuietHoursStart: 1380, alertQuietHoursEnd: 480 });
  world = makeWorld(h);
  await h.open({ name: "ajuste-leitura", permissions: all.filter((permission) => permission !== "settings.manage"), fixtures: world.fixtures, storage: push({}), url: "/dono?aviso=todos" });
  await h.step("so leitura", async () => {
    let policy = await readPolicy(page);
    h.check("resumo no cartao", policy.adjust === "Silêncio das 23:00 às 08:00", policy.adjust);
    await openPolicy();
    policy = await readPolicy(page);
    h.check("leitura sem botao", policy.mode === "read" && policy.buttons === 0, `${policy.mode} ${policy.buttons}`);
    h.check("os dois fatos", policy.facts.join(" | ") === "Toca para=Crítico e atenção | Silêncio=Das 23:00 às 08:00 do dia seguinte, na hora da filial.", policy.facts.join(" | "));
    h.check("diz quem muda", policy.note === "Só quem altera as configurações da filial muda este ajuste.", policy.note);
  });
  await h.shot("31-ajuste-leitura");

  /* servidor que nem devolve os campos */
  branchState.current = makeBranch();
  delete branchState.current.settings.alertDeliveryMinSeverity;
  delete branchState.current.settings.alertQuietHoursStart;
  delete branchState.current.settings.alertQuietHoursEnd;
  world = makeWorld(h);
  await h.open({ name: "ajuste-sem-campo", fixtures: world.fixtures, storage: push({}), url: "/dono?aviso=todos" });
  await h.step("sem os campos: ainda nao disponivel", async () => {
    let policy = await readPolicy(page);
    h.check("resumo diz que nao ha", policy.adjust === "Ainda não disponível", policy.adjust);
    await openPolicy();
    policy = await readPolicy(page);
    h.check("pagina em leitura com o aviso", policy.mode === "read" && policy.note === "Este ajuste ainda não está disponível nesta conta." && policy.facts.length === 0, `${policy.mode} ${policy.note}`);
  });

  void all;
}
