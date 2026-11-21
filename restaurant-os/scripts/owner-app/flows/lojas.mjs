/**
 * Roteiro da aba LOJAS para a sonda de celular (`../check-owner-app-mobile.mjs`).
 *
 * O servidor e SIMULADO com estado: as pausas que a tela manda mudam o que o
 * `overview` devolve depois, como no servidor real (pausa da marca na loja
 * online, pausas do parceiro por conexao, a 99Food sem prazo). As escritas
 * passam por um `page.route` DESTE roteiro, que guarda metodo, rota, corpo e
 * `Idempotency-Key` (o `h.requests` da sonda so guarda o caminho).
 *
 * Cenarios: 3 marcas + loja principal; 3 marcas (cabe sem rolar a 360 x 720?);
 * pausar um canal, a marca, "ate eu reabrir", a 99Food, todas; reabrir um
 * canal, a marca e todas; "Atualizando" com o parceiro atrasado; fechado pelo
 * parceiro, sem resposta e marca sem conexao; uma marca na lente; sem
 * `branch.manage`; sem `settings.manage`; sem a capacidade; 403/409/429/rede
 * com a MESMA chave; resultado parcial; carregando; erro ao carregar.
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

const BRANDS = [
  { id: "b-cas", name: "Caseritta Pizzaria", slug: "caseritta", logoUrl: LOGO_CASERITTA, coverUrl: null, description: null, accentColor: null, isActive: true, categoryCount: 8, createdAt: "2026-01-01T00:00:00.000Z" },
  { id: "b-sab", name: "Sabor que Vicia", slug: "sabor", logoUrl: LOGO_SABOR, coverUrl: null, description: null, accentColor: null, isActive: true, categoryCount: 4, createdAt: "2026-01-01T00:00:00.000Z" },
  { id: "b-dom", name: "Dom Vitório", slug: "dom", logoUrl: null, coverUrl: null, description: null, accentColor: null, isActive: true, categoryCount: 3, createdAt: "2026-01-01T00:00:00.000Z" },
];
const NAME = Object.fromEntries(BRANDS.map((brand) => [brand.id, brand.name]));

const conn = (publicId, provider, brandId, base = "OPEN", reason = null) => ({ publicId, provider, brandId, base, reason, interruptions: [] });
const FULL = () => [
  conn("c-cas-if", "ifood", "b-cas"),
  conn("c-cas-99", "ninetynine-food", "b-cas"),
  conn("c-sab-if", "ifood", "b-sab"),
  conn("c-sab-99", "ninetynine-food", "b-sab"),
  conn("c-dom-if", "ifood", "b-dom"),
  conn("c-dom-99", "ninetynine-food", "b-dom"),
  conn("c-main-if", "ifood", null),
];
const THREE = () => FULL().filter((item) => item.brandId !== null);
const PARTNER = () => [
  conn("c-cas-if", "ifood", "b-cas", "CLOSED", "CLOSED"),
  conn("c-cas-99", "ninetynine-food", "b-cas"),
  conn("c-sab-if", "ifood", "b-sab"),
  conn("c-sab-99", "ninetynine-food", "b-sab", "UNKNOWN", "CONNECTION_NOT_LIVE"),
];

const DESCRIPTION = "Pausa pelo MaWall";
const MAX = 10_080;
let seq = 0;
let S = null;

function reset(conns = FULL(), extra = {}) {
  S = { conns, brandPause: {}, mainPause: null, branch: null, failQueue: [], failBrand: null, partnerFail: {}, lagOnWrite: 0, lag: 0, snapshot: null, ...extra };
}
reset();

const nowMs = () => Date.now();
const iso = (ms) => (ms === null || ms === undefined ? null : new Date(ms).toISOString());
const futureOr = (ms) => (ms && ms > nowMs() ? ms : null);
const liveOf = (item) => item.interruptions.filter((pause) => pause.end === null || Date.parse(pause.end) > nowMs());

function partnerOf(item) {
  const live = liveOf(item);
  if (live.length) {
    const open = live.some((pause) => pause.end === null);
    return { state: "PAUSED", pausedUntil: open ? null : iso(Math.max(...live.map((pause) => Date.parse(pause.end)))), pauseDescription: live[0].description, reason: null };
  }
  return { state: item.base, pausedUntil: null, pauseDescription: null, reason: item.base === "OPEN" ? null : item.reason };
}

function overviewFor(url) {
  const brandId = url.searchParams.get("brandId");
  const partners = S.lag > 0 && S.snapshot ? S.snapshot : null;
  if (partners) S.lag -= 1;
  const branch = futureOr(S.branch);
  const stores = S.conns
    .filter((item) => !brandId || (brandId === "none" ? item.brandId === null : item.brandId === brandId))
    .map((item) => {
      const own = futureOr(item.brandId ? S.brandPause[item.brandId] : S.mainPause);
      const until = branch && own ? Math.max(branch, own) : (branch ?? own);
      return {
        connection: { publicId: item.publicId, provider: item.provider, displayName: item.publicId, status: "ACTIVE", brandId: item.brandId, brandName: item.brandId ? NAME[item.brandId] : null, lastSuccessfulSyncAt: null, lastErrorCode: null },
        receiving: true,
        partner: partners ? partners[item.publicId] : partnerOf(item),
        publicStore: { pausedUntil: iso(until), branchPausedUntil: iso(branch), live: true },
        today: { orders: 0, grossCents: 0 },
        awaiting: 0, held: 0, disputes: 0, reviewsUnanswered: 0,
        grant: { state: "VALID", daysLeft: 30, expiresAt: null },
      };
    });
  return { generatedAt: iso(nowMs()), day: "2026-11-20", branchName: "Caseritta", branchPausedUntil: iso(branch), stores, totals: {} };
}

const brandsFor = () =>
  BRANDS.map((brand) => ({ ...brand, publicPausedUntil: iso(futureOr(S.brandPause[brand.id])), partnerStores: [] }));

function partnerApply(item, until) {
  const head = { publicId: item.publicId, displayName: item.publicId, provider: item.provider };
  if (S.partnerFail[item.publicId]) return { ...head, done: false, until: null, pausedByOther: false, error: "o parceiro recusou agora" };
  if (until) {
    if (liveOf(item).length) return { ...head, done: true, until: null, pausedByOther: true, error: null };
    item.interruptions.push({ id: `int-${++seq}`, description: DESCRIPTION, start: iso(nowMs()), end: item.provider === "ninetynine-food" ? null : iso(until) });
    return { ...head, done: true, until: iso(until), pausedByOther: false, error: null };
  }
  item.interruptions = item.interruptions.filter((pause) => !pause.description.startsWith(DESCRIPTION));
  return { ...head, done: true, until: null, pausedByOther: liveOf(item).length > 0, error: null };
}

function brandPause(brandId, body) {
  const until = body.minutes > 0 ? nowMs() + body.minutes * 60_000 : null;
  if (body.publicStore !== false) {
    if (!until) S.brandPause[brandId] = null;
    else if (!futureOr(S.brandPause[brandId]) || S.brandPause[brandId] < until) S.brandPause[brandId] = until;
  }
  const partnerStores = body.partner === false ? [] : S.conns.filter((item) => item.brandId === brandId).map((item) => partnerApply(item, until));
  return { pausedUntil: iso(until), reason: null, branchPausedUntil: iso(futureOr(S.branch)), partnerStores };
}

function storesPause(body) {
  const until = body.minutes > 0 ? nowMs() + body.minutes * 60_000 : null;
  const rows = [];
  if (body.target !== "main") {
    for (const brand of BRANDS) {
      if (S.failBrand === brand.id) {
        rows.push({ brandId: brand.id, name: brand.name, pausedUntil: null, partnerStores: [], error: "Marca nao encontrada" });
        continue;
      }
      const out = brandPause(brand.id, { minutes: body.minutes, partner: true, publicStore: body.publicStore });
      rows.push({ brandId: brand.id, name: brand.name, pausedUntil: out.pausedUntil, partnerStores: out.partnerStores, error: null });
    }
  }
  const main = S.conns.filter((item) => item.brandId === null).map((item) => partnerApply(item, until));
  if (body.publicStore !== false) S.mainPause = until;
  rows.unshift({ brandId: null, name: null, pausedUntil: iso(until), partnerStores: main, error: null });
  return { minutes: body.minutes, publicStore: body.publicStore !== false, target: body.target ?? "all", stores: rows };
}

export const fixtures = {
  "/api/v1/storefront/stores/overview": (url) => overviewFor(url),
  "/api/v1/storefront/brands": () => brandsFor(),
  "/api/feature-flags/effective": { flags: {}, releaseCapabilitiesKnown: true, releaseCapabilities: { IFOOD_MANAGEMENT_ENABLED: true } },
};

/* ------------------------------------------------- escritas (com corpo) */

