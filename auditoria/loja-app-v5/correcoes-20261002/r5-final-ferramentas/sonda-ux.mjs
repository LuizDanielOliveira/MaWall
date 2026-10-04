// Sonda da revisao de UX da R5 (so leitura): reaproveita o motor do gate da
// loja (`check-menu-browser-quality.mjs`) para olhar A1-A5 e a linha do cartao
// salvo no artefato real (`apps/menu/dist`, copiado para uma pasta temporaria),
// a 360/390, claro/escuro e texto a 200%. Grava capturas e um JSON com as
// medidas. Nao escreve no repositorio fora da pasta da revisao.
import { cp, mkdtemp, mkdir, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const repo = "C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os";
// Copia da sonda da revisao de UX da R5 (r5-review-ux/sonda-ux.mjs) usada pelo
// fixer da R5 para medir M1, M2 e os menores no build final; so muda a pasta
// de saida (--out=, padrao r5-final-ux/).
const out = process.argv.find((a) => a.startsWith("--out="))?.slice(6) ?? "C:/Users/Luiz/Documents/GitHub/MaWall/auditoria/loja-app-v5/correcoes-20261002/r5-final-ux";
const web = await import(pathToFileURL(resolve(repo, "scripts/check-web-browser-quality.mjs")).href);
const gate = await import(pathToFileURL(resolve(repo, "scripts/check-menu-browser-quality.mjs")).href);
const { availablePort, CdpClient, launchBrowser, requestJson, stopPreview, waitForBrowserJson, waitForHttp, captureOutput } = web;
const { MESSAGE_STATES, createSession, installProviderDouble, deterministicEnvironmentSource, evaluate, waitForCondition, messageLinesProbe, CLOCK_EPOCH, STORE_FIXTURE, MENU_FIXTURE, QUOTE_FIXTURE, openOrderSurface } = gate;
const SLUG = "quality-storefront";
const VIEW = { 360: { name: "mobile-360", width: 360, height: 800, deviceScaleFactor: 1 }, 390: { name: "mobile-390", width: 390, height: 844, deviceScaleFactor: 1 } };
const byId = (id) => { const s = MESSAGE_STATES.find((x) => x.id === id); if (!s) throw new Error(`estado ${id} sumiu`); return s; };
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const distArg = process.argv.find((a) => a.startsWith("--dist="))?.slice(7) ?? null;
const tag = distArg ? "antes-" : "";
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7).split(",") ?? null;

// A conta dublada do gate (Clube fora) mais a carteira com um cartao salvo.
const accountInit = byId("conta-clube-fora").init;
const walletInit = `(() => { const inner = globalThis.fetch; globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === "string" ? input : input.url, location.href);
  if (url.pathname.endsWith("/me/cards") && String(init.method || "GET").toUpperCase() === "GET") {
    return new Response(JSON.stringify({ available: true, cards: [{ id: "provider-card-42", brand: "Visa", last4: "4821", expirationMonth: 12, expirationYear: 2030, paymentMethodId: "visa", issuerId: "1", securityCodeLength: 3 }] }), { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  }
  return inner(input, init); }; })();`;
const checkoutStore = byId("checkout-200-cartao").store;
const accountStore = byId("conta-clube-fora").store;
const savedCardState = {
  id: "cartao-salvo",
  seededCart: 1,
  cardDouble: true,
  store: { ...checkoutStore, capabilities: { ...accountStore.capabilities, coupon: false, addressMap: false } },
  init: `${accountInit}\n${walletInit}`,
  ready: ".shop-orderbar__btn",
};

