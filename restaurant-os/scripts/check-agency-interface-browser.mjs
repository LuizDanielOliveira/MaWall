import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { authenticatedQualityFixtureScript, availablePort, startCompressedPreview, stopPreview } from "./check-web-browser-quality.mjs";

// Real built UI, deterministic API and recognition doubles. Never opens a mic
// or a provider. Browser engines/OS fingerprints are evidence, not devices.
const require = createRequire(import.meta.url);
const playwright = require(process.env.PLAYWRIGHT_MODULE_PATH || "playwright");
const output = resolve(process.env.AGENCY_BROWSER_OUTPUT || "artifacts/agency-evolution/ux/browser");
await mkdir(output, { recursive: true });
const engines = (process.env.AGENCY_ENGINES || "chromium,firefox,webkit").split(",");
const variants = [
  { name: "desktop-light", width: 1440, height: 900, theme: "light", motion: "no-preference" },
  { name: "desktop-dark-reduced", width: 1440, height: 900, theme: "dark", motion: "reduce" },
  { name: "reflow-200", width: 720, height: 450, theme: "light", motion: "reduce", dpr: 2 },
  { name: "mobile-touch", width: 390, height: 844, theme: "light", motion: "reduce", touch: true },
];
const selected = process.env.AGENCY_VARIANTS ? variants.filter(v => process.env.AGENCY_VARIANTS.split(",").includes(v.name)) : variants;
const checks = [];
const errors = [];
const sha = value => createHash("sha256").update(value).digest("hex");
const photoFixture = await readFile("apps/web/public/assets/brand/restaurant-service-illustration-v3-480w.webp");
async function listAssets(directory = "") {
  const entries = await readdir(`apps/web/dist/assets/${directory}`, { withFileTypes: true });
  const groups = await Promise.all(entries.map(entry => entry.isDirectory() ? listAssets(`${directory}${entry.name}/`) : [`${directory}${entry.name}`]));
  return groups.flat();
}
const assetFiles = (await listAssets()).sort();
const assets = await Promise.all(assetFiles.map(async name => { const data = await readFile(`apps/web/dist/assets/${name}`); return { name, bytes: data.length, sha256: sha(data) }; }));
const report = {
  schema: 1, startedAt: new Date().toISOString(), node: process.version,
  platform: process.platform, architecture: process.arch,
  head: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  trackedPatchSha256: sha(execFileSync("git", ["diff", "--binary", "HEAD"], { maxBuffer: 64 * 1024 * 1024 })),
  buildIndexSha256: sha(await readFile("apps/web/dist/index.html")),
  assetsSha256: sha(JSON.stringify(assets)), assetCount: assets.length, assetBytes: assets.reduce((sum, asset) => sum + asset.bytes, 0),
  checks, errors, engines: [], limits: [
    "API and recognition are deterministic doubles; no microphone, provider or backend validation.",
    "Windows engines do not certify Windows installation, macOS Intel/Apple, iOS/Android or peripherals.",
    "Touch is emulated. Reflow720x450/DPR2 represents the CSS area of a 1440x900 display at 200%; no browser chrome zoom or OS scaling certification.",
    "Local journey timings are observations with fixture data and concurrent host work, not field CWV or p95 certification.",
    "No visual baseline is modified. Screenshots require review; DOM geometry does not establish screen-reader usability.",
  ],
};
function overlay(variant) {
  return `(${function (v) {
    localStorage.setItem("ros-theme", v.theme);
    sessionStorage.setItem("ros-quality-storefront", "ready");
    window.__agency = { requests: [], mutations: [], speechStarts: 0, metrics: { lcp: null, cls: 0, longTasks: [], events: [] } };
    window.__agency.uiEvents = [];
    for (const type of ["resize", "keydown", "click"]) window.addEventListener(type, event => { window.__agency.uiEvents.push({ type, key: event.key, at: performance.now(), width: innerWidth, height: innerHeight, target: event.target instanceof Element ? event.target.className : "window" }); window.__agency.uiEvents = window.__agency.uiEvents.slice(-80); }, true);
    const handoffSnapshot = { schemaVersion: 1, version: "a".repeat(64), observedAt: new Date().toISOString(), freshUntil: new Date(Date.now()+300000).toISOString(), domains: [
      { key: "money", status: "known", reason: null, sources: ["bills", "cash-register"], items: [{ id: "bill-1", label: "Conta pendente sintética", status: "OPEN", sourceRef: "bill:fixture-1", destination: { section: "billing", entityId: "bill-1" }, responsible: { kind: "role", ref: "cashier" } }] },
      { key: "delivery", status: "known", reason: null, sources: ["delivery"], items: [] }, { key: "production", status: "known", reason: null, sources: ["kitchen"], items: [] },
    ] };
    let handoffReceipt = null;
    if (v.traceResize) {
      const NativeObserver = window.ResizeObserver;
      window.__agency.resize = [];
      window.ResizeObserver = class extends NativeObserver {
        constructor(callback) {
          const origin = new Error().stack;
          super((entries, observer) => {
            window.__agency.resize.push({ origin, at: performance.now(), nodes: entries.map(e => e.target.className) });
            window.__agency.resize = window.__agency.resize.slice(-8);
            callback(entries, observer);
          });
        }
      };
      window.addEventListener("error", event => {
        if (event.message.includes("ResizeObserver")) console.log("AGENCY_RESIZE", JSON.stringify(window.__agency.resize));
      });
    }
    for (const type of ["largest-contentful-paint", "layout-shift", "longtask", "event"]) {
      try { new PerformanceObserver(list => { for (const e of list.getEntries()) {
        if (type === "largest-contentful-paint") window.__agency.metrics.lcp = e.startTime;
        if (type === "layout-shift" && !e.hadRecentInput) window.__agency.metrics.cls += e.value;
        if (type === "longtask") window.__agency.metrics.longTasks.push(e.duration);
        if (type === "event") window.__agency.metrics.events.push({ name: e.name, duration: e.duration });
      }}).observe({ type, buffered: true, durationThreshold: 16 }); } catch {}
    }
    class FakeSpeech {
      start() { window.__agency.speechStarts++; window.__agency.speech = this; queueMicrotask(() => this.onstart?.()); }
      stop() { this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: "Resumo de vendas do turno" }], { isFinal: true })] }); this.onend?.(); }
      abort() { this.onend?.(); }
    }
    window.SpeechRecognition = FakeSpeech;
    const base = window.fetch;
    window.fetch = async (input, init = {}) => {
      const url = new URL(typeof input === "string" ? input : input.url, location.href);
      const method = init.method || input.method || "GET";
      if (method !== "GET" && method !== "HEAD") window.__agency.mutations.push({ path: url.pathname, method });
      const respond = data => Promise.resolve(new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } }));
      if (url.pathname.startsWith("/api/shifts/handoff")) {
        window.__agency.requests.push({ path: url.pathname, method, ...(init.body ? { body: JSON.parse(init.body) } : {}) });
        if (url.pathname.endsWith("/context")) return respond({ schemaVersion: 1, snapshot: handoffSnapshot, recentReceipts: handoffReceipt ? [handoffReceipt] : [] });
        if (url.pathname.endsWith("/acknowledge")) { handoffReceipt = { ...handoffReceipt, status: "received", receivedAt: new Date().toISOString(), receivedBy: "operator-next-synthetic" }; return respond(handoffReceipt); }
        if (method === "POST") { handoffReceipt = { id: "handoff-fixture-1", schemaVersion: 1, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now()+86400000).toISOString(), retentionUntil: new Date(Date.now()+30*86400000).toISOString(), createdBy: "operator-author-synthetic", receivedAt: null, receivedBy: null, status: "pending", snapshot: handoffSnapshot, notes: JSON.parse(init.body).notes, currentVersion: handoffSnapshot.version, changedSinceSnapshot: false, snapshotFresh: true }; }
        return respond(handoffReceipt);
      }
      if (url.pathname === "/api/assistant/chat" && method === "POST") {
        window.__agency.requests.push({ path: url.pathname, body: JSON.parse(init.body) });
        return respond({ answer: "Dados sintéticos para validar a interface. Foram 125 pedidos no período.", source: "deterministic", toolsUsed: [], sources: [], claims: [], uncertainty: "Cenário local", feedbackDecisionId: "agency-decision-1", conversationId: "agency-conversation-1", messageId: "agency-message-1", requestId: "agency-request-1", actions: [{ id: "preview:agency-comparison", actionKey: "menu.compare_dishes", status: "PREVIEW", titulo: "Alternativas de preparo", linhas: [], avisos: [], expiresAt: new Date(Date.now()+600000).toISOString(), resultado: null, link: null, comparacao: { snapshotToken: "synthetic-no-authority", currency: "BRL", observedAt: new Date().toISOString(), expiresAt: new Date(Date.now()+600000).toISOString(), variantes: [{ indice: 0, nome: "Opção com maçã e açúcar", status: "pronta", precoCents: 2000, custoInsumosCents: 2500, contribuicaoParcialCents: -500, cmvPercent: 125, porcoes: 2, dadosFaltantes: [], avisos: ["Conferir estoque antes de servir"], fontes: ["Receita sintética, revisão 1"] }, { indice: 1, nome: "Opção com informação incompleta", status: "faltam_dados", precoCents: 2300, custoInsumosCents: null, contribuicaoParcialCents: null, cmvPercent: null, porcoes: null, dadosFaltantes: ["Custo do insumo não informado"], avisos: [], fontes: [] }] } }], charts: [{ id: "agency-chart", kind: "bar", title: "Pedidos por turno", unit: "count", points: [{ label: "Almoço", value: 80 }, { label: "Jantar", value: 45 }], ref: "fixture:agency-orders", period: { from: "2026-10-12", to: "2026-10-13" } }] });
      }
      if (url.pathname === "/api/assistant/chat/dish-comparisons/select" && method === "POST") {
        window.__agency.requests.push({ path: url.pathname, body: JSON.parse(init.body) });
        return respond({ id: "agency-draft", actionKey: "menu.create_dish", status: "PROPOSED", titulo: "Rascunho recalculado", linhas: ["Preço e custo recalculados no cenário local"], avisos: [], expiresAt: new Date(Date.now()+600000).toISOString(), resultado: null, link: null });
      }
      if (url.pathname === "/api/assistant/feedback" && method === "POST") {
        window.__agency.requests.push({ path: url.pathname, body: JSON.parse(init.body) });
        return respond({ id: "agency-feedback-1" });
      }
      const response = await base(input, init);
      if (url.pathname === "/api/products") {
        const data = await response.json();
        if (Array.isArray(data)) return respond(data.map(p => ({ ...p, imageUrl: "https://agency-fixture.invalid/product.webp" })));
        return respond(data);
      }
      if (url.pathname === "/api/v1/storefront/config") {
        const data = await response.json();
        return respond({ ...data, funnel: { windowHours: 24, startsAt: "2026-10-12T12:00:00Z", endsAt: "2026-10-13T12:00:00Z", visits: 2, orders: 3, conversionPercent: 150 } });
      }
      return response;
    };
  }.toString()})(${JSON.stringify(variant)});`;
}
const port = await availablePort();
const origin = `http://127.0.0.1:${port}`;
const server = await startCompressedPreview(port);
async function shot(page, name) { await page.screenshot({ path: resolve(output, `${name}.png`), fullPage: false, animations: "disabled" }); }
async function observe(page) {
  return page.evaluate(() => ({
    url: location.pathname, viewport: { width: innerWidth, height: innerHeight },
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    theme: document.documentElement.dataset.theme,
    hardware: { cores: navigator.hardwareConcurrency, memoryGiB: navigator.deviceMemory ?? null, userAgent: navigator.userAgent, dpr: devicePixelRatio },
    navigation: performance.getEntriesByType("navigation").map(e => ({ domContentLoaded: e.domContentLoadedEventEnd, load: e.loadEventEnd, transferSize: e.transferSize })),
    supportedPerformanceEntries: PerformanceObserver.supportedEntryTypes,
    reduced: matchMedia("(prefers-reduced-motion: reduce)").matches,
    coarse: matchMedia("(pointer: coarse)").matches,
    metrics: window.__agency.metrics,
    resources: performance.getEntriesByType("resource").map(e => ({ name: new URL(e.name).pathname, transferSize: e.transferSize, encodedBodySize: e.encodedBodySize, duration: e.duration })),
  }));
}
async function check(page, label, fn) {
  if (process.env.AGENCY_CHECKS && !process.env.AGENCY_CHECKS.split(",").some(c => label.endsWith(`-${c}`))) return;
  try { const details = await fn(); checks.push({ label, status: "passed", details }); }
  catch (error) { checks.push({ label, status: "failed", error: error.stack, trace: await page.evaluate(() => ({ events: window.__agency?.uiEvents, focus: document.activeElement?.outerHTML, viewport: { width: innerWidth, height: innerHeight } })).catch(() => null) }); await shot(page, `${label.replace(/[^a-z0-9-]/gi, "-")}-failure`).catch(() => {}); }
}
try {
  for (const engine of engines) {
    let browser;
    try {
      const executablePath = process.env[`AGENCY_${engine.toUpperCase()}_BIN`];
      browser = await playwright[engine].launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
      report.engines.push({ name: engine, version: browser.version(), executablePath: executablePath ?? playwright[engine].executablePath() });
      for (const v of selected) {
        const prefix = `${engine}-${v.name}`;
        const context = await browser.newContext({ viewport: { width: v.width, height: v.height }, deviceScaleFactor: v.dpr ?? 1, colorScheme: v.theme, reducedMotion: v.motion, hasTouch: Boolean(v.touch), locale: "pt-BR", serviceWorkers: "block" });
        await context.route("**/*", route => route.request().url() === "https://agency-fixture.invalid/product.webp"
          ? route.fulfill({ status: 200, contentType: "image/webp", body: photoFixture })
          : new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        await context.addInitScript({ content: authenticatedQualityFixtureScript() + "\n" + overlay({ ...v, traceResize: Boolean(process.env.AGENCY_TRACE_RESIZE) }) });
        const page = await context.newPage();
        page.setDefaultTimeout(12_000);
        page.on("console", message => { if (message.text().startsWith("AGENCY_RESIZE")) console.log(message.text()); });
        page.on("pageerror", error => errors.push({ prefix, url: page.url(), message: error.message, stack: error.stack }));
        async function goto(path, ready) {
          await page.goto(origin + path, { waitUntil: "domcontentloaded" });
          if (v.zoom) await page.evaluate(zoom => { document.documentElement.style.zoom = String(zoom); }, v.zoom);
          await page.locator(ready).first().waitFor({ state: "visible" });
        }
        await check(page, `${prefix}-shell`, async () => {
          await goto("/app/settings", ".set-page");
          if (process.env.AGENCY_INSPECT) {
            await writeFile(resolve(output, `${prefix}-dom.json`), JSON.stringify(await page.locator("button,a,[role=tab]").evaluateAll(nodes => nodes.map(n => ({ tag: n.tagName, role: n.getAttribute("role"), text: n.textContent?.slice(0,100), aria: n.getAttribute("aria-label"), cls: n.className }))), null, 2));
          }
          const expand = page.locator(".ros-rail-expand");
          if (await expand.isVisible()) {
            await expand.click();
            await page.locator(".ros-flyout").waitFor({ state: "visible" });
            await shot(page, `${prefix}-sidebar`);
            await page.keyboard.press("Escape");
            await page.locator(".ros-flyout").waitFor({ state: "detached" });
            assert.equal(await expand.evaluate(e => document.activeElement === e), true, "sidebar restores focus");
          }
          const theme = page.locator(".ros-theme-toggle");
          if (await theme.isVisible()) {
            await theme.focus(); await page.keyboard.press("ArrowDown");
            const menu = page.locator(".ros-theme-menu");
            await menu.waitFor({ state: "visible" });
            await page.waitForFunction(() => document.querySelector(".ros-theme-menu")?.contains(document.activeElement));
            assert.equal(await menu.evaluate(e => e.contains(document.activeElement)), true);
            await shot(page, `${prefix}-topbar-theme`);
            await page.keyboard.press("Escape"); await menu.waitFor({ state: "detached" });
            assert.equal(await theme.evaluate(e => document.activeElement === e), true);
          }
          await shot(page, `${prefix}-shell`);
          const data = await observe(page); assert.ok(data.overflow <= 1, `page overflow ${data.overflow}px`); return data;
        });
        if (v.width >= 768) {
          await check(page, `${prefix}-catalog`, async () => {
            await goto("/app/menu", "section.mw");
            const tabs = page.locator(".mw [role=tablist]").first();
            const selectedTab = tabs.locator('[role=tab][aria-selected="true"]');
            await selectedTab.focus(); await page.keyboard.press("End");
            assert.equal(await tabs.locator('[role=tab]').last().getAttribute("aria-selected"), "true");
            await page.keyboard.press("Home");
            assert.equal(await tabs.locator('[role=tab]').first().getAttribute("aria-selected"), "true");
            const interactionFrames = [];
            for (let index = 0; index < 21; index++) {
              await page.evaluate(() => {
                window.__agency.nextKeyPaint = new Promise(resolve => document.addEventListener("keydown", () => {
                  const start = performance.now(); requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now() - start)));
                }, { once: true, capture: true }));
              });
              await page.keyboard.press(index % 2 ? "Home" : "End");
              const elapsed = await page.evaluate(() => window.__agency.nextKeyPaint);
              if (index) interactionFrames.push(elapsed);
            }
            await page.keyboard.press("Home");
            await shot(page, `${prefix}-catalog`);
            const data = await observe(page); assert.ok(data.overflow <= 1);
            const sorted = [...interactionFrames].sort((a,b) => a-b);
            return { ...data, warmKeyboardFrames: { samples: interactionFrames, median: sorted[Math.floor(sorted.length / 2)], p95: sorted[Math.ceil(sorted.length * .95)-1], warmups: 1, definition: "keydown to second animation frame on loaded catalog tab switch, no CPU throttle; not INP" } };
          });
          await check(page, `${prefix}-sinapse`, async () => {
            await goto("/app/ai", ".bchat-composer");
            await page.locator(".bchat-voice-trigger").click();
            const voice = page.locator(".bchat-voice-panel");
            if (v.motion === "reduce") assert.equal(await voice.evaluate(e => getComputedStyle(e).animationName), "none");
            assert.equal(await voice.locator("textarea").evaluate(e => getComputedStyle(e).gridArea), "auto", "composer text grid must not leak into voice transcript");
            assert.equal(await page.evaluate(() => window.__agency.speechStarts), 0);
            const start = voice.getByRole("button", { name: "Começar a falar", exact: true });
            assert.equal(await start.isDisabled(), true);
            await voice.locator('input[type="checkbox"]').check(); await start.click();
            await shot(page, `${prefix}-voice`);
            await voice.getByRole("button", { name: "Parar e revisar", exact: true }).click();
            await voice.getByRole("button", { name: "Usar no rascunho", exact: true }).click();
            assert.equal(await page.locator("#sinapse-chat-question").inputValue(), "Resumo de vendas do turno");
            assert.equal(await page.evaluate(() => window.__agency.requests.length), 0, "no auto-submit");
            await page.locator("#sinapse-chat-question").press("Enter");
            await page.locator(".bchat-chart-data-toggle").click();
            await page.getByRole("button", { name: "Resposta não útil", exact: true }).click();
            const feedback = page.locator(".bchat-feedback-details");
            if (v.motion === "reduce") assert.equal(await feedback.evaluate(e => getComputedStyle(e).animationName), "none");
            await feedback.locator("select").selectOption("INCOMPLETE");
            await feedback.locator("textarea").fill("Detalhar o período da consulta.");
            await shot(page, `${prefix}-sinapse-feedback`);
            await feedback.getByRole("button", { name: "Salvar detalhes", exact: true }).click();
            const requests = await page.evaluate(() => window.__agency.requests);
            assert.ok(requests.some(r => r.body.reasonCode === "INCOMPLETE"));
            const comparison = page.locator(".bchat-dish-comparison");
            await comparison.scrollIntoViewIfNeeded();
            assert.match(await comparison.innerText(), /Não é lucro líquido/);
            assert.match(await comparison.innerText(), /125%/);
            assert.equal(await comparison.getByRole("button", { name: "Preparar esta alternativa", exact: true }).nth(1).isDisabled(), true);
            const source = comparison.locator("summary").first();
            await source.focus(); await source.press("Enter");
            assert.equal(await source.evaluate(n => n.parentElement.open), true);
            await comparison.screenshot({ path: resolve(output, `${prefix}-dish-comparison.png`), animations: "disabled" });
            const prepare = comparison.getByRole("button", { name: "Preparar esta alternativa", exact: true }).first();
            await prepare.focus(); await prepare.press("Enter");
            await page.locator(".bchat-action.is-proposed").waitFor({ state: "visible" });
            assert.equal(await page.locator(".bchat-action.is-preview").count(), 1);
            assert.equal(await page.locator(".bchat-action-confirm").count(), 1);
            const finalRequests = await page.evaluate(() => window.__agency.requests);
            assert.equal(finalRequests.filter(r => r.path.endsWith("/dish-comparisons/select")).length, 1);
            assert.equal(finalRequests.filter(r => r.path.endsWith("/confirm")).length, 0);
            const data = await observe(page); assert.ok(data.overflow <= 1); return { ...data, requests: finalRequests };
          });
          await check(page, `${prefix}-photo-brief`, async () => {
            await goto("/app/menu", "section.mw");
            await page.locator(".mw-row[role=row]").first().click();
            await page.getByRole("button", { name: "Editar", exact: true }).click();
            const brief = page.locator(".product-photo-brief");
            await brief.waitFor({ state: "visible" });
            const before = await page.evaluate(() => window.__agency.mutations.length);
            const summary = brief.locator("summary");
            await summary.focus(); await summary.press("Enter");
            await brief.locator("textarea").waitFor({ state: "visible" });
            const fields = brief.locator("input");
            assert.equal(await fields.count(), 3);
            for (let index = 0; index < 3; index++) {
              await fields.nth(index).fill(`Direção sintética ${index + 1}`);
              await fields.nth(index).press("Enter");
              assert.equal(await brief.isVisible(), true, "auxiliary Enter must preserve the editor");
              assert.equal(await page.evaluate(() => window.__agency.mutations.length), before, "auxiliary Enter must not save the product");
            }
            const square = brief.getByRole("button", { name: "Recorte mobile 1:1", exact: true });
            await square.focus(); await square.press("Enter");
            assert.equal(await square.getAttribute("aria-pressed"), "true");
            await page.evaluate(() => { Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => { throw new Error("Local denied fixture"); } } }); });
            await brief.getByRole("button", { name: "Copiar briefing", exact: true }).click();
            await page.getByText("Não foi possível copiar. Selecione o texto acima para copiar manualmente.", { exact: true }).waitFor();
            assert.ok(await brief.locator("textarea").inputValue());
            assert.equal(await page.evaluate(() => window.__agency.mutations.length), before, "auxiliary Enter/crop/copy must not submit or call mutation API");
            // The tall editor exceeds the viewport. Element/full-page capture
            // may resize a browser viewport: preserve the app's screen gate.
            await shot(page, `${prefix}-photo-brief`);
            await brief.locator("textarea").focus(); await page.keyboard.press("Escape");
            await brief.locator(".product-photo-brief__body").waitFor({ state: "detached" });
            assert.equal(await summary.evaluate(n => n === document.activeElement), true);
            const data = await observe(page); assert.ok(data.overflow <= 1); return { ...data, localOnly: true, auxiliaryInputsEnterChecked: 3, imageFixture: "existing bundled illustration, not a photographed food fidelity test" };
          });
          await check(page, `${prefix}-handoff`, async () => {
            await goto("/app/ai", ".bchat-composer");
            await page.getByRole("button", { name: "Turno", exact: true }).click();
            const menu = page.locator(".cmd-menu summary"); await menu.focus(); await menu.press("Enter");
            await page.getByRole("button", { name: "Passagem de turno", exact: true }).click();
            const drawer = page.getByRole("dialog", { name: "Passagem de turno", exact: true });
            await drawer.getByText("Conta pendente sintética", { exact: true }).waitFor();
            await drawer.getByRole("button", { name: "Adicionar nota", exact: true }).click();
            await drawer.locator("textarea").fill("Conferir louça antes de encerrar o turno.");
            await drawer.screenshot({ path: resolve(output, `${prefix}-handoff-prepare.png`), animations: "disabled" });
            const save = drawer.getByRole("button", { name: "Registrar passagem", exact: true });
            await save.focus(); await save.press("Enter");
            const receive = drawer.getByRole("button", { name: "Confirmar recebimento do resumo", exact: true });
            await receive.waitFor(); await receive.focus(); await receive.press("Enter");
            await drawer.getByText("Recebimento registrado", { exact: true }).waitFor();
            await drawer.getByText("Conferir louça antes de encerrar o turno.", { exact: true }).waitFor();
            const calls = await page.evaluate(() => window.__agency.requests.filter(r => r.path.includes("/shifts/handoff")));
            assert.equal(calls.filter(r => r.path === "/api/shifts/handoff" && r.method === "POST").length, 1);
            assert.equal(calls.filter(r => r.path.endsWith("/acknowledge")).length, 1);
            const geometry = await drawer.evaluate(n => ({ width: n.clientWidth, overflow: n.scrollWidth - n.clientWidth })); assert.ok(geometry.overflow <= 1);
            await drawer.screenshot({ path: resolve(output, `${prefix}-handoff-received.png`), animations: "disabled" });
            await page.keyboard.press("Escape"); await drawer.waitFor({ state: "detached" });
            const data = await observe(page); assert.ok(data.overflow <= 1); return { ...data, calls, geometry, receiptOnly: true };
          });
        } else {
          await check(page, `${prefix}-operational-reflow-gate`, async () => {
            await goto("/app/menu", ".ros-screen-gate,section.mw");
            const data = await observe(page); assert.ok(data.overflow <= 1); await shot(page, `${prefix}-catalog-reflow`);
            return { ...data, operationalGateVisible: await page.locator(".ros-screen-gate").isVisible() };
          });
        }
        await check(page, `${prefix}-storefront-funnel`, async () => {
          await goto("/app/settings?tab=storefront", ".set-page");
          // The settings shell owns tab selection; route query support is probed
          // before falling back to an actual visible tab click.
          if (!(await page.locator('[data-tile="funnel"]').count())) {
            const storefront = page.getByRole("button", { name: "Loja pública", exact: true });
            if (!(await storefront.isVisible())) await page.locator(".set-nav-switch").click();
            await storefront.click();
          }
          const tile = page.locator(v.width >= 768 ? '[data-tile="funnel"]' : '.sfx-mfunnel');
          await tile.waitFor({ state: "visible" });
          await tile.scrollIntoViewIfNeeded(); await shot(page, `${prefix}-funnel`);
          const geometry = await tile.evaluate(e => ({ text: e.textContent, scrollWidth: e.scrollWidth, clientWidth: e.clientWidth, scrollHeight: e.scrollHeight, clientHeight: e.clientHeight, rect: e.getBoundingClientRect().toJSON() }));
          if (v.width >= 768) assert.ok(geometry.text.includes("150%"), "conversion above 100% stays visible");
          assert.ok(geometry.scrollWidth <= geometry.clientWidth + 1, "tile has no horizontal overflow");
          assert.ok(geometry.scrollHeight <= geometry.clientHeight + 1, `tile vertical clipping ${geometry.scrollHeight}/${geometry.clientHeight}`);
          assert.ok(geometry.text.includes("Cobertura não verificada"));
          await tile.getByRole("button", { name: "Como medimos", exact: true }).focus();
          await page.keyboard.press("Enter");
          const dialog = page.getByRole("dialog", { name: "Como medimos", exact: true });
          await dialog.waitFor({ state: "visible" });
          assert.ok((await dialog.textContent()).includes("horas completas"));
          await shot(page, `${prefix}-funnel-method`);
          await page.keyboard.press("Tab");
          assert.equal(await dialog.evaluate(e => e.contains(document.activeElement)), true, "modal traps focus");
          await page.keyboard.press("Escape");
          await dialog.waitFor({ state: "detached" });
          assert.equal(await tile.getByRole("button", { name: "Como medimos", exact: true }).evaluate(e => document.activeElement === e), true);
          return { ...await observe(page), geometry };
        });
        if (v.width >= 768) await check(page, `${prefix}-onboarding-return`, async () => {
          await goto("/app/onboarding", ".onboarding-next");
          await page.locator(".onboarding-next").getByRole("button", { name: "Abrir configuração", exact: true }).click();
          await page.locator("section.mw").waitFor({ state: "visible" });
          const stored = await page.evaluate(() => JSON.parse(sessionStorage.getItem("ros-onboarding-return-v1")));
          assert.equal(stored.runId, "quality-onboarding"); assert.equal(stored.stepKey, "catalog");
          await page.getByRole("button", { name: "Voltar para verificar", exact: true }).click();
          await page.locator('[data-onboarding-returned="true"]').waitFor({ state: "visible" });
          await shot(page, `${prefix}-onboarding-return`);
          const data = await observe(page); assert.ok(data.overflow <= 1); return { ...data, sameRun: stored.runId, step: stored.stepKey };
        });
        await context.close();
        await writeFile(resolve(output, "receipt.json"), JSON.stringify(report, null, 2));
        console.log(prefix, checks.filter(c => c.label.startsWith(prefix)).map(c => `${c.label.split(prefix+"-")[1]}:${c.status}`).join(" "));
      }
    } catch (error) { errors.push({ engine, message: error.stack }); console.error(engine, error.message); }
    finally { await browser?.close(); }
  }
} finally { await stopPreview(server); }
report.finishedAt = new Date().toISOString();
report.summary = { passed: checks.filter(c => c.status === "passed").length, failed: checks.filter(c => c.status === "failed").length, runtimeErrors: errors.length };
await writeFile(resolve(output, "receipt.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report.summary));
process.exitCode = report.summary.failed || errors.length ? 1 : 0;
