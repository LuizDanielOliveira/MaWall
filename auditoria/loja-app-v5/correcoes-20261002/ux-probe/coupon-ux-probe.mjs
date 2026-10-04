#!/usr/bin/env node
/**
 * SONDA DE UX DO CUPOM (revisor de UX, onda R0, 02/10/2026) — descartavel.
 *
 * Reaproveita a infraestrutura do gate de navegador da loja (ambiente
 * deterministico, dubles de cardapio/cotacao/pedido, servidor de producao da
 * loja, Chromium) e acrescenta uma camada de conta de cliente mais rica que a
 * do percurso de regressao: dois cupons de 1o pedido (BEMVINDO10 30% e
 * 10DO10 15%, como na loja "design"), conta ja logada ao abrir, recusa no
 * envio com e sem motivo, falha de rede na recotacao do login, corrida de
 * cotacoes. Em cada ponto de decisao tira foto 390x844 CLARO e ESCURO do
 * MESMO estado, e registra o que a tela disse (regiao viva, alertas, toasts) e
 * onde ficou o foco.
 *
 * Rodar pelo PowerShell com o Node portatil:
 *   node coupon-ux-probe.mjs [--scenario=<id>] [--dist=<pasta>]
 */
import { mkdtemp, cp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = "C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os";
const q = await import(pathToFileURL(`${REPO}/scripts/check-menu-browser-quality.mjs`).href);
const w = await import(pathToFileURL(`${REPO}/scripts/check-web-browser-quality.mjs`).href);
const { createSpaServer } = await import(pathToFileURL(`${REPO}/apps/menu/serve.mjs`).href);

const SLUG = "quality-storefront";
const TOKEN = "quality-account-session-token-000000000001";
const VIEWPORT = { name: "mobile", width: 390, height: 844, deviceScaleFactor: 2 };
const WELCOME = "BEMVINDO10";
const SECOND = "10DO10";

const STORE = Object.freeze({
  ...q.STORE_FIXTURE,
  fulfillment: { pickup: true, delivery: true },
  capabilities: {
    coupon: true,
    addressMap: false,
    couponsList: true,
    customerLogin: true,
    customerPasswordLogin: true,
    customerOtpLogin: false,
    couponConfirmation: true,
  },
  requireCustomerAccountBeforePayment: true,
  captcha: { provider: "turnstile", siteKey: "quality-turnstile-site-key" },
  welcomeCoupon: {
    code: WELCOME,
    headline: "30% no primeiro pedido",
    percentOff: 30,
    amountOffCents: null,
    minSubtotalCents: 0,
    endsAt: null,
    firstOrderOnly: true,
  },
});

const COUPONS = [
  { code: WELCOME, headline: "30% no primeiro pedido", description: "Para quem pede pela primeira vez nesta loja.", percentOff: 30, isWelcome: true, firstOrderOnly: true },
  { code: SECOND, headline: "15% OFF no 1º pedido", description: "Primeira compra pelo site.", percentOff: 15, isWelcome: false, firstOrderOnly: true },
];

/** O servidor de contas dublado (viaja por toString). */
function uxAccountServer(spec) {
  const gate = globalThis.__menuGate;
  const inner = globalThis.fetch;
  const REF = "account:v1:00000000-0000-4000-8000-0000000c0ffe";
  const ledger = { quotes: [], orders: [], auth: [], couponLists: [], me: 0, sequence: 0 };
  gate.account = ledger;
  const nativeTimeout = globalThis.setTimeout;
  const wait = (ms) => new Promise((done) => nativeTimeout(done, ms));
  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  const header = (init, name) => {
    const headers = init.headers ?? {};
    if (typeof headers.get === "function") return headers.get(name);
    const found = Object.entries(headers).find(([key]) => key.toLowerCase() === name.toLowerCase());
    return found ? found[1] : null;
  };
  const bearerOf = (init) => header(init, "authorization") === `Bearer ${spec.token}`;
  const couponOfToken = (token) => {
    if (typeof token !== "string") return null;
    const at = token.indexOf("+coupon:");
    return at === -1 ? null : token.slice(at + "+coupon:".length) || null;
  };
  const normalize = (value) =>
    typeof value === "string"
      ? value.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, "").toUpperCase().slice(0, 32)
      : "";
  let signedIn = Boolean(spec.signedInAtStart);
  if (spec.signedInAtStart) {
    try { sessionStorage.setItem(`shop:account-session:v1:${spec.slug}`, spec.token); } catch { /* sem storage */ }
  }
  let failAuthorizedQuotes = spec.failAuthorizedQuotes ?? 0;
  let submitRefusals = spec.submitRefusals ?? 0;

  globalThis.turnstile = {
    render(_element, options) {
      nativeTimeout(() => options.callback("quality-turnstile-proof-0001"), 40);
      return "quality-turnstile-widget";
    },
    remove() {},
  };

  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url, location.href);
    if (!url.pathname.includes("/public/v1/")) return inner(input, init);
    const method = String(init.method || "GET").toUpperCase();
    const path = url.pathname.slice(url.pathname.indexOf("/public/v1/"));
    const authorized = bearerOf(init) && signedIn;

    if (method === "POST" && /\/auth\/password\/(register|login)$/.test(path)) {
      const kind = path.endsWith("/register") ? "register" : "login";
      ledger.auth.push({ kind, at: ++ledger.sequence });
      await wait(180);
      signedIn = true;
      return json({
        sessionToken: spec.token,
        account: { customerContextRef: REF, name: null, phoneMasked: "(11) 9****-4321", since: "2026-10-01T18:24:14.000Z" },
      });
    }
    if (method === "GET" && /\/me$/.test(path)) {
      ledger.me += 1;
      if (!authorized) return json({ code: "CUSTOMER_SESSION_REQUIRED" }, 401);
      await wait(120);
      return json({
        customerContextRef: REF,
        name: "Luiz Teste",
        phoneMasked: "(11) 9****-4321",
        since: "2026-10-01T18:24:14.000Z",
        preferredBranchSlug: null,
        loyalty: null,
        addresses: [],
        phone: "+5511987654321",
      });
    }
    if (method === "GET" && /\/coupons$/.test(path)) {
      ledger.couponLists.push({ authorized, at: ++ledger.sequence });
      await wait(60);
      const coupons = spec.coupons.map((coupon) => {
        const row = {
          code: coupon.code,
          headline: coupon.headline,
          description: coupon.description,
          type: "PERCENT",
          percentOff: coupon.percentOff,
          amountOffCents: null,
          minSubtotalCents: 0,
          appliesToPickup: true,
          appliesToDelivery: true,
          endsAt: null,
          isWelcome: coupon.isWelcome,
          firstOrderOnly: coupon.firstOrderOnly,
        };
        if (authorized && spec.eligibility) row.eligibility = spec.eligibility[coupon.code] ?? "ELIGIBLE";
        return row;
      });
      return json({ coupons });
    }
    if (method === "POST" && path.endsWith("/quote")) {
      const body = JSON.parse(String(init.body ?? "{}"));
      const entry = {
        at: ++ledger.sequence,
        authorized,
        fulfillment: body.fulfillment ?? null,
        couponCode: body.couponCode ?? null,
        answeredAt: null,
        applied: null,
        reason: null,
        status: 200,
      };
      ledger.quotes.push(entry);
      const authorizedCount = ledger.quotes.filter((quote) => quote.authorized).length;
      let delayMs = spec.quoteDelayMs;
      if (authorized && spec.authorizedDelays?.length) delayMs = spec.authorizedDelays[(authorizedCount - 1) % spec.authorizedDelays.length];
      if (!authorized && !body.couponCode && spec.anonNoCouponDelayMs) delayMs = spec.anonNoCouponDelayMs;
      await wait(delayMs);
      if (authorized && failAuthorizedQuotes > 0) {
        failAuthorizedQuotes -= 1;
        entry.answeredAt = ++ledger.sequence;
        entry.status = 503;
        return json({ code: "SERVICE_UNAVAILABLE", message: "Tente de novo." }, 503);
      }
      const response = await inner(input, init);
      const quote = await response.json();
      const listed = spec.coupons.some((coupon) => coupon.code === normalize(body.couponCode));
      if (authorized && spec.quoteRefusal && body.couponCode && listed) {
        quote.coupon = { applied: false, code: null, discountCents: 0, rule: null, reason: spec.quoteRefusal };
        quote.quoteToken = String(quote.quoteToken).replace(/\+coupon:.*$/, "");
        quote.totals = { ...quote.totals, discountCents: 0, totalCents: quote.totals.subtotalCents + quote.totals.feeCents };
      }
      entry.answeredAt = ++ledger.sequence;
      entry.applied = Boolean(quote.coupon?.applied);
      entry.reason = quote.coupon?.reason ?? null;
      return json(quote);
    }
    if (method === "POST" && path.endsWith("/orders")) {
      const body = JSON.parse(String(init.body ?? "{}"));
      const tokenCoupon = couponOfToken(body.quoteToken);
      const record = {
        at: ++ledger.sequence,
        authorized,
        quoteToken: body.quoteToken ?? null,
        tokenCoupon,
        hasConfirmedField: Object.prototype.hasOwnProperty.call(body, "confirmedCouponCode"),
        confirmedCouponCode: body.confirmedCouponCode ?? null,
        idempotencyKey: header(init, "idempotency-key"),
        status: null,
        couponReason: null,
      };
      ledger.orders.push(record);
      await wait(150);
      if (spec.forceStale > 0 && tokenCoupon) {
        spec.forceStale -= 1;
        record.status = 422;
        record.couponReason = "QUOTE_STALE";
        return json({ code: "PUBLIC_COUPON_UNAVAILABLE", message: "Este cupom precisa ser conferido de novo.", couponReason: "QUOTE_STALE" }, 422);
      }
      if (record.hasConfirmedField && normalize(record.confirmedCouponCode) !== normalize(tokenCoupon ?? "")) {
        record.status = 422;
        record.couponReason = "QUOTE_STALE";
        return json({ code: "PUBLIC_COUPON_UNAVAILABLE", message: "Este cupom precisa ser conferido de novo.", couponReason: "QUOTE_STALE" }, 422);
      }
      if (tokenCoupon && submitRefusals > 0) {
        submitRefusals -= 1;
        record.status = 422;
        record.couponReason = spec.submitReason ?? null;
        const answer = { code: "PUBLIC_COUPON_UNAVAILABLE", message: "Este cupom não está disponível para este pedido." };
        if (spec.submitReason) answer.couponReason = spec.submitReason;
        return json(answer, 422);
      }
      const response = await inner(input, init);
      record.status = response.status;
      return response;
    }
    return inner(input, init);
  };
}