// Medidas de UX que a sonda do gate nao tira: rolagem lateral, texto cortado
// dentro da caixa, folga do texto ate a borda, alvo, contraste (WCAG).
function uxFacts(selectors) {
  const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
  const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100; };
  const bgOf = (el) => { for (let n = el; n; n = n.parentElement) { const c = parse(getComputedStyle(n).backgroundColor); if (c && c.a > 0.5) return c; } return parse(getComputedStyle(document.body).backgroundColor) ?? { r: 255, g: 255, b: 255 }; };
  const textRect = (el) => { const r = document.createRange(); r.selectNodeContents(el); const rects = [...r.getClientRects()].filter((x) => x.width > 0); if (!rects.length) return null; return { left: Math.min(...rects.map((x) => x.left)), right: Math.max(...rects.map((x) => x.right)), top: Math.min(...rects.map((x) => x.top)), bottom: Math.max(...rects.map((x) => x.bottom)) }; };
  const root = document.documentElement;
  const result = { scrollWidth: root.scrollWidth, clientWidth: root.clientWidth, innerHeight, rootFontPx: parseFloat(getComputedStyle(root).fontSize), items: {} };
  // Quem passa da borda direita da area util (diagnostico da rolagem lateral).
  if (root.scrollWidth > root.clientWidth + 1) result.offenders = [...document.querySelectorAll("body *")].map((el) => ({ el, r: el.getBoundingClientRect() })).filter(({ r }) => r.width > 0 && r.height > 0 && r.right > root.clientWidth + 1).slice(0, 8).map(({ el, r }) => `<${el.tagName.toLowerCase()}.${[...el.classList].slice(0, 2).join(".")}> "${el.textContent.replace(/\s+/g, " ").trim().slice(0, 30)}" [${Math.round(r.left)}, ${Math.round(r.right)}] ws=${getComputedStyle(el).whiteSpace} ow=${getComputedStyle(el).overflowWrap}`);
  for (const sel of selectors) {
    result.items[sel] = [...document.querySelectorAll(sel)].filter((el) => el.getBoundingClientRect().height > 0).slice(0, 4).map((el) => {
      const rect = el.getBoundingClientRect(); const t = textRect(el); const cs = getComputedStyle(el);
      const color = parse(cs.color); const bg = bgOf(el); const parentBg = el.parentElement ? bgOf(el.parentElement) : bg; const border = parse(cs.borderTopColor);
      return {
        text: el.textContent.replace(/\s+/g, " ").trim().slice(0, 80),
        rect: { left: Math.round(rect.left), right: Math.round(rect.right), top: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) },
        textInset: t ? { left: Math.round(t.left - rect.left), right: Math.round(rect.right - t.right), top: Math.round(t.top - rect.top), bottom: Math.round(rect.bottom - t.bottom) } : null,
        overflowX: el.scrollWidth - el.clientWidth, overflowY: el.scrollHeight - el.clientHeight,
        outsideViewport: rect.right > innerWidth + 1 || rect.left < -1,
        textContrast: color && bg ? ratio(color, bg) : null,
        boxVsPage: bg && parentBg ? ratio(bg, parentBg) : null,
        borderVsPage: border && parseFloat(cs.borderTopWidth) > 0 && parentBg ? ratio(border, parentBg) : null,
        fontPx: parseFloat(cs.fontSize),
      };
    });
  }
  return result;
}

async function settle(cdp, ms = 350) { await evaluate(cdp, () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))); await delay(ms); }

