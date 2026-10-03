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
  messageLinesProbe,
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
  if (journeyId === 'card-online' || journeyId === 'card-online-refused') {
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
  // O cartao recusado (R4, k2): o desfecho do acompanhamento, e nao o selo de
  // pago. As afirmacoes sobre o texto ficam em `proveCardRefusedTracking`.
  else if (journeyId === 'card-online-refused') {
    await session.waitFor("[data-screen='tracking'] .shop-order__ending", 15_000);
  }
  else await session.waitFor('.shop-order--pix button');
  await session.recordCspEvidence();
}

/**
 * O CARTAO RECUSADO CHEGA AO ACOMPANHAMENTO (onda R4, contrato k2; revisao
 * FINAL de pagamento da R3, nota N4). Prova de ponta a ponta, e nao de estado
 * semeado:
 *
 *   1. o provedor (dublado) responde 400 com a causa 4037 e o servidor
 *      (dublado como `recusaComprovadaNaCriacao` decide) devolve o 402
 *      `PUBLIC_ORDER_CARD_DECLINED` com `cardRefusalReason: AMOUNT`;
 *   2. ESSE 402 SE PERDE no caminho (`loseRefusedResponse`): a loja so ve a
 *      rede caindo, e o desfecho fica desconhecido;
 *   3. o cliente toca em recuperar: o comando congelado sai de novo, com a
 *      MESMA chave e SEM o token do cartao, e o servidor responde como o real
 *      responde — a fase 1 e idempotente e devolve o recibo do ticket, e a
 *      fase 2 sem cartao (`cobrarCartaoSeNecessario`, ramo `!dto.card`) passa
 *      por `assertTicketPaymentNotRefused`, que nao lanca para o marcador
 *      `CARD_DECLINED:` e devolve o recibo;
 *   4. a tela abre o acompanhamento, e o servidor (dublado) diz `RECUSADO` com
 *      `CARD_REFUSED` SO para quem manda `paymentView=v2` (sem o parametro, o
 *      `EXPIRED` de sempre). E aqui que o defeito morava: "O prazo de
 *      pagamento terminou" sobre um cartao que ninguem deixou vencer.
 *
 * Reprova se: o acompanhamento nao disser "Cartao recusado" e "Nada foi
 * cobrado"; aparecer o prazo, a culpa da loja ou o motivo do ticket repetido;
 * nenhuma leitura do acompanhamento levar `paymentView=v2`; "Fazer outro
 * pedido" sumir; ou qualquer mensagem passar de duas linhas a 390 ou a 360 px.
 */