/** O que a tela disse e onde o foco esteve (viaja por toString). */
function uxRecorder() {
  const log = [];
  const state = { log, maxToasts: 0 };
  globalThis.__ux = state;
  const t0 = performance.now();
  const last = new WeakMap();
  const now = () => Math.round(performance.now() - t0);
  const clean = (value) => (value ?? "").replace(/\s+/g, " ").trim();
  const desc = (element) => {
    if (!(element instanceof Element)) return String(element);
    const tag = element.tagName.toLowerCase();
    const cls = typeof element.className === "string" && element.className.trim() ? "." + element.className.trim().split(/\s+/).slice(0, 3).join(".") : "";
    const name = element.getAttribute("aria-label") || clean(element.textContent).slice(0, 90);
    return `${tag}${cls} "${name}"`;
  };
  const liveOf = (node) => (node instanceof Element ? node : node?.parentElement)?.closest?.("[aria-live],[role=status],[role=alert]") ?? null;
  const scan = (container, inserted) => {
    if (!container) return;
    const text = clean(container.textContent);
    if (last.get(container) === text) return;
    last.set(container, text);
    if (!text) return;
    const role = container.getAttribute("role") || "(aria-live)";
    log.push({ t: now(), kind: "live", role, live: container.getAttribute("aria-live") ?? null, inserted, where: desc(container).slice(0, 70), text: text.slice(0, 260) });
  };
  const start = () => {
    new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === "characterData") { scan(liveOf(record.target), false); continue; }
        scan(liveOf(record.target), false);
        for (const node of record.addedNodes) {
          if (!(node instanceof Element)) continue;
          if (node.matches("[aria-live],[role=status],[role=alert]")) scan(node, true);
          node.querySelectorAll("[aria-live],[role=status],[role=alert]").forEach((inner) => scan(inner, true));
          const toast = node.matches(".shop-toast") ? node : node.querySelector(".shop-toast");
          if (toast) log.push({ t: now(), kind: "toast", text: clean(toast.textContent).slice(0, 200) });
        }
      }
      const toasts = document.querySelectorAll(".shop-toast:not(.is-leaving)").length;
      if (toasts > state.maxToasts) state.maxToasts = toasts;
    }).observe(document.documentElement, { subtree: true, childList: true, characterData: true });
    document.addEventListener("focusin", (event) => log.push({ t: now(), kind: "focus", target: desc(event.target) }), true);
  };
  if (document.documentElement) start();
  else document.addEventListener("readystatechange", start, { once: true });
}

/** A foto do estado: texto que importa, foco, contraste. */
function screenFacts() {
  const clean = (value) => (value ?? "").replace(/\s+/g, " ").trim();
  const text = (selector) => { const el = document.querySelector(selector); return el ? clean(el.textContent) : null; };
  const all = (selector) => [...document.querySelectorAll(selector)].map((el) => clean(el.textContent));
  const desc = (element) => {
    if (!(element instanceof Element)) return String(element);
    const tag = element.tagName.toLowerCase();
    const cls = typeof element.className === "string" && element.className.trim() ? "." + element.className.trim().split(/\s+/).slice(0, 3).join(".") : "";
    const name = element.getAttribute("aria-label") || clean(element.textContent).slice(0, 90);
    return `${tag}${cls} "${name}"`;
  };
  const submit = document.querySelector(".shop-bar button");
  return {
    screen: document.querySelector("[data-screen]")?.getAttribute("data-screen") ?? null,
    step: document.querySelector("[data-checkout-step]")?.getAttribute("data-checkout-step") ?? null,
    discountRow: text(".shop-co__row.is-discount") ?? text(".shop-cart__discount"),
    totalRow: text(".shop-co__row.is-total"),
    barButtons: [...document.querySelectorAll(".shop-bar button")].map((b) => ({ text: clean(b.textContent), type: b.type, disabled: b.disabled })),
    chip: text(".shop-coupon-chip"),
    refusalCards: all(".shop-coupon-refusal"),
    fix: text(".shop-coupon-refusal__fix"),
    notes: all(".shop-co__discount .shop-note, .shop-co__discount .shop-field__hint"),
    errors: all(".shop-co__error, .shop-error, .shop-bar [role=alert], .shop-co [role=alert]:not(.shop-sr)"),
    shellLive: text("span.shop-sr[role='status'][aria-live='polite']"),
    toasts: all(".shop-toast"),
    focus: desc(document.activeElement),
    submitPresent: Boolean(submit),
  };
}

