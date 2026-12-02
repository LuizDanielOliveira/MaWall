/**
 * Roteiro da tela AGORA e da folha LOJAS do app do dono v2 para a sonda de
 * celular (`../check-owner-app-mobile.mjs`).
 *
 * O servidor e SIMULADO com estado, nas formas de `apps/web/src/dono/contract.ts`
 * (`GET /owner/bootstrap`, `/owner/home`, `/owner/stores`, `POST
 * /owner/stores/pause|reopen`). As rotas `/api/owner/*` passam por um
 * `page.route` DESTE roteiro (registrado depois do da sonda, entao vence), que
 * guarda metodo, caminho, corpo e `Idempotency-Key` de cada escrita.
 *
 * ABERTURA PROPRIA: a v2 tem raiz `.dn-app` (a sonda ainda espera `.ow-app`
 * em `h.open`), entao este roteiro abre a pagina sozinho (`openApp`) e usa da
 * sonda so `h.step` (os detectores rodam no `body` quando nao ha `.ow-app`),
 * `h.check` e `h.shot`. Ajuste pedido ao dono da sonda: aceitar `.dn-app` e
 * `[data-dn-message]` (a regra das 2 linhas).
 *
 * Cenarios: tudo vendendo; iFood fechado; pausa ativa; fora do expediente;
 * sem copia e rede lenta (esqueleto tardio); sem conexao com copia; pausa com
 * sucesso total; pausa com falha parcial e nova tentativa (chave nova) e
 * falha de rede e nova tentativa (MESMA chave); reabrir e "pausar de novo";
 * usuario sem `storesPause`.
 */

/* ------------------------------------------------------------- relogio */

