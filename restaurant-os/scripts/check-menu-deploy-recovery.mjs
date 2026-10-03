#!/usr/bin/env node
/**
 * O DEPLOY COM A LOJA ABERTA — prova de navegador do achado X13 (02/10/2026).
 *
 * ═════════════════════════════════════════════════════════════════════════════
 * POR QUE ESTE ARQUIVO EXISTE
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * Cada tela da loja e um pedaco com hash no nome (`CartScreen-C0tHVBju.js`). O
 * deploy publica nomes novos e o servidor deixa de ter os antigos. Em
 * 01/10/2026 a analise mediu ao vivo: dois `CartScreen-*.js` de deploys
 * anteriores respondiam 404, e um cliente com a aba aberta tocou em "Ver
 * sacola" e caiu na tela de falha no meio do pedido. A recuperacao de entao
 * repetia a MESMA URL — que nao existe mais.
 *
 * A correcao (`apps/menu/src/state/lazy-recovery.ts`): quando um `import()` de
 * tela falha, a pagina pergunta `/version.json`; se a loja publicada e outra,
 * recarrega UMA vez (a sacola esta no `localStorage`, o passo esta no
 * endereco); se e a mesma, tenta UMA vez com URL nova; falhou de novo, tela de
 * falha com "Recarregar". Os testes de unidade provam a decisao; este gate
 * prova o caminho inteiro num Chromium de verdade, com o servidor de producao
 * da loja servindo um `dist` VELHO e depois um `dist` NOVO na mesma porta — o
 * que um deploy faz com quem esta com a aba aberta.
 *
 * ═════════════════════════════════════════════════════════════════════════════
 * OS TRES CASOS
 * ═════════════════════════════════════════════════════════════════════════════
 *
 *   release-changed          aba aberta na versao A, deploy da B, toque em
 *                            "Ver sacola": o pedaco da A da 404, a pagina
 *                            recarrega UMA vez e abre a sacola da B com o item.
 *   release-changed-broken   o mesmo, mas a B publicada esta SEM o pedaco da
 *                            sacola (CDN atrasada, deploy pela metade): uma
 *                            recarga so, nada de laco, e a tela de falha com
 *                            "Recarregar".
 *   same-release-transient   nenhuma versao nova; a primeira busca do pedaco
 *                            falha na rede: UMA nova tentativa com URL nova
 *                            abre a sacola, sem recarregar a pagina.
 *   checkout-captcha         (revisao da loja R1+R2, M7) a loja pede CAPTCHA
 *                            no envio; o visitante preenche o fechamento na A,
 *                            sai o deploy da B e ele toca "Fazer pedido". O
 *                            pedaco do CAPTCHA ja veio com a sacola (pre-carga),
 *                            entao nada da 404 no envio: o CAPTCHA abre, o
 *                            pedido sai UMA vez, sem tela de falha e sem o
 *                            "Sair do site?" do navegador.
 *
 * REAL: o artefato construido (`apps/menu/dist`, ou `--dist=`), o servidor de
 * producao da loja (`serve.mjs`), o Chromium e o toque. DUBLE: o backend
 * publico (o mesmo do gate de qualidade). A "versao B" e o mesmo build com os
 * nomes dos pedacos trocados e outro `builtAt` — e exatamente o que muda entre
 * dois deploys do ponto de vista da aba aberta.
 *
 * Rodar por POWERSHELL (o Git Bash deixa os gates de navegador instaveis).
 *   node scripts/check-menu-deploy-recovery.mjs [--dist=<pasta>] [--case=<id>]
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CLOCK_EPOCH,
  MENU_FIXTURE,
  QUOTE_FIXTURE,
  STORE_FIXTURE,
  createSession,
  deterministicEnvironmentSource,
  evaluate,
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
const SLUG = STORE_FIXTURE.slug;
const viewport = { name: "mobile", width: 390, height: 844, deviceScaleFactor: 1 };

const CASES = [
  {
    id: "release-changed",
    title: "Aba aberta na versao A, deploy da B: o pedaco velho da 404, a pagina recarrega UMA vez e a sacola abre com o item",
    newRelease: true,
    dropCartChunk: false,
    failFirstFetch: false,
  },
  {
    id: "release-changed-broken",
    title: "Deploy da B SEM o pedaco da sacola: uma recarga so (nenhum laco) e a tela de falha com Recarregar",
    newRelease: true,
    dropCartChunk: true,
    failFirstFetch: false,
  },
  {
    id: "same-release-transient",
    title: "Mesma versao, a primeira busca do pedaco falha na rede: uma nova tentativa com URL nova abre a sacola, sem recarregar",
    newRelease: false,
    dropCartChunk: false,
    failFirstFetch: true,
  },
  {
    id: "checkout-captcha",
    title: "Loja com CAPTCHA no envio: fechamento preenchido na A, deploy da B, Fazer pedido: o CAPTCHA ja estava carregado, o pedido sai UMA vez, sem tela de falha e sem Sair do site?",
    newRelease: true,
    dropCartChunk: false,
    failFirstFetch: false,
    checkout: true,
  },
];

/** O CAPTCHA da loja do caso checkout-captcha (o mesmo descritor do gate de cupom). */
const CAPTCHA_STORE_FIXTURE = Object.freeze({
  ...STORE_FIXTURE,
  captcha: { provider: "turnstile", siteKey: "quality-turnstile-site-key" },
});