/** Contraste WCAG dos textos novos, no tema atual (viaja por toString). */
function contrastFacts(selectors) {
  const parse = (value) => {
    if (!value) return null;
    let m = value.match(/^rgba?\(([^)]+)\)$/);
    if (m) { const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; }
    m = value.match(/^color\(srgb ([^)]+)\)$/);
    if (m) { const p = m[1].split(/[ /]+/).filter(Boolean).map(Number); return { r: p[0] * 255, g: p[1] * 255, b: p[2] * 255, a: p.length > 3 ? p[3] : 1 }; }
    return null;
  };
  const over = (top, bottom) => ({ r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1 });
  const background = (element) => {
    const layers = [];
    for (let node = element; node; node = node.parentElement) {
      const color = parse(getComputedStyle(node).backgroundColor);
      if (color && color.a > 0) { layers.push(color); if (color.a >= 1) break; }
    }
    let result = { r: 255, g: 255, b: 255, a: 1 };
    for (const layer of layers.reverse()) result = over(layer, result);
    return result;
  };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const out = {};
  for (const selector of selectors) {
    const element = document.querySelector(selector);
    if (!element) continue;
    const style = getComputedStyle(element);
    const bg = background(element);
    let fg = parse(style.color);
    if (!fg) continue;
    fg = over({ ...fg, a: fg.a * Number(style.opacity || 1) }, bg);
    // opacidade de ancestrais (o cartao apagado)
    let opacity = 1;
    for (let node = element.parentElement; node; node = node.parentElement) opacity *= Number(getComputedStyle(node).opacity || 1);
    if (opacity < 1) fg = over({ ...fg, a: opacity }, bg);
    const [l1, l2] = [lum(fg), lum(bg)].sort((a, b) => b - a);
    out[selector] = { ratio: Math.round(((l1 + 0.05) / (l2 + 0.05)) * 100) / 100, size: style.fontSize, weight: style.fontWeight, color: style.color, text: (element.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 60) };
  }
  return out;
}

const CONTRAST_SELECTORS = [
  ".shop-coupon-refusal__badge",
  ".shop-coupon-refusal__why",
  ".shop-coupon-refusal__head code",
  ".shop-coupon-refusal__remove",
  ".shop-coupon-refusal.is-pending .shop-coupon-refusal__badge",
  ".shop-coupons__reason",
  ".shop-coupons__subhead",
  ".shop-coupons__card.is-ineligible h2",
  ".shop-coupons__card.is-ineligible .shop-coupons__conditions",
  ".shop-coupons__card.is-ineligible .shop-coupons__until",
  ".shop-coupons__card.is-ineligible code",
];

