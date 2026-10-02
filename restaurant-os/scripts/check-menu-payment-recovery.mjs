#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cp,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CLOCK_EPOCH,
  JOURNEYS,
  MENU_FIXTURE,
  QUOTE_FIXTURE,
  createSession,
  deterministicEnvironmentSource,
  evaluate,
  installProviderDouble,
  storeFixtureForJourney,
} from "./check-menu-browser-quality.mjs";
import {
  availablePort,
  captureOutput,
  CdpClient,
  launchBrowser,
  requestJson,
  stopPreview,
  waitForBrowserJson,
  waitForHttp,
} from "./check-web-browser-quality.mjs";
import { createSpaServer } from "../apps/menu/serve.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const slug = "quality-storefront";
const viewport = {
  name: "mobile",
  width: 390,
  height: 844,
  deviceScaleFactor: 1,
};
const report = {
  schema: "mawall-menu-payment-recovery/1",
  startedAt: new Date().toISOString(),
  sourceSha: execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: root,
    encoding: "utf8",
  }).trim(),
  sourceWorkingTree: true,
  proof:
    "Built menu, production SPA server and Chromium; backend and PSP are controlled doubles. Not a physical iPhone/Safari test.",
  realProviderWrites: 0,
  cases: [],
};
const outputArgument = process.argv.find((arg) => arg.startsWith("--report="));
const output = resolve(
  root,
  outputArgument?.slice(9) ?? ".tmp/menu-payment-recovery.json",
);
let preview;
let browser;
let artifact;
let profile;

/** The v5 bag is a route. Keep recovery/financial assertions below unchanged. */
async function driveRecoveryJourney(session, journeyId) {
  await session.waitFor('.shop-card__add');
  await session.tap('.shop-card__add');
  await session.tap('.shop-orderbar__btn');
  await session.waitFor('.shop-cart .shop-order__cta');
  await session.tap('.shop-cart .shop-order__cta');
  await session.waitFor('.shop-co');
  if (journeyId === 'card-online') {
    await session.tapByText('.shop-pay__card', 'Cartão de crédito');
    await session.waitForCardForm();
    await session.typeIntoSecureField('card-secure-number', '5031433215406351');
    await session.typeIntoSecureField('card-secure-expiry', '1130');
    await session.typeIntoSecureField('card-secure-cvc', '123');
    await session.fill('.shop-cardpay input[autocomplete="cc-name"]', 'CLIENTE QUALIDADE');
    await session.fill('.shop-cardpay input[inputmode="numeric"]', '11144477735');
    await session.fill('.shop-cardpay input[type=email]', 'cliente@exemplo.com');
    // A pagina do cartao (#402/#405) so devolve o checkout depois do
    // Confirmar, que acende com validityChange dos tres campos do provedor.
    await session.tap('.shop-cardpay__confirm');
    await session.waitFor('.shop-co__block input[type=tel]');
  } else {
    await session.tapByText('.shop-pay__card', 'Pix');
  }
  await session.fill('.shop-co__block input[type=tel]', '11987654321');
  await session.fill('.shop-co__block input[autocomplete=name]', 'Cliente Qualidade');
  // A caixa de aceite saiu do checkout (o aviso passou a ser apresentado, sem
  // aceite fabricado); um bundle anterior ainda a tem, e ai ela e marcada.
  if (await session.visible('.shop-co__consent')) await session.tap('.shop-co__consent');
  await session.advanceClock(4000);
  await session.tap('.shop-bar button[type=submit]');
  // The logical confirmation wait is intercepted by runCase's unknown-outcome proof.
  await session.waitFor('.shop-done2');
  if (journeyId === 'card-online') await session.waitFor('.shop-order__paid');
  else await session.waitFor('.shop-order--pix button');
  await session.recordCspEvidence();
}

// This is the server double's journal, deliberately separate from product
// localStorage. It survives a document reload just as a real API database does.
function loseAcceptedResponse() {
  const originalFetch = globalThis.fetch;
  const key = "quality-server-order-journal";
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(
      typeof input === "string" ? input : input.url,
      location.href,
    );
    if (
      String(init.method).toUpperCase() !== "POST" ||
      !url.pathname.endsWith("/orders")
    ) {
      return originalFetch(input, init);
    }
    const headers = new Headers(init.headers);
    const idempotencyKey = headers.get("idempotency-key");
    const body = JSON.parse(String(init.body));
    const hadCardToken = Boolean(body.card?.token);
    delete body.card;
    const snapshot = JSON.stringify(body);
    const existing = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (existing) {
      existing.attempts += 1;
      existing.sameKey = existing.sameKey && existing.key === idempotencyKey;
      existing.sameSnapshot =
        existing.sameSnapshot && existing.snapshot === snapshot;
      existing.retryHadCardToken = hadCardToken;
      sessionStorage.setItem(key, JSON.stringify(existing));
      if (!existing.sameKey || !existing.sameSnapshot)
        throw new Error("RECOVERY_COMMAND_CHANGED");
      globalThis.__menuGate.lastTotalCents = existing.response.totalCents;
      return new Response(JSON.stringify(existing.response), {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "X-Public-Contract-Version": "1",
        },
      });
    }
    const response = await originalFetch(input, init);
    const accepted = await response.json();
    if (!response.ok || !accepted.trackingToken || accepted.totalCents <= 0) {
      return new Response(JSON.stringify(accepted), {
        status: response.status,
        headers: response.headers,
      });
    }
    sessionStorage.setItem(
      key,
      JSON.stringify({
        key: idempotencyKey,
        snapshot,
        response: accepted,
        attempts: 1,
        ordersCreated: 1,
        chargesCreated: body.paymentIntent?.endsWith("_ONLINE") ? 1 : 0,
        sameKey: true,
        sameSnapshot: true,
        firstHadCardToken: hadCardToken,
      }),
    );
    throw new TypeError("Failed to fetch");
  };
}