async function proveCardRefusedTracking(cdp, session) {
  const ending = "[data-screen='tracking'] .shop-order__ending";
  await session.waitFor(ending, 15_000);
  const facts = await evaluate(
    cdp,
    ({ ending }) => {
      const block = document.querySelector(ending);
      const footer = document.querySelector("[data-screen='tracking'] .shop-order__footer");
      const text = (node) => node?.textContent?.replace(/\s+/g, " ").trim() ?? null;
      const buttons = [...(footer?.querySelectorAll("button") ?? [])].map((button) => ({
        text: text(button),
        disabled: button.disabled,
      }));
      return {
        title: text(block?.querySelector("h2")),
        paragraphs: [...(block?.querySelectorAll("p") ?? [])].map(text),
        screen: text(document.querySelector("[data-screen='tracking']")),
        cta: text(footer?.querySelector(".shop-order__cta")),
        buttons,
      };
    },
    { ending },
  );
  assert.equal(
    facts.title,
    "Cartão recusado",
    `MENU_K2_TITLE: o acompanhamento do cartao recusado diz ${JSON.stringify(facts.title)}`,
  );
  assert(
    facts.paragraphs.length === 1 && /^Nada foi cobrado\./.test(facts.paragraphs[0] ?? ""),
    `MENU_K2_BODY: o corpo do desfecho nao e a frase unica do cartao recusado (${JSON.stringify(facts.paragraphs)})`,
  );
  assert(
    !/prazo de pagamento terminou|A loja não pôde aceitar|Pagamento com cartão recusado\. Nada foi cobrado\./.test(
      facts.screen ?? "",
    ),
    `MENU_K2_STALE_COPY: o acompanhamento ainda diz o prazo, culpa a loja ou repete o motivo do ticket (${JSON.stringify(facts.screen)})`,
  );
  assert(
    facts.buttons.some((button) => button.text === "Fazer outro pedido" && !button.disabled),
    `MENU_K2_NEW_ORDER: "Fazer outro pedido" nao esta no rodape (${JSON.stringify(facts.buttons)})`,
  );
  // CORRECOES DA R4 (revisao de UX da R4, M2 e m4): sem os itens no aparelho
  // (a memoria do aparelho vem desligada), "Fazer outro pedido" e a saida
  // GRANDE e aparece uma vez so; e o pedido morto nao oferece compartilhar,
  // copiar, guardar o link nem cancelar.
  assert(
    facts.buttons.filter((button) => button.text === "Fazer outro pedido").length === 1 &&
      facts.cta === "Fazer outro pedido",
    `MENU_K2_EXIT: a saida grande do rodape nao e "Fazer outro pedido" (${JSON.stringify({ cta: facts.cta, buttons: facts.buttons })})`,
  );
  assert(
    !/Copiar link do pedido|Compartilhar pedido|Guarde este link|Cancelar pedido/.test(facts.screen ?? ""),
    `MENU_K2_LIVE_ACTIONS: o pedido recusado ainda oferece acoes de pedido vivo (${JSON.stringify(facts.screen)})`,
  );
  const probes = [];
  for (const width of [390, 360]) {
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width,
      height: viewport.height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await new Promise((done) => setTimeout(done, 250));
    probes.push(
      await evaluate(cdp, messageLinesProbe, {
        surface: `acompanhamento (cartao recusado) @${width}`,
      }),
    );
  }
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: viewport.width,
    height: viewport.height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  const violations = probes.flatMap((probe) => probe.violations);
  assert.equal(
    violations.length,
    0,
    `MENU_K2_TWO_LINES: ${JSON.stringify(violations)}`,
  );
  // A frase do desfecho PRECISA ter sido medida nas duas larguras: uma sonda
  // que nao achou a mensagem passaria com zero violacoes.
  const endingBodyLines = probes.map(
    (probe) =>
      probe.measured.find(
        (entry) => entry.kind === "message" && /^<p> "Nada foi cobrado\./.test(entry.element),
      )?.lines ?? null,
  );
  assert(
    endingBodyLines.every((lines) => typeof lines === "number" && lines >= 1 && lines <= 2),
    `MENU_K2_NOTHING_MEASURED: a sonda das duas linhas nao mediu o corpo do desfecho (${JSON.stringify(endingBodyLines)})`,
  );
  return {
    title: facts.title,
    body: facts.paragraphs[0],
    footer: facts.buttons.map((button) => button.text),
    reorderOffered: facts.buttons.some((button) => button.text === "Pedir de novo"),
    messageSurfaces: probes.map((probe, index) => ({
      surface: probe.surface,
      viewport: probe.viewport,
      measured: probe.measured.length,
      endingBodyLines: endingBodyLines[index],
      violations: probe.violations.length,
    })),
  };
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

/**
 * O 402 DA RECUSA DEFINITIVA SE PERDE (k2, R4) — o mesmo diario de servidor de
 * `loseAcceptedResponse`, com a resposta que o servidor REAL da a cada ponta.
 *
 * Na primeira tentativa o dublê do gate decide a recusa (400 + 4037 →
 * 402 com `cardRefusalReason`); o interceptador anota o 402 no diario e entrega
 * a loja so a rede caindo. No replay (mesma chave, sem o token do cartao), a
 * resposta e o recibo do ticket: a fase 1 do servidor e idempotente, e a fase 2
 * sem cartao devolve o recibo intacto (`cobrarCartaoSeNecessario`, ramo
 * `!dto.card`). O ticket e a cobranca ja morreram recusados do lado de la — e
 * o acompanhamento (dublado com `RECUSADO` e `cardRefused`) que conta isso.
 *
 * Toda leitura do acompanhamento entra no diario com a query, para provar que
 * a tela pediu `paymentView=v2` — sem o parametro o servidor diria `EXPIRED`.
 */
function loseRefusedResponse() {
  const originalFetch = globalThis.fetch;
  const key = "quality-server-order-journal";
  const trackKey = "quality-server-track-queries";
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(
      typeof input === "string" ? input : input.url,
      location.href,
    );
    const method = String(init.method ?? "GET").toUpperCase();
    if (method === "GET" && url.pathname.includes("/t/")) {
      const queries = JSON.parse(sessionStorage.getItem(trackKey) ?? "[]");
      queries.push(url.search);
      sessionStorage.setItem(trackKey, JSON.stringify(queries));
      return originalFetch(input, init);
    }
    if (method !== "POST" || !url.pathname.endsWith("/orders")) {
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
      globalThis.__menuGate.lastTotalCents = existing.receipt.totalCents;
      return new Response(JSON.stringify(existing.receipt), {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "X-Public-Contract-Version": "1",
        },
      });
    }
    const response = await originalFetch(input, init);
    const refused = await response.json();
    if (
      response.status !== 402 ||
      refused.code !== "PUBLIC_ORDER_CARD_DECLINED"
    ) {
      // Sem a recusa o caso nao prova nada: a resposta passa intacta e as
      // afirmacoes do acompanhamento reprovam.
      return new Response(JSON.stringify(refused), {
        status: response.status,
        headers: response.headers,
      });
    }
    sessionStorage.setItem(
      key,
      JSON.stringify({
        key: idempotencyKey,
        snapshot,
        refusal: {
          status: response.status,
          code: refused.code,
          cardRefusalReason: refused.cardRefusalReason ?? null,
        },
        receipt: {
          trackingToken: "quality-tracking-token",
          status: "PENDING_REVIEW",
          totalCents: globalThis.__menuGate.lastTotalCents,
        },
        attempts: 1,
        ordersCreated: 1,
        chargesCreated: 1,
        sameKey: true,
        sameSnapshot: true,
        firstHadCardToken: hadCardToken,
      }),
    );
    throw new TypeError("Failed to fetch");
  };
}