const scenarios = [
  {
    id: "A1-novo-popup-cadastro",
    title: "Aparelho novo, sem conta: cupom do pop-up, sacola com desconto, checkout exige conta, CADASTRO, pedido com o cupom",
    spec: { account: "new" },
    async drive(ctx) {
      await ctx.welcomeEntry({ shotPopup: true });
      await ctx.bagWithDiscount("A1-02-sacola-desconto");
      await ctx.toAccountGate("A1-03-conta-exigida");
      await ctx.auth("register", "A1-04-pos-cadastro");
      await ctx.toReview("A1-05-revisao");
      await ctx.submit("A1-06-confirmacao");
    },
    expect: "coupon",
  },
  {
    id: "A2-novo-cupons-login",
    title: "Aparelho novo, sem conta: cupom da tela Cupons, LOGIN (conta sem pedido) no checkout, pedido com o cupom",
    spec: { account: "new" },
    async drive(ctx) {
      await ctx.couponsEntry("A2-01-cupons-anonimo");
      await ctx.bagWithDiscount("A2-02-sacola-desconto");
      await ctx.toAccountGate(null);
      await ctx.auth("login", "A2-03-pos-login");
      await ctx.toReview("A2-04-revisao");
      await ctx.submit("A2-05-confirmacao");
    },
    expect: "coupon",
  },
  {
    id: "A3-novo-corrida",
    title: "Corrida: cotacao anonima SEM cupom lenta (900 ms) chega depois da com cupom; depois do cadastro, duas cotacoes com a conta respondem fora de ordem (900/150 ms)",
    spec: { account: "new", anonNoCouponDelayMs: 900, authorizedDelays: [900, 150] },
    async drive(ctx) {
      // sacola aberta ANTES de escolher o cupom: nasce uma cotacao sem cupom
      await ctx.session.waitFor(".shop-welcome__later", 12_000);
      await ctx.session.tap(".shop-welcome__later");
      await q.waitForCondition(ctx.cdp, () => !document.querySelector(".shop-welcome"), null, 5_000, "pop-up fechado");
      await ctx.session.tap(".shop-card__add");
      await ctx.session.tap(".shop-orderbar__btn");
      await ctx.session.waitFor(".shop-cart .shop-order__cta", 10_000);
      await q.evaluate(ctx.cdp, () => { history.back(); return true; });
      await ctx.session.waitFor(".shop-tabbar", 10_000);
      await ctx.session.tapByText(".shop-tabbar a, .shop-tabbar button", "Cupons");
      await ctx.session.waitFor(".shop-coupons__card", 10_000);
      await ctx.session.tapByLabel(".shop-coupons__actions button", `Aplicar ${WELCOME}`);
      await ctx.session.waitFor(".shop-cart .shop-order__cta", 10_000);
      await ctx.pause(1_300);
      await ctx.bagWithDiscount("A3-01-sacola-apos-corrida");
      await ctx.toAccountGate(null);
      await ctx.auth("register", "A3-02-pos-cadastro-corrida", { sampleMs: 1_400 });
      await ctx.toReview("A3-03-revisao");
      await ctx.submit("A3-04-confirmacao");
    },
    expect: "coupon",
  },
  {
    id: "A3b-anonima-sem-cupom-chega-depois",
    title: "Corrida anonima: a cotacao SEM cupom (item adicionado) demora 950 ms; a pessoa aplica o cupom na lista antes dela voltar; a resposta velha nao pode apagar o desconto",
    spec: { account: "new", anonNoCouponDelayMs: 950 },
    async drive(ctx) {
      await ctx.session.waitFor(".shop-welcome__later", 12_000);
      await ctx.session.tap(".shop-welcome__later");
      await q.waitForCondition(ctx.cdp, () => !document.querySelector(".shop-welcome"), null, 5_000, "pop-up fechado");
      await ctx.session.tap(".shop-card__add");
      await ctx.session.tap(".shop-orderbar__btn");
      await ctx.session.waitFor(".shop-cart .shop-co__couponopen", 10_000);
      await ctx.session.tap(".shop-cart .shop-co__couponopen");
      await ctx.session.fill(".shop-cart .shop-catalog-coupon__form input", WELCOME);
      await ctx.session.tap(".shop-cart .shop-catalog-coupon__form button[type='submit']");
      ctx.record("raceAtApply", await q.evaluate(ctx.cdp, () => globalThis.__menuGate.account.quotes.map((x) => `${x.at}>${x.answeredAt ?? "..."} ${x.couponCode ?? "-"}`)));
      await ctx.pause(1_500);
      ctx.record("bagAfterLateAnswer", await ctx.facts());
      ctx.record("anonQuotes", await q.evaluate(ctx.cdp, () => globalThis.__menuGate.account.quotes.map((x) => `${x.at}>${x.answeredAt} ${x.couponCode ?? "-"} ${x.applied}`)));
      await ctx.shot("A3b-01-sacola-depois-da-resposta-velha", ".shop-cart__coupon");
      await ctx.toAccountGate(null);
      await ctx.auth("register", null);
      await ctx.toReview(null);
      await ctx.submit(null);
    },
    expect: "coupon",
  },
  {
    id: "A4-novo-recarrega",
    title: "Aparelho novo: cupom do pop-up, sacola com desconto, a aba RECARREGA na sacola — o que a tela mostra enquanto confere de novo",
    spec: { account: "new", reload: true, quoteDelayMs: 700 },
    async drive(ctx) {
      await ctx.welcomeEntry({});
      await ctx.bagWithDiscount(null);
      await ctx.cdp.send("Page.reload", { ignoreCache: true });
      await ctx.session.waitFor(".shop-cart .shop-order__cta, .shop-card__add", 12_000);
      if (!(await ctx.session.visible(".shop-cart"))) await ctx.session.tap(".shop-orderbar__btn");
      await ctx.session.waitFor(".shop-cart .shop-order__cta", 10_000);
      ctx.record("justAfterReload", await ctx.facts());
      ctx.record("contrastPendingLight", await ctx.contrast("light"));
      ctx.record("contrastPendingDark", await ctx.contrast("dark"));
      await ctx.shot("A4-01-sacola-recarregada-conferindo", ".shop-cart__coupon");
      await q.waitForCondition(ctx.cdp, () => Boolean(document.querySelector(".shop-cart__discount")), null, 8_000, "desconto depois de recarregar").catch(() => null);
      await ctx.pause(200);
      ctx.record("settledAfterReload", await ctx.facts());
      ctx.record("reloadLog", await q.evaluate(ctx.cdp, () => globalThis.__ux.log.filter((e) => e.kind !== "focus").map((e) => `${e.kind}${e.inserted ? "+" : ""}:${e.text}`)));
      await ctx.shot("A4-02-sacola-recarregada-aplicado", ".shop-cart__coupon");
      await ctx.toAccountGate(null);
      await ctx.auth("register", null);
      await ctx.toReview(null);
      await ctx.submit("A4-03-confirmacao");
    },
    expect: "coupon",
  },
  {
    id: "B1-conta-antiga-cupons",
    title: "Conta que ja pediu, logada: tela Cupons mostra os dois cupons de 1o pedido apagados, com o motivo e sem Aplicar; codigo digitado no topo",
    spec: { account: "returning", signedInAtStart: true, eligibility: { [WELCOME]: "FIRST_ORDER_USED", [SECOND]: "FIRST_ORDER_USED" }, quoteRefusal: "FIRST_ORDER_ONLY" },
    async drive(ctx) {
      await ctx.waitSignedIn();
      await ctx.session.waitFor(".shop-welcome .shop-action", 12_000).then(() => ctx.shot("B1-00-popup-para-conta-antiga")).catch(() => ctx.note("popup", "nao apareceu para a conta logada"));
      if (await ctx.session.visible(".shop-welcome__later")) {
        await ctx.session.tap(".shop-welcome__later");
        await q.waitForCondition(ctx.cdp, () => !document.querySelector(".shop-welcome"), null, 5_000, "pop-up fechado");
      }
      await ctx.session.tapByText(".shop-tabbar a, .shop-tabbar button", "Cupons");
      await ctx.session.waitFor(".shop-coupons__card", 10_000);
      await q.waitForCondition(ctx.cdp, () => document.querySelectorAll(".shop-coupons__card.is-ineligible").length >= 1, null, 6_000, "cupons apagados").catch(() => null);
      await ctx.pause(300);
      await ctx.shot("B1-01-cupons-conta-antiga", ".shop-coupons__spent");
      ctx.record("couponsScreen", await q.evaluate(ctx.cdp, () => ({
        heading: document.querySelector(".shop-coupons__header")?.textContent?.replace(/\s+/g, " ").trim(),
        subhead: document.querySelector(".shop-coupons__subhead")?.textContent?.trim() ?? null,
        cards: [...document.querySelectorAll(".shop-coupons__card")].map((card) => ({
          ineligible: card.classList.contains("is-ineligible"),
          eligibility: card.getAttribute("data-eligibility"),
          headline: card.querySelector("h2")?.textContent?.trim(),
          reason: card.querySelector(".shop-coupons__reason")?.textContent?.trim() ?? null,
          buttons: [...card.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent.trim()),
        })),
        bottom: document.querySelector(".shop-coupons__cart")?.textContent?.trim() ?? null,
        disclaimer: document.querySelector(".shop-coupons__disclaimer")?.textContent?.trim() ?? null,
      })));
      ctx.record("contrastLight", await ctx.contrast("light"));
      ctx.record("contrastDark", await ctx.contrast("dark"));
      // digita o codigo que a lista ja sabe que nao vale (sacola vazia)
      await ctx.session.fill(".shop-coupons__entry input", WELCOME);
      await ctx.session.tap(".shop-coupons__entry button[type='submit']");
      await ctx.pause(700);
      await ctx.shot("B1-02-cupons-digitado-sacola-vazia");
      ctx.record("afterTypedEmptyBag", await q.evaluate(ctx.cdp, () => ({
        notices: [...document.querySelectorAll(".shop-coupons__notice")].map((n) => n.textContent.trim()),
        bottom: document.querySelector(".shop-coupons__cart")?.textContent?.trim() ?? null,
        refusal: document.querySelector(".shop-coupon-refusal")?.textContent?.replace(/\s+/g, " ").trim() ?? null,
        toasts: [...document.querySelectorAll(".shop-toast")].map((t) => t.textContent.trim()),
      })));
      // "Conferir na sacola" com o item: o que a sacola diz
      await ctx.session.tapByText(".shop-tabbar a, .shop-tabbar button", "Cardápio");
      await ctx.session.waitFor(".shop-card__add", 10_000);
      await ctx.session.tap(".shop-card__add");
      await ctx.session.tap(".shop-orderbar__btn");
      await ctx.session.waitFor(".shop-cart .shop-order__cta", 10_000);
      await q.waitForCondition(ctx.cdp, () => Boolean(document.querySelector(".shop-cart .shop-coupon-refusal:not(.is-pending)")), null, 6_000, "recusa na sacola").catch(() => null);
      await ctx.pause(300);
      await ctx.shot("B1-03-sacola-depois-do-digitado", ".shop-cart__coupon");
      ctx.record("bag", await ctx.facts());
    },
    expect: "none",
  },
  {
    id: "B2-conta-antiga-digita-na-sacola",
    title: "Conta que ja pediu, logada: digita BEMVINDO10 na sacola — ve o motivo, nunca 'aplicado'; depois Remover",
    spec: { account: "returning", signedInAtStart: true, eligibility: { [WELCOME]: "FIRST_ORDER_USED", [SECOND]: "FIRST_ORDER_USED" }, quoteRefusal: "FIRST_ORDER_ONLY" },
    async drive(ctx) {
      await ctx.waitSignedIn();
      await ctx.dismissWelcome();
      await ctx.session.tap(".shop-card__add");
      await ctx.session.tap(".shop-orderbar__btn");
      await ctx.session.waitFor(".shop-cart .shop-co__couponopen", 10_000);
      await ctx.session.tap(".shop-cart .shop-co__couponopen");
      await ctx.session.fill(".shop-cart .shop-catalog-coupon__form input", WELCOME);
      await ctx.focusTo(".shop-cart .shop-catalog-coupon__form button[type='submit']");
      await ctx.session.tap(".shop-cart .shop-catalog-coupon__form button[type='submit']");
      await q.waitForCondition(ctx.cdp, () => Boolean(document.querySelector(".shop-cart .shop-coupon-refusal")), null, 6_000, "recusa na sacola");
      await ctx.pause(300);
      ctx.record("afterApply", await ctx.facts());
      await ctx.shot("B2-01-sacola-recusa-digitado", ".shop-cart__coupon");
      ctx.record("contrastLight", await ctx.contrast("light"));
      ctx.record("contrastDark", await ctx.contrast("dark"));
      await ctx.session.tap(".shop-cart .shop-coupon-refusal__remove");
      await ctx.pause(500);
      ctx.record("afterRemove", await ctx.facts());
      await ctx.shot("B2-02-sacola-apos-remover", ".shop-cart__coupon");
    },
    expect: "none",
  },
  {
    id: "B3-anonimo-aplica-login-conta-antiga",
    title: "Visitante aplica BEMVINDO10 (pop-up), sacola com desconto, LOGIN numa conta que ja pediu: recusa antes de Fazer pedido; toca Fazer pedido; 'Remover cupom e fazer o pedido'",
    spec: { account: "returning", eligibility: { [WELCOME]: "FIRST_ORDER_USED", [SECOND]: "FIRST_ORDER_USED" }, quoteRefusal: "FIRST_ORDER_ONLY" },
    async drive(ctx) {
      await ctx.welcomeEntry({});
      await ctx.bagWithDiscount("B3-01-sacola-desconto-anonimo");
      await ctx.toAccountGate(null);
      await ctx.auth("login", "B3-02-pos-login-pagar");
      await ctx.toReview("B3-03-revisao-recusa", ".shop-co__discount");
      ctx.record("contrastLight", await ctx.contrast("light"));
      ctx.record("contrastDark", await ctx.contrast("dark"));
      await ctx.submitExpectRemediation("B3-04-fazer-pedido-saida");
      await ctx.tapFix("B3-05-confirmacao-sem-cupom");
    },
    expect: "noCoupon",
  },
  {
    id: "B3b-recusa-retoque-e-remover",
    title: "Conta que ja pediu (login no checkout): toca Fazer pedido DUAS vezes com a recusa a vista; depois usa o 'Remover' do cartao (e nao a saida) e pede",
    spec: { account: "returning", eligibility: { [WELCOME]: "FIRST_ORDER_USED", [SECOND]: "FIRST_ORDER_USED" }, quoteRefusal: "FIRST_ORDER_ONLY" },
    async drive(ctx) {
      await ctx.welcomeEntry({});
      await ctx.bagWithDiscount(null);
      await ctx.toAccountGate(null);
      await ctx.auth("login", null);
      await ctx.toReview(null);
      await ctx.submitExpectRemediation(null);
      // segundo toque no "Fazer pedido" do rodape, com a saida ja aberta
      const logBefore = await q.evaluate(ctx.cdp, () => globalThis.__ux.log.length);
      await ctx.session.tap(".shop-bar button[type='submit']");
      await ctx.pause(600);
      ctx.record("secondTap", await q.evaluate(ctx.cdp, (from) => ({
        orders: globalThis.__menuGate.account.orders.length,
        focus: document.activeElement?.className ?? null,
        logAfter: globalThis.__ux.log.slice(from).map((e) => e.kind === "focus" ? `F:${e.target.slice(0, 60)}` : `${e.kind}:${e.text}`),
      }), logBefore));
      await ctx.shot("B3b-01-segundo-toque");
      // "Remover" do cartao (link a direita), em vez da saida
      await ctx.session.tap(".shop-co__discount .shop-coupon-refusal__remove");
      await ctx.pause(700);
      ctx.record("afterCardRemove", await ctx.facts());
      ctx.record("afterCardRemoveLog", await q.evaluate(ctx.cdp, () => globalThis.__ux.log.slice(-6)));
      await ctx.shot("B3b-02-depois-do-remover-do-cartao", ".shop-co__discount");
      await ctx.session.tap(".shop-bar button[type='submit']");
      await q.waitForCondition(ctx.cdp, () => Boolean(document.querySelector("[data-screen='tracking'], [data-screen='pix'], .shop-done2")), null, 20_000, "confirmacao sem cupom");
    },
    expect: "noCoupon",
  },
  {
    id: "B9-envio-422-quote-stale",
    title: "Cliente novo, cupom aplicado; o envio responde 422 QUOTE_STALE uma vez: a tela reconfere o cupom, diz isso, e o segundo toque pede COM o cupom",
    spec: { account: "new", forceStale: 1 },
    async drive(ctx) {
      await ctx.welcomeEntry({});
      await ctx.bagWithDiscount(null);
      await ctx.toAccountGate(null);
      await ctx.auth("register", null);
      await ctx.toReview(null);
      await ctx.session.advanceClock(4_000);
      await ctx.session.tap(".shop-bar button[type='submit']");
      await q.waitForCondition(ctx.cdp, () => globalThis.__menuGate.account.orders.length === 1 && globalThis.__menuGate.account.orders[0].status === 422, null, 10_000, "422 stale");
      await ctx.pause(150);
      ctx.record("justAfterStale", await ctx.facts());
      await ctx.shot("B9-01-stale-logo-apos", ".shop-co__discount");
      await ctx.pause(1_200);
      ctx.record("afterStaleSettled", await ctx.facts());
      ctx.record("staleLog", await q.evaluate(ctx.cdp, () => globalThis.__ux.log.slice(-10).map((e) => e.kind === "focus" ? `F:${e.target.slice(0, 60)}` : `${e.kind}${e.inserted ? "+" : ""}:${e.text}`)));
      await ctx.shot("B9-02-stale-reconferido", ".shop-co__discount");
      await ctx.session.tap(".shop-bar button[type='submit']");
      await q.waitForCondition(ctx.cdp, () => Boolean(document.querySelector("[data-screen='tracking'], [data-screen='pix'], .shop-done2")), null, 20_000, "confirmacao");
    },
    expect: "staleThenCoupon",
  },
  {
    id: "B4-envio-422-com-motivo",
    title: "Cotacao aplica (conta por senha; telefone ja pediu), envio recusa 422 FIRST_ORDER_ONLY: saida ao lado do cupom, foco nela, pedido sem cupom",
    spec: { account: "new", submitRefusals: 1, submitReason: "FIRST_ORDER_ONLY" },
    async drive(ctx) {
      await ctx.welcomeEntry({});
      await ctx.bagWithDiscount(null);
      await ctx.toAccountGate(null);
      await ctx.auth("login", null);
      await ctx.toReview("B4-01-revisao-aplicado");
      await ctx.submitExpectRemediation("B4-02-422-saida");
      await ctx.tapFix("B4-03-confirmacao-sem-cupom");
    },
    expect: "noCouponAfter422",
  },
  {
    id: "B5-envio-422-sem-motivo",
    title: "Cotacao aplica, envio recusa 422 SEM couponReason (cupom acabou entre a cotacao e o envio): frase generica, saida, pedido sem cupom",
    spec: { account: "new", submitRefusals: 1, submitReason: null },
    async drive(ctx) {
      await ctx.welcomeEntry({});
      await ctx.bagWithDiscount(null);
      await ctx.toAccountGate(null);
      await ctx.auth("register", null);
      await ctx.toReview(null);
      await ctx.submitExpectRemediation("B5-01-422-generico");
      await ctx.tapFix("B5-02-confirmacao-sem-cupom");
    },
    expect: "noCouponAfter422",
  },
  {
    id: "B6-conta-nova-logada-cupons",
    title: "Conta sem pedido, ja logada: Cupons mostra ELIGIBLE com Aplicar; aplica; pedido com desconto (sem passo de conta)",
    spec: { account: "new", signedInAtStart: true, eligibility: {} },
    async drive(ctx) {
      await ctx.waitSignedIn();
      await ctx.dismissWelcome();
      await ctx.session.tap(".shop-card__add");
      await ctx.session.tapByText(".shop-tabbar a, .shop-tabbar button", "Cupons");
      await ctx.session.waitFor(".shop-coupons__card", 10_000);
      await ctx.pause(300);
      await ctx.shot("B6-01-cupons-conta-nova");
      await ctx.session.tapByLabel(".shop-coupons__actions button", `Aplicar ${WELCOME}`);
      await ctx.session.waitFor(".shop-cart .shop-order__cta", 10_000);
      await ctx.bagWithDiscount("B6-02-sacola-desconto");
      await ctx.session.tap(".shop-cart .shop-order__cta");
      await ctx.session.waitFor(".shop-co", 10_000);
      await ctx.session.tapByText(".shop-bar button", "Continuar");
      await ctx.session.waitFor(".shop-co .shop-checkout-payment", 10_000);
      await ctx.toReview("B6-03-revisao");
      await ctx.submit("B6-04-confirmacao");
    },
    expect: "coupon",
  },
  {
    id: "B7-limite-por-cliente",
    title: "Conta logada que ja usou o cupom o maximo de vezes: lista e sacola com o motivo do limite",
    spec: { account: "returning", signedInAtStart: true, eligibility: { [WELCOME]: "LIMIT_REACHED", [SECOND]: "ELIGIBLE" }, quoteRefusal: "PER_CUSTOMER_LIMIT" },
    async drive(ctx) {
      await ctx.waitSignedIn();
      await ctx.dismissWelcome();
      await ctx.session.tap(".shop-card__add");
      await ctx.session.tapByText(".shop-tabbar a, .shop-tabbar button", "Cupons");
      await ctx.session.waitFor(".shop-coupons__card", 10_000);
      await ctx.pause(400);
      await ctx.shot("B7-01-cupons-limite");
      ctx.record("couponsScreen", await q.evaluate(ctx.cdp, () => [...document.querySelectorAll(".shop-coupons__card")].map((card) => ({
        ineligible: card.classList.contains("is-ineligible"),
        reason: card.querySelector(".shop-coupons__reason")?.textContent?.trim() ?? null,
        buttons: [...card.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent.trim()),
      }))));
    },
    expect: "none",
  },
  {
    id: "B8-rede-cai-apos-login",
    title: "Cliente novo: depois do cadastro as duas cotacoes com a conta falham (503): o cupom fica 'conferindo'/'nao conseguimos conferir', nada sai; 'Conferir cupom' recupera",
    spec: { account: "new", failAuthorizedQuotes: 2 },
    async drive(ctx) {
      await ctx.welcomeEntry({});
      await ctx.bagWithDiscount(null);
      await ctx.toAccountGate(null);
      await ctx.auth("register", "B8-01-pos-cadastro-rede-caiu", { noWaitQuotes: true });
      await ctx.pause(1_500);
      if (await ctx.session.visible(".shop-change__choice label:first-child")) await ctx.session.tap(".shop-change__choice label:first-child");
      await ctx.session.tapByText(".shop-bar button", "Continuar");
      await ctx.pause(800);
      await ctx.shot("B8-02-revisao-sem-veredito", ".shop-co__discount");
      ctx.record("review", await ctx.facts());
      const before = await q.evaluate(ctx.cdp, () => globalThis.__menuGate.account.orders.length);
      ctx.record("ordersBeforeRecheck", before);
      // a saida: o botao do rodape ou o do cartao
      const barRecheck = await q.evaluate(ctx.cdp, () => [...document.querySelectorAll(".shop-bar button")].some((b) => /Conferir cupom/.test(b.textContent)));
      ctx.record("barRecheck", barRecheck);
      if (await ctx.session.visible(".shop-coupon-refusal__retry")) await ctx.session.tap(".shop-coupon-refusal__retry");
      else await ctx.session.tapByText(".shop-bar button", "Conferir cupom");
      await q.waitForCondition(ctx.cdp, () => Boolean(document.querySelector(".shop-co__discount .shop-coupon-chip, .shop-co__row.is-discount")), null, 6_000, "cupom aplicado depois de conferir").catch(() => null);
      await ctx.pause(300);
      await ctx.shot("B8-03-depois-de-conferir", ".shop-co__discount");
      await ctx.submit("B8-04-confirmacao");
    },
    expect: "coupon",
  },
];