/**
 * O Turnstile dublado (o widget "resolve" sozinho, como no gate de cupom) e o
 * contador de envios: o fetch dublado do ambiente deterministico atende o
 * pedido DENTRO da pagina, sem rede, e o livro dele recomeca a cada recarga.
 * O contador mora no sessionStorage da aba, que atravessa a recarga.
 */
function checkoutCaptchaDoubles() {
  globalThis.turnstile = {
    render(_element, options) {
      setTimeout(() => options.callback("quality-turnstile-proof-0001"), 40);
      return "quality-turnstile-widget";
    },
    remove() {},
  };
  const inner = globalThis.fetch;
  globalThis.fetch = (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url, location.href);
    if (String(init.method ?? "GET").toUpperCase() === "POST" && url.pathname.endsWith("/orders")) {
      const sent = Number(sessionStorage.getItem("deploy-recovery-orders") ?? "0") + 1;
      sessionStorage.setItem("deploy-recovery-orders", String(sent));
    }
    return inner(input, init);
  };
}

async function runCheckoutCaptchaCase(browserUrl, testCase, directories) {
  const result = { id: testCase.id, title: testCase.title, status: "FAILED", problems: [] };
  const port = await availablePort();
  const origin = `http://127.0.0.1:${port}`;
  let server = await startServer(directories.oldRelease, port);
  await waitForHttp(`${origin}/pedir/${SLUG}`, 20_000, "MENU_DEPLOY_RECOVERY_SERVER_NOT_READY");
  const target = await requestJson(`${browserUrl}/json/new?about:blank`, { method: "PUT" });
  const cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
  const navigations = [];
  const captchaResponses = [];
  const dialogs = [];
  let deployed = false;
  cdp.socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data));
    if (message.method === "Page.frameNavigated" && !message.params.frame.parentId) {
      navigations.push(message.params.frame.url);
    } else if (message.method === "Network.responseReceived" && /\/assets\/CaptchaDialog-/.test(message.params.response.url)) {
      captchaResponses.push({ url: message.params.response.url.replace(origin, ""), status: message.params.response.status, afterDeploy: deployed });
    } else if (message.method === "Page.javascriptDialogOpening") {
      // O "Sair do site?" do navegador: anotado (e reprovado) e aceito, para
      // o roteiro nao travar no dialogo.
      dialogs.push(message.params.type);
      void cdp.send("Page.handleJavaScriptDialog", { accept: true }).catch(() => {});
    }
  });
  try {
    await Promise.all([cdp.send("Page.enable"), cdp.send("Runtime.enable"), cdp.send("Network.enable")]);
    await cdp.send("Network.setBypassServiceWorker", { bypass: true });
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }, { name: "prefers-color-scheme", value: "light" }],
    });
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: false });
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source:
        `if (!sessionStorage.getItem('deploy-recovery-started')) { localStorage.clear(); sessionStorage.setItem('deploy-recovery-started', 'yes'); }\n` +
        deterministicEnvironmentSource({
          epoch: CLOCK_EPOCH,
          slug: SLUG,
          menu: MENU_FIXTURE,
          store: CAPTCHA_STORE_FIXTURE,
          quote: QUOTE_FIXTURE,
          preserveStorage: true,
        }),
    });
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: `(${checkoutCaptchaDoubles.toString()})();` });
    await cdp.send("Page.navigate", { url: `${origin}/pedir/${SLUG}` });
    const session = createSession({ cdp, viewport, journey: { id: `deploy-recovery-${testCase.id}` } });
    await session.waitFor(".shop-card__add", 15_000);
    const releaseA = await evaluate(cdp, () => document.querySelector('meta[name="app-built-at"]')?.getAttribute("content") ?? null);
    await session.tap(".shop-card__add", { label: "Adicionar item (versao A)" });
    await poll(cdp, () => Boolean(document.querySelector(".shop-orderbar__btn")), 8_000, "barra da sacola");
    await session.tap(".shop-orderbar__btn", { label: "Ver sacola (versao A)" });
    await poll(cdp, () => Boolean(document.querySelector(".shop-cart .shop-order__cta")), 10_000, "sacola");
    await session.tap(".shop-cart .shop-order__cta", { label: "Continuar (sacola)" });
    await poll(cdp, () => Boolean(document.querySelector(".shop-co")), 10_000, "fechamento");
    await session.fill(".shop-co__block input[type='tel']", "11987654321", { label: "Telefone com DDD" });
    await session.fill(".shop-co__block input[type='text']", "Cliente Qualidade", { label: "Nome" });
    if (await session.visible(".shop-change__choice label:first-child")) {
      await session.tap(".shop-change__choice label:first-child", { label: "Levo o valor exato" });
    }
    if (await session.visible(".shop-co__consent")) {
      await session.tap(".shop-co__consent", { label: "Aceitar o aviso de privacidade" });
    }
    // O tempo de quem preenche (a barreira antirrobo do servidor mede).
    await session.advanceClock(4_000);
    // A pre-carga do CAPTCHA (com a sacola cheia e a loja pedindo CAPTCHA)
    // tem de ter chegado ANTES do deploy: e ela que evita o 404 no envio.
    for (let waited = 0; waited < 5_000; waited += 100) {
      if (captchaResponses.some((entry) => entry.status === 200)) break;
      await new Promise((done) => setTimeout(done, 100));
    }
    const prefetched = captchaResponses.some((entry) => entry.status === 200 && !entry.afterDeploy);

    // O DEPLOY: a mesma porta passa a servir a versao B.
    await stopServer(server);
    server = await startServer(directories.newRelease, port);
    deployed = true;
    const navigationsBeforeTap = navigations.length;
    const tapped = await evaluate(cdp, () => {
      const button = document.querySelector(".shop-bar button[type='submit']");
      if (!button) return false;
      button.click();
      return true;
    }).catch(() => true);
    assert(tapped, "MENU_DEPLOY_RECOVERY_NO_SUBMIT: o botao Fazer pedido sumiu antes do toque");
    const outcome = await poll(cdp, () => {
      if (document.querySelector(".shop-error-boundary")) return "failure-screen";
      if (document.querySelector("[data-screen='tracking'], [data-screen='pix'], .shop-done2")) return "done";
      return false;
    }, 25_000, "desfecho do Fazer pedido");
    await new Promise((done) => setTimeout(done, 1_500));
    const screen = await evaluate(cdp, () => ({
      url: location.pathname,
      done: Boolean(document.querySelector("[data-screen='tracking'], [data-screen='pix'], .shop-done2")),
      failureText: document.querySelector(".shop-error-boundary")?.textContent?.replace(/\s+/g, " ").trim().slice(0, 300) ?? null,
      orders: Number(sessionStorage.getItem("deploy-recovery-orders") ?? "0"),
      runtimeErrors: (globalThis.__menuGate?.runtimeErrors ?? []).slice(0, 5),
    }));
    const reloads = navigations.slice(navigationsBeforeTap).length;
    Object.assign(result, { releaseA, prefetched, outcome, reloads, captchaResponses, dialogs, screen, navigations });
    const problems = result.problems;
    if (!releaseA) problems.push("NO_RELEASE_META: a pagina servida nao tem a meta app-built-at");
    if (!prefetched) problems.push(`NO_PREFETCH: o pedaco do CAPTCHA nao veio com a sacola (${JSON.stringify(captchaResponses)})`);
    if (captchaResponses.some((entry) => entry.afterDeploy && entry.status === 404))
      problems.push(`CAPTCHA_404: o envio buscou o pedaco velho do CAPTCHA (${JSON.stringify(captchaResponses)})`);
    if (outcome !== "done" || !screen.done) problems.push(`NO_CONFIRMATION: ${outcome}: ${screen.failureText}`);
    if (screen.orders !== 1) problems.push(`ORDERS: ${screen.orders} envio(s) de pedido (esperado exatamente 1)`);
    if (dialogs.length) problems.push(`BEFOREUNLOAD: o navegador abriu ${dialogs.join(", ")}`);
    if (reloads > 1) problems.push(`RELOADS: ${reloads} recargas depois do toque (no maximo 1, a da tela de confirmacao da B)`);
    result.status = problems.length ? "FAILED" : "PASS";
  } catch (error) {
    result.error = String(error?.message ?? error).slice(0, 2_000);
    result.navigations = navigations;
    result.captchaResponses = captchaResponses;
    result.dialogs = dialogs;
  } finally {
    cdp.close();
    await fetch(`${browserUrl}/json/close/${target.id}`, { signal: AbortSignal.timeout(3_000) }).catch(() => {});
    await stopServer(server);
  }
  return result;
}