async function runState({ browserHttpUrl, previewUrl, state, width, colorScheme, textScale = 1, steps, shots, selectors }) {
  const viewport = VIEW[width];
  const label = `${tag}${state.id}-${width}-${colorScheme === "dark" ? "escuro" : "claro"}${textScale === 2 ? "-200" : ""}`;
  const target = await requestJson(`${browserHttpUrl}/json/new?${encodeURIComponent("about:blank")}`, { method: "PUT" });
  const cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
  const record = { label, state: state.id, width, colorScheme, textScale, probe: null, facts: {}, shots: [], errors: [] };
  try {
    await Promise.all([cdp.send("Page.enable"), cdp.send("Runtime.enable"), cdp.send("Network.enable")]);
    await cdp.send("Network.setBypassServiceWorker", { bypass: true });
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    await cdp.send("Network.setBlockedURLs", { urls: ["*kaspersky-labs.com*", "*kis.v2.scr*"] });
    await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }, { name: "prefers-color-scheme", value: colorScheme }] });
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: false, screenWidth: viewport.width, screenHeight: viewport.height });
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: deterministicEnvironmentSource({ epoch: CLOCK_EPOCH, slug: SLUG, seededCart: state.seededCart ?? null, menu: MENU_FIXTURE, store: { ...STORE_FIXTURE, ...(state.store ?? {}) }, storeClosed: false, status: null, quote: QUOTE_FIXTURE, publicLink: false, textScale, ...(state.tracking ? { tracking: state.tracking } : {}) }) });
    if (state.init) await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: state.init });
    await installProviderDouble(cdp, { fullDevice: Boolean(state.cardDouble), onlyDeviceProfile: !state.cardDouble });
    await cdp.send("Page.navigate", { url: `${previewUrl}/pedir/${SLUG}${state.route ?? ""}` });
    await waitForCondition(cdp, (s) => { const e = document.querySelector(s); return Boolean(e) && e.getBoundingClientRect().height > 0; }, state.ready, 15_000, label);
    await settle(cdp, 500);
    if (state.advanceTracking) {
      await evaluate(cdp, () => { globalThis.__menuGate.trackingAdvanced = true; Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }); document.dispatchEvent(new Event("visibilitychange")); return true; });
      await settle(cdp, 100);
      await evaluate(cdp, () => { delete document.visibilityState; document.dispatchEvent(new Event("visibilitychange")); return true; });
    }
    if (state.after && !state.drive) await waitForCondition(cdp, (s) => { const e = document.querySelector(s); return Boolean(e) && e.getBoundingClientRect().height > 0; }, state.after, 8_000, `${label} (depois)`);
    const session = createSession({ cdp, viewport, journey: { id: `revisao-${state.id}` } });
    const shoot = async (name, scrollSel) => {
      if (scrollSel) await evaluate(cdp, (s) => { document.querySelector(s)?.scrollIntoView({ block: "center", behavior: "instant" }); return true; }, scrollSel);
      await settle(cdp, 250);
      const file = `${label}${name ? `-${name}` : ""}.png`;
      const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
      await writeFile(join(out, file), Buffer.from(data, "base64"));
      record.shots.push(file);
    };
    const measure = async (key, sels) => { record.facts[key] = await evaluate(cdp, uxFacts, sels); };
    const probe = async (key) => { const p = await evaluate(cdp, messageLinesProbe, { surface: `${label}:${key}` }); record.probe = record.probe ?? {}; record.probe[key] = { violations: p.violations, measured: p.measured.filter((m) => m.kind === "message" || m.kind === "button").map((m) => ({ kind: m.kind, element: m.element.slice(0, 90), lines: m.lines, inset: m.inset, height: m.height, against: m.against })) }; };
    const extra = await steps({ session, cdp, shoot, measure, probe, label, textScale });
    if (extra) record.facts.extra = extra;
  } catch (error) {
    record.errors.push(String(error?.message ?? error).slice(0, 700));
  } finally {
    cdp.close();
    await fetch(`${browserHttpUrl}/json/close/${target.id}`).catch(() => {});
  }
  return record;
}

const NOTICE_SELECTORS = [".shop-notification", ".shop-notification__message strong", ".shop-notification__message p", ".shop-notification__dismiss", "[data-screen='tracking'] .shop-order__header"];
async function noticeSteps({ shoot, measure, probe, textScale }) {
  if (textScale === 1) await probe("aviso");
  await measure("aviso", NOTICE_SELECTORS);
  await shoot("");
}

async function clubSteps({ shoot, measure, probe, textScale }) {
  if (textScale === 1) await probe("conta");
  await measure("clube", [".shop-club__retry", ".shop-club [role='alert']", ".shop-club__card", ".shop-account__row"]);
  await shoot("", ".shop-club__retry");
}

async function couponSteps({ shoot, measure, probe, textScale }) {
  if (textScale === 1) await probe("cupons");
  await measure("cupom", [".shop-coupons__details-toggle", ".shop-coupons__actions button:not(.shop-coupons__details-toggle)"]);
  await shoot("", ".shop-coupons__details-toggle");
}

async function checkoutSteps(ctx) {
  const { session, cdp, shoot, measure, probe, textScale } = ctx;
  await byId("checkout-200-cartao").drive(session);
  await waitForCondition(cdp, (s) => Boolean(document.querySelector(s)), ".shop-cardpay__confirmed", 8_000, "cartao confirmado");
  await settle(cdp, 400);
  if (textScale === 1) await probe("checkout");
  await measure("resumo", [".shop-checkout-receipt__line", ".shop-checkout-receipt__line button", ".shop-checkout-receipt__line strong", ".shop-cardpay__confirmed", ".shop-cardpay__confirmed button"]);
  await shoot("resumo", ".shop-checkout-receipt__line");
  await shoot("cartao", ".shop-cardpay__confirmed");
}