const requested = process.argv.filter((a) => a.startsWith("--scenario=")).map((a) => a.slice(11));
const distArgument = process.argv.find((a) => a.startsWith("--dist="))?.slice(7);
const distribution = distArgument ?? `${REPO}/apps/menu/dist`;

function makeContext({ cdp, session, scenario, result }) {
  const ctx = {
    cdp,
    session,
    pause: (ms) => new Promise((done) => setTimeout(done, ms)),
    record(key, value) { result.records[key] = value; },
    note(key, value) { result.notes.push(`${key}: ${value}`); },
    async facts() { return q.evaluate(cdp, screenFacts); },
    async scheme(value) {
      await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }, { name: "prefers-color-scheme", value }] });
      await q.evaluate(cdp, () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))));
    },
    async contrast(value) {
      await ctx.scheme(value);
      const out = await q.evaluate(cdp, contrastFacts, CONTRAST_SELECTORS);
      await ctx.scheme("light");
      return out;
    },
    async shot(name, scrollTo) {
      if (!name) return;
      if (scrollTo) {
        await q.evaluate(cdp, (selector) => { document.querySelector(selector)?.scrollIntoView({ block: "center" }); return true; }, scrollTo);
      }
      const facts = await q.evaluate(cdp, screenFacts);
      const files = [];
      for (const value of ["light", "dark"]) {
        await ctx.scheme(value);
        await new Promise((done) => setTimeout(done, 120));
        const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
        const file = join(HERE, `${name}-${value === "light" ? "claro" : "escuro"}.png`);
        await writeFile(file, Buffer.from(data, "base64"));
        files.push(file.split(/[\\/]/).at(-1));
      }
      await ctx.scheme("light");
      result.shots.push({ name, files, facts });
    },
    async focusTo(selector) {
      await q.evaluate(cdp, (s) => { document.querySelector(s)?.focus(); return true; }, selector);
    },
    async waitSignedIn() {
      await session.waitFor(".shop-card__add", 12_000);
      await q.waitForCondition(cdp, () => globalThis.__menuGate.account.me > 0, null, 8_000, "GET /me da sessao restaurada");
      await ctx.pause(400);
    },
    async dismissWelcome() {
      const shown = await session.waitFor(".shop-welcome__later", 8_000).then(() => true).catch(() => false);
      if (shown) {
        await session.tap(".shop-welcome__later");
        await q.waitForCondition(cdp, () => !document.querySelector(".shop-welcome"), null, 5_000, "pop-up fechado");
      }
    },
    async welcomeEntry({ shotPopup }) {
      await session.waitFor(".shop-card__add", 12_000);
      await session.waitFor(".shop-welcome .shop-action", 12_000);
      if (shotPopup) await ctx.shot(`${scenario.id.slice(0, 2)}-01-popup-boas-vindas`);
      await session.tap(".shop-welcome .shop-action", { label: "Usar este cupom" });
      await q.waitForCondition(cdp, () => !document.querySelector(".shop-welcome"), null, 5_000, "pop-up fechado");
      await ctx.pause(150);
      result.records.afterWelcome = await ctx.facts();
      await session.tap(".shop-card__add", { label: "Adicionar item" });
    },
    async couponsEntry(shotName) {
      await session.waitFor(".shop-welcome__later", 12_000);
      await session.tap(".shop-welcome__later");
      await q.waitForCondition(cdp, () => !document.querySelector(".shop-welcome"), null, 5_000, "pop-up fechado");
      await session.tap(".shop-card__add");
      await session.tapByText(".shop-tabbar a, .shop-tabbar button", "Cupons");
      await session.waitFor(".shop-coupons__card", 10_000);
      await ctx.pause(250);
      await ctx.shot(shotName);
      await session.tapByLabel(".shop-coupons__actions button", `Aplicar ${WELCOME}`);
      await session.waitFor(".shop-cart .shop-order__cta", 10_000);
    },
    async bagWithDiscount(shotName) {
      if (!(await session.visible(".shop-cart"))) await session.tap(".shop-orderbar__btn");
      await session.waitFor(".shop-cart .shop-order__cta", 10_000);
      await q.waitForCondition(cdp, () => Boolean(document.querySelector(".shop-cart__discount")), null, 10_000, "desconto na sacola");
      await ctx.pause(200);
      result.records.bag = await ctx.facts();
      await ctx.shot(shotName, ".shop-cart__coupon");
    },
    async toAccountGate(shotName) {
      await session.tap(".shop-cart .shop-order__cta");
      await session.waitFor(".shop-co", 10_000);
      await session.tapByText(".shop-bar button", "Continuar");
      await session.waitFor(".shop-entry__form", 10_000);
      await ctx.pause(200);
      await ctx.shot(shotName);
    },
    async auth(kind, shotName, { sampleMs = 0, noWaitQuotes = false } = {}) {
      if (kind === "register") await session.tapByText(".shop-entry__guest", "Criar uma conta");
      await session.fill(".shop-entry__form input[type='tel']", "11987654321");
      await session.fill(".shop-entry__form input[type='password']", "senha5");
      await session.tap(".shop-entry__submit");
      await session.waitFor(".shop-co .shop-checkout-payment", 15_000);
      if (sampleMs) {
        // amostra a tela durante a corrida: o que ela promete enquanto as cotacoes chegam
        const samples = [];
        const until = Date.now() + sampleMs;
        while (Date.now() < until) {
          samples.push(await q.evaluate(cdp, () => ({
            t: Math.round(performance.now()),
            bar: [...document.querySelectorAll(".shop-bar button")].map((b) => b.textContent.replace(/\s+/g, " ").trim()).join(" | "),
            quotes: globalThis.__menuGate.account.quotes.filter((x) => x.authorized).map((x) => `${x.couponCode ?? "-"}:${x.answeredAt ?? "..."}`).join(","),
          })));
          await ctx.pause(100);
        }
        result.records.raceSamples = samples;
      }
      if (!noWaitQuotes) {
        await q.waitForCondition(cdp, () => {
          const quotes = globalThis.__menuGate.account.quotes.filter((quote) => quote.authorized);
          return quotes.length > 0 && quotes.every((quote) => quote.answeredAt !== null);
        }, null, 10_000, "cotacoes com a conta respondidas");
        await ctx.pause(400);
      }
      result.records.afterAuth = await ctx.facts();
      await ctx.shot(shotName);
    },
    async toReview(shotName, scrollTo) {
      if (await session.visible(".shop-change__choice label:first-child")) await session.tap(".shop-change__choice label:first-child");
      await session.tapByText(".shop-bar button", "Continuar");
      await session.waitFor(".shop-co .shop-co__discount, .shop-co .shop-review, .shop-bar button[type='submit']", 10_000);
      await ctx.pause(350);
      result.records.review = await ctx.facts();
      await ctx.shot(shotName, scrollTo ?? ".shop-co__discount");
    },
    async submit(shotName) {
      await session.advanceClock(4_000);
      result.records.beforeSubmit = await ctx.facts();
      await session.tap(".shop-bar button[type='submit']");
      await q.waitForCondition(cdp, () => Boolean(document.querySelector("[data-screen='tracking'], [data-screen='pix'], .shop-done2")), null, 20_000, "confirmacao");
      await ctx.pause(400);
      await ctx.shot(shotName);
    },
    async submitExpectRemediation(shotName) {
      await session.advanceClock(4_000);
      result.records.beforeSubmit = await ctx.facts();
      await session.tap(".shop-bar button[type='submit']");
      await q.waitForCondition(cdp, () => document.querySelector(".shop-coupon-refusal__fix") ? "fix" : document.querySelector("[data-screen='tracking'], .shop-done2") ? "done" : false, null, 20_000, "saida do cupom");
      await ctx.pause(500);
      result.records.remediation = await q.evaluate(cdp, () => ({
        ordersBefore: globalThis.__menuGate.account.orders.length,
        card: document.querySelector(".shop-co__discount .shop-coupon-refusal")?.textContent?.replace(/\s+/g, " ").trim() ?? null,
        fix: document.querySelector(".shop-coupon-refusal__fix")?.textContent?.replace(/\s+/g, " ").trim() ?? null,
        focused: document.activeElement?.className ?? null,
        focusedText: document.activeElement?.textContent?.replace(/\s+/g, " ").trim() ?? null,
        alert: document.querySelector(".shop-coupon-refusal [role='alert']")?.textContent?.trim() ?? null,
        bar: [...document.querySelectorAll(".shop-bar button")].map((b) => b.textContent.replace(/\s+/g, " ").trim()),
        fixRect: (() => { const r = document.querySelector(".shop-coupon-refusal__fix")?.getBoundingClientRect(); return r ? { top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height), vh: innerHeight } : null; })(),
      }));
      await ctx.shot(shotName);
    },
    async tapFix(shotName) {
      await session.tap(".shop-coupon-refusal__fix");
      await q.waitForCondition(cdp, () => Boolean(document.querySelector("[data-screen='tracking'], [data-screen='pix'], .shop-done2")), null, 20_000, "pedido refeito sem cupom");
      await ctx.pause(400);
      await ctx.shot(shotName);
    },
  };
  return ctx;
}