const TZ = "America/Sao_Paulo";
const clockFmt = new Intl.DateTimeFormat("pt-BR", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const nowMs = () => Date.now();
const iso = (ms) => (ms === null || ms === undefined ? null : new Date(ms).toISOString());
const at = (minutes) => iso(nowMs() + minutes * 60_000);
const clock = (ms) => clockFmt.format(ms);
/** O "ate" de uma frase: "21:14" hoje, "amanha, 00:30" no dia seguinte. */
const untilText = (ms) => (dayFmt.format(ms) === dayFmt.format(nowMs()) ? clock(ms) : `amanhã, ${clock(ms)}`);

function argument(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index > 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}
const ORIGIN = argument("origin", "http://127.0.0.1:5199").replace(/\/$/, "");

/* ------------------------------------------------------------- dados */

const CAN_ALL = { sales: true, orders: true, menu: true, menuEdit: true, stores: true, storesPause: true, partnerPause: true, alerts: true, alertsAct: true, settings: true };

const channel = (key, over = {}) => ({ key, state: "open", until: null, since: null, byName: null, canPause: true, canReopen: true, note: null, ...over });

function baseStores() {
  return [
    { id: "b-cas", name: "Caseritta", logoUrl: null, channels: [channel("online"), channel("ifood"), channel("ninetynine", { note: "A 99Food só fecha até você reabrir" })] },
    { id: "b-sab", name: "Sabor que Vicia", logoUrl: null, channels: [channel("online"), channel("ifood")] },
    { id: "b-dom", name: "Dom Vitório", logoUrl: null, channels: [channel("online"), channel("ifood")] },
  ];
}

let S = null;
const WRITES = [];

function reset(extra = {}) {
  S = {
    can: CAN_ALL,
    stores: baseStores(),
    open: "open",
    sales: { revenueCents: 490_750, orders: 52, avgTicketCents: 9_437, cancelled: 1 },
    need: [
      { id: "n1", kind: "late_order", severity: "warning", title: "Pedido 412 atrasado", detail: "Balcão · 25 min", since: at(-6), target: { type: "order", id: "o412" } },
      { id: "n2", kind: "low_stock", severity: "info", title: "Coca-Cola 2 litros acabando", detail: "Restam 4", since: at(-30), target: { type: "product", id: "p1" } },
    ],
    needOpen: 2,
    yesterday: null,
    homeDelayMs: 0,
    offline: false,
    failNext: null,
    abortNextWrite: false,
    ...extra,
  };
}
reset();

function issuesFrom(stores) {
  const issues = [];
  let selling = 0;
  for (const store of stores) {
    let open = false;
    for (const item of store.channels) {
      if (item.state === "open") {
        open = true;
        continue;
      }
      issues.push({ storeId: store.id, storeName: store.name, channel: item.key, state: item.state, until: item.until, since: item.since, byName: item.byName });
    }
    if (open) selling += 1;
  }
  return { selling, total: stores.length, issues };
}

function bootstrapBody() {
  return {
    serverTime: iso(nowMs()),
    appVersion: "sonda",
    user: { id: "u1", name: "Luiz Daniel", email: "dono@example.invalid" },
    branch: { id: "br1", name: "Centro" },
    region: { timeZone: TZ, currency: "BRL", locale: "pt-BR" },
    can: S.can,
    brands: S.stores.map((store) => ({ id: store.id, name: store.name, logoUrl: null, isActive: true })),
  };
}

function homeBody() {
  const sold = S.open === "open" || S.sales.orders > 0;
  return {
    asOf: iso(nowMs()),
    day: dayFmt.format(nowMs()),
    open: { state: S.open, opensAt: S.open === "open" ? null : at(22 * 60), closesAt: S.open === "open" ? at(150) : null },
    stores: issuesFrom(S.stores),
    need: { open: S.needOpen, top: S.need.slice(0, 3) },
    sales: {
      ...S.sales,
      compare: sold ? { label: "sexta passada", untilNowCents: 481_100, totalCents: 700_000 } : null,
      hours: sold ? [0, 1, 2, 3, 4, 5].map((i) => ({ h: at(-60 * (5 - i)), cents: [12_000, 40_000, 80_000, 120_000, 110_000, 128_750][i], orders: 5 + i })) : [],
    },
    live: S.open === "open" ? { active: 13, late: 2 } : { active: 0, late: 0 },
    hot: S.open === "open" ? [{ productId: "p1", name: "Coca-Cola 2 litros", thumbUrl: null, qty: 31 }] : [],
    yesterday: S.yesterday,
  };
}

const storesBody = () => ({ asOf: iso(nowMs()), stores: S.stores, closesAt: S.open === "open" ? at(150) : null });

function applyWrite(kind, body) {
  const results = [];
  const until = kind === "pause" ? (body.untilClose ? at(150) : at(body.minutes)) : null;
  for (const storeId of body.storeIds) {
    const store = S.stores.find((item) => item.id === storeId);
    for (const key of body.channels) {
      const target = store?.channels.find((item) => item.key === key);
      if (!target) {
        results.push({ storeId, channel: key, ok: false, state: "unknown", until: null, error: { code: "NOT_CONNECTED", message: "Canal não conectado." } });
        continue;
      }
      if (S.failNext && S.failNext.channel === key) {
        results.push({ storeId, channel: key, ok: false, state: target.state, until: target.until, error: { code: "PARTNER_REFUSED", message: S.failNext.message } });
        continue;
      }
      if (kind === "pause") Object.assign(target, { state: "paused", until: key === "ninetynine" ? null : until, since: iso(nowMs()), byName: "Luiz Daniel" });
      else Object.assign(target, { state: "open", until: null, since: null, byName: null });
      results.push({ storeId, channel: key, ok: true, state: target.state, until: target.until, error: null });
    }
  }
  S.failNext = null;
  return { results, stores: storesBody() };
}

/* ----------------------------------------------- servidor (rotas do dono) */

export const fixtures = {};

async function installServer(page, h) {
  await page.route((url) => url.pathname.startsWith("/api/owner/"), async (route) => {
    const request = route.request();
    const method = request.method();
    const url = new URL(request.url());
    const path = url.pathname;
    const headers = await request.allHeaders();
    const origin = headers.origin ?? ORIGIN;
    const cors = {
      "access-control-allow-origin": origin,
      "access-control-allow-credentials": "true",
      "access-control-allow-headers": "content-type, x-csrf-token, idempotency-key, accept, if-none-match",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-expose-headers": "etag, retry-after",
    };
    if (method === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    h.requests.push(path + url.search);
    if (S.offline) return route.abort("internetdisconnected").catch(() => undefined);
    const send = (status, payload) =>
      route
        .fulfill({ status, headers: { ...cors, "content-type": "application/json", "cache-control": "private, no-cache" }, body: JSON.stringify(payload) })
        .catch(() => undefined);
    if (method === "GET" && path === "/api/owner/bootstrap") return send(200, bootstrapBody());
    if (method === "GET" && path === "/api/owner/home") {
      if (S.homeDelayMs) await new Promise((resolve) => setTimeout(resolve, S.homeDelayMs));
      return send(200, homeBody());
    }
    if (method === "GET" && path === "/api/owner/stores") return send(200, storesBody());
    const write = /^\/api\/owner\/stores\/(pause|reopen)$/.exec(path);
    if (method === "POST" && write) {
      let body = null;
      try {
        body = JSON.parse(request.postData() ?? "null");
      } catch {
        body = null;
      }
      WRITES.push({ kind: write[1], body, key: headers["idempotency-key"] ?? null });
      if (S.abortNextWrite) {
        S.abortNextWrite = false;
        return route.abort("internetdisconnected").catch(() => undefined);
      }
      return send(200, applyWrite(write[1], body));
    }
    return send(404, { message: "fora da sonda" });
  });
}

/* ------------------------------------------------------------- leitura */

const readAgora = (page) =>
  page.evaluate(() => {
    const text = (node) => (node ? node.innerText.replace(/\s+/g, " ").trim() : null);
    const active = document.querySelector(".dn-screen:not([hidden])");
    const scroller = active?.querySelector(".dn-screen__scroll");
    const strip = document.querySelector(".dn-agora__strip");
    return {
      strip: text(strip?.querySelector(".dn-agora__strip-main")),
      stripExtra: text(strip?.querySelector(".dn-agora__strip-extra")),
      stripAction: text(strip?.querySelector(".dn-banner__action")),
      stripTone: [...(strip?.classList ?? [])].find((name) => name.startsWith("dn-banner--"))?.slice(11) ?? null,
      need: [...document.querySelectorAll(".dn-agora__need .dn-row")].map(text),
      calm: text(document.querySelector(".dn-agora__calm")),
      sales: text(document.querySelector(".dn-agora__sales")),
      live: text(document.querySelector(".dn-agora__live")),
      hot: text(document.querySelector(".dn-agora__hot")),
      stamp: text(document.querySelector(".dn-agora__stamp")),
      offline: text(document.querySelector(".dn-offline")),
      skeleton: document.querySelectorAll(".dn-skel--shown").length,
      fits: scroller ? scroller.scrollHeight <= scroller.clientHeight + 1 : null,
    };
  });

const readSheet = (page) =>
  page.evaluate(() => {
    const text = (node) => (node ? node.innerText.replace(/\s+/g, " ").trim() : null);
    const sheet = document.querySelector(".dn-sheet");
    if (!sheet) return null;
    return {
      title: text(sheet.querySelector(".dn-sheet__title")),
      result: text(sheet.querySelector(".dn-lojas__result .dn-banner__text")),
      resultAction: text(sheet.querySelector(".dn-lojas__result .dn-banner__action")),
      notes: [...sheet.querySelectorAll(".dn-lojas__note")].map(text),
      stores: [...sheet.querySelectorAll(".dn-lojas__store")].map((section) => ({
        id: section.id.replace(/^dn-loja-/, ""),
        buttons: [...section.querySelectorAll(".dn-lojas__acts button")].map(text),
        rows: [...section.querySelectorAll(".dn-row")].map((row) => ({
          title: text(row.querySelector(".dn-row__title")),
          detail: text(row.querySelector(".dn-row__detail")),
          action: text(row.querySelector(".dn-row__trail button")),
        })),
      })),
      chips: [...sheet.querySelectorAll('.dn-chips[role="group"] .dn-chip')].map((chip) => ({ label: text(chip.querySelector(".dn-chip__label")), on: chip.getAttribute("aria-pressed") === "true", disabled: chip.disabled })),
      durations: [...sheet.querySelectorAll('.dn-chips[role="radiogroup"] .dn-chip')].map((chip) => ({ label: text(chip.querySelector(".dn-chip__label")), on: chip.getAttribute("aria-checked") === "true" })),
      keep: text(sheet.querySelector(".dn-lojas__keep")),
      go: text(sheet.querySelector(".dn-lojas__go")),
      goDisabled: Boolean(sheet.querySelector(".dn-lojas__go")?.disabled),
    };
  });

const store = (sheet, id) => sheet?.stores.find((item) => item.id === id);
const row = (sheet, id, title) => store(sheet, id)?.rows.find((item) => item.title === title);
const lastWrites = (from) => WRITES.slice(from);
const show = (list) => list.map((w) => `${w.kind} ${JSON.stringify(w.body)} ${w.key}`).join(" | ");

/* ------------------------------------------------------------- abertura */

async function openApp(page, h, { url = "/dono", storage = {}, keepStorage = false } = {}) {
  h.requests.length = 0;
  if (!keepStorage) {
    await page.goto(`${ORIGIN}/dono.webmanifest`);
    await page.evaluate((entries) => {
      localStorage.clear();
      for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
    }, storage);
  }
  await page.goto(`${ORIGIN}${url}`);
  await page.waitForSelector(".dn-app", { timeout: 30_000 });
}

async function waitSheet(page) {
  await page.waitForSelector(".dn-sheet", { timeout: 8_000 });
  await page.waitForTimeout(400);
}

/* ---------------------------------------------------------------- roteiro */

export async function flow(page, h) {
  await installServer(page, h);
  let a;
  let sheet;
  let mark;

  /* ---------- tudo vendendo ---------- */
  reset();
  await openApp(page, h);
  await h.step("v2 tudo vendendo", async () => {
    await page.waitForSelector(".dn-agora__strip", { timeout: 8_000 });
    a = await readAgora(page);
    h.check("faixa: 3 lojas vendendo", a.strip === "3 lojas vendendo" && a.stripTone === "ok", JSON.stringify([a.strip, a.stripTone]));
    h.check("precisa de voce com a acao na linha", a.need.length === 2 && a.need[0].includes("Ver pedido") && a.need[1].includes("Ver produto"), a.need.join(" | "));
    h.check("vendido hoje e comparacao", a.sales?.includes("Vendido hoje") && a.sales.includes("2% acima da"), a.sales);
    h.check("pedidos e atrasados", a.live?.includes("13 pedidos em andamento") && a.live.includes("2 atrasados"), a.live);
    h.check("mais pedido hoje", a.hot?.includes("Coca-Cola 2 litros · 31"), a.hot);
    h.check("carimbo", /^Atualizado/.test(a.stamp ?? ""), a.stamp);
    if (h.combo.width >= 390) h.check("cabe sem rolar a 390", a.fits === true, String(a.fits));
    const boots = h.requests.filter((r) => r.startsWith("/api/owner/bootstrap")).length;
    const homes = h.requests.filter((r) => r.startsWith("/api/owner/home")).length;
    h.check("uma leitura de cada na abertura", boots === 1 && homes === 1, h.requests.join(" "));
    h.check("sem leitura de lojas na abertura", !h.requests.some((r) => r.startsWith("/api/owner/stores")), h.requests.join(" "));
  });
  await h.shot("1-tudo-vendendo");

  /* ---------- iFood fechado ---------- */
  reset();
  Object.assign(S.stores[2].channels[1], { state: "closed", since: at(-12) });
  await openApp(page, h);
  await h.step("v2 ifood fechado", async () => {
    await page.waitForSelector(".dn-agora__strip", { timeout: 8_000 });
    a = await readAgora(page);
    h.check("faixa diz o canal, a loja e ha quanto tempo", a.strip === "iFood da Dom Vitório fechou há 12 min" && a.stripTone === "alert", JSON.stringify([a.strip, a.stripTone]));
    await page.locator(".dn-agora__strip .dn-banner__main").click();
    await waitSheet(page);
    sheet = await readSheet(page);
    h.check("toque abre a folha Lojas", sheet?.title === "Lojas", sheet?.title);
    h.check("rota com a loja em foco", page.url().includes("folha=lojas") && page.url().includes("loja=b-dom"), page.url());
    h.check("linha do iFood fechado", row(sheet, "b-dom", "iFood")?.detail?.startsWith("Fechado desde"), JSON.stringify(row(sheet, "b-dom", "iFood")));
    await page.goBack();
    await page.waitForTimeout(600);
    h.check("voltar fecha a folha", !(await readSheet(page)) && !page.url().includes("folha="), page.url());
  });
  await h.shot("2-ifood-fechado");

  /* ---------- pausa ativa ---------- */
  reset();
  for (const key of ["online", "ifood"]) Object.assign(S.stores[0].channels.find((c) => c.key === key), { state: "paused", until: at(60), since: at(-5), byName: "Ana" });
  const pausedUntil = nowMs() + 60 * 60_000;
  await openApp(page, h);
  await h.step("v2 pausa ativa", async () => {
    await page.waitForSelector(".dn-agora__strip", { timeout: 8_000 });
    a = await readAgora(page);
    h.check("faixa ambar com o fim", a.strip === `Caseritta pausada até ${untilText(pausedUntil)}` && a.stripTone === "warn", a.strip);
    h.check("Reabrir na faixa", a.stripAction === "Reabrir", a.stripAction);
  });
  await h.shot("3-pausa-ativa");

  /* ---------- fora do expediente ---------- */
  reset({ open: "closed", sales: { revenueCents: 0, orders: 0, avgTicketCents: 0, cancelled: 0 }, yesterday: { revenueCents: 612_000, orders: 61, compareCents: 600_000 }, need: [], needOpen: 0 });
  for (const item of S.stores) for (const c of item.channels) Object.assign(c, { state: "closed" });
  await openApp(page, h);
  await h.step("v2 fora do expediente", async () => {
    await page.waitForSelector(".dn-agora__strip", { timeout: 8_000 });
    a = await readAgora(page);
    h.check("faixa: fora do horario (fechado nao e problema)", a.strip === "Fora do horário de venda", a.strip);
    h.check("cartao Ontem", a.sales?.includes("Ontem") && a.sales.includes("61 pedidos"), a.sales);
    const opens = await page.evaluate(() => [...document.querySelectorAll(".dn-banner__text")].map((n) => n.innerText).join(" | "));
    h.check("Abre as", /Abre (amanhã )?às \d\d:\d\d/.test(opens), opens);
    h.check("sem pedidos ao vivo nem mais pedido", a.live === null && a.hot === null, JSON.stringify([a.live, a.hot]));
    h.check("nada precisa de voce", a.calm === "Nada precisa de você agora", a.calm);
  });
  await h.shot("4-fora-do-expediente");

  /* ---------- sem copia e rede lenta ---------- */
  reset({ homeDelayMs: 2_000 });
  await openApp(page, h);
  await h.step("v2 sem copia e rede lenta", async () => {
    await page.waitForTimeout(150);
    const early = await readAgora(page);
    h.check("sem esqueleto antes de 300 ms", early.skeleton === 0, String(early.skeleton));
    await page.waitForTimeout(650);
    const late = await readAgora(page);
    h.check("esqueleto depois de 300 ms", late.skeleton > 0, String(late.skeleton));
    await page.waitForSelector(".dn-agora__strip", { timeout: 8_000 });
    a = await readAgora(page);
    h.check("dado chegou e o esqueleto saiu", a.strip === "3 lojas vendendo" && a.skeleton === 0, JSON.stringify([a.strip, a.skeleton]));
  });
  await h.shot("5-rede-lenta");

  /* ---------- sem conexao com copia ---------- */
  reset();
  await openApp(page, h);
  await page.waitForSelector(".dn-agora__strip", { timeout: 8_000 });
  await page.waitForTimeout(1_600); // a copia grava 1 s depois da ultima leitura
  S.offline = true;
  await openApp(page, h, { keepStorage: true });
  await h.step("v2 sem conexao com copia", async () => {
    await page.waitForTimeout(200);
    a = await readAgora(page);
    h.check("copia na hora, sem esqueleto", a.strip === "3 lojas vendendo" && a.skeleton === 0, JSON.stringify([a.strip, a.skeleton]));
    await page.waitForSelector(".dn-offline", { timeout: 20_000 }).catch(() => undefined);
    a = await readAgora(page);
    h.check("faixa Sem conexao com a hora", /^Sem conexão: mostrando \d\d:\d\d$/.test(a.offline ?? ""), a.offline);
    h.check("nunca a tela de entrar", !(await page.locator("form input[type=password]").count()));
    h.check("faixa sem acao sem conexao", a.stripAction === null, a.stripAction);
  });
  await h.shot("6-sem-conexao");
  S.offline = false;

  /* ---------- pausa com sucesso total ---------- */
  reset();
  await openApp(page, h, { url: "/dono?folha=lojas" });
  await h.step("v2 folha lojas", async () => {
    await waitSheet(page);
    await page.waitForSelector(".dn-lojas__store", { timeout: 8_000 });
    sheet = await readSheet(page);
    h.check("todas as lojas, sem lente", sheet.stores.map((s) => s.id).join(",") === "b-cas,b-sab,b-dom", sheet.stores.map((s) => s.id).join(","));
    h.check("so canais conectados", store(sheet, "b-sab").rows.map((r) => r.title).join("|") === "Loja online|iFood", store(sheet, "b-sab").rows.map((r) => r.title).join("|"));
    const first = await page.evaluate(() => document.querySelector(".dn-sheet__page button")?.innerText.trim());
    h.check("Pausar todas as lojas e a primeira acao", first === "Pausar todas as lojas", first);
  });
  await h.shot("7-folha-lojas");
  await h.step("v2 folha de pausa", async () => {
    await page.locator("#dn-loja-b-cas .dn-lojas__acts button", { hasText: "Pausar" }).click();
    await page.waitForTimeout(500);
    sheet = await readSheet(page);
    h.check("titulo da pausa", sheet.title === "Pausar a Caseritta", sheet.title);
    h.check("canais abertos ja marcados", sheet.chips.map((c) => `${c.label}:${c.on}`).join("|") === "Loja online:true|iFood:true|99Food:true", JSON.stringify(sheet.chips));
    h.check("linha do que continua", sheet.keep === "Balcão e salão continuam. O que já entrou segue até o fim.", sheet.keep);
    h.check("prazos com Ate fechar hoje", sheet.durations.map((d) => d.label).join("|") === "30 min|1 hora|2 horas|Até fechar hoje" && sheet.durations[1].on, JSON.stringify(sheet.durations));
    h.check("frase exata do botao", sheet.go === `Pausar 3 canais até ${untilText(nowMs() + 60 * 60_000)}`, sheet.go);
    await page.locator('.dn-chips[role="group"] .dn-chip', { hasText: "99Food" }).click();
    sheet = await readSheet(page);
    h.check("botao acompanha a escolha", sheet.go === `Pausar 2 canais até ${untilText(nowMs() + 60 * 60_000)}`, sheet.go);
    await page.locator('.dn-chips[role="radiogroup"] .dn-chip', { hasText: "Até fechar hoje" }).click();
    sheet = await readSheet(page);
    h.check("ate fechar hoje", sheet.go === "Pausar 2 canais até fechar hoje", sheet.go);
    await page.locator('.dn-chips[role="radiogroup"] .dn-chip', { hasText: "1 hora" }).click();
  });
  await h.shot("8-folha-pausa");
  await h.step("v2 pausa com sucesso", async () => {
    mark = WRITES.length;
    // Toque duplo de verdade: os dois cliques na MESMA tarefa, antes de o React redesenhar.
    await page.evaluate(() => {
      const button = document.querySelector(".dn-lojas__go");
      button?.click();
      button?.click();
    });
    await page.waitForSelector(".dn-lojas__result", { timeout: 8_000 });
    await page.waitForTimeout(600);
    const writes = lastWrites(mark);
    h.check("UMA chamada mesmo com toque duplo", writes.length === 1, show(writes));
    h.check("corpo exato (D1: so os canais escolhidos)", writes[0]?.kind === "pause" && JSON.stringify(writes[0].body) === JSON.stringify({ storeIds: ["b-cas"], channels: ["online", "ifood"], minutes: 60 }), show(writes));
    h.check("com chave de intencao", Boolean(writes[0]?.key), String(writes[0]?.key));
    sheet = await readSheet(page);
    h.check("voltou para a lista", sheet.title === "Lojas", sheet.title);
    h.check("retorno no topo com Desfazer", /^2 canais em pausa até/.test(sheet.result ?? "") && sheet.resultAction === "Desfazer", JSON.stringify([sheet.result, sheet.resultAction]));
    h.check("cada canal confirma na linha", row(sheet, "b-cas", "Loja online")?.detail?.startsWith("Em pausa até") && row(sheet, "b-cas", "iFood")?.detail?.startsWith("Em pausa até"), JSON.stringify(store(sheet, "b-cas")?.rows));
    h.check("99Food nao foi junto", row(sheet, "b-cas", "99Food")?.detail?.startsWith("Vendendo"), JSON.stringify(row(sheet, "b-cas", "99Food")));
    h.check("quem pausou", row(sheet, "b-cas", "iFood")?.detail?.includes("por você"), row(sheet, "b-cas", "iFood")?.detail);
    h.check("sem releitura da lista depois de escrever", h.requests.filter((r) => r.startsWith("/api/owner/stores") && !r.includes("pause")).length <= 1, h.requests.join(" "));
  });
  await h.shot("9-pausa-ok");

  /* ---------- falha parcial e nova tentativa ---------- */
  await h.step("v2 pausa parcial e nova tentativa", async () => {
    S.failNext = { channel: "ifood", message: "O iFood recusou agora. Tente de novo." };
    await page.locator("#dn-loja-b-sab .dn-lojas__acts button", { hasText: "Pausar" }).click();
    await page.waitForTimeout(500);
    mark = WRITES.length;
    await page.locator(".dn-lojas__go").click();
    await page.waitForSelector(".dn-lojas__result", { timeout: 8_000 });
    await page.waitForTimeout(600);
    sheet = await readSheet(page);
    const failed = row(sheet, "b-sab", "iFood");
    h.check("erro na linha do canal", failed?.detail?.startsWith("iFood não pausou") && failed.detail.includes("O iFood recusou agora"), failed?.detail);
    h.check("Tentar de novo na linha", failed?.action === "Tentar de novo", failed?.action);
    h.check("o resto ficou pausado", row(sheet, "b-sab", "Loja online")?.detail?.startsWith("Em pausa até"), row(sheet, "b-sab", "Loja online")?.detail);
    const firstKey = WRITES[mark]?.key;
    await page.locator("#dn-loja-b-sab .dn-row", { hasText: "iFood" }).locator(".dn-row__trail button").click();
    await page.waitForTimeout(800);
    const retry = lastWrites(mark + 1);
    h.check("nova tentativa so com o iFood e chave NOVA", retry.length === 1 && JSON.stringify(retry[0].body.channels) === '["ifood"]' && retry[0].key !== firstKey, show(retry));
    sheet = await readSheet(page);
    h.check("iFood pausado depois da nova tentativa", row(sheet, "b-sab", "iFood")?.detail?.startsWith("Em pausa até"), row(sheet, "b-sab", "iFood")?.detail);
  });
  await h.shot("10-pausa-parcial");

  await h.step("v2 falha de rede repete a mesma chave", async () => {
    S.abortNextWrite = true;
    mark = WRITES.length;
    await page.locator("#dn-loja-b-dom .dn-lojas__acts button", { hasText: "Pausar" }).click();
    await page.waitForTimeout(500);
    await page.locator(".dn-lojas__go").click();
    await page.waitForSelector(".dn-lojas__result", { timeout: 12_000 });
    await page.waitForTimeout(800);
    sheet = await readSheet(page);
    h.check("frase de rede no topo", sheet.result === "Sem conexão. Nada mudou.", sheet.result);
    h.check("a linha diz que nao pausou", row(sheet, "b-dom", "Loja online")?.detail?.startsWith("Loja online não pausou"), row(sheet, "b-dom", "Loja online")?.detail);
    h.check("nada ficou pausado no servidor", S.stores[2].channels.every((c) => c.state === "open"), JSON.stringify(S.stores[2].channels.map((c) => c.state)));
    await page.locator(".dn-lojas__result .dn-banner__action").click();
    await page.waitForTimeout(800);
    const writes = lastWrites(mark);
    h.check("nova tentativa com a MESMA chave", writes.length === 2 && writes[0].key === writes[1].key, show(writes));
  });
  await h.shot("11-rede-mesma-chave");

  /* ---------- reabrir e pausar de novo ---------- */
  await h.step("v2 reabrir e pausar de novo", async () => {
    mark = WRITES.length;
    await page.locator("#dn-loja-b-cas .dn-row", { hasText: "iFood" }).locator(".dn-row__trail button", { hasText: "Reabrir" }).click();
    await page.waitForTimeout(800);
    sheet = await readSheet(page);
    const reopen = lastWrites(mark);
    h.check("reabrir: um toque, sem confirmacao", reopen.length === 1 && reopen[0].kind === "reopen" && JSON.stringify(reopen[0].body) === JSON.stringify({ storeIds: ["b-cas"], channels: ["ifood"] }), show(reopen));
    h.check("retorno com Pausar de novo", sheet.result === "1 canal vendendo de novo" && sheet.resultAction === "Pausar de novo", JSON.stringify([sheet.result, sheet.resultAction]));
    h.check("canal vendendo na linha", row(sheet, "b-cas", "iFood")?.detail === "Vendendo", row(sheet, "b-cas", "iFood")?.detail);
    await page.locator(".dn-lojas__result .dn-banner__action").click();
    await page.waitForTimeout(800);
    const again = lastWrites(mark + 1);
    h.check("pausar de novo com o fim que tinha", again.length === 1 && again[0].kind === "pause" && again[0].body.minutes >= 58 && again[0].body.minutes <= 61, show(again));
    await page.waitForTimeout(10_500);
    sheet = await readSheet(page);
    h.check("desfazer some depois de 10 s", sheet.resultAction === null, String(sheet.resultAction));
  });
  await h.shot("12-reabrir");

  /* ---------- sem storesPause ---------- */
  reset({ can: { ...CAN_ALL, storesPause: false } });
  for (const key of ["online"]) Object.assign(S.stores[0].channels.find((c) => c.key === key), { state: "paused", until: at(40) });
  await openApp(page, h);
  await h.step("v2 sem permissao de pausar", async () => {
    await page.waitForSelector(".dn-agora__strip", { timeout: 8_000 });
    a = await readAgora(page);
    h.check("faixa sem Reabrir", a.stripAction === null && a.strip.startsWith("Loja online da Caseritta em pausa"), JSON.stringify([a.strip, a.stripAction]));
    await page.locator(".dn-agora__strip .dn-banner__main").click();
    await waitSheet(page);
    await page.waitForSelector(".dn-lojas__store", { timeout: 8_000 });
    sheet = await readSheet(page);
    h.check("so para ver: nota e nenhum botao", sheet.notes.includes("Pausar e reabrir pede a permissão de cuidar das lojas.") && sheet.stores.every((s) => s.buttons.length === 0 && s.rows.every((r) => !r.action)), JSON.stringify(sheet.stores.map((s) => [s.buttons, s.rows.map((r) => r.action)])));
  });
  await h.shot("13-sem-permissao");
}