const requestedCases = process.argv
  .filter((argument) => argument.startsWith("--case="))
  .map((argument) => argument.slice("--case=".length));
const distArgument = process.argv.find((argument) => argument.startsWith("--dist="))?.slice("--dist=".length);
const distribution = resolve(distArgument ?? join(root, "apps/menu/dist"));
const outputArgument = process.argv.find((argument) => argument.startsWith("--report="))?.slice("--report=".length);
const output = resolve(root, outputArgument ?? ".tmp/menu-deploy-recovery.json");

/**
 * A VERSAO B: o mesmo build com cada pedaco de JS/CSS renomeado (o hash ganha
 * um sufixo) e todas as referencias reescritas, e outro `builtAt` no
 * `version.json` e na meta do HTML. Para a aba aberta na A, e um deploy.
 */
async function makeNextRelease(source, target, builtAt, { dropCartChunk }) {
  await cp(source, target, { recursive: true });
  const assets = join(target, "assets");
  const renames = new Map();
  for (const name of await readdir(assets)) {
    const match = /^(.+-[A-Za-z0-9_-]{8})(\.(?:js|css))$/.exec(name);
    if (match) renames.set(name, `${match[1]}N${match[2]}`);
  }
  for (const [from, to] of renames) await rename(join(assets, from), join(assets, to));
  const textFiles = [join(target, "index.html"), ...[...renames.values()].map((name) => join(assets, name))];
  for (const file of textFiles) {
    let text = await readFile(file, "utf8");
    for (const [from, to] of renames) text = text.split(from).join(to);
    if (file.endsWith("index.html")) text = text.replace(/(<meta name="app-built-at" content=")[^"]*(")/, `$1${builtAt}$2`);
    await writeFile(file, text);
  }
  const manifest = JSON.parse(await readFile(join(target, "version.json"), "utf8"));
  await writeFile(join(target, "version.json"), `${JSON.stringify({ ...manifest, builtAt }, null, 2)}\n`);
  const cartChunk = [...renames.values()].find((name) => name.startsWith("CartScreen-") && extname(name) === ".js");
  assert(cartChunk, "MENU_DEPLOY_RECOVERY_NO_CART_CHUNK");
  if (dropCartChunk) await rm(join(assets, cartChunk));
  return { cartChunk, renamed: renames.size };
}

/** Le a tela, tolerando a janela em que a pagina esta sendo trocada. */
async function poll(cdp, callback, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const value = await evaluate(cdp, callback);
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error(`MENU_DEPLOY_RECOVERY_TIMEOUT:${label}${lastError ? `:${String(lastError.message).slice(0, 200)}` : ""}`);
}

async function startServer(directory, port) {
  const server = createSpaServer(directory);
  await new Promise((done, reject) => server.once("error", reject).listen(port, "127.0.0.1", done));
  return server;
}

async function stopServer(server) {
  if (!server) return;
  server.closeAllConnections();
  await stopPreview(server);
}

async function runCase(browserUrl, testCase, directories) {
  const result = { id: testCase.id, title: testCase.title, status: "FAILED", problems: [] };
  const port = await availablePort();
  const origin = `http://127.0.0.1:${port}`;
  let server = await startServer(directories.oldRelease, port);
  await waitForHttp(`${origin}/pedir/${SLUG}`, 20_000, "MENU_DEPLOY_RECOVERY_SERVER_NOT_READY");
  const target = await requestJson(`${browserUrl}/json/new?about:blank`, { method: "PUT" });
  const cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
  const navigations = [];
  const chunkResponses = [];
  let failedOnce = false;
  cdp.socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data));
    if (message.method === "Page.frameNavigated" && !message.params.frame.parentId) {
      navigations.push(message.params.frame.url);
    } else if (message.method === "Network.responseReceived" && /\/assets\/CartScreen-/.test(message.params.response.url)) {
      chunkResponses.push({ url: message.params.response.url.replace(origin, ""), status: message.params.response.status });
    } else if (message.method === "Fetch.requestPaused") {
      // A rede que oscila uma vez: so a PRIMEIRA busca do pedaco da sacola falha.
      const { requestId, request } = message.params;
      if (!failedOnce && /\/assets\/CartScreen-[^?]+\.js$/.test(request.url)) {
        failedOnce = true;
        chunkResponses.push({ url: request.url.replace(origin, ""), status: "failed-by-gate" });
        void cdp.send("Fetch.failRequest", { requestId, errorReason: "ConnectionReset" }).catch(() => {});
      } else {
        void cdp.send("Fetch.continueRequest", { requestId }).catch(() => {});
      }
    }
  });
  try {
    await Promise.all([cdp.send("Page.enable"), cdp.send("Runtime.enable"), cdp.send("Network.enable")]);
    await cdp.send("Network.setBypassServiceWorker", { bypass: true });
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }, { name: "prefers-color-scheme", value: "light" }],
    });
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: false });
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      // O armazenamento atravessa as cargas da MESMA aba (como o aparelho de
      // verdade); so a primeira carga limpa o que veio do perfil.
      source:
        `if (!sessionStorage.getItem('deploy-recovery-started')) { localStorage.clear(); sessionStorage.setItem('deploy-recovery-started', 'yes'); }\n` +
        deterministicEnvironmentSource({
          epoch: CLOCK_EPOCH,
          slug: SLUG,
          menu: MENU_FIXTURE,
          store: STORE_FIXTURE,
          quote: QUOTE_FIXTURE,
          preserveStorage: true,
        }),
    });
    if (testCase.failFirstFetch) {
      await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*/assets/CartScreen-*", requestStage: "Request" }] });
    }
    await cdp.send("Page.navigate", { url: `${origin}/pedir/${SLUG}` });
    const session = createSession({ cdp, viewport, journey: { id: `deploy-recovery-${testCase.id}` } });
    await session.waitFor(".shop-card__add", 15_000);
    const releaseA = await evaluate(cdp, () => document.querySelector('meta[name="app-built-at"]')?.getAttribute("content") ?? null);
    await session.tap(".shop-card__add", { label: "Adicionar item (versao A)" });
    await poll(cdp, () => Boolean(document.querySelector(".shop-orderbar__btn")), 8_000, "barra da sacola");
    const linesBefore = await evaluate(cdp, () => Object.keys(localStorage).filter((key) => key.startsWith("shop:cart")).length);

    // O DEPLOY: a mesma porta passa a servir a versao B (ou continua na A).
    if (testCase.newRelease) {
      await stopServer(server);
      server = await startServer(testCase.dropCartChunk ? directories.brokenRelease : directories.newRelease, port);
    }
    const navigationsBeforeTap = navigations.length;
    // O toque e um `click()` e nao o `session.tap` do gate de qualidade: o tap
    // confere a tela DEPOIS do toque, e aqui o desfecho esperado e justamente
    // a pagina ir embora (a recarga) — a conferencia cairia num documento novo.
    const tapped = await evaluate(cdp, () => {
      const button = document.querySelector(".shop-orderbar__btn");
      if (!button) return false;
      button.click();
      return true;
    }).catch(() => true);
    assert(tapped, "MENU_DEPLOY_RECOVERY_NO_BAG_BUTTON: a barra da sacola sumiu antes do toque");

    const outcome = await poll(cdp, () => {
      if (document.querySelector(".shop-error-boundary")) return "failure-screen";
      if (document.querySelector(".shop-cart .shop-order__cta, .shop-cart")) return "cart";
      return false;
    }, 20_000, "desfecho do toque em Ver sacola");
    // Folga para uma eventual segunda recarga aparecer (o laco que nao pode existir).
    await new Promise((done) => setTimeout(done, 1_500));
    const finalOutcome = await poll(cdp, () => {
      if (document.querySelector(".shop-error-boundary")) return "failure-screen";
      if (document.querySelector(".shop-cart")) return "cart";
      return false;
    }, 10_000, "tela final");
    const screen = await evaluate(cdp, () => ({
      url: location.pathname,
      builtAt: document.querySelector('meta[name="app-built-at"]')?.getAttribute("content") ?? null,
      reloadMark: sessionStorage.getItem("shop:release-reload:v1"),
      cartLines: document.querySelectorAll(".shop-cart .shop-cart__line").length,
      cartEmpty: Boolean(document.querySelector(".shop-cart__empty")),
      cartText: document.querySelector(".shop-cart")?.textContent?.replace(/\s+/g, " ").trim().slice(0, 240) ?? null,
      failureText: document.querySelector(".shop-error-boundary")?.textContent?.replace(/\s+/g, " ").trim().slice(0, 300) ?? null,
      reloadButton: [...document.querySelectorAll(".shop-error-boundary button")].some((button) => button.textContent?.trim() === "Recarregar"),
      runtimeErrors: (globalThis.__menuGate?.runtimeErrors ?? []).slice(0, 5),
    }));
    const reloads = navigations.slice(navigationsBeforeTap).length;
    Object.assign(result, { releaseA, linesBefore, outcome, finalOutcome, reloads, chunkResponses, screen, navigations });

    const problems = result.problems;
    if (!releaseA) problems.push("NO_RELEASE_META: a pagina servida nao tem a meta app-built-at");
    if (testCase.id === "release-changed") {
      if (reloads !== 1) problems.push(`RELOADS: ${reloads} recargas depois do toque (esperado exatamente 1)`);
      if (finalOutcome !== "cart") problems.push(`NO_CART: a sacola nao abriu (${finalOutcome}): ${screen.failureText}`);
      if (screen.builtAt !== directories.newBuiltAt) problems.push(`STILL_OLD: a pagina final e da versao ${screen.builtAt}`);
      if (screen.reloadMark !== directories.newBuiltAt) problems.push(`NO_LOOP_MARK: ${screen.reloadMark}`);
      if (!/\/sacola$/.test(screen.url)) problems.push(`STEP_LOST: a recarga abriu ${screen.url}, nao a sacola`);
      if (!chunkResponses.some((entry) => entry.status === 404)) problems.push("NO_404: o pedaco velho nao respondeu 404 (o cenario nao reproduziu o deploy)");
      if (screen.cartLines !== 1 || screen.cartEmpty) problems.push(`CART_LOST: a sacola voltou com ${screen.cartLines} linha(s) (${screen.cartText})`);
    } else if (testCase.id === "release-changed-broken") {
      if (reloads !== 1) problems.push(`RELOADS: ${reloads} recargas (esperado 1 — nenhuma recarga a mais, nenhum laco)`);
      if (finalOutcome !== "failure-screen") problems.push(`NO_FAILURE_SCREEN: ${finalOutcome}`);
      if (!screen.reloadButton) problems.push("NO_RELOAD_BUTTON: a tela de falha nao oferece Recarregar");
      if (!/Não conseguimos abrir esta etapa/.test(screen.failureText ?? "")) problems.push(`FAILURE_COPY: ${screen.failureText}`);
      if (!chunkResponses.some((entry) => /mawall_retry=1/.test(entry.url))) problems.push("NO_FRESH_RETRY: a mesma versao nao tentou uma vez com URL nova");
    } else {
      if (reloads !== 0) problems.push(`RELOADS: ${reloads} recargas (mesma versao: esperado 0)`);
      if (finalOutcome !== "cart") problems.push(`NO_CART: ${finalOutcome}: ${screen.failureText}`);
      if (!chunkResponses.some((entry) => entry.status === "failed-by-gate")) problems.push("NO_FAILURE_INJECTED: a primeira busca nao falhou (cenario nao reproduzido)");
      if (!chunkResponses.some((entry) => /mawall_retry=1/.test(entry.url) && entry.status === 200)) problems.push(`NO_FRESH_RETRY: ${JSON.stringify(chunkResponses)}`);
    }
    result.status = problems.length ? "FAILED" : "PASS";
  } catch (error) {
    result.error = String(error?.message ?? error).slice(0, 2_000);
    result.navigations = navigations;
    result.chunkResponses = chunkResponses;
  } finally {
    cdp.close();
    await fetch(`${browserUrl}/json/close/${target.id}`, { signal: AbortSignal.timeout(3_000) }).catch(() => {});
    await stopServer(server);
  }
  return result;
}