function verdict(scenario, result) {
  const problems = [];
  const ledger = result.ledger;
  if (!ledger) return ["SEM_LIVRO"];
  const orders = ledger.orders;
  const last = orders.at(-1);
  const order = result.serverOrder;
  if (scenario.expect === "coupon") {
    const authQuotes = ledger.quotes.filter((x) => x.authorized);
    const bare = authQuotes.filter((x) => !x.couponCode);
    if (bare.length) problems.push(`COTACAO_COM_CONTA_SEM_CUPOM x${bare.length}`);
    if (!last || last.tokenCoupon !== WELCOME) problems.push(`TOKEN_SEM_CUPOM ${JSON.stringify(last)}`);
    if (last && last.confirmedCouponCode !== WELCOME) problems.push(`SEM_CONFIRMED ${JSON.stringify(last?.confirmedCouponCode)}`);
    if (orders.length !== 1) problems.push(`ENVIOS=${orders.length}`);
    if (!order || order.discountCents <= 0) problems.push(`PEDIDO_SEM_DESCONTO ${JSON.stringify(order)}`);
    const label = (result.records.beforeSubmit?.barButtons ?? []).map((b) => b.text).join(" ");
    if (order && !label.replace(/\D/g, "").includes(String(order.totalCents))) problems.push(`BOTAO_X_SERVIDOR botao="${label}" servidor=${order.totalCents}`);
  } else if (scenario.expect === "noCoupon") {
    if (orders.length !== 1) problems.push(`ENVIOS=${orders.length} (esperado 1, sem cupom)`);
    if (last?.tokenCoupon) problems.push(`PEDIDO_COM_CUPOM_RECUSADO ${last.tokenCoupon}`);
    if (result.records.review?.chip) problems.push(`REVISAO_DIZ_APLICADO ${result.records.review.chip}`);
    if (!(result.records.review?.refusalCards ?? []).some((t) => /1º pedido/.test(t))) problems.push("REVISAO_SEM_MOTIVO");
    if (result.records.remediation && result.records.remediation.ordersBefore !== 0) problems.push("ENVIOU_ANTES_DA_ESCOLHA");
    if (result.records.remediation && !/shop-coupon-refusal__fix/.test(result.records.remediation.focused ?? "")) problems.push(`FOCO_FORA_DA_SAIDA ${result.records.remediation.focused}`);
  } else if (scenario.expect === "noCouponAfter422") {
    if (orders.length !== 2) problems.push(`ENVIOS=${orders.length} (esperado 2)`);
    if (orders[0]?.status !== 422) problems.push(`PRIMEIRO_ENVIO ${JSON.stringify(orders[0])}`);
    if (orders[1]?.tokenCoupon) problems.push(`SEGUNDO_COM_CUPOM ${orders[1].tokenCoupon}`);
    if (orders[0]?.idempotencyKey && orders[0].idempotencyKey === orders[1]?.idempotencyKey) problems.push("MESMA_CHAVE_DE_IDEMPOTENCIA");
    if (result.records.remediation && !/shop-coupon-refusal__fix/.test(result.records.remediation.focused ?? "")) problems.push(`FOCO_FORA_DA_SAIDA ${result.records.remediation.focused}`);
  }
  if (scenario.expect === "staleThenCoupon") {
    if (orders.length !== 2) problems.push(`ENVIOS=${orders.length} (esperado 2)`);
    if (orders[0]?.couponReason !== "QUOTE_STALE") problems.push("PRIMEIRO_NAO_STALE");
    if (orders[1]?.tokenCoupon !== WELCOME || orders[1]?.status !== 200) problems.push(`SEGUNDO ${JSON.stringify(orders[1])}`);
    if (!order || order.discountCents <= 0) problems.push("PEDIDO_SEM_DESCONTO");
  }
  if ((result.ux?.maxToasts ?? 0) > 1) problems.push(`TOASTS_EMPILHADOS max=${result.ux.maxToasts}`);
  if (result.runtimeErrors?.length) problems.push(`ERROS_DE_EXECUCAO ${JSON.stringify(result.runtimeErrors).slice(0, 300)}`);
  return problems;
}