async function runCase(browserUrl, previewUrl, journeyId, reload) {
  const journey = JOURNEYS.find((candidate) => candidate.id === journeyId);
  assert(journey);
  const target = await requestJson(`${browserUrl}/json/new?about:blank`, {
    method: "PUT",
  });
  const cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
  const result = { journey: journeyId, reload, viewport, status: "FAILED" };
  console.log(`Starting ${journeyId}, reload=${reload}`);
  try {
    await Promise.all([
      cdp.send("Page.enable"),
      cdp.send("Runtime.enable"),
      cdp.send("Network.enable"),
    ]);
    cdp.socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (
        message.method === "Page.javascriptDialogOpening" &&
        message.params?.type === "beforeunload"
      ) {
        result.beforeUnloadConfirmed = true;
        void cdp.send("Page.handleJavaScriptDialog", { accept: true });
      }
    });
    await cdp.send("Network.setBypassServiceWorker", { bypass: true });
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    await cdp.send("Network.setBlockedURLs", {
      urls: ["*kaspersky-labs.com*", "*kis.v2.scr*"],
    });
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [
        { name: "prefers-reduced-motion", value: "reduce" },
        { name: "prefers-color-scheme", value: "light" },
      ],
    });
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source:
        `if (!sessionStorage.getItem('quality-recovery-started')) {
        localStorage.clear();
        sessionStorage.setItem('quality-recovery-started', 'yes');
      }\n` +
        deterministicEnvironmentSource({
          epoch: CLOCK_EPOCH,
          slug,
          menu: MENU_FIXTURE,
          store: storeFixtureForJourney(journey),
          quote: QUOTE_FIXTURE,
          tracking: journey.tracking,
          preserveStorage: true,
        }) +
        `\n(${loseAcceptedResponse.toString()})();`,
    });
    await installProviderDouble(cdp, {
      fullDevice: Boolean(journey.onlinePayment.card),
      onlyDeviceProfile: false,
    });
    await cdp.send("Page.navigate", { url: `${previewUrl}/pedir/${slug}` });
    const session = createSession({ cdp, viewport, journey });
    const waitFor = session.waitFor.bind(session);
    const recordCsp = session.recordCspEvidence.bind(session);
    let creationCspEvidence;
    session.recordCspEvidence = async () => {
      if (!creationCspEvidence) return recordCsp();
      const violations = await evaluate(
        cdp,
        () => globalThis.__menuGate.cspViolations,
      );
      assert.equal(violations.length, 0);
      return creationCspEvidence;
    };
    let recovered = false;
    session.waitFor = async (selector, ...args) => {
      if (selector === ".shop-done2" && !recovered) {
        recovered = true;
        await waitFor(".shop-error button");
        result.uncertainVisible = true;
        console.log(`Unknown outcome displayed: ${journeyId}`);
        const before = await evaluate(cdp, () => ({
          storage: Object.keys(localStorage).map((key) => ({
            key,
            value: localStorage.getItem(key),
          })),
          journal: JSON.parse(
            sessionStorage.getItem("quality-server-order-journal"),
          ),
        }));
        assert.equal(before.journal.attempts, 1);
        assert(before.journal.key?.length >= 8);
        assert(
          before.storage.some((entry) =>
            entry.value?.includes(before.journal.key),
          ),
        );
        assert(
          !before.storage.some((entry) =>
            entry.value?.includes("quality-card-token"),
          ),
        );
        result.durableCommandBeforeRetry = true;
        result.cardTokenAbsentFromProductStorage = true;
        creationCspEvidence = await recordCsp();
        if (journeyId === 'card-online') {
          // O cartao so existe se o provedor (dublado) EMITIU token: sem isto o
          // caso provaria recuperacao de um pedido que nunca teve cartao.
          assert(creationCspEvidence?.tokenRequests >= 1, 'RECOVERY_CARD_TOKEN_NOT_ISSUED');
          result.tokenRequests = creationCspEvidence.tokenRequests;
        }
        if (reload) {
          const loaded = new Promise((resolveLoaded, rejectLoaded) => {
            const timeout = setTimeout(() => {
              cdp.socket.removeEventListener("message", onMessage);
              rejectLoaded(new Error("RECOVERY_RELOAD_DOCUMENT_TIMEOUT"));
            }, 20_000);
            function onMessage(event) {
              const message = JSON.parse(String(event.data));
              if (message.method !== "Page.loadEventFired") return;
              clearTimeout(timeout);
              cdp.socket.removeEventListener("message", onMessage);
              resolveLoaded();
            }
            cdp.socket.addEventListener("message", onMessage);
          });
          await cdp.send("Page.reload", { ignoreCache: true });
          // Boot recovers the durable command automatically, using the same
          // key. A second manual click is unnecessary when the reply arrives.
          console.log(`Reload requested: ${journeyId}`);
          await loaded;
        } else {
          await session.tap(".shop-error button", {
            label: "Recuperar pedido depois da resposta perdida",
          });
        }
      }
      return waitFor(selector === '.shop-done2' ? '[data-screen="pix"], [data-screen="tracking"]' : selector, ...args);
    };
    await driveRecoveryJourney(session, journeyId);
    const journal = await evaluate(cdp, () =>
      JSON.parse(sessionStorage.getItem("quality-server-order-journal")),
    );
    assert.equal(journal.attempts, 2);
    assert.equal(journal.ordersCreated, 1);
    assert.equal(journal.chargesCreated, 1);
    assert.equal(journal.sameKey, true);
    assert.equal(journal.sameSnapshot, true);
    assert.equal(journal.retryHadCardToken, false);
    if (journeyId === "card-online")
      assert.equal(journal.firstHadCardToken, true);
    // This functional proof does not update or relax the UX baseline.
    Object.assign(result, {
      status: "PASS",
      attempts: journal.attempts,
      ordersCreated: journal.ordersCreated,
      chargesCreated: journal.chargesCreated,
      sameKey: journal.sameKey,
      sameSnapshotWithoutOneUseCardToken: journal.sameSnapshot,
      retryWithoutCardToken: !journal.retryHadCardToken,
      confirmationReached: true,
      storageClearedDuringRecovery: false,
    });
    console.log(`Passed ${journeyId}, reload=${reload}`);
  } catch (error) {
    result.error = String(error.message).slice(0, 2000);
    throw Object.assign(error, { caseResult: result });
  } finally {
    report.cases.push(result);
    cdp.close();
    await fetch(`${browserUrl}/json/close/${target.id}`, {
      signal: AbortSignal.timeout(3000),
    }).catch(() => {});
  }
}