async function main() {
  assert(existsSync(join(distribution, "index.html")), `MENU_DEPLOY_RECOVERY_BUILD_MISSING: construa a loja antes (${distribution})`);
  const report = {
    schema: "mawall-menu-deploy-recovery/1",
    startedAt: new Date().toISOString(),
    sourceSha: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
    distribution,
    proof: "Artefato construido, servidor de producao da loja (serve.mjs) trocando de dist na mesma porta e Chromium; backend dublado. A versao B e o mesmo build com os pedacos renomeados e outro builtAt.",
    cases: [],
  };
  let browser;
  let workspace;
  let profile;
  try {
    workspace = await mkdtemp(join(tmpdir(), "mawall-deploy-recovery-dist-"));
    profile = await mkdtemp(join(tmpdir(), "mawall-deploy-recovery-browser-"));
    const oldRelease = join(workspace, "a");
    const newRelease = join(workspace, "b");
    const brokenRelease = join(workspace, "b-broken");
    await cp(distribution, oldRelease, { recursive: true });
    const newBuiltAt = `${new Date(Date.now() + 60_000).toISOString()}`;
    report.newRelease = await makeNextRelease(distribution, newRelease, newBuiltAt, { dropCartChunk: false });
    report.brokenRelease = await makeNextRelease(distribution, brokenRelease, newBuiltAt, { dropCartChunk: true });
    report.newBuiltAt = newBuiltAt;
    const debuggingPort = await availablePort();
    browser = launchBrowser({ debuggingPort, userDataDirectory: profile });
    const browserUrl = `http://127.0.0.1:${debuggingPort}`;
    const version = await waitForBrowserJson({
      url: `${browserUrl}/json/version`,
      timeoutMs: 60_000,
      browser,
      browserOutput: captureOutput(browser),
      code: "MENU_DEPLOY_RECOVERY_BROWSER_NOT_READY",
    });
    report.browser = version.Browser;
    const selected = requestedCases.length ? CASES.filter((testCase) => requestedCases.includes(testCase.id)) : CASES;
    assert(selected.length > 0, "MENU_DEPLOY_RECOVERY_UNKNOWN_CASE");
    for (const testCase of selected) {
      console.log(`Caso ${testCase.id}…`);
      let timeout;
      const run = testCase.checkout ? runCheckoutCaptchaCase : runCase;
      const result = await Promise.race([
        run(browserUrl, testCase, { oldRelease, newRelease, brokenRelease, newBuiltAt }),
        new Promise((done) => { timeout = setTimeout(() => done({ id: testCase.id, status: "FAILED", error: "MENU_DEPLOY_RECOVERY_CASE_TIMEOUT" }), 120_000); }),
      ]).finally(() => clearTimeout(timeout));
      report.cases.push(result);
      console.log(`  ${result.status}${result.problems?.length ? `: ${result.problems.join(" | ")}` : ""}${result.error ? `: ${result.error}` : ""}`);
    }
    report.status = report.cases.every((testCase) => testCase.status === "PASS") ? "PASS" : "FAILED";
  } catch (error) {
    report.status = "FAILED";
    report.error = String(error?.message ?? error).slice(0, 2_000);
  } finally {
    if (browser && !browser.killed && browser.exitCode === null) {
      const stopped = new Promise((done) => browser.once("exit", done));
      browser.kill("SIGTERM");
      await stopped;
    }
    for (const directory of [workspace, profile].filter(Boolean)) {
      const actual = await realpath(directory);
      assert(actual.startsWith((await realpath(tmpdir())) + sep));
      assert(actual.split(sep).at(-1).startsWith("mawall-deploy-recovery-"));
      await rm(actual, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
    }
    report.finishedAt = new Date().toISOString();
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, JSON.stringify(report, null, 2) + "\n");
  }
  console.log(`menu-deploy-recovery: ${report.status} (${report.cases.length} caso(s)) — relatorio em ${output}`);
  if (report.status !== "PASS") process.exitCode = 1;
}

const isEntrypoint = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) await main();

export { CASES, makeNextRelease };