async function savedCardSteps({ session, cdp, shoot, measure, probe, textScale }) {
  const scope = await openOrderSurface(session);
  await session.tap(`${scope} .shop-order__cta`, { label: "Continuar" });
  await session.waitFor(".shop-co");
  await session.tapByText(".shop-pay__card", "Cartão de crédito", { label: "Cartao" });
  await session.waitFor(".shop-wallet__tabs", 12_000);
  await session.tapByText(".shop-wallet__tabs button", "4821", { label: "Cartao salvo" });
  await waitForCondition(cdp, () => Boolean(document.querySelector(".shop-cardpay__secure-field iframe")), undefined, 12_000, "campo CVV");
  await settle(cdp, 400);
  await measure("pagina", [".shop-cardpay__page-head", ".shop-cardpay .shop-action", ".shop-wallet__tabs button"]);
  await shoot("pagina-cvv");
  // Voltar sem conferir: a linha deve dizer "Confirmar" (o conserto da R5).
  await session.tap(".shop-cardpay__page-head button", { label: "Voltar ao pedido" });
  await session.waitFor(".shop-cardpay__confirmed");
  await settle(cdp, 400);
  if (textScale === 1) await probe("linha-confirmar");
  const footer = await evaluate(cdp, () => [...document.querySelectorAll(".shop-bar button, .shop-co__submit, button[type='submit']")].filter((b) => b.getBoundingClientRect().height > 0).map((b) => b.textContent.replace(/\s+/g, " ").trim()));
  await measure("linha-confirmar", [".shop-cardpay__confirmed", ".shop-cardpay__confirmed button", ".shop-cardpay__confirmed strong"]);
  await evaluate(cdp, () => true);
  await shoot("linha-confirmar", ".shop-cardpay__confirmed");
  // Conferir de novo: digita o CVV no campo dublado e confirma; a linha volta a "Trocar".
  await session.tap(".shop-cardpay__confirmed button", { label: "Confirmar (linha)" });
  await waitForCondition(cdp, () => Boolean(document.querySelector("[data-card-page] .shop-cardpay__secure-field iframe")), undefined, 8_000, "pagina de novo");
  const fieldId = await evaluate(cdp, () => document.querySelector(".shop-cardpay__secure-field")?.id ?? null);
  try { await session.typeIntoSecureField(fieldId, "123", { label: "CVV" }); } catch (error) {
    await evaluate(cdp, () => { globalThis.__menuGate?.provider?.onValidity?.securityCode?.({ errorMessages: [] }); return true; });
  }
  await settle(cdp, 300);
  await session.tapByText(".shop-cardpay .shop-action", "Confirmar cartão", { label: "Confirmar cartao" });
  await session.waitFor(".shop-cardpay__confirmed");
  await settle(cdp, 400);
  const footer2 = await evaluate(cdp, () => [...document.querySelectorAll(".shop-bar button, button[type='submit']")].filter((b) => b.getBoundingClientRect().height > 0).map((b) => b.textContent.replace(/\s+/g, " ").trim()));
  await measure("linha-trocar", [".shop-cardpay__confirmed button"]);
  await shoot("linha-trocar", ".shop-cardpay__confirmed");
  return { footer, footer2 };
}