const WRITES = [];
const MERCHANT = /^\/api\/integrations\/connections\/([^/]+)\/merchant\/interruptions(?:\/([^/]+))?$/;

async function installServer(page, h) {
  // O mesmo recorte da sonda: so caminhos que COMECAM com /api/ (o codigo do
  // Vite em /src/owner/api/ passa direto).
  await page.route((target) => target.pathname.startsWith("/api/"), async (route) => {
    const request = route.request();
    const method = request.method();
    const url = new URL(request.url());
    const path = url.pathname;
    const merchant = MERCHANT.exec(path);
    const ours =
      method !== "OPTIONS" &&
      (merchant ||
        (method === "POST" && /^\/api\/v1\/storefront\/(brands\/[^/]+\/pause|stores\/pause)$/.test(path)) ||
        (method === "PUT" && path === "/api/v1/storefront/config/pause"));
    if (!ours) return route.fallback();
    let body = null;
    try {
      body = JSON.parse(request.postData() ?? "null");
    } catch {
      body = null;
    }
    const key = (await request.allHeaders())["idempotency-key"] ?? null;
    h.requests.push(path);
    if (method !== "GET") WRITES.push({ method, path, body, key });
    const origin = (await request.allHeaders()).origin ?? "http://127.0.0.1:5199";
    const send = (status, payload) =>
      route.fulfill({
        status,
        headers: { "access-control-allow-origin": origin, "access-control-allow-credentials": "true", "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
    if (method !== "GET" && S.failQueue.length) {
      const fail = S.failQueue.shift();
      if (fail === "network") return route.abort("failed");
      return send(fail.status, fail.body);
    }
    if (method !== "GET" && S.lagOnWrite) {
      S.snapshot = Object.fromEntries(S.conns.map((item) => [item.publicId, partnerOf(item)]));
      S.lag = S.lagOnWrite;
    }
    if (merchant) {
      const item = S.conns.find((entry) => entry.publicId === decodeURIComponent(merchant[1]));
      if (!item) return send(404, { message: "conexao" });
      if (method === "GET") return send(200, liveOf(item));
      if (method === "POST") {
        const id = `int-${++seq}`;
        item.interruptions.push({ id, description: body.description, start: iso(nowMs()), end: item.provider === "ninetynine-food" ? null : iso(nowMs() + body.minutes * 60_000) });
        return send(201, { id });
      }
      item.interruptions = item.interruptions.filter((pause) => pause.id !== decodeURIComponent(merchant[2] ?? ""));
      return send(200, { removed: true });
    }
    if (path === "/api/v1/storefront/config/pause") {
      S.branch = body.minutes > 0 ? nowMs() + body.minutes * 60_000 : null;
      return send(200, {});
    }
    if (path === "/api/v1/storefront/stores/pause") return send(200, storesPause(body));
    const brandId = decodeURIComponent(path.split("/")[5]);
    return send(200, brandPause(brandId, body));
  });
}

/* ---------------------------------------------------------------- contas */

const clockOf = (ms) =>
  new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(ms));
const dateOf = (ms) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" }).format(new Date(ms));
const dayOf = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(ms));
/** O texto do canal para uma pausa que acaba em `ms` (com folga de 1 minuto no relogio). */
const untilTexts = (ms, prefix = "Até ") => {
  const out = [];
  for (const delta of [-60_000, 0, 60_000]) {
    const at = ms + delta;
    const days = Math.round((Date.parse(dayOf(at)) - Date.parse(dayOf(nowMs()))) / 86_400_000);
    out.push(days <= 0 ? `${prefix}${clockOf(at)}` : days === 1 ? `${prefix}amanhã, ${clockOf(at)}` : `${prefix}${dateOf(at)}`);
  }
  return out;
};
const norm = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
const LENS_KEY = "ros.dono.marca.t1.b1.u1";

/* ---------------------------------------------------------------- leitura */

const readStores = (page) =>
  page.evaluate(() => {
    const text = (element) => (element ? element.textContent.replace(/\s+/g, " ").trim() : null);
    const view = document.querySelector(".ow-view");
    const box = (element) => {
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return { top: Math.round(rect.top * 10) / 10, height: Math.round(rect.height * 10) / 10, width: Math.round(rect.width * 10) / 10 };
    };
    const all = document.querySelector(".ow-st-all:not(.ow-st-all--ghost)");
    return {
      title: text(document.querySelector(".ow-st-title h2")),
      note: text(document.querySelector(".ow-st-title p")),
      cards: [...document.querySelectorAll(".ow-st-card:not(.ow-st-card--loading)")].map((card) => ({
        id: card.dataset.owStore,
        name: text(card.querySelector("h3")),
        line: text(card.querySelector(".ow-st-line")),
        ring: [...card.querySelector(".ow-st-ring").classList].find((name) => name.startsWith("ow-st-ring--"))?.slice(12) ?? null,
        logo: Boolean(card.querySelector(".ow-logo img")),
        button: text(card.querySelector(".ow-st-btn")),
        buttonAria: card.querySelector(".ow-st-btn")?.getAttribute("aria-label") ?? null,
        box: box(card),
        channels: [...card.querySelectorAll(".ow-st-ch")].map((channel) => ({
          key: channel.dataset.owChannel,
          name: text(channel.querySelector("b")),
          state: text(channel.querySelector(".ow-st-ch__state")),
          tag: channel.tagName,
          aria: channel.getAttribute("aria-label"),
          box: box(channel),
        })),
      })),
      loading: document.querySelectorAll(".ow-st-card--loading").length,
      loadingHeights: [...document.querySelectorAll(".ow-st-card--loading")].map((item) => Math.round(item.getBoundingClientRect().height * 10) / 10),
      list: box(document.querySelector(".ow-st-list")),
      all: text(all),
      allAria: all?.getAttribute("aria-label") ?? null,
      allBox: box(all ?? document.querySelector(".ow-st-all--ghost")),
      retry: text(document.querySelector(".ow-st-failed .ow-btn-soft")),
      failed: text(document.querySelector(".ow-st-failed p")),
      buttons: document.querySelectorAll(".ow-stores button").length,
      scroll: view ? Math.round(view.scrollHeight - view.clientHeight) : null,
    };
  });

const readSheet = (page) =>
  page.evaluate(() => {
    const text = (element) => (element ? element.textContent.replace(/\s+/g, " ").trim() : null);
    const layer = document.querySelector(".ow-sheet-layer");
    if (!layer) return null;
    return {
      phase: layer.dataset.phase,
      title: text(layer.querySelector(".ow-sheet__titles h2")),
      lead: text(layer.querySelector(".ow-st-sheet__text")),
      options: [...layer.querySelectorAll(".ow-st-opt")].map((option) => ({ label: text(option), pressed: option.getAttribute("aria-pressed") === "true", height: option.getBoundingClientRect().height, width: option.getBoundingClientRect().width })),
      fine: [...layer.querySelectorAll(".ow-st-fine")].map(text),
      go: text(layer.querySelector(".ow-st-go")),
      goCount: layer.querySelectorAll(".ow-st-go").length,
      done: Boolean(layer.querySelector(".ow-st-go--done")),
      error: text(layer.querySelector(".ow-st-error")),
      outcome: [...layer.querySelectorAll(".ow-st-outcome p")].map(text),
      reason: text(layer.querySelector(".ow-st-reason")),
    };
  });

const card = (s, id) => s.cards.find((item) => item.id === id);
const chan = (s, id, key) => card(s, id)?.channels.find((item) => item.key === key);

async function openSheet(page, selector) {
  await page.locator(selector).first().click();
  await page.waitForSelector(".ow-sheet-layer[data-phase=open]", { timeout: 8_000 });
  await page.waitForTimeout(450);
}
async function waitClosed(page) {
  await page.waitForFunction(() => !document.querySelector(".ow-sheet-layer"), null, { timeout: 8_000 }).catch(() => undefined);
  await page.waitForTimeout(900);
}
const go = (page) => page.locator(".ow-st-go").click();
const pick = (page, label) => page.locator(".ow-st-opt", { hasText: label }).click();
const channelSel = (store, key) => `[data-ow-store="${store}"] [data-ow-channel="${key}"]`;
const buttonSel = (store) => `[data-ow-store="${store}"] .ow-st-btn`;
const lastWrites = (from) => WRITES.slice(from);
const show = (list) => list.map((w) => `${w.method} ${w.path} ${JSON.stringify(w.body)}`).join(" | ");

/* ---------------------------------------------------------------- roteiro */

export async function flow(page, h) {
  await installServer(page, h);
  const all = h.ALL_PERMISSIONS;
  let s;
  let sheet;
  let mark;

  /* ---------- 3 marcas + loja principal, tudo aberto ---------- */
  reset(FULL());
  await h.open({ name: "dono", url: "/dono?aba=lojas" });
  await h.step("carregou", async () => {
    s = await readStores(page);
    h.check("titulo e dica", s.title === "Suas lojas" && s.note === "Toque num canal para pausar só ele.", `${s.title} / ${s.note}`);
    h.check("3 marcas na ordem e a principal por ultimo", s.cards.map((c) => c.name).join("|") === "Caseritta Pizzaria|Sabor que Vicia|Dom Vitório|Loja principal", s.cards.map((c) => c.name).join("|"));
    h.check("linha de estado em palavras", s.cards.slice(0, 3).every((c) => c.line === "Aberta nos 3 canais") && card(s, "none")?.line === "Aberta nos 2 canais", s.cards.map((c) => c.line).join("|"));
    h.check("anel verde nas abertas", s.cards.every((c) => c.ring === "ok"), s.cards.map((c) => c.ring).join("|"));
    h.check("logo da lista e monograma sem logo", s.cards[0].logo && !s.cards[2].logo);
    h.check("tres canais em cada cartao, na ordem", s.cards.every((c) => c.channels.map((x) => x.name).join("|") === "Loja online|iFood|99Food"), "");
    h.check("canais dizem Aberta", s.cards.slice(0, 3).every((c) => c.channels.every((x) => x.state === "Aberta")), "");
    h.check("99Food da principal: Nao conectado, sem toque", chan(s, "none", "ninetynine")?.state === "Não conectado" && chan(s, "none", "ninetynine")?.tag === "DIV", JSON.stringify(chan(s, "none", "ninetynine")));
    const heights = s.cards.map((c) => c.box.height);
    h.check("cartoes com a mesma altura", Math.max(...heights) - Math.min(...heights) <= 1, heights.join("/"));
    const chs = s.cards.flatMap((c) => c.channels.map((x) => x.box));
    h.check("canais com a mesma altura e largura", Math.max(...chs.map((b) => b.height)) - Math.min(...chs.map((b) => b.height)) <= 1 && Math.max(...chs.map((b) => b.width)) - Math.min(...chs.map((b) => b.width)) <= 1, [...new Set(chs.map((b) => `${b.width}x${b.height}`))].join(" "));
    h.check("botao Pausar em cada cartao", s.cards.every((c) => c.button === "Pausar"), s.cards.map((c) => c.button).join("|"));
    h.check("aria do botao diz o que pausa", card(s, "b-cas")?.buttonAria === "Pausar a Caseritta Pizzaria", card(s, "b-cas")?.buttonAria);
    h.check("pausar todas as lojas embaixo", s.all === "Pausar todas as lojas", s.all);
    h.check("leu o overview sem marca", h.requests.some((r) => r === "/api/v1/storefront/stores/overview"), h.requests.filter((r) => r.includes("overview")).join(" "));
  });
  await h.shot("1-abertas");

  /* pausar o iFood da Dom Vitorio por 30 min */
  await h.step("folha do canal", async () => {
    await openSheet(page, channelSel("b-dom", "ifood"));
    sheet = await readSheet(page);
    h.check("titulo exato", sheet.title === "Pausar o iFood da Dom Vitório", sheet.title);
    h.check("consequencia", sheet.lead === "Para de entrar pedido novo. O que já entrou segue até o fim.", sheet.lead);
    h.check("quatro opcoes na ordem, 1 hora marcada", sheet.options.map((o) => o.label).join("|") === "30 minutos|1 hora|2 horas|Até eu reabrir" && sheet.options[1].pressed, JSON.stringify(sheet.options.map((o) => [o.label, o.pressed])));
    h.check("opcoes iguais", Math.max(...sheet.options.map((o) => o.height)) - Math.min(...sheet.options.map((o) => o.height)) <= 1 && Math.max(...sheet.options.map((o) => o.width)) - Math.min(...sheet.options.map((o) => o.width)) <= 1);
    h.check("sem aviso da 99Food no iFood", !sheet.fine.some((line) => line.includes("99Food")), sheet.fine.join("|"));
    h.check("botao diz o que faz", sheet.go === "Pausar por 1 hora", sheet.go);
    await pick(page, "30 minutos");
    sheet = await readSheet(page);
    h.check("botao acompanha a escolha", sheet.go === "Pausar por 30 minutos", sheet.go);
  });
  await h.shot("2-folha-canal");
  await h.step("pausou o canal", async () => {
    mark = WRITES.length;
    await go(page);
    await page.waitForSelector(".ow-st-go--done", { timeout: 8_000 }).catch(() => undefined);
    sheet = await readSheet(page);
    const end = nowMs() + 30 * 60_000;
    h.check("confirmacao no proprio botao", sheet?.done && untilTexts(end, "Pausada até ").includes(sheet.go), sheet?.go);
    const writes = lastWrites(mark);
    h.check("rota e corpo do iFood por 30 min", writes.length === 1 && writes[0].method === "POST" && writes[0].path === "/api/integrations/connections/c-dom-if/merchant/interruptions" && writes[0].body.minutes === 30 && writes[0].body.description === DESCRIPTION, show(writes));
    h.check("com chave de idempotencia", Boolean(writes[0]?.key), String(writes[0]?.key));
    await waitClosed(page);
    s = await readStores(page);
    const until = Date.parse(partnerOf(S.conns.find((c) => c.publicId === "c-dom-if")).pausedUntil);
    h.check("folha fechou", !(await readSheet(page)));
    h.check("canal diz ate quando", untilTexts(until).includes(chan(s, "b-dom", "ifood")?.state), chan(s, "b-dom", "ifood")?.state);
    h.check("linha: 1 canal em pausa, anel ambar", card(s, "b-dom")?.line === "1 canal em pausa" && card(s, "b-dom")?.ring === "wait", `${card(s, "b-dom")?.line} ${card(s, "b-dom")?.ring}`);
    h.check("botao vira Reabrir e age no canal", card(s, "b-dom")?.button === "Reabrir" && card(s, "b-dom")?.buttonAria === "Reabrir o iFood da Dom Vitório", `${card(s, "b-dom")?.button} ${card(s, "b-dom")?.buttonAria}`);
  });
  await h.shot("3-canal-pausado");

  /* reabrir o canal pelo botao do cartao */
  await h.step("reabriu o canal", async () => {
    await openSheet(page, buttonSel("b-dom"));
    sheet = await readSheet(page);
    h.check("titulo do reabrir", sheet.title === "Reabrir o iFood da Dom Vitório" && sheet.lead === "A pausa acaba e volta a entrar pedido novo agora." && sheet.go === "Reabrir agora", `${sheet.title} / ${sheet.go}`);
    mark = WRITES.length;
    await go(page);
    await page.waitForSelector(".ow-st-go--done", { timeout: 8_000 }).catch(() => undefined);
    sheet = await readSheet(page);
    h.check("confirmacao: Aberta de novo", sheet?.go === "Aberta de novo", sheet?.go);
    const writes = lastWrites(mark);
    h.check("apagou a pausa do iFood", writes.length === 1 && writes[0].method === "DELETE" && /\/c-dom-if\/merchant\/interruptions\/int-\d+$/.test(writes[0].path), show(writes));
    await waitClosed(page);
    s = await readStores(page);
    h.check("canal aberto de novo", chan(s, "b-dom", "ifood")?.state === "Aberta" && card(s, "b-dom")?.line === "Aberta nos 3 canais", chan(s, "b-dom", "ifood")?.state);
  });

  /* pausar a marca inteira ate eu reabrir */
  await h.step("folha da marca", async () => {
    await openSheet(page, buttonSel("b-cas"));
    sheet = await readSheet(page);
    h.check("titulo da marca", sheet.title === "Pausar a Caseritta Pizzaria", sheet.title);
    h.check("aviso da 99Food (a marca tem 99)", sheet.fine.includes("A 99Food não aceita tempo: fica fechada até você reabrir."), sheet.fine.join("|"));
    await pick(page, "Até eu reabrir");
    sheet = await readSheet(page);
    h.check("linha dos 7 dias", sheet.fine.includes("Se ninguém reabrir antes, ela reabre sozinha em 7 dias."), sheet.fine.join("|"));
    h.check("botao ate eu reabrir", sheet.go === "Pausar até eu reabrir", sheet.go);
  });
  await h.shot("4-folha-marca");
  await h.step("pausou a marca", async () => {
    mark = WRITES.length;
    await go(page);
    await page.waitForSelector(".ow-st-go--done", { timeout: 8_000 }).catch(() => undefined);
    const writes = lastWrites(mark);
    h.check("marca inteira com 7 dias no corpo", writes.length === 1 && writes[0].path === "/api/v1/storefront/brands/b-cas/pause" && writes[0].body.minutes === MAX && writes[0].body.partner === true && writes[0].body.publicStore === true, show(writes));
    await waitClosed(page);
    s = await readStores(page);
    h.check("linha: Pausada por voce", card(s, "b-cas")?.line === "Pausada por você", card(s, "b-cas")?.line);
    h.check("99Food em pausa sem hora", chan(s, "b-cas", "ninetynine")?.state === "Em pausa", chan(s, "b-cas", "ninetynine")?.state);
    h.check("loja online ate a data", untilTexts(nowMs() + MAX * 60_000).includes(chan(s, "b-cas", "online")?.state), chan(s, "b-cas", "online")?.state);
    h.check("botao Reabrir a marca", card(s, "b-cas")?.button === "Reabrir" && card(s, "b-cas")?.buttonAria === "Reabrir a Caseritta Pizzaria", card(s, "b-cas")?.buttonAria);
  });
  await h.shot("5-marca-pausada");

  /* pausar so a 99Food da Sabor */
  await h.step("pausou a 99Food", async () => {
    await openSheet(page, channelSel("b-sab", "ninetynine"));
    sheet = await readSheet(page);
    h.check("titulo da 99Food", sheet.title === "Pausar a 99Food da Sabor que Vicia", sheet.title);
    h.check("aviso da 99Food", sheet.fine.includes("A 99Food não aceita tempo: fica fechada até você reabrir."), sheet.fine.join("|"));
    mark = WRITES.length;
    await go(page);
    await page.waitForSelector(".ow-st-go--done", { timeout: 8_000 }).catch(() => undefined);
    sheet = await readSheet(page);
    h.check("confirmacao sem hora na 99Food", sheet?.go === "Pausada", sheet?.go);
    const writes = lastWrites(mark);
    h.check("rota da 99Food", writes.length === 1 && writes[0].path === "/api/integrations/connections/c-sab-99/merchant/interruptions" && writes[0].body.minutes === 60, show(writes));
    await waitClosed(page);
    s = await readStores(page);
    h.check("99Food em pausa", chan(s, "b-sab", "ninetynine")?.state === "Em pausa", chan(s, "b-sab", "ninetynine")?.state);
  });

  /* reabrir a marca inteira */
  await h.step("reabriu a marca", async () => {
    await openSheet(page, buttonSel("b-cas"));
    sheet = await readSheet(page);
    h.check("titulo reabrir marca", sheet.title === "Reabrir a Caseritta Pizzaria", sheet.title);
    mark = WRITES.length;
    await go(page);
    await page.waitForSelector(".ow-st-go--done", { timeout: 8_000 }).catch(() => undefined);
    const writes = lastWrites(mark);
    h.check("marca com minutes 0 e as pausas dos canais", writes[0]?.path === "/api/v1/storefront/brands/b-cas/pause" && writes[0]?.body.minutes === 0 && writes.slice(1).every((w) => w.method === "DELETE"), show(writes));
    await waitClosed(page);
    s = await readStores(page);
    h.check("marca aberta", card(s, "b-cas")?.line === "Aberta nos 3 canais", card(s, "b-cas")?.line);
  });

  /* pausar todas */
  await h.step("pausou todas", async () => {
    await openSheet(page, ".ow-st-all");
    sheet = await readSheet(page);
    h.check("titulo todas", sheet.title === "Pausar todas as lojas", sheet.title);
    await pick(page, "2 horas");
    mark = WRITES.length;
    await go(page);
    await page.waitForSelector(".ow-st-go--done", { timeout: 8_000 }).catch(() => undefined);
    const writes = lastWrites(mark);
    h.check("uma rota para todas", writes.length === 1 && writes[0].path === "/api/v1/storefront/stores/pause" && writes[0].body.minutes === 120 && writes[0].body.target === "all", show(writes));
    await waitClosed(page);
    s = await readStores(page);
    const end = nowMs() + 120 * 60_000;
    h.check("Caseritta e Dom pausadas ate a hora", untilTexts(end, "Pausada até ").includes(card(s, "b-cas")?.line) && untilTexts(end, "Pausada até ").includes(card(s, "b-dom")?.line), `${card(s, "b-cas")?.line} / ${card(s, "b-dom")?.line}`);
    h.check("Sabor inteira pausada (a 99 ja estava)", untilTexts(end, "Pausada até ").includes(card(s, "b-sab")?.line), card(s, "b-sab")?.line);
    h.check("botao de baixo vira Reabrir todas", s.all === "Reabrir todas as lojas", s.all);
  });
  await h.shot("6-todas-pausadas");
  await h.step("reabriu todas", async () => {
    await openSheet(page, ".ow-st-all");
    sheet = await readSheet(page);
    h.check("titulo reabrir todas", sheet.title === "Reabrir todas as lojas", sheet.title);
    mark = WRITES.length;
    await go(page);
    await page.waitForSelector(".ow-st-go--done", { timeout: 8_000 }).catch(() => undefined);
    const writes = lastWrites(mark);
    h.check("todas com minutes 0", writes[0]?.path === "/api/v1/storefront/stores/pause" && writes[0]?.body.minutes === 0 && writes[0]?.body.target === "all", show(writes));
    await waitClosed(page);
    s = await readStores(page);
    h.check("tudo aberto de novo", s.cards.every((c) => c.line.startsWith("Aberta")), s.cards.map((c) => c.line).join("|"));
  });
  await page.evaluate(() => {
    const view = document.querySelector(".ow-view");
    if (view) view.scrollTop = view.scrollHeight;
  });
  await h.step("rolou ate o fim");
  await h.shot("7-fim");

  /* ---------- 3 lojas: cabe sem rolar? ---------- */
  reset(THREE());
  await h.open({ name: "tres", url: "/dono?aba=lojas" });
  await h.step("carregou", async () => {
    s = await readStores(page);
    h.check("tres cartoes", s.cards.length === 3, String(s.cards.length));
    if (h.combo.width === 360) h.check("cabe em 360 x 720 sem rolar", s.scroll !== null && s.scroll <= 0, `sobra ${s.scroll}px`);
    else h.check("cabe sem rolar", s.scroll !== null && s.scroll <= 0, `sobra ${s.scroll}px`);
  });
  await h.shot("8-tres");

  /* Atualizando: o parceiro demora a mostrar a pausa */
  S.lagOnWrite = 1;
  await h.step("atualizando", async () => {
    await openSheet(page, channelSel("b-sab", "ifood"));
    await go(page);
    await waitClosed(page);
    s = await readStores(page);
    h.check("canal diz Atualizando enquanto o parceiro nao mostra", chan(s, "b-sab", "ifood")?.state === "Atualizando" && card(s, "b-sab")?.line === "Atualizando os canais", `${chan(s, "b-sab", "ifood")?.state} / ${card(s, "b-sab")?.line}`);
    h.check("sem botao enquanto atualiza", card(s, "b-sab")?.button === null && s.all === null, `${card(s, "b-sab")?.button} ${s.all}`);
  });
  await h.shot("9-atualizando");
  S.lagOnWrite = 0;
  await page.waitForTimeout(6_500);
  await h.step("atualizou", async () => {
    s = await readStores(page);
    h.check("depois da releitura mostra a verdade", /^Até /.test(chan(s, "b-sab", "ifood")?.state ?? ""), chan(s, "b-sab", "ifood")?.state);
  });

  /* ---------- fechado pelo parceiro, sem resposta, marca sem conexao ---------- */
  reset(PARTNER());
  await h.open({ name: "parceiro", url: "/dono?aba=lojas" });
  await h.step("carregou", async () => {
    s = await readStores(page);
    h.check("fechado: 1 canal fechado e anel vermelho", card(s, "b-cas")?.line === "1 canal fechado" && card(s, "b-cas")?.ring === "off", `${card(s, "b-cas")?.line} ${card(s, "b-cas")?.ring}`);
    h.check("so fechado pelo parceiro: botao e Pausar, nunca Reabrir", card(s, "b-cas")?.button === "Pausar", card(s, "b-cas")?.button);
    h.check("iFood fechado em palavras", chan(s, "b-cas", "ifood")?.state === "Fechada", chan(s, "b-cas", "ifood")?.state);
    h.check("sem resposta", chan(s, "b-sab", "ninetynine")?.state === "Sem resposta" && card(s, "b-sab")?.line === "1 canal sem resposta", `${chan(s, "b-sab", "ninetynine")?.state} / ${card(s, "b-sab")?.line}`);
    h.check("marca sem conexao vira cartao", card(s, "b-dom")?.line === "Aberta na loja online" && chan(s, "b-dom", "ifood")?.state === "Não conectado" && chan(s, "b-dom", "ifood")?.tag === "DIV", JSON.stringify(card(s, "b-dom")?.channels.map((c) => [c.state, c.tag])));
    h.check("sem loja principal sem conexao sem marca", !card(s, "none"));
    const heights = s.cards.map((c) => c.box.height);
    h.check("cartoes iguais com estados diferentes", Math.max(...heights) - Math.min(...heights) <= 1, heights.join("/"));
  });
  await h.shot("10-parceiro");
  await h.step("folha do fechado", async () => {
    await openSheet(page, channelSel("b-cas", "ifood"));
    sheet = await readSheet(page);
    h.check("titulo diz a verdade", sheet.title === "O iFood da Caseritta Pizzaria está fechado", sheet.title);
    h.check("motivo do servidor", sheet.reason === "Motivo informado: loja fechada no parceiro", sheet.reason);
    h.check("nenhum botao que nao funciona", sheet.goCount === 0);
  });
  await h.shot("11-fechado");
  await h.step("fechou a folha", async () => {
    await page.keyboard.press("Escape");
    await waitClosed(page);
  });
  await h.step("folha sem resposta", async () => {
    await openSheet(page, channelSel("b-sab", "ninetynine"));
    sheet = await readSheet(page);
    h.check("sem resposta com motivo", sheet.title === "Sem resposta da 99Food da Sabor que Vicia" && sheet.reason === "Motivo informado: a conexão está pausada no painel", `${sheet.title} / ${sheet.reason}`);
    await page.keyboard.press("Escape");
    await waitClosed(page);
  });
  await h.step("pausar marca com iFood fechado", async () => {
    await openSheet(page, buttonSel("b-cas"));
    mark = WRITES.length;
    await pick(page, "30 minutos");
    await go(page);
    await page.waitForSelector(".ow-st-go--done", { timeout: 8_000 }).catch(() => undefined);
    const writes = lastWrites(mark);
    h.check("nao mexe no iFood fechado", writes.length === 2 && writes[0].body.partner === false && writes[1].path.includes("c-cas-99") && !writes.some((w) => w.path.includes("c-cas-if")), show(writes));
    await waitClosed(page);
  });

  /* ---------- uma marca na lente ---------- */
  reset(FULL());
  await h.open({ name: "uma-marca", url: "/dono?aba=lojas", storage: { [LENS_KEY]: "b-dom" } });
  await h.step("carregou", async () => {
    s = await readStores(page);
    h.check("so o cartao da marca", s.cards.length === 1 && s.cards[0].name === "Dom Vitório", s.cards.map((c) => c.name).join("|"));
    h.check("titulo da loja", s.title === "Loja Dom Vitório", s.title);
    h.check("botao de baixo e a loja inteira", s.all === "Pausar a loja inteira" && s.allAria === "Pausar a Dom Vitório", `${s.all} / ${s.allAria}`);
    h.check("overview com brandId", h.requests.some((r) => r === "/api/v1/storefront/stores/overview?brandId=b-dom"), h.requests.filter((r) => r.includes("overview")).join(" "));
  });
  await h.shot("12-uma-marca");
  await h.step("pausar a loja inteira pela lente", async () => {
    await openSheet(page, ".ow-st-all");
    sheet = await readSheet(page);
    h.check("titulo da loja inteira", sheet.title === "Pausar a Dom Vitório", sheet.title);
    mark = WRITES.length;
    await go(page);
    await page.waitForSelector(".ow-st-go--done", { timeout: 8_000 }).catch(() => undefined);
    const writes = lastWrites(mark);
    h.check("so a marca da lente", writes.length === 1 && writes[0].path === "/api/v1/storefront/brands/b-dom/pause", show(writes));
    await waitClosed(page);
    s = await readStores(page);
    h.check("embaixo vira Reabrir a loja inteira", s.all === "Reabrir a loja inteira", s.all);
  });

  /* ---------- sem branch.manage: so leitura ---------- */
  reset(FULL());
  await h.open({ name: "sem-gerir", url: "/dono?aba=lojas", permissions: ["system.access", "settings.view", "settings.manage", "report.view"] });
  await h.step("carregou", async () => {
    s = await readStores(page);
    h.check("nenhum botao na aba", s.buttons === 0, String(s.buttons));
    h.check("diz por que", s.note === "Só para ver: pausar pede a permissão de gerir a filial.", s.note);
    h.check("cartoes pelo overview (sem lista de marcas)", s.cards.map((c) => c.name).join("|") === "Caseritta Pizzaria|Sabor que Vicia|Dom Vitório|Loja principal", s.cards.map((c) => c.name).join("|"));
    h.check("estado segue em palavras", s.cards.every((c) => c.line && c.channels.every((x) => x.state)), "");
    h.check("nao le a lista de marcas", !h.requests.some((r) => r === "/api/v1/storefront/brands"), h.requests.join(" "));
  });
  await h.shot("13-sem-gerir");

  /* ---------- sem settings.manage: canais so leitura ---------- */
  reset(FULL());
  await h.open({ name: "sem-canal", url: "/dono?aba=lojas", permissions: all.filter((p) => p !== "settings.manage") });
  await h.step("carregou", async () => {
    s = await readStores(page);
    h.check("diz por que", s.note === "Pausar só o iFood ou a 99Food pede a permissão de integrações.", s.note);
    h.check("iFood e 99 sem toque, loja online com toque", chan(s, "b-cas", "ifood")?.tag === "DIV" && chan(s, "b-cas", "ninetynine")?.tag === "DIV" && chan(s, "b-cas", "online")?.tag === "BUTTON", "");
    h.check("a marca inteira segue", card(s, "b-cas")?.button === "Pausar" && s.all === "Pausar todas as lojas");
  });
  await h.shot("14-sem-canal");

  /* ---------- sem a capacidade do iFood ---------- */
  reset(FULL());
  await h.open({ name: "sem-capacidade", url: "/dono?aba=lojas", fixtures: { "/api/feature-flags/effective": { flags: {}, releaseCapabilitiesKnown: true, releaseCapabilities: {} } } });
  await h.step("carregou", async () => {
    s = await readStores(page);
    h.check("diz por que", s.note === "Pausar só o iFood ou a 99Food ainda não está liberado.", s.note);
    h.check("iFood sem toque", chan(s, "b-cas", "ifood")?.tag === "DIV");
  });

  /* ---------- falhas: 403, 409, 429, rede e a MESMA chave ---------- */
  reset(FULL(), {
    failQueue: [
      { status: 403, body: { message: "sem permissao", code: "FORBIDDEN" } },
      { status: 409, body: { message: "conflito" } },
      { status: 429, body: { message: "limite" } },
      "network",
    ],
  });
  await h.open({ name: "falhas", url: "/dono?aba=lojas" });
  const expected = ["Você não tem permissão para isso.", "A loja mudou agora. Confira e tente de novo.", "Muitas mudanças seguidas. Espere 1 minuto.", "Sem conexão. Tente de novo."];
  await h.step("abriu", async () => {
    await openSheet(page, buttonSel("b-sab"));
  });
  mark = WRITES.length;
  for (const [index, message] of expected.entries()) {
    await h.step(`falha ${index + 1}`, async () => {
      await go(page);
      await page.waitForSelector(".ow-st-error", { timeout: 10_000 }).catch(() => undefined);
      await page.waitForTimeout(300);
      sheet = await readSheet(page);
      h.check(`mensagem curta no lugar (${message})`, sheet?.error === message, sheet?.error);
      h.check("botao vira Tentar de novo", sheet?.go === "Tentar de novo", sheet?.go);
      s = await readStores(page);
      h.check("a tela segue a verdade (nada pausou)", card(s, "b-sab")?.line === "Aberta nos 3 canais", card(s, "b-sab")?.line);
    });
    if (index === 0) await h.shot("15-falha-403");
  }
  await h.step("deu certo na quinta", async () => {
    await go(page);
    await page.waitForSelector(".ow-st-go--done", { timeout: 8_000 }).catch(() => undefined);
    const writes = lastWrites(mark);
    h.check("cinco tentativas, a MESMA chave", writes.length === 5 && writes.every((w) => w.key && w.key === writes[0].key), writes.map((w) => w.key).join(" "));
    await waitClosed(page);
    s = await readStores(page);
    h.check("pausou de verdade no fim", /^Pausada até /.test(card(s, "b-sab")?.line ?? ""), card(s, "b-sab")?.line);
  });
  await h.step("intencao nova, chave nova", async () => {
    await openSheet(page, buttonSel("b-sab"));
    const before = WRITES.length;
    await go(page);
    await page.waitForSelector(".ow-st-go--done", { timeout: 8_000 }).catch(() => undefined);
    const fresh = WRITES[before];
    h.check("reabrir usa outra chave", Boolean(fresh?.key) && fresh.key !== WRITES[mark].key, `${fresh?.key}`);
    await waitClosed(page);
  });

  /* ---------- resultado parcial do pausar todas ---------- */
  reset(FULL(), { failBrand: "b-sab", partnerFail: { "c-dom-99": true } });
  await h.open({ name: "parcial", url: "/dono?aba=lojas" });
  await h.step("pausou com falha parcial", async () => {
    await openSheet(page, ".ow-st-all");
    await go(page);
    await page.waitForSelector(".ow-st-outcome", { timeout: 8_000 }).catch(() => undefined);
    await page.waitForTimeout(400);
    sheet = await readSheet(page);
    h.check("diz que parte nao deu certo", sheet?.outcome[0] === "Parte não deu certo. O resto já mudou.", sheet?.outcome.join("|"));
    h.check("diz em qual marca e em qual canal", sheet?.outcome.includes("Sabor que Vicia: não deu certo.") && sheet?.outcome.includes("99Food da Dom Vitório: não deu certo."), sheet?.outcome.join("|"));
    h.check("oferece tentar de novo", sheet?.go === "Tentar de novo", sheet?.go);
  });
  await h.shot("16-parcial");
  await h.step("o resto mudou", async () => {
    await page.keyboard.press("Escape");
    await waitClosed(page);
    s = await readStores(page);
    h.check("Sabor segue aberta, Caseritta pausada", card(s, "b-sab")?.line === "Aberta nos 3 canais" && /^Pausada até /.test(card(s, "b-cas")?.line ?? ""), `${card(s, "b-sab")?.line} / ${card(s, "b-cas")?.line}`);
    h.check("99Food da Dom que falhou segue aberta", chan(s, "b-dom", "ninetynine")?.state === "Aberta", chan(s, "b-dom", "ninetynine")?.state);
  });

  /* ---------- carregando: sem pulo (3 marcas, sem a principal) ---------- */
  reset(THREE());
  await h.open({
    name: "carregando",
    url: "/dono?aba=lojas",
    fixtures: { "/api/v1/storefront/stores/overview": (url) => h.reply({ body: overviewFor(url), delayMs: 2600 }) },
    wait: false,
  });
  await page.waitForSelector(".ow-st-card--loading", { timeout: 15_000 }).catch(() => undefined);
  await page.waitForTimeout(500);
  const before = await readStores(page);
  await h.shot("17-carregando");
  await h.step("carregando", async () => {
    h.check("tres cartoes de carregando", before.loading === 3, String(before.loading));
  });
  await page.waitForSelector(".ow-st-card:not(.ow-st-card--loading)", { timeout: 15_000 }).catch(() => undefined);
  await page.waitForTimeout(1200);
  await h.step("chegou", async () => {
    const after = await readStores(page);
    h.check("lista no mesmo lugar", before.list && after.list && Math.abs(before.list.top - after.list.top) <= 1, `${JSON.stringify(before.list)} -> ${JSON.stringify(after.list)}`);
    h.check("cartao de carregando com a altura do real", after.cards[0] && Math.abs((before.loadingHeights[0] ?? 0) - after.cards[0].box.height) <= 1, `${before.loadingHeights[0]} x ${after.cards[0]?.box.height}`);
    h.check("botao de baixo no mesmo lugar", before.allBox && after.allBox && Math.abs(before.allBox.top - after.allBox.top) <= 1, `${JSON.stringify(before.allBox)} -> ${JSON.stringify(after.allBox)}`);
  });

  /* ---------- erro ao carregar ---------- */
  let failing = true;
  reset(FULL());
  await h.open({
    name: "erro-carregar",
    url: "/dono?aba=lojas",
    fixtures: { "/api/v1/storefront/stores/overview": (url) => (failing ? h.reply({ status: 500, body: { message: "falha" } }) : overviewFor(url)) },
    wait: false,
  });
  await page.waitForSelector(".ow-st-failed .ow-btn-soft", { timeout: 15_000 }).catch(() => undefined);
  await h.step("falhou", async () => {
    s = await readStores(page);
    h.check("mensagem e Tentar de novo no lugar", s.failed === "Não deu para ler as lojas agora." && s.retry === "Tentar de novo", `${s.failed} / ${s.retry}`);
    h.check("sem botao de pausar com a tela vazia", s.all === null);
  });
  await h.shot("18-erro");
  await h.step("tentou de novo", async () => {
    failing = false;
    await page.locator(".ow-st-failed .ow-btn-soft").click();
    await page.waitForSelector(".ow-st-card", { timeout: 10_000 }).catch(() => undefined);
    await page.waitForTimeout(600);
    s = await readStores(page);
    h.check("cartoes voltam", s.cards.length === 4, String(s.cards.length));
  });
}