try {
  artifact = await mkdtemp(join(tmpdir(), "mawall-payment-recovery-dist-"));
  profile = await mkdtemp(join(tmpdir(), "mawall-payment-recovery-browser-"));
  await cp(join(root, "apps/menu/dist"), artifact, { recursive: true });
  report.htmlSha256 = createHash("sha256")
    .update(await readFile(join(artifact, "index.html")))
    .digest("hex");
  preview = createSpaServer(artifact);
  const port = await availablePort();
  await new Promise((done, reject) =>
    preview.once("error", reject).listen(port, "127.0.0.1", done),
  );
  const previewUrl = `http://127.0.0.1:${port}`;
  await waitForHttp(
    `${previewUrl}/pedir/${slug}`,
    20_000,
    "MENU_RECOVERY_SERVER_NOT_READY",
  );
  const debuggingPort = await availablePort();
  browser = launchBrowser({ debuggingPort, userDataDirectory: profile });
  const browserUrl = `http://127.0.0.1:${debuggingPort}`;
  const version = await waitForBrowserJson({
    url: `${browserUrl}/json/version`,
    timeoutMs: 60_000,
    browser,
    browserOutput: captureOutput(browser),
    code: "RECOVERY_BROWSER_NOT_READY",
  });
  report.browser = version.Browser;
  for (const [journey, reload] of [
    ["pix-online", false],
    ["pix-online", true],
    ["card-online", true],
  ]) {
    let timeout;
    try {
      await Promise.race([
        runCase(browserUrl, previewUrl, journey, reload),
        new Promise((_, reject) => {
          timeout = setTimeout(
            () => reject(new Error(`RECOVERY_CASE_TIMEOUT:${journey}`)),
            120_000,
          );
        }),
      ]);
    } finally {
      clearTimeout(timeout);
    }
  }
  report.status = "PASS";
} catch (error) {
  report.status = "FAILED";
  report.error = String(error.message).slice(0, 2000);
  process.exitCode = 1;
} finally {
  if (preview) {
    preview.closeAllConnections();
    await stopPreview(preview);
  }
  if (browser && !browser.killed && browser.exitCode === null) {
    const stopped = new Promise((done) => browser.once("exit", done));
    browser.kill("SIGTERM");
    await stopped;
  }
  for (const directory of [artifact, profile].filter(Boolean)) {
    const actual = await realpath(directory);
    assert(actual.startsWith((await realpath(tmpdir())) + sep));
    assert(actual.split(sep).at(-1).startsWith("mawall-payment-recovery-"));
    await rm(actual, {
      recursive: true,
      force: true,
      maxRetries: 6,
      retryDelay: 200,
    });
  }
  report.finishedAt = new Date().toISOString();
  await writeFile(output, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
}