const PLAN = [];
const notices = MESSAGE_STATES.filter((s) => s.id.startsWith("aviso-"));
// O gate mede os avisos (fora "saiu para entrega") so a 360 claro e 390 escuro: aqui as outras duas combinacoes.
for (const s of notices) { PLAN.push({ state: s, width: 360, colorScheme: "dark", steps: noticeSteps }); PLAN.push({ state: s, width: 390, colorScheme: "light", steps: noticeSteps }); }
for (const id of ["aviso-saiu-para-entrega", "aviso-cartao-recusado", "aviso-expirado", "aviso-entregue"]) { PLAN.push({ state: byId(id), width: 360, colorScheme: "light", textScale: 2, steps: noticeSteps }); PLAN.push({ state: byId(id), width: 390, colorScheme: "dark", textScale: 2, steps: noticeSteps }); }
for (const w of [360, 390]) for (const c of ["light", "dark"]) { PLAN.push({ state: byId("conta-clube-fora"), width: w, colorScheme: c, steps: clubSteps }); PLAN.push({ state: byId("cupons-codigo"), width: w, colorScheme: c, steps: couponSteps }); PLAN.push({ state: savedCardState, width: w, colorScheme: c, steps: savedCardSteps }); }
for (const [w, c] of [[360, "light"], [390, "dark"]]) { PLAN.push({ state: byId("conta-clube-fora"), width: w, colorScheme: c, textScale: 2, steps: clubSteps }); PLAN.push({ state: byId("cupons-codigo"), width: w, colorScheme: c, textScale: 2, steps: couponSteps }); PLAN.push({ state: savedCardState, width: w, colorScheme: c, textScale: 2, steps: savedCardSteps }); }
for (const [w, c] of [[360, "light"], [360, "dark"], [390, "light"], [390, "dark"]]) PLAN.push({ state: byId("checkout-200-cartao"), width: w, colorScheme: c, textScale: 2, steps: checkoutSteps });
PLAN.push({ state: { ...byId("checkout-200-cartao"), id: "checkout-100-cartao" }, width: 360, colorScheme: "light", textScale: 1, steps: checkoutSteps });
// O selo "Pagamento aprovado" (quirk 1y): abaixo do titulo ate 400 px, sem rolar a 200%.
const paidState = { id: "selo-pago", route: "/p/quality-tracking-token", tracking: { totalCents: 3_200, displayCode: "A12", paymentStatus: "PAID", journeyStep: "PENDING_REVIEW" }, ready: "[data-screen='tracking'] .shop-order__paid" };
async function paidSteps({ shoot, measure, probe, textScale }) {
  if (textScale === 1) await probe("selo");
  await measure("selo", [".shop-order__paid", "[data-screen='tracking'] .shop-order__heading h1", "[data-screen='tracking'] .shop-order__heading p"]);
  await shoot("");
}
for (const [w, c, s] of [[360, "light", 1], [390, "dark", 1], [360, "light", 2], [390, "dark", 2]]) PLAN.push({ state: paidState, width: w, colorScheme: c, textScale: s, steps: paidSteps });

const plan = only ? PLAN.filter((p) => only.some((o) => p.state.id.includes(o))) : PLAN;
await mkdir(out, { recursive: true });
const served = await mkdtemp(join(tmpdir(), "r5-review-ux-dist-"));
await cp(distArg ?? resolve(repo, "apps/menu/dist"), served, { recursive: true });
const version = JSON.parse(await readFile(join(served, "version.json"), "utf8"));
const { createSpaServer } = await import(pathToFileURL(resolve(repo, "apps/menu/serve.mjs")).href);
const previewPort = await availablePort();
const previewUrl = `http://127.0.0.1:${previewPort}`;
const preview = createSpaServer(served);
await new Promise((ok, ko) => { preview.once("error", ko); preview.listen(previewPort, "127.0.0.1", ok); });
await waitForHttp(`${previewUrl}/pedir/${SLUG}`, 20_000, "PREVIEW");
const debuggingPort = await availablePort();
const profile = await mkdtemp(join(tmpdir(), "r5-review-ux-profile-"));
const browser = launchBrowser({ debuggingPort, userDataDirectory: profile });
const browserOutput = captureOutput(browser);
const results = [];
try {
  const info = await waitForBrowserJson({ url: `http://127.0.0.1:${debuggingPort}/json/version`, timeoutMs: 60_000, code: "BROWSER", browser, browserOutput });
  const started = new Date().toISOString();
  for (const item of plan) {
    const r = await runState({ browserHttpUrl: `http://127.0.0.1:${debuggingPort}`, previewUrl, textScale: 1, ...item });
    results.push(r);
    console.log(`${r.label}: ${r.errors.length ? "ERRO " + r.errors[0].slice(0, 200) : "ok"} ${r.probe ? Object.values(r.probe).flatMap((p) => p.violations).length + " violacoes" : ""}`);
  }
  await writeFile(join(out, only ? `sonda-ux-${tag}${only.join("_")}.json` : "sonda-ux.json"), JSON.stringify({ started, ended: new Date().toISOString(), browser: info.Browser, artifact: version, results }, null, 2));
} finally {
  if (!browser.killed) browser.kill("SIGTERM");
  await stopPreview(preview);
  await rm(profile, { recursive: true, force: true }).catch(() => {});
  await rm(served, { recursive: true, force: true }).catch(() => {});
}
