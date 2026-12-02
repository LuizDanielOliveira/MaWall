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

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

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

/* Servidor novo (S4): logo, capa e cor de verdade no proprio overview. */
const wide = (body, bg) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 120"><rect width="320" height="120" fill="${bg}"/>${body}</svg>`,
  )}`;
const COVER_CASERITTA = wide(
  '<circle cx="70" cy="60" r="70" fill="#d1462f"/><circle cx="250" cy="40" r="60" fill="#e9a23b"/><circle cx="190" cy="110" r="40" fill="#2f6b2f"/>',
  "#5a2a1a",
);
/*
 * CAPAS E LOGOS REAIS do cliente para o cenario "novo". Ficam FORA do
 * repositorio (pasta do prototipo aprovado; outra pasta por
 * `OWNER_SONDA_IMG`) e sao servidas por `page.route` em `/sonda-img/`. Sem a
 * pasta, o cenario cai nos desenhos SVG acima (e diz isso no detalhe).
 */
const REAL_DIR =
  process.env.OWNER_SONDA_IMG ??
  "C:/Users/Luiz/AppData/Local/Temp/claude/9df75369dea572d4/95c26f89-251f-4174-8a8e-604b77f7878f/scratchpad/app-dono/img";
const REAL_FILES = ["cover-caserita", "cover-sabor", "cover-dom", "logo-caserita", "logo-sabor", "logo-dom"];
const REAL = REAL_FILES.every((name) => existsSync(join(REAL_DIR, `${name}.webp`)));
const real = (name) => `/sonda-img/${name}.webp`;

const RICH_BRANDS = [
  { id: "b-cas", name: "Caseritta Pizzaria", logoUrl: LOGO_CASERITTA, coverUrl: COVER_CASERITTA, accentColor: "#b23a1e" },
  { id: "b-sab", name: "Sabor que Vicia", logoUrl: LOGO_SABOR, coverUrl: null, accentColor: "#fb8500" },
  { id: "b-dom", name: "Dom Vitório", logoUrl: null, coverUrl: null, accentColor: null },
];
/** As mesmas tres marcas com as fotos de verdade (logo e capa). */
const REAL_BRANDS = REAL
  ? [
      { id: "b-cas", name: "Caseritta Pizzaria", logoUrl: real("logo-caserita"), coverUrl: real("cover-caserita"), accentColor: "#b23a1e" },
      { id: "b-sab", name: "Sabor que Vicia", logoUrl: real("logo-sabor"), coverUrl: real("cover-sabor"), accentColor: "#fb8500" },
      { id: "b-dom", name: "Dom Vitório", logoUrl: real("logo-dom"), coverUrl: real("cover-dom"), accentColor: null },
    ]
  : null;
/** Caseritta com iFood e 99Food, Sabor so com iFood, Dom Vitorio SEM conexao, sem conexao sem marca. */
const RICH = () => [conn("c-cas-if", "ifood", "b-cas"), conn("c-cas-99", "ninetynine-food", "b-cas"), conn("c-sab-if", "ifood", "b-sab")];
const LONG_REASON =
  "Forno de lenha em manutenção até o técnico liberar; pedidos de pizza grande ficam para depois e o balcão segue atendendo normalmente hoje";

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
  S = { conns, brandPause: {}, mainPause: null, branch: null, failQueue: [], failBrand: null, partnerFail: {}, lagOnWrite: 0, lag: 0, snapshot: null, rich: false, brandReason: {}, mainReason: null, inactive: [], brands: null, failOn: null, ...extra };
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
  const base = { generatedAt: iso(nowMs()), day: "2026-11-20", branchName: "Caseritta", branchPausedUntil: iso(branch), stores, totals: {} };
  if (!S.rich) return base;
  // Servidor NOVO (S4): as marcas (todas, com ou sem conexao) e a loja
  // principal no proprio overview; pausa vencida sai nula, com o motivo junto.
  const source = S.brands ?? RICH_BRANDS;
  const listed = !brandId ? source : brandId === "none" ? [] : source.filter((brand) => brand.id === brandId);
  const mainUntil = futureOr(S.mainPause);
  return {
    ...base,
    brands: listed.map((brand) => {
      const until = futureOr(S.brandPause[brand.id]);
      return { ...brand, isActive: !S.inactive.includes(brand.id), publicPausedUntil: iso(until), publicPauseReason: until ? (S.brandReason[brand.id] ?? null) : null };
    }),
    mainStore: { pausedUntil: iso(mainUntil), pauseReason: mainUntil ? S.mainReason : null },
  };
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
    if (!until) S.brandReason[brandId] = null;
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
      // O "todas" do servidor so passa pelas marcas LIGADAS.
      if (S.inactive.includes(brand.id)) continue;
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
  if (body.publicStore !== false && !until) S.mainReason = null;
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
  if (REAL) {
    await page.route((target) => target.pathname.startsWith("/sonda-img/"), (route) => {
      const name = new URL(route.request().url()).pathname.slice("/sonda-img/".length).replace(/[^a-z0-9.-]/gi, "");
      const file = join(REAL_DIR, name);
      if (!existsSync(file)) return route.fulfill({ status: 404, body: "" });
      return route.fulfill({ status: 200, headers: { "content-type": "image/webp", "cache-control": "max-age=3600" }, body: readFileSync(file) });
    });
  }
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
    // Falha marcada para UM caminho (o passo do meio ou o ultimo de um plano).
    if (method !== "GET" && S.failOn && S.failOn.times > 0 && path.includes(S.failOn.path)) {
      S.failOn.times -= 1;
      return send(S.failOn.status, S.failOn.body);
    }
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
        logoSrc: card.querySelector(".ow-logo img")?.getAttribute("src")?.slice(0, 40) ?? null,
        monogram: text(card.querySelector(".ow-logo--monogram")),
        rich: card.classList.contains("ow-st-card--rich"),
        cover: card.classList.contains("ow-st-card--cover"),
        off: card.classList.contains("ow-st-card--off"),
        why: text(card.querySelector(".ow-st-why")),
        whyBox: box(card.querySelector(".ow-st-why")),
        focus: card.hasAttribute("data-ow-focus"),
        focusAnimation: getComputedStyle(card, "::after").animationName,
        button: text(card.querySelector(".ow-st-btn")),
        buttonAria: card.querySelector(".ow-st-btn")?.getAttribute("aria-label") ?? null,
        box: box(card),
        headBox: box(card.querySelector(".ow-st-head")),
        listEqual: card.parentElement?.getAttribute("data-ow-equal") ?? null,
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
    // Servidor antigo (overview sem `brands`/`mainStore`): a aba de antes, sem capa, sem motivo.
    h.check("overview antigo: sem capa, sem cor, sem motivo, sem destaque", s.cards.every((c) => !c.rich && !c.cover && !c.why && !c.focus && !c.off), JSON.stringify(s.cards.map((c) => [c.rich, c.cover, c.why, c.focus])));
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
    h.check("confirmacao do iFood: Pausa removida (quem diz se abriu e a releitura)", sheet?.go === "Pausa removida", sheet?.go);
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

  /* ================= servidor NOVO (S4): marcas e loja principal no overview ================= */
  /** Cabeca e blocos de canal iguais em todos; so o cartao com motivo e mais alto. */
  const rows = (list) => {
    const spread = (values) => Math.max(...values) - Math.min(...values);
    const heads = list.map((c) => c.headBox.height);
    const chs = list.flatMap((c) => c.channels.map((x) => x.box));
    const plain = list.filter((c) => !c.why);
    const withWhy = list.filter((c) => c.why);
    return {
      heads: spread(heads) <= 1,
      channels: spread(chs.map((b) => b.height)) <= 1 && spread(chs.map((b) => b.width)) <= 1,
      plain: plain.length < 2 || spread(plain.map((c) => c.box.height)) <= 1,
      taller: withWhy.every((c) => plain.every((other) => c.box.height > other.box.height + 10)),
      listEqual: withWhy.length ? list.every((c) => c.listEqual === null) : list.every((c) => c.listEqual === "lojas"),
      text: `cabecas ${heads.join("/")} canais ${[...new Set(chs.map((b) => `${b.width}x${b.height}`))].join(" ")} cartoes ${list.map((c) => c.box.height).join("/")}`,
    };
  };
  const checkRows = (list, label) => {
    const r = rows(list);
    h.check(`${label}: cabecas iguais em todos os cartoes`, r.heads, r.text);
    h.check(`${label}: blocos de canal com a mesma altura e largura em todos`, r.channels, r.text);
    h.check(`${label}: cartoes sem motivo iguais entre si`, r.plain, r.text);
    h.check(`${label}: so o cartao com motivo e mais alto`, r.taller, r.text);
    h.check(`${label}: a lista so se diz 'irmaos iguais' quando e verdade`, r.listEqual, list.map((c) => c.listEqual).join("|"));
  };
  const equalHeights = (list) => {
    const heights = list.map((c) => c.box.height);
    return { ok: Math.max(...heights) - Math.min(...heights) <= 1, text: heights.join("/") };
  };

  /* ---------- as tres marcas (Dom sem conexao) e a principal pausada com motivo ---------- */
  reset(RICH(), { rich: true, brands: REAL_BRANDS, mainPause: nowMs() + 50 * 60_000, mainReason: "Sem entregador agora" });
  await h.open({ name: "novo", url: "/dono?aba=lojas" });
  await h.step("carregou", async () => {
    s = await readStores(page);
    h.check("tres marcas na ordem e a principal pausada por ultimo", s.cards.map((c) => c.name).join("|") === "Caseritta Pizzaria|Sabor que Vicia|Dom Vitório|Loja principal", s.cards.map((c) => c.name).join("|"));
    h.check("Dom Vitorio sem conexao: so a loja online, iFood e 99 nao conectados", card(s, "b-dom")?.line === "Aberta na loja online" && chan(s, "b-dom", "online")?.state === "Aberta" && chan(s, "b-dom", "ifood")?.state === "Não conectado" && chan(s, "b-dom", "ninetynine")?.tag === "DIV", JSON.stringify(card(s, "b-dom")?.channels.map((c) => [c.state, c.tag])));
    h.check("Sabor so com iFood: 99Food nao conectado", chan(s, "b-sab", "ninetynine")?.state === "Não conectado" && card(s, "b-sab")?.line === "Aberta nos 2 canais", card(s, "b-sab")?.line);
    if (REAL) {
      const brandsCards = ["b-cas", "b-sab", "b-dom"].map((id) => card(s, id));
      h.check("fotos REAIS: logo das tres marcas", brandsCards.every((c) => c?.logo && c.logoSrc?.startsWith("/sonda-img/logo-")), JSON.stringify(brandsCards.map((c) => c?.logoSrc)));
      const loaded = await page.evaluate(() => [...document.querySelectorAll(".ow-st-card .ow-logo img")].map((img) => img.complete && img.naturalWidth > 0));
      h.check("fotos REAIS: os logos carregaram", loaded.length === 3 && loaded.every(Boolean), JSON.stringify(loaded));
    } else {
      h.check("logo do overview e monograma sem logo (sem a pasta das fotos reais)", card(s, "b-cas")?.logo && card(s, "b-sab")?.logo && card(s, "b-dom")?.monogram === "DV", JSON.stringify(s.cards.map((c) => [c.logo, c.monogram])));
    }
    // A capa saiu do cartao depois das fotos reais (21/11): so o brilho da cor.
    h.check("cor da marca em todas e nenhuma capa atras do texto", s.cards.every((c) => c.rich && !c.cover), JSON.stringify(s.cards.map((c) => [c.rich, c.cover])));
    const main = card(s, "none");
    h.check("principal: pausa do mainStore em palavras", untilTexts(S.mainPause, "Pausada até ").includes(main?.line) && untilTexts(S.mainPause).includes(chan(s, "none", "online")?.state), `${main?.line} / ${chan(s, "none", "online")?.state}`);
    h.check("principal: motivo da pausa", main?.why === "Motivo: Sem entregador agora", main?.why);
    h.check("principal: Reabrir no cartao", main?.button === "Reabrir" && main?.buttonAria === "Reabrir a loja online da loja principal", `${main?.button} / ${main?.buttonAria}`);
    checkRows(s.cards, "com o motivo da principal");
  });
  await h.shot("19-novo");

  /* marca sem conexao: pausa e reabre a loja online pela rota da marca */
  await h.step("Dom pausou a loja online", async () => {
    await openSheet(page, channelSel("b-dom", "online"));
    sheet = await readSheet(page);
    h.check("titulo: so a loja online da Dom", sheet.title === "Pausar a loja online da Dom Vitório", sheet.title);
    h.check("sem aviso da 99Food (Dom nao tem 99)", !sheet.fine.some((line) => line.includes("99Food")), sheet.fine.join("|"));
    await pick(page, "30 minutos");
    mark = WRITES.length;
    await go(page);
    await page.waitForSelector(".ow-st-go--done", { timeout: 8_000 }).catch(() => undefined);
    const writes = lastWrites(mark);
    h.check("rota da marca, sem parceiro, 30 min", writes.length === 1 && writes[0].path === "/api/v1/storefront/brands/b-dom/pause" && writes[0].body.minutes === 30 && writes[0].body.partner === false && writes[0].body.publicStore === true && Boolean(writes[0].key), show(writes));
    await waitClosed(page);
    s = await readStores(page);
    const end = S.brandPause["b-dom"];
    h.check("a releitura do overview mostra a pausa", untilTexts(end).includes(chan(s, "b-dom", "online")?.state) && untilTexts(end, "Pausada até ").includes(card(s, "b-dom")?.line), `${chan(s, "b-dom", "online")?.state} / ${card(s, "b-dom")?.line}`);
    h.check("botao vira Reabrir a loja online", card(s, "b-dom")?.button === "Reabrir" && card(s, "b-dom")?.buttonAria === "Reabrir a loja online da Dom Vitório", card(s, "b-dom")?.buttonAria);
  });
  await h.shot("20-sem-conexao-pausada");
  await h.step("Dom reabriu a loja online", async () => {
    await openSheet(page, buttonSel("b-dom"));
    mark = WRITES.length;
    await go(page);
    await page.waitForSelector(".ow-st-go--done", { timeout: 8_000 }).catch(() => undefined);
    const writes = lastWrites(mark);
    sheet = await readSheet(page);
    h.check("so a loja online (nossa): Aberta de novo", sheet?.go === "Aberta de novo", sheet?.go);
    h.check("minutes 0 na rota da marca, sem parceiro", writes.length === 1 && writes[0].path === "/api/v1/storefront/brands/b-dom/pause" && writes[0].body.minutes === 0 && writes[0].body.partner === false, show(writes));
    await waitClosed(page);
    s = await readStores(page);
    h.check("aberta de novo pela releitura", card(s, "b-dom")?.line === "Aberta na loja online" && chan(s, "b-dom", "online")?.state === "Aberta", card(s, "b-dom")?.line);
  });

  /* ---------- motivo longo, pausa vencida e marca desligada ---------- */
  reset(RICH(), {
    rich: true,
    brandPause: { "b-sab": nowMs() + 40 * 60_000, "b-dom": nowMs() - 5 * 60_000 },
    brandReason: { "b-sab": LONG_REASON, "b-dom": "Motivo de ontem que nao vale mais" },
  });
  await h.open({ name: "motivo", url: "/dono?aba=lojas" });
  await h.step("carregou", async () => {
    s = await readStores(page);
    const sab = card(s, "b-sab");
    h.check("motivo longo inteiro, numa linha que quebra", sab?.why === `Motivo: ${LONG_REASON}` && (sab?.whyBox?.height ?? 0) > 20, `${sab?.why} (${sab?.whyBox?.height}px)`);
    h.check("Sabor: so a loja online em pausa", untilTexts(S.brandPause["b-sab"]).includes(chan(s, "b-sab", "online")?.state) && sab?.line === "1 canal em pausa", `${chan(s, "b-sab", "online")?.state} / ${sab?.line}`);
    h.check("pausa vencida vem nula: Dom aberta, sem motivo velho", card(s, "b-dom")?.line === "Aberta na loja online" && !card(s, "b-dom")?.why, `${card(s, "b-dom")?.line} / ${card(s, "b-dom")?.why}`);
    h.check("sem pausa e sem conexao sem marca: sem cartao da principal", !card(s, "none"), s.cards.map((c) => c.id).join("|"));
    checkRows(s.cards, "motivo de 140 letras");
  });
  await h.shot("21-motivo");

  reset(RICH(), { rich: true, inactive: ["b-sab"], conns: [...RICH().map((item) => (item.publicId === "c-sab-if" ? { ...item, interruptions: [{ id: "int-off", description: "Marca fora do ar", start: iso(nowMs()), end: iso(nowMs() + MAX * 60_000) }] } : item))] });
  await h.open({ name: "desligada", url: "/dono?aba=lojas" });
  await h.step("carregou", async () => {
    s = await readStores(page);
    const sab = card(s, "b-sab");
    h.check("marca desligada por ultimo", s.cards.map((c) => c.id).join("|") === "b-cas|b-dom|b-sab", s.cards.map((c) => c.id).join("|"));
    h.check("diz que esta desligada, loja online fora do ar", sab?.line === "Desligada no painel" && chan(s, "b-sab", "online")?.state === "Fora do ar" && sab?.off, `${sab?.line} / ${chan(s, "b-sab", "online")?.state}`);
    h.check("so para ver: sem botao e sem toque nos canais", sab?.button === null && sab?.channels.every((c) => c.tag === "DIV"), JSON.stringify(sab?.channels.map((c) => c.tag)));
    h.check("as ligadas seguem com botao", card(s, "b-cas")?.button === "Pausar" && s.all === "Pausar todas as lojas", `${card(s, "b-cas")?.button} / ${s.all}`);
    const eq = equalHeights(s.cards);
    h.check("cartoes com a mesma altura", eq.ok, eq.text);
  });
  await h.shot("22-desligada");
  await h.step("reabrir todas nao mexe na desligada", async () => {
    await openSheet(page, ".ow-st-all");
    mark = WRITES.length;
    await go(page);
    await page.waitForSelector(".ow-st-go--done", { timeout: 8_000 }).catch(() => undefined);
    await waitClosed(page);
    await openSheet(page, ".ow-st-all");
    sheet = await readSheet(page);
    h.check("depois de pausar, embaixo e Reabrir todas", sheet.title === "Reabrir todas as lojas", sheet.title);
    await go(page);
    await page.waitForSelector(".ow-st-go--done", { timeout: 8_000 }).catch(() => undefined);
    await waitClosed(page);
    const writes = lastWrites(mark);
    h.check("nenhuma escrita na conexao da marca desligada", !writes.some((w) => w.path.includes("c-sab-if")), show(writes));
    h.check("a pausa de 7 dias da desligada segue la", S.conns.find((c) => c.publicId === "c-sab-if").interruptions.some((pause) => pause.id === "int-off"));
  });

  /* ---------- so settings.view: tudo em leitura, nomes e logos certos ---------- */
  reset(RICH(), { rich: true });
  await h.open({ name: "so-ver", url: "/dono?aba=lojas", permissions: ["system.access", "settings.view"] });
  await h.step("carregou", async () => {
    s = await readStores(page);
    h.check("tres marcas com o nome certo (sem a lista que pede branch.manage)", s.cards.map((c) => c.name).join("|") === "Caseritta Pizzaria|Sabor que Vicia|Dom Vitório", s.cards.map((c) => c.name).join("|"));
    h.check("logos do overview e monograma sem logo", card(s, "b-cas")?.logo && card(s, "b-sab")?.logo && card(s, "b-dom")?.monogram === "DV", JSON.stringify(s.cards.map((c) => [c.logo, c.monogram])));
    h.check("nenhum botao (nem morto)", s.buttons === 0 && s.cards.every((c) => c.channels.every((x) => x.tag === "DIV")), String(s.buttons));
    h.check("diz por que", s.note === "Só para ver: pausar pede a permissão de gerir a filial.", s.note);
    h.check("nao le a lista de marcas", !h.requests.some((r) => r.startsWith("/api/v1/storefront/brands")), h.requests.join(" "));
  });
  await h.shot("23-so-ver");

  /* ---------- reabrir o iFood e o parceiro segue FECHADO: a tela diz ---------- */
  reset(
    RICH().map((item) =>
      item.publicId === "c-cas-if"
        ? { ...item, base: "CLOSED", reason: "CLOSED", interruptions: [{ id: "int-nosso", description: DESCRIPTION, start: iso(nowMs()), end: iso(nowMs() + 60 * 60_000) }] }
        : item,
    ),
    { rich: true },
  );
  await h.open({ name: "nao-reabriu", url: "/dono?aba=lojas" });
  await h.step("reabriu e o iFood segue fechado", async () => {
    s = await readStores(page);
    h.check("antes: iFood em pausa nossa", /^Até /.test(chan(s, "b-cas", "ifood")?.state ?? "") && card(s, "b-cas")?.button === "Reabrir", `${chan(s, "b-cas", "ifood")?.state} / ${card(s, "b-cas")?.button}`);
    await openSheet(page, buttonSel("b-cas"));
    sheet = await readSheet(page);
    h.check("folha do reabrir o iFood", sheet.title === "Reabrir o iFood da Caseritta Pizzaria", sheet.title);
    mark = WRITES.length;
    await go(page);
    await page.waitForSelector(".ow-st-go--done", { timeout: 8_000 }).catch(() => undefined);
    await waitClosed(page);
    s = await readStores(page);
    h.check("apagou a nossa pausa", lastWrites(mark).some((w) => w.method === "DELETE" && w.path.endsWith("/int-nosso")), show(lastWrites(mark)));
    h.check("o canal diz a verdade da releitura: Ainda fechada", chan(s, "b-cas", "ifood")?.state === "Ainda fechada", chan(s, "b-cas", "ifood")?.state);
    h.check("a linha diz que nao reabriu, anel vermelho", card(s, "b-cas")?.line === "O iFood ainda não reabriu" && card(s, "b-cas")?.ring === "off", `${card(s, "b-cas")?.line} / ${card(s, "b-cas")?.ring}`);
    h.check("nada de Reabrir que nao reabre", card(s, "b-cas")?.button === "Pausar", card(s, "b-cas")?.button);
  });
  await h.shot("24-nao-reabriu");
  await h.step("o toque explica o fechado", async () => {
    await openSheet(page, channelSel("b-cas", "ifood"));
    sheet = await readSheet(page);
    h.check("folha do fechado pelo parceiro, sem botao", sheet.title === "O iFood da Caseritta Pizzaria está fechado" && sheet.goCount === 0, sheet.title);
    await page.keyboard.press("Escape");
    await waitClosed(page);
  });

  /* ---------- destaque pela lente: o cartao da marca acende e apaga ---------- */
  reset(RICH(), { rich: true });
  await h.open({ name: "destaque", url: "/dono?aba=lojas", storage: { [LENS_KEY]: "b-sab" }, wait: false });
  await page.waitForSelector("[data-ow-store][data-ow-focus]", { timeout: 15_000 }).catch(() => undefined);
  await page.waitForTimeout(500);
  s = await readStores(page);
  await h.shot("25-destaque");
  await h.step("acendeu", async () => {
    h.check("o cartao da marca da lente fica em destaque", s.cards.length === 1 && card(s, "b-sab")?.focus && card(s, "b-sab")?.focusAnimation === "ow-st-focus", JSON.stringify(s.cards.map((c) => [c.id, c.focus, c.focusAnimation])));
  });
  await page.waitForTimeout(2_600);
  await h.step("apagou", async () => {
    s = await readStores(page);
    h.check("o destaque some sozinho", card(s, "b-sab") && !card(s, "b-sab").focus, JSON.stringify(card(s, "b-sab")?.focus));
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await h.open({ name: "destaque-sem-movimento", url: "/dono?aba=lojas", storage: { [LENS_KEY]: "none" }, wait: false });
  await page.waitForSelector("[data-ow-store][data-ow-focus]", { timeout: 15_000 }).catch(() => undefined);
  await h.step("sem movimento", async () => {
    s = await readStores(page);
    h.check("a principal pela lente 'none', anel parado (sem animacao)", card(s, "none")?.focus && card(s, "none")?.focusAnimation === "none", JSON.stringify(s.cards.map((c) => [c.id, c.focus, c.focusAnimation])));
  });
  await page.emulateMedia({ reducedMotion: "no-preference" });

  /* ---------- nova tentativa retoma do passo que falhou (sem refazer o que deu certo) ---------- */
  // Caseritta com iFood e 99Food abertos e um 2o iFood FECHADO: pausar a marca
  // sai em 3 passos (marca sem parceiro, pausa do iFood, pausa da 99Food).
  // A 99Food recusa uma vez (limite por minuto).
  reset([conn("c-cas-if", "ifood", "b-cas"), conn("c-cas-99", "ninetynine-food", "b-cas"), conn("c-cas-if2", "ifood", "b-cas", "CLOSED", "CLOSED"), conn("c-sab-if", "ifood", "b-sab")], {
    failOn: { path: "/c-cas-99/merchant/interruptions", times: 1, status: 400, body: { message: "limite", code: "NINETYNINE_FOOD_RATE_LIMIT" } },
  });
  await h.open({ name: "retoma", url: "/dono?aba=lojas" });
  let firstRound = [];
  await h.step("falhou no ultimo passo", async () => {
    await openSheet(page, buttonSel("b-cas"));
    mark = WRITES.length;
    await go(page);
    await page.waitForSelector(".ow-st-error", { timeout: 10_000 }).catch(() => undefined);
    await page.waitForTimeout(400);
    sheet = await readSheet(page);
    firstRound = lastWrites(mark);
    h.check("tres passos na primeira vez, o terceiro recusado", firstRound.length === 3 && firstRound[0].path === "/api/v1/storefront/brands/b-cas/pause" && firstRound[0].body.partner === false && firstRound[1].path.includes("/c-cas-if/") && firstRound[2].path.includes("/c-cas-99/"), show(firstRound));
    h.check("mensagem do limite da 99Food no lugar", sheet?.error === "A 99Food aceita uma mudança por minuto. Espere 1 minuto." && sheet?.go === "Tentar de novo", `${sheet?.error} / ${sheet?.go}`);
  });
  await h.shot("26-retoma-falhou");
  await h.step("tentar de novo so refaz o passo que falhou", async () => {
    const before = WRITES.length;
    await go(page);
    await page.waitForSelector(".ow-st-go--done", { timeout: 8_000 }).catch(() => undefined);
    const retry = WRITES.slice(before);
    h.check("so o passo que falhou saiu de novo", retry.length === 1 && retry[0].method === "POST" && retry[0].path.includes("/c-cas-99/"), show(retry));
    h.check("com a MESMA chave do passo que falhou", retry[0]?.key === firstRound[2]?.key && retry[0]?.key !== firstRound[1]?.key, `${retry[0]?.key} / ${firstRound[2]?.key}`);
    const all = lastWrites(mark);
    h.check("nenhum DELETE da pausa recem-criada do iFood", !all.some((w) => w.method === "DELETE"), show(all));
    h.check("a marca e o iFood pausados uma vez so", all.filter((w) => w.path.includes("/brands/b-cas/")).length === 1 && all.filter((w) => w.path.includes("/c-cas-if/")).length === 1, show(all));
    h.check("o iFood tem UMA pausa nossa", S.conns.find((c) => c.publicId === "c-cas-if").interruptions.length === 1, String(S.conns.find((c) => c.publicId === "c-cas-if").interruptions.length));
    await waitClosed(page);
  });

  /* ---------- trocar de marca: nada da marca anterior aparece como atual ---------- */
  reset(RICH(), { rich: true });
  await h.open({
    name: "troca-de-marca",
    url: "/dono?aba=lojas",
    storage: { [LENS_KEY]: "b-cas" },
    fixtures: {
      "/api/v1/storefront/stores/overview": (url) => {
        const brand = url.searchParams.get("brandId");
        if (brand === "b-sab") return h.reply({ body: overviewFor(url), delayMs: 3500 });
        if (brand === "b-dom") return h.reply({ status: 500, body: { message: "falha" } });
        return overviewFor(url);
      },
    },
  });
  const pickLens = async (name) => {
    await page.locator("button.ow-lens").click();
    await page.waitForSelector(".ow-sheet-layer[data-phase=open]", { timeout: 8_000 });
    await page.waitForTimeout(350);
    await page.locator(".ow-option", { hasText: name }).click();
  };
  await h.step("Caseritta carregada", async () => {
    s = await readStores(page);
    h.check("so a Caseritta, com 99Food", s.cards.length === 1 && card(s, "b-cas") && chan(s, "b-cas", "ninetynine")?.state === "Aberta", JSON.stringify(s.cards.map((c) => c.id)));
  });
  await pickLens("Sabor que Vicia");
  await page.waitForTimeout(700);
  const during = await readStores(page);
  const tappable = await page.evaluate(() => [...document.querySelectorAll(".ow-stores button")].filter((b) => !b.disabled).map((b) => b.textContent.trim()));
  await h.shot("27-troca-atrasada");
  await h.step("leitura nova atrasada", async () => {
    h.check("nenhum cartao montado com a leitura da marca anterior", during.cards.length === 0 && during.loading === 1, `${during.cards.map((c) => c.id).join("|")} carregando=${during.loading}`);
    h.check("nenhum botao de acao tocavel", tappable.length === 0, tappable.join("|"));
    h.check("nenhum estado de canal da marca anterior", !(await page.evaluate(() => document.querySelector(".ow-st-ch__state"))), "");
  });
  await page.waitForSelector('[data-ow-store="b-sab"]', { timeout: 10_000 }).catch(() => undefined);
  await page.waitForTimeout(600);
  await h.step("leitura nova chegou", async () => {
    s = await readStores(page);
    h.check("Sabor com a leitura dela: 99Food nao conectado", s.cards.length === 1 && chan(s, "b-sab", "ninetynine")?.state === "Não conectado" && card(s, "b-sab")?.button === "Pausar", JSON.stringify(s.cards.map((c) => [c.id, c.button])));
  });
  await pickLens("Dom Vitório");
  await page.waitForSelector(".ow-st-failed .ow-btn-soft", { timeout: 15_000 }).catch(() => undefined);
  await page.waitForTimeout(400);
  await h.step("leitura nova falhou", async () => {
    s = await readStores(page);
    h.check("erro com Tentar de novo no lugar, nenhum cartao velho", s.failed === "Não deu para ler as lojas agora." && s.retry === "Tentar de novo" && s.cards.length === 0, `${s.failed} / ${s.retry} / ${s.cards.map((c) => c.id).join("|")}`);
    h.check("sem Pausar todas/loja inteira", s.all === null, s.all);
  });
  await h.shot("28-troca-falhou");
}