async function runScenario(browserUrl, previewUrl, scenario) {
  const target = await w.requestJson(`${browserUrl}/json/new?about:blank`, { method: "PUT" });
  const cdp = await w.CdpClient.connect(target.webSocketDebuggerUrl);
  const result = { id: scenario.id, title: scenario.title, status: "FAILED", shots: [], records: {}, notes: [] };
  try {
    await Promise.all([cdp.send("Page.enable"), cdp.send("Runtime.enable"), cdp.send("Network.enable")]);
    await cdp.send("Network.setBypassServiceWorker", { bypass: true });
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }, { name: "prefers-color-scheme", value: "light" }] });
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: VIEWPORT.width, height: VIEWPORT.height, deviceScaleFactor: VIEWPORT.deviceScaleFactor, mobile: false });
    const environment = (scenario.spec.reload
      ? `if (!sessionStorage.getItem('ux-probe-started')) { localStorage.clear(); sessionStorage.setItem('ux-probe-started', 'yes'); }\n`
      : "") + q.deterministicEnvironmentSource({
      epoch: q.CLOCK_EPOCH, slug: SLUG, menu: q.MENU_FIXTURE, store: STORE, quote: q.QUOTE_FIXTURE, publicLink: true, preserveStorage: Boolean(scenario.spec.reload),
    });
    const original = JSON.stringify(q.PUBLIC_LINK_COUPON);
    if (!environment.includes(original)) throw new Error("ENV_COUPON_JSON_NOT_FOUND");
    const source = environment.replace(original, JSON.stringify({ code: WELCOME, percentOff: 30 })) +
      `\n(${uxAccountServer.toString()})(${JSON.stringify({
        slug: SLUG, token: TOKEN, coupons: COUPONS, quoteDelayMs: 220, ...scenario.spec, authorizedDelays: scenario.spec.authorizedDelays ?? [440, 220],
      })});\n(${uxRecorder.toString()})();`;
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source });
    await cdp.send("Page.navigate", { url: `${previewUrl}/pedir/${SLUG}` });
    const session = q.createSession({ cdp, viewport: VIEWPORT, journey: { id: `ux-${scenario.id}` } });
    const ctx = makeContext({ cdp, session, scenario, result });
    try {
      await scenario.drive(ctx);
    } catch (error) {
      result.error = String(error?.message ?? error).slice(0, 1_500);
      await ctx.shot(`${scenario.id.slice(0, 2)}-ZZ-erro`).catch(() => {});
    }
    const after = await q.evaluate(cdp, () => ({
      ledger: globalThis.__menuGate.account,
      serverOrder: globalThis.__menuGate.order ?? null,
      ux: globalThis.__ux,
      runtimeErrors: globalThis.__menuGate.runtimeErrors ?? [],
      confirmationTotal: document.querySelector(".shop-order__items h2 > span, .shop-order__amount")?.textContent?.trim() ?? null,
    }));
    Object.assign(result, after);
    result.problems = result.error ? [`ERRO ${result.error}`] : verdict(scenario, result);
    result.status = result.problems.length ? "FAILED" : "PASS";
  } catch (error) {
    result.error = String(error?.message ?? error).slice(0, 1_500);
  } finally {
    cdp.close();
    await fetch(`${browserUrl}/json/close/${target.id}`, { signal: AbortSignal.timeout(3_000) }).catch(() => {});
  }
  return result;
}