/**
 * O acompanhamento do pedido recusado como a API o projeta: o ticket morre
 * recusado junto com a cobranca (`recusarPorCartaoNaoAutorizado`, motivo
 * neutro), e `cardRefused` faz o dublê dizer `CARD_REFUSED` so com
 * `paymentView=v2`.
 */
const CARD_REFUSED_TRACKING = Object.freeze({
  journeyStep: "RECUSADO",
  rejectReason: "Pagamento com cartão recusado. Nada foi cobrado.",
  cardRefused: true,
});

async function runCase(browserUrl, previewUrl, journeyId, reload) {
  const journey = JOURNEYS.find((candidate) => candidate.id === journeyId);
  assert(journey);
  const refusedCase = journeyId === "card-online-refused";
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
          // O caso k2 troca o acompanhamento pelo do pedido recusado e liga a
          // recusa da criacao do percurso (400 + 4037) no dublê do servidor.
          tracking: refusedCase ? CARD_REFUSED_TRACKING : journey.tracking,
          cardCreationRefusal: refusedCase ? journey.cardCreationRefusal : null,
          preserveStorage: true,
        }) +
        `\n(${(refusedCase ? loseRefusedResponse : loseAcceptedResponse).toString()})();`,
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
      // A violacao aparece no recibo (R4): "1 !== 0" sozinho nao diz o que a
      // politica barrou.
      assert.equal(
        violations.length,
        0,
        `RECOVERY_CSP_VIOLATION: ${JSON.stringify(violations).slice(0, 1500)}`,
      );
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
        if (journey.onlinePayment.card) {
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
    if (journey.onlinePayment.card)
      assert.equal(journal.firstHadCardToken, true);
    if (refusedCase) {
      // O 402 que se perdeu era a recusa por VALOR, com o motivo fechado (k1).
      assert.deepEqual(journal.refusal, {
        status: 402,
        code: "PUBLIC_ORDER_CARD_DECLINED",
        cardRefusalReason: "AMOUNT",
      });
      // UMA tentativa de cartao, e recusada: o livro do provedor do documento
      // do formulario (lido antes da recarga, em `creationCspEvidence`) e o do
      // documento recuperado, que nao pode ter falado com o provedor — o
      // replay sai sem token e o servidor so devolve o recibo.
      const recovered = await evaluate(cdp, () => ({
        creationAttempts: globalThis.__menuGate.provider.creationAttempts ?? 0,
        creationRefusals: globalThis.__menuGate.provider.creationRefusals ?? 0,
      }));
      const provider = {
        creationAttempts: creationCspEvidence?.creationAttempts ?? 0,
        creationRefusals: creationCspEvidence?.creationRefusals ?? 0,
      };
      assert.deepEqual(provider, { creationAttempts: 1, creationRefusals: 1 });
      assert.deepEqual(recovered, { creationAttempts: 0, creationRefusals: 0 });
      const trackQueries = await evaluate(cdp, () =>
        JSON.parse(sessionStorage.getItem("quality-server-track-queries") ?? "[]"),
      );
      assert(
        trackQueries.some((query) => new URLSearchParams(query).get("paymentView") === "v2"),
        `MENU_K2_NO_PAYMENT_VIEW: nenhuma leitura do acompanhamento pediu paymentView=v2 (${JSON.stringify(trackQueries)})`,
      );
      result.cardRefusedTracking = {
        ...(await proveCardRefusedTracking(cdp, session)),
        refusal: journal.refusal,
        providerCreationAttempts: provider.creationAttempts,
        trackQueries: [...new Set(trackQueries)],
      };
    }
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
    // k2 (R4): a recusa 400/4037 cujo 402 se perdeu termina no acompanhamento
    // dizendo "Cartao recusado", e nao "o prazo de pagamento terminou". Com
    // recarga, como o `card-online`: o cliente que perdeu a resposta volta a
    // pagina, e o documento novo e o que a CSP confere depois da recuperacao
    // (o documento do formulario do cartao carrega a mesma violacao `inline`
    // que todo percurso de cartao do gate principal registra e nao conta).
    ["card-online-refused", true],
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
