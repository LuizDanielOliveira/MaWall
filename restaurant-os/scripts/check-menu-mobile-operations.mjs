#!/usr/bin/env node
/** Local Chromium exercise: fixture failures, replay and reduced web viewport.
 * No physical device, native keyboard, real PSP or production request is used.
 * Reuses the storefront artifact, production static server and existing doubles.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cp,
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createSpaServer } from "../apps/menu/serve.mjs";
import {
  availablePort,
  captureOutput,
  CdpClient,
  launchBrowser,
  requestJson,
  waitForBrowserJson,
} from "./check-web-browser-quality.mjs";
import {
  CLOCK_EPOCH,
  JOURNEYS,
  MENU_FIXTURE,
  QUOTE_FIXTURE,
  createSession,
  deterministicEnvironmentSource,
  evaluate,
  installProviderDouble,
  openOrderSurface,
  pub03RuntimeAudit,
  storeFixtureForJourney,
  waitForCondition,
} from "./check-menu-browser-quality.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const reportPath = resolve(
  root,
  process.argv.find((a) => a.startsWith("--report="))?.slice(9) ??
    ".tmp/mobile-checkout-operations.json",
);
const filter = process.argv.find((a) => a.startsWith("--case="))?.slice(7);
const cases = [
  {
    id: "decline-to-pix-320-light",
    width: 320,
    height: 568,
    theme: "light",
    outcome: "decline",
  },
  {
    id: "lost-response-replay-390-dark",
    width: 390,
    height: 844,
    theme: "dark",
    outcome: "lost",
  },
  {
    id: "lost-response-reload-360-light",
    width: 360,
    height: 800,
    theme: "light",
    outcome: "lost",
    reload: true,
  },
  {
    id: "slow-card-reduced-viewport-430-dark",
    width: 430,
    height: 800,
    theme: "dark",
    outcome: "paid",
    slow: true,
    reducedHeight: 340,
  },
].filter((c) => !filter || c.id === filter);
assert(cases.length, "Unknown mobile operations case");
const report = {
  schemaVersion: 1,
  scope: "LOCAL_CHROMIUM_FIXTURES_ONLY",
  startedAt: new Date().toISOString(),
  sourceSha: execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: root,
    encoding: "utf8",
  }).trim(),
  notProven: [
    "PHYSICAL_PHONE",
    "NATIVE_IME",
    "REAL_PSP",
    "PRODUCTION_REPLAY",
    "SAFARI_IOS",
  ],
  conditions: {
    assetsNetwork: "CDP150ms/200000Bps in slow case",
    apiNetwork: "fixture850ms reads/1800ms commands in slow case",
    provider: "existing hermetic SDK and cross-origin fields",
    clock: "existing controlled Date",
    polling: "existing suppressed long intervals",
    timeouts: "native setTimeout restored",
  },
  cases: [],
};
let server, browser, browserProfile, served;
try {
  const distribution = join(root, "apps/menu/dist");
  const version = await readFile(join(distribution, "version.json"), "utf8");
  report.artifact = {
    version: JSON.parse(version),
    versionSha256: createHash("sha256").update(version).digest("hex"),
  };
  served = await mkdtemp(join(tmpdir(), "mawall-mobile-operations-dist-"));
  await cp(distribution, served, { recursive: true });
  // Hash the exact copied artifact; local builds may intentionally have a null
  // commit in version.json, and the source checkout can move during the run.
  report.artifact.files = [];
  for (const name of (await readdir(served, { recursive: true })).sort()) {
    if (!/\.(?:html|js|css|json)$/.test(name)) continue;
    const bytes = await readFile(join(served, name));
    report.artifact.files.push({
      path: name.replaceAll("\\", "/"),
      bytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
  }
  server = createSpaServer(served);
  const port = await availablePort();
  await new Promise((resolvePromise) =>
    server.listen(port, "127.0.0.1", resolvePromise),
  );
  const previewUrl = `http://127.0.0.1:${port}`;
  browserProfile = await mkdtemp(
    join(tmpdir(), "mawall-mobile-operations-chrome-"),
  );
  const debuggingPort = await availablePort();
  browser = launchBrowser({ debuggingPort, userDataDirectory: browserProfile });
  const browserHttpUrl = `http://127.0.0.1:${debuggingPort}`;
  const versionInfo = await waitForBrowserJson({
    url: `${browserHttpUrl}/json/version`,
    timeoutMs: 60000,
    code: "MOBILE_CHROME_NOT_READY",
    browser,
    browserOutput: captureOutput(browser),
  });
  report.browser = versionInfo.Browser;
  for (const scenario of cases) {
    console.log(`[mobile-operations] ${scenario.id}`);
    report.cases.push(await runCase({ scenario, previewUrl, browserHttpUrl }));
    await mkdir(dirname(reportPath), { recursive: true });
    await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n");
  }
  report.status = report.cases.every((c) => c.status === "PASS")
    ? "PASS"
    : "FAIL";
} catch (error) {
  report.status = "ERROR";
  report.error = String(error.stack ?? error).slice(0, 3000);
} finally {
  report.finishedAt = new Date().toISOString();
  await mkdir(dirname(reportPath), { recursive: true });
  await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n");
  if (server)
    await new Promise((resolvePromise) => server.close(resolvePromise));
  if (browser) browser.kill("SIGTERM");
  // Only the exact task-owned directories created above can be removed.
  for (const directory of [browserProfile, served])
    if (directory) {
      assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
      assert(
        /^mawall-mobile-operations-(?:chrome|dist)-/.test(basename(directory)),
      );
      await rm(directory, { recursive: true, force: true }).catch(() => {});
    }
}
console.log(
  JSON.stringify(
    {
      status: report.status,
      cases: report.cases.map((c) => ({
        id: c.id,
        status: c.status,
        error: c.error,
      })),
      report: reportPath,
    },
    null,
    2,
  ),
);
if (report.status !== "PASS") process.exitCode = 1;

async function runCase({ scenario, previewUrl, browserHttpUrl }) {
  const target = await requestJson(`${browserHttpUrl}/json/new?about:blank`, {
    method: "PUT",
  });
  const cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
  const result = {
    id: scenario.id,
    viewport: { width: scenario.width, height: scenario.height },
    theme: scenario.theme,
    status: "RUNNING",
    surfaces: [],
  };
  const send = cdp.send.bind(cdp);
  cdp.send = async (method, params) => {
    let timer;
    try {
      return await Promise.race([
        send(method, params),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`CDP_TIMEOUT:${method}`)),
            20000,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
  cdp.socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.method !== "Page.javascriptDialogOpening") return;
    (result.dialogs ??= []).push({ type: message.params.type });
    if (scenario.reload && message.params.type === "beforeunload") {
      // The app correctly warns while a payment outcome is unknown. This case
      // explicitly exercises the shopper confirming a reload, not bypassing
      // an authorization or silently discarding the locked payment command.
      void cdp
        .send("Page.handleJavaScriptDialog", { accept: true })
        .catch(() => {});
    }
  });
  try {
    await Promise.all([
      cdp.send("Page.enable"),
      cdp.send("Runtime.enable"),
      cdp.send("Network.enable"),
    ]);
    await cdp.send("Network.setBypassServiceWorker", { bypass: true });
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    await cdp.send("Network.setBlockedURLs", {
      urls: ["*kaspersky-labs.com*", "*kis.v2.scr*"],
    });
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [
        { name: "prefers-color-scheme", value: scenario.theme },
        { name: "prefers-reduced-motion", value: "reduce" },
      ],
    });
    const resize = (height) =>
      cdp.send("Emulation.setDeviceMetricsOverride", {
        width: scenario.width,
        height,
        deviceScaleFactor: 1,
        mobile: false,
        screenWidth: scenario.width,
        screenHeight: scenario.height,
      });
    await resize(scenario.height);
    if (scenario.slow)
      await cdp.send("Network.emulateNetworkConditions", {
        offline: false,
        latency: 150,
        downloadThroughput: 200000,
        uploadThroughput: 75000,
        connectionType: "cellular4g",
      });
    const journey = JOURNEYS.find((j) => j.id === "card-online");
    const store = structuredClone(storeFixtureForJourney(journey));
    store.onlinePayment.pix = "offered";
    const config = {
      epoch: CLOCK_EPOCH,
      slug: "quality-storefront",
      menu: MENU_FIXTURE,
      quote: QUOTE_FIXTURE,
      store,
      tracking: { paymentStatus: "PAID", awaitingPayment: false },
      preserveStorage: true,
    };
    const prelude = `globalThis.__mobileNativeTimeout = globalThis.setTimeout.bind(globalThis); if(!sessionStorage.getItem('mobile-fixture:${scenario.id}')) {localStorage.clear(); sessionStorage.clear(); sessionStorage.setItem('mobile-fixture:${scenario.id}','1');}`;
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source:
        prelude +
        deterministicEnvironmentSource(config) +
        `\nglobalThis.setTimeout=globalThis.__mobileNativeTimeout;(${operationalDouble.toString()})(${JSON.stringify(scenario)});`,
    });
    const provider = await installProviderDouble(cdp, {
      fullDevice: true,
      onlyDeviceProfile: false,
    });
    const session = createSession({
      cdp,
      viewport: { name: scenario.id, ...result.viewport, deviceScaleFactor: 1 },
      journey,
    });
    await cdp.send("Page.navigate", {
      url: `${previewUrl}/pedir/quality-storefront`,
    });
    await session.waitFor(".shop-card__add", 20000);
    await session.tap(".shop-card__add");
    const order = await openOrderSurface(session);
    await session.tap(`${order} .shop-order__cta`);
    await session.waitFor(".shop-co");
    await session.fill("input[autocomplete='tel']", "11987654321");
    await session.fill("input[autocomplete='name']", "Cliente Operacao");
    await session.tap(".shop-co__optional > summary");
    await session.fill(".shop-co__optional textarea", "Tocar a campainha");
    await session.tapByText(".shop-pay__card", "Cartão de crédito");
    await session.waitForCardForm(20000);
    await session.typeIntoSecureField("card-secure-number", "5031433215406351");
    await session.typeIntoSecureField("card-secure-expiry", "1130");
    await session.typeIntoSecureField("card-secure-cvc", "123");
    await session.fill(
      ".shop-cardpay input[autocomplete='cc-name']",
      "CLIENTE QUALIDADE",
    );
    await session.fill(
      ".shop-cardpay input[inputmode='numeric']",
      "11144477735",
    );
    await session.fill(
      ".shop-cardpay input[type='email']",
      "cliente@exemplo.com",
    );
    // O aceite de privacidade em caixa de marcar saiu do fechamento (o aviso
    // virou link, `.shop-co__privacy-link`): o toque incondicional parava o
    // roteiro aqui (revisao de engenharia da R3, E11). Fica condicional, como
    // nos roteiros irmaos, para uma filial que ainda o mostre.
    if (await session.visible(".shop-co__consent")) {
      await session.tap(".shop-co__consent");
    }
    if (scenario.reducedHeight) {
      await session.tap(".shop-cardpay input[type='email']");
      await resize(scenario.reducedHeight);
      await evaluate(
        cdp,
        () =>
          new Promise((resolvePromise) =>
            requestAnimationFrame(() =>
              requestAnimationFrame(() => resolvePromise(null)),
            ),
          ),
      );
      result.reducedViewport = await evaluate(cdp, mobileLayout);
      assert.equal(result.reducedViewport.focusedElement, "INPUT");
      assert.equal(result.reducedViewport.horizontalOverflow, 0);
      assert(
        result.reducedViewport.fieldReachable,
        "Focused field obstructed in reduced viewport",
      );
      assert(
        result.reducedViewport.ctaReachable,
        "Checkout CTA obstructed in reduced viewport",
      );
      await resize(scenario.height);
    }
    // A PAGINA DO CARTAO (#402/#405) so devolve o fechamento depois do
    // "Confirmar", como nos roteiros irmaos (`check-menu-payment-recovery`,
    // percursos de cartao do gate principal). Sem este toque o roteiro morria
    // em "elemento inexistente" no botao de enviar, que so existe no
    // fechamento — o gate estava parado aqui desde aquela mudanca, antes da R4.
    await session.tap(".shop-cardpay__confirm");
    await session.waitFor(".shop-co__block input[type='tel']", 12000);
    const audit = async (label) => {
      const measured = await evaluate(cdp, pub03RuntimeAudit, {
        label,
        expected: {
          colorScheme: scenario.theme,
          forcedColors: false,
          reducedMotion: true,
          textScale: 1,
          android: false,
        },
      });
      result.surfaces.push(measured);
      assert.deepEqual(measured.failures, [], `${label} surface failure`);
    };
    await audit("checkout-ready");
    await session.advanceClock(20000);
    await session.tap(".shop-bar button[type='submit']");
    if (scenario.slow) {
      result.inFlight = await evaluate(cdp, () => ({
        disabled: document.querySelector('.shop-bar button[type="submit"]')
          ?.disabled,
        done: Boolean(document.querySelector(".shop-done2")),
      }));
      assert(
        result.inFlight.disabled && !result.inFlight.done,
        "Slow submit must remain locked until response",
      );
    }
    if (scenario.outcome === "decline") {
      await waitForCondition(
        cdp,
        () => document.body.textContent.includes("Não foi possível pagar com cartão"),
        undefined,
        12000,
        "visible card refusal",
      );
      result.decline = await evaluate(cdp, () => ({
        done: Boolean(document.querySelector(".shop-done2")),
        phone: document.querySelector('input[autocomplete="tel"]')?.value,
        name: document.querySelector('input[autocomplete="name"]')?.value,
        note: document.querySelector(".shop-co__optional textarea")?.value,
        enabled: !document.querySelector('.shop-bar button[type="submit"]')
          ?.disabled,
        error: document.querySelector(".shop-error")?.textContent,
      }));
      assert(
        !result.decline.done && result.decline.enabled,
        "Refusal must leave a usable checkout",
      );
      assert.equal(result.decline.note, "Tocar a campainha");
      assert.equal(result.decline.name, "Cliente Operacao");
      await audit("card-declined");
      await session.tapByText(".shop-pay__card", "Pix");
      await session.tap(".shop-bar button[type='submit']");
      await session.waitFor(".shop-pix__code", 12000);
      result.pixCodePresent =
        (await session.textOf(".shop-pix__code")).length > 40;
      assert(result.pixCodePresent);
    } else if (scenario.outcome === "lost") {
      await session.waitFor(".shop-co__main .shop-error", 12000);
      result.unknown = await evaluate(cdp, () => ({
        submitDisabled: document.querySelector(
          '.shop-bar button[type="submit"]',
        )?.disabled,
        warning: document.querySelector(".shop-co__main .shop-error")
          ?.textContent,
        cardSecretsPersisted: Object.entries(localStorage).some(
          ([key, value]) =>
            !key.startsWith("mobile-fixture:") &&
            /quality-card-token|5031433215406351|11144477735/.test(value),
        ),
      }));
      assert(
        result.unknown.submitDisabled,
        "Uncertain payment must lock resubmission",
      );
      assert(
        !result.unknown.cardSecretsPersisted,
        "Card token or payer document was persisted",
      );
      if (scenario.reload) {
        console.log(
          `[mobile-operations] ${scenario.id}: reloading uncertain checkout`,
        );
        const loaded = nextEvent(cdp, "Page.loadEventFired");
        await cdp.send("Page.reload", { ignoreCache: true });
        await loaded;
        console.log(
          `[mobile-operations] ${scenario.id}: waiting for automatic recovery`,
        );
      } else await session.tap(".shop-co__main .shop-error button");
      await session.waitFor(".shop-paid", 12000);
    } else await session.waitFor(".shop-paid", 20000);
    await audit("tracking");
    result.transport = await evaluate(cdp, () =>
      JSON.parse(sessionStorage.getItem("mobile-fixture:ledger")),
    );
    assert.equal(result.transport.createdOrders, 1);
    if (scenario.outcome === "lost") {
      assert.equal(result.transport.requests.length, 2);
      const [first, replay] = result.transport.requests;
      assert.equal(first.key, replay.key);
      assert.equal(first.snapshot, replay.snapshot);
      assert(
        first.hasCard && !replay.hasCard,
        "Replay must reuse command without retokenizing",
      );
    }
    result.runtimeErrors = await evaluate(
      cdp,
      () => globalThis.__menuGate.runtimeErrors,
    );
    assert.deepEqual(result.runtimeErrors, []);
    assert.equal(provider.unmapped.length, 0);
    result.providerRequests = provider.served.length;
    result.status = "PASS";
  } catch (error) {
    result.status = "FAIL";
    result.error = String(error.stack ?? error).slice(0, 2200);
    result.network = [...cdp.networkTrace.values()].map((request) => {
      const copy = { ...request };
      if (copy.url) {
        const url = new URL(copy.url);
        url.search = "";
        url.hash = "";
        copy.url = url.href;
      }
      return copy;
    });
    result.diagnostic = await evaluate(cdp, () => ({
      text: document.body.textContent.slice(-3000),
      errors: globalThis.__menuGate?.runtimeErrors,
      ledger: JSON.parse(
        sessionStorage.getItem("mobile-fixture:ledger") ?? "null",
      ),
    })).catch(() => null);
  } finally {
    cdp.close();
    await fetch(`${browserHttpUrl}/json/close/${target.id}`).catch(() => {});
  }
  // Only hashes of fake command identity/payload are written to reports.
  for (const ledger of [result.transport, result.diagnostic?.ledger])
    if (ledger) {
      delete ledger.cachedResponse;
      for (const request of ledger.requests) {
        request.keySha256 = createHash("sha256")
          .update(request.key ?? "")
          .digest("hex");
        request.snapshotSha256 = createHash("sha256")
          .update(request.snapshot ?? "")
          .digest("hex");
        delete request.key;
        delete request.snapshot;
      }
    }
  return result;
}

function nextEvent(cdp, method) {
  return new Promise((resolvePromise, reject) => {
    const listener = (event) => {
      const message = JSON.parse(event.data);
      if (message.method === method) {
        clearTimeout(timer);
        cdp.socket.removeEventListener("message", listener);
        resolvePromise(message.params);
      }
    };
    const timer = setTimeout(() => {
      cdp.socket.removeEventListener("message", listener);
      reject(new Error(`CDP_EVENT_TIMEOUT:${method}`));
    }, 20000);
    cdp.socket.addEventListener("message", listener);
  });
}

function mobileLayout() {
  const field = document.activeElement;
  field.scrollIntoView({ block: "center", behavior: "instant" });
  const reachable = (e) => {
    const r = e?.getBoundingClientRect();
    if (!r || r.width <= 0 || r.height <= 0) return false;
    const hit = document.elementFromPoint(
      r.x + r.width / 2,
      r.y + r.height / 2,
    );
    return hit === e || e.contains(hit);
  };
  const geometry = Object.fromEntries(
    [
      ".shop",
      ".shop-co",
      ".shop-co__head",
      ".shop-co__grid",
      ".shop-bar",
      '.shop-bar button[type="submit"]',
      ".shop-cardpay__confirm",
    ].map((selector) => {
      const e = document.querySelector(selector);
      const r = e?.getBoundingClientRect();
      const s = e && getComputedStyle(e);
      return [
        selector,
        {
          rect: r?.toJSON(),
          height: s?.height,
          position: s?.position,
          overflow: s?.overflow,
        },
      ];
    }),
  );
  return {
    focusedElement: field.tagName,
    viewport: {
      width: innerWidth,
      height: innerHeight,
      visualHeight: visualViewport?.height,
    },
    horizontalOverflow: Math.max(
      0,
      document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
    fieldReachable: reachable(field),
    ...(() => {
      // O CTA de quem esta digitando. No fechamento e o enviar da BARRA FIXA,
      // e ele tem de estar visivel e livre com o teclado aberto, sem rolar. Na
      // pagina do cartao (`data-screen=card`, desde #402/#405) o "Confirmar"
      // fica NO FIM DO FORMULARIO, sem barra fixa, por desenho: com 340 px de
      // tela e o campo centrado ele mora abaixo da dobra. A pergunta que vale
      // ali e se ele e ALCANCAVEL — rolando ate ele, o centro do botao recebe
      // o toque (nada fixo por cima). `ctaNeededScroll` fica no relatorio.
      const page = document.querySelector("[data-screen='card']");
      const cta = page
        ? document.querySelector(".shop-cardpay__confirm")
        : document.querySelector('.shop-bar button[type="submit"]');
      const visibleNow = reachable(cta);
      if (!page || visibleNow) {
        return { ctaReachable: visibleNow, ctaNeededScroll: false };
      }
      cta?.scrollIntoView({ block: "nearest", behavior: "instant" });
      return { ctaReachable: reachable(cta), ctaNeededScroll: true };
    })(),
    geometry,
  };
}

function operationalDouble(scenario) {
  const baseFetch = globalThis.fetch.bind(globalThis);
  const key = "mobile-fixture:ledger";
  const load = () =>
    JSON.parse(
      sessionStorage.getItem(key) ??
        '{"requests":[],"createdOrders":0,"cachedResponse":null}',
    );
  const save = (ledger) => sessionStorage.setItem(key, JSON.stringify(ledger));
  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(
      typeof input === "string" ? input : input.url,
      location.href,
    );
    if (!url.pathname.includes("/public/v1/")) return baseFetch(input, init);
    if (scenario.slow)
      await new Promise((r) =>
        globalThis.__mobileNativeTimeout(
          r,
          init.method === "POST" ? 1800 : 850,
        ),
      );
    if (
      (init.method ?? "GET").toUpperCase() === "POST" &&
      url.pathname.endsWith("/orders")
    ) {
      const ledger = load();
      const body = JSON.parse(init.body);
      const { card, ...snapshot } = body;
      ledger.requests.push({
        key: new Headers(init.headers).get("Idempotency-Key"),
        snapshot: JSON.stringify(snapshot),
        hasCard: Boolean(card),
        paymentIntent: body.paymentIntent,
      });
      if (scenario.outcome === "decline" && ledger.requests.length === 1) {
        save(ledger);
        return json(
          {
            // O corpo de hoje da API (R3: frase do emissor com no maximo 46
            // caracteres; R4: o motivo fechado ao lado). A frase longa de antes
            // da R3 cairia na reserva curta da loja, e o dublê mediria um corpo
            // que o servidor nao manda mais.
            code: "PUBLIC_ORDER_CARD_DECLINED",
            message: "Nada foi cobrado: este cartão não passou.",
            cardRefusalReason: "ISSUER_DECLINED",
          },
          402,
        );
      }
      if (ledger.cachedResponse) {
        save(ledger);
        return json(ledger.cachedResponse);
      }
      const response = await baseFetch(input, init);
      ledger.cachedResponse = await response.clone().json();
      ledger.createdOrders += 1;
      save(ledger);
      if (scenario.outcome === "lost" && ledger.requests.length === 1)
        throw new TypeError("Fixture: response lost after accepted command");
      return response;
    }
    if (url.pathname.includes("/t/") && scenario.outcome === "decline") {
      const response = await baseFetch(input, init);
      const body = await response.json();
      return json({ ...body, paymentStatus: "PENDING", awaitingPayment: true });
    }
    const response = await baseFetch(input, init);
    if (url.pathname.includes("/t/")) {
      const body = await response.json();
      const ledger = load();
      return json({
        ...body,
        totalCents: ledger.cachedResponse?.totalCents ?? body.totalCents,
      });
    }
    return response;
  };
}