async function main() {
  const report = { startedAt: new Date().toISOString(), distribution, viewport: VIEWPORT, scenarios: [] };
  const artifact = await mkdtemp(join(tmpdir(), "mawall-ux-probe-dist-"));
  const profile = await mkdtemp(join(tmpdir(), "mawall-ux-probe-browser-"));
  let preview;
  let browser;
  try {
    await cp(distribution, artifact, { recursive: true });
    preview = createSpaServer(artifact);
    const port = await w.availablePort();
    await new Promise((done, reject) => preview.once("error", reject).listen(port, "127.0.0.1", done));
    const previewUrl = `http://127.0.0.1:${port}`;
    await w.waitForHttp(`${previewUrl}/pedir/${SLUG}`, 20_000, "UX_PROBE_SERVER");
    const debuggingPort = await w.availablePort();
    browser = w.launchBrowser({ debuggingPort, userDataDirectory: profile });
    const browserUrl = `http://127.0.0.1:${debuggingPort}`;
    const version = await w.waitForBrowserJson({ url: `${browserUrl}/json/version`, timeoutMs: 60_000, browser, browserOutput: w.captureOutput(browser), code: "UX_PROBE_BROWSER" });
    report.browser = version.Browser;
    const selected = requested.length ? scenarios.filter((s) => requested.some((r) => s.id.startsWith(r))) : scenarios;
    for (const scenario of selected) {
      console.log(`Cenario ${scenario.id}…`);
      let timer;
      const result = await Promise.race([
        runScenario(browserUrl, previewUrl, scenario),
        new Promise((done) => { timer = setTimeout(() => done({ id: scenario.id, status: "FAILED", error: "TIMEOUT" }), 180_000); }),
      ]).finally(() => clearTimeout(timer));
      report.scenarios.push(result);
      console.log(`  ${result.status}${result.problems?.length ? ": " + result.problems.join(" | ") : ""}${result.error && !result.problems ? ": " + result.error : ""}`);
    }
  } finally {
    if (preview) { preview.closeAllConnections(); await w.stopPreview(preview); }
    if (browser && browser.exitCode === null) { const stopped = new Promise((d) => browser.once("exit", d)); browser.kill("SIGTERM"); await stopped; }
    await rm(artifact, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 }).catch(() => {});
    await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 }).catch(() => {});
    report.finishedAt = new Date().toISOString();
    await mkdir(HERE, { recursive: true });
    const name = requested.length ? `probe-report-${requested.join("_")}.json` : "probe-report.json";
    await writeFile(join(HERE, name), JSON.stringify(report, null, 2) + "\n");
    console.log(`relatorio: ${join(HERE, name)}`);
  }
}

await main();
