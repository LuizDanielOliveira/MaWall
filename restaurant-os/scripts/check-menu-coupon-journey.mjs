#!/usr/bin/env node
/**
 * O CUPOM DO CLIENTE NOVO ATRAVESSA O CADASTRO — percurso de regressao
 * (02/10/2026).
 *
 * ═════════════════════════════════════════════════════════════════════════════
 * POR QUE ESTE ARQUIVO EXISTE
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * Em 01/10/2026 o dono testou a loja "design" em aparelhos que NUNCA tinham
 * pedido, sem conta nenhuma: o cupom de boas-vindas aparecia aplicado na
 * sacola, o checkout exigia conta (`requireCustomerAccountBeforePayment`), a
 * pessoa se cadastrava — e o pedido nascia com preco CHEIO, sem uma palavra.
 * Os logs de producao mostraram a linha do tempo inteira: quatro cotacoes
 * anonimas com o cupom, o cadastro, duas cotacoes concorrentes ja com o
 * Bearer, e o `POST /orders` 202 sem `couponId`. Todo cliente novo de uma loja
 * que exige conta perdia o cupom de primeiro pedido — exatamente quem ele
 * existe para atrair. O dono: "isso precisa ser mt bem feito".
 *
 * Nenhum gate da casa passava por ali: o gate de navegador nao tinha conta de
 * cliente no duble, e os percursos de cupom eram todos de visitante. Este
 * percurso e a reproducao do caminho do dono, mantida como regressao:
 *
 *   aparelho novo → cupom escolhido (pop-up de boas-vindas OU tela Cupons) →
 *   sacola mostra o desconto → checkout exige conta → CADASTRO (e a variante
 *   LOGIN) → pedido → o corpo do pedido leva o token COM o cupom, o codigo
 *   confirmado (`confirmedCouponCode`) e o total da tela e o total fechado.
 *
 * E o caso do cliente que JA pediu (cupom de 1o pedido): a recusa tem de
 * aparecer ANTES do envio, ao lado do cupom, com o motivo, e "Remover cupom"
 * leva ao pedido pelo total cheio que a tela mostra — nunca um "aplicado" que
 * so o envio desmente.
 *
 * ═════════════════════════════════════════════════════════════════════════════
 * O QUE E REAL E O QUE E DUBLÊ
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * REAL: o artefato construido (`apps/menu/dist`, ou `--dist=` para medir
 * outro), o servidor de producao da loja (`serve.mjs`), o Chromium e o toque.
 * DUBLÊ: o backend publico (o mesmo do gate de qualidade) MAIS uma camada de
 * conta de cliente — cadastro/login, `GET /me`, cotacao com Bearer, lista de
 * cupons com elegibilidade e o 422 do cupom no envio — e o Turnstile. A rede
 * do duble tem LATENCIA (centenas de ms, abaixo do teto de 1 s que o ambiente
 * deterministico neutraliza): cotacoes que respondem no mesmo tick escondem
 * exatamente a corrida que os logs mostraram.
 *
 * As regras do duble seguem o contrato fixado em 02/10/2026:
 *   - cotacao anonima: cupom aplicado (o servidor nao conhece a pessoa);
 *   - cotacao com Bearer de conta SEM pedido: aplicado; conta COM pedido:
 *     `applied:false` + `reason:'FIRST_ORDER_ONLY'` (so para a conta dona);
 *   - envio com `confirmedCouponCode` diferente do cupom do token: 422
 *     `PUBLIC_COUPON_UNAVAILABLE` com `couponReason:'QUOTE_STALE'`, ANTES de
 *     qualquer escrita — o servidor nunca cobra um total diferente da tela.
 *
 * Rodar por POWERSHELL (o Git Bash deixa os gates de navegador instaveis).
 *   node scripts/check-menu-coupon-journey.mjs [--dist=<pasta>] [--case=<id>]
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import {
  cp,
  mkdir,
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
  MENU_FIXTURE,
  PUBLIC_LINK_COUPON,
  QUOTE_FIXTURE,
  STORE_FIXTURE,
  createSession,
  deterministicEnvironmentSource,
  evaluate,
  openOrderSurface,
  waitForCondition,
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
const SLUG = "quality-storefront";
const COUPON = PUBLIC_LINK_COUPON.code;
const viewport = {
  name: "mobile",
  width: 390,
  height: 844,
  deviceScaleFactor: 1,
};

/**
 * A FILIAL DO DONO, em miniatura: retirada, cupom e lista de cupons ligados,
 * login por senha com Turnstile e CONTA EXIGIDA antes de pagar. O cupom de
 * boas-vindas e o mesmo codigo que o duble de cotacao conhece
 * (`PUBLIC_LINK_COUPON`), com `firstOrderOnly` — o BEMVINDO10 da loja design.
 */
const ACCOUNT_STORE_FIXTURE = Object.freeze({
  ...STORE_FIXTURE,
  fulfillment: { pickup: true, delivery: true },
  capabilities: {
    coupon: true,
    addressMap: false,
    couponsList: true,
    customerLogin: true,
    customerPasswordLogin: true,
    customerOtpLogin: false,
    // A API de 02/10/2026 confere `confirmedCouponCode` no envio.
    couponConfirmation: true,
  },
  requireCustomerAccountBeforePayment: true,
  /*
   * ETAPAS DECLARADAS (onda R3, m36). Ate a R3 exigir conta FORCAVA as etapas,
   * e estes casos dependiam disso sem dizer ("Continuar" no passo 1 levando a
   * entrada). A forma agora e da variante: a filial do dono publica `STEPS`
   * (#404), e o fixture passa a dize-lo. A pagina unica com conta exigida tem
   * casos proprios (`checkout-account-single-*`).
   */
  variants: { checkout: "STEPS" },
  captcha: { provider: "turnstile", siteKey: "quality-turnstile-site-key" },
  welcomeCoupon: {
    code: COUPON,
    headline: "10% no primeiro pedido",
    percentOff: PUBLIC_LINK_COUPON.percentOff,
    amountOffCents: null,
    minSubtotalCents: 0,
    endsAt: null,
    firstOrderOnly: true,
  },
});

/**
 * OS CASOS. `entry` e por onde o cupom entra; `auth` e como a pessoa vira
 * conta no checkout; `account` diz o que o servidor sabe dela.
 */
const CASES = [
  {
    id: "welcome-register-new",
    title:
      "Aparelho novo: cupom do pop-up de boas-vindas, cadastro no checkout, pedido com desconto",
    entry: "welcome",
    auth: "register",
    account: "new",
  },
  {
    id: "welcome-delivery-register-new",
    title:
      "Aparelho novo: cupom do pop-up, sacola na retirada, troca para ENTREGA no checkout, cadastro, pedido com desconto",
    entry: "welcome",
    auth: "register",
    account: "new",
    switchToDelivery: true,
  },
  {
    /*
     * O CENARIO-ALVO DO DONO NO CAMINHO DO DINHEIRO ONLINE (revisao de
     * pagamento da onda R0, achado F4, 02/10/2026): cliente novo, boas-vindas
     * do pop-up, cadastro no checkout — e paga com PIX AGORA. Ate aqui so uma
     * sonda fora do repositorio provava que o cupom confirmado chega a
     * cobranca: o corpo leva `confirmedCouponCode`, a cobranca dublada sai
     * pelo total COM desconto e nasce 1 pedido com 1 cobranca.
     */
    id: "welcome-register-new-pix",
    title:
      "Aparelho novo: cupom do pop-up, cadastro no checkout, paga com Pix online: 1 pedido, 1 cobranca, pelo total com desconto",
    entry: "welcome",
    auth: "register",
    account: "new",
    pay: "pix",
  },
  {
    // 02/10/2026, integracao da onda R0: o cupom morava so na memoria da tela.
    // Puxar para atualizar, a aba que o iPhone descarta enquanto a pessoa vai
    // buscar a senha, o recarregar depois de um deploy — e o boas-vindas sumia
    // calado, com o pop-up que o ofereceu fora do ar por 30 dias.
    id: "welcome-reload-register-new",
    title:
      "Aparelho novo: cupom do pop-up, a aba RECARREGA com a sacola montada, cadastro no checkout, pedido com desconto",
    entry: "welcome",
    auth: "register",
    account: "new",
    reloadAfterBag: true,
  },
  {
    id: "coupons-login-new",
    title:
      "Aparelho novo: cupom da tela Cupons, login (conta ainda sem pedido) no checkout, pedido com desconto",
    entry: "coupons",
    auth: "login",
    account: "new",
  },
  {
    id: "coupons-login-returning",
    title:
      "Conta que ja pediu: a recusa do cupom de 1o pedido aparece antes do envio, com motivo, e o pedido sai pelo total cheio mostrado",
    entry: "coupons",
    auth: "login",
    account: "returning",
  },
  {
    id: "welcome-login-returning-submit",
    title:
      "Conta que ja pediu toca em Fazer pedido com o cupom recusado: nada sai pela rede; 'Remover cupom e fazer o pedido' pede pelo total cheio do botao",
    entry: "welcome",
    auth: "login",
    account: "returning",
    submitWithRefusal: true,
  },
  {
    id: "welcome-login-legacy-422",
    title:
      "Cotacao que ainda promete o cupom (API sem o motivo) e envio que recusa 422: a recusa fica ao lado do cupom, com o motivo, e 'Remover cupom e fazer o pedido' recota e pede pelo total cheio",
    entry: "welcome",
    auth: "login",
    account: "legacy-returning",
  },
  /*
   * A CONTA EXIGIDA NUMA FILIAL DE PAGINA UNICA (onda R3, m36 + X17). Ate a R3
   * exigir conta forcava as etapas; agora a variante decide a forma e a conta
   * so decide o acesso. O caso prova as tres coisas que o plano pede, nos dois
   * tamanhos em que o X17 ja reprovou: o verbo "Entrar para fazer o pedido"
   * esta ALCANCAVEL sem rolar (teste de ponto no centro dele), o toque leva a
   * entrada, e a volta continua em pagina unica, sem o seletor de etapas — e
   * o pedido sai com a conta.
   */
  {
    id: "checkout-account-single-desktop",
    title:
      "Conta exigida em filial de pagina unica (1280x800): o verbo leva a entrada, a volta continua em pagina unica e o pedido sai",
    flow: "account-single",
    account: "new",
    viewport: { name: "desktop", width: 1280, height: 800, deviceScaleFactor: 1 },
  },
  {
    id: "checkout-account-single-mobile",
    title:
      "Conta exigida em filial de pagina unica (390x844): o verbo leva a entrada, a volta continua em pagina unica e o pedido sai",
    flow: "account-single",
    account: "new",
  },
  /*
   * A CONTA QUE JA PEDIU NAO GANHA O PRESENTE (onda R3, UX m6). Antes, quem ja
   * tinha pedido via o pop-up de boas-vindas ao abrir a loja, tocava "Usar este
   * cupom" e so no fechamento lia que o cupom era do 1º pedido: a loja prometia
   * e voltava atras. Agora o App espera a conta restaurada e pergunta a lista
   * de cupons COM a conta antes de pintar o pop-up. O caso abre a loja com a
   * sessao ja guardada na aba (como quem volta no dia seguinte) e prova tres
   * coisas: a lista foi lida com o Bearer, o pop-up nao aparece em 3 s, e o
   * aparelho marca o cupom como visto (para nao perguntar de novo a cada
   * visita). O visitante continua vendo o pop-up: os casos `welcome-*` acima.
   */
  {
    id: "welcome-account-returning-no-popup",
    title:
      "Conta restaurada que ja pediu: a lista de cupons com a conta diz FIRST_ORDER_USED, o pop-up de boas-vindas nao aparece e o aparelho marca o cupom como visto",
    flow: "welcome-returning",
    account: "returning",
    restoredSession: true,
  },
];

/**
 * A FILIAL DE PAGINA UNICA com conta exigida: a do dono sem a variante de
 * etapas e sem o pop-up de boas-vindas (o caso nao e sobre cupom).
 */
const { welcomeCoupon: _welcomeCoupon, ...ACCOUNT_STORE_WITHOUT_WELCOME } = ACCOUNT_STORE_FIXTURE;
const SINGLE_ACCOUNT_STORE_FIXTURE = Object.freeze({
  ...ACCOUNT_STORE_WITHOUT_WELCOME,
  variants: { checkout: "SINGLE" },
});

const requestedCases = process.argv
  .filter((argument) => argument.startsWith("--case="))
  .map((argument) => argument.slice("--case=".length));
const distArgument = process.argv
  .find((argument) => argument.startsWith("--dist="))
  ?.slice("--dist=".length);
const distribution = resolve(distArgument ?? join(root, "apps/menu/dist"));
const outputArgument = process.argv
  .find((argument) => argument.startsWith("--report="))
  ?.slice("--report=".length);
const output = resolve(root, outputArgument ?? ".tmp/menu-coupon-journey.json");

/**
 * O SERVIDOR DE CONTAS DUBLADO — injetado DEPOIS do ambiente deterministico,
 * embrulhando o `fetch` que ele ja dublou. Viaja por `toString()`: nada de
 * fora do corpo existe la dentro, tudo chega por `spec`.
 *
 * O livro (`__menuGate.account`) guarda cada cotacao (com ou sem Bearer, com
 * qual cupom, em que ordem chegou e em que ordem respondeu) e cada envio (o
 * token, o cupom dentro dele e o `confirmedCouponCode`). E dele que o node
 * tira o veredito, e nao da tela.
 */
function accountServer(spec) {
  const gate = globalThis.__menuGate;
  const inner = globalThis.fetch;
  const TOKEN = "quality-account-session-token-000000000001";
  const REF = "account:v1:00000000-0000-4000-8000-0000000c0ffe";
  const ledger = {
    quotes: [],
    orders: [],
    auth: [],
    couponLists: [],
    sequence: 0,
  };
  gate.account = ledger;
  const nativeTimeout = globalThis.setTimeout;
  // Abaixo de 1 s: o ambiente deterministico so neutraliza temporizador longo.
  const wait = (ms) => new Promise((done) => nativeTimeout(done, ms));
  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  const header = (init, name) => {
    const headers = init.headers ?? {};
    if (typeof headers.get === "function") return headers.get(name);
    const found = Object.entries(headers).find(
      ([key]) => key.toLowerCase() === name.toLowerCase(),
    );
    return found ? found[1] : null;
  };
  const bearerOf = (init) => header(init, "authorization") === `Bearer ${TOKEN}`;
  const couponOfToken = (token) => {
    if (typeof token !== "string") return null;
    const at = token.indexOf("+coupon:");
    return at === -1 ? null : token.slice(at + "+coupon:".length) || null;
  };
  const normalize = (value) =>
    typeof value === "string"
      ? value.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, "").toUpperCase().slice(0, 32)
      : "";
  // SESSAO RESTAURADA (UX m6): a pessoa ja entrou nesta aba antes. A loja le o
  // token curto do `sessionStorage` (state/customer-session.ts) e confere com
  // `GET /me` — o duble ja a conhece. A aba e nova a cada caso, entao isto nao
  // vaza para os outros.
  let signedIn = Boolean(spec.restoredSession);
  if (spec.restoredSession) {
    try {
      sessionStorage.setItem(`shop:account-session:v1:${spec.sessionScope}`, TOKEN);
    } catch {
      /* sem armazenamento a sessao nao restaura, e o caso reprova pelo livro */
    }
  }

  // O Turnstile do cadastro/login e do envio: o widget "resolve" sozinho.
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
    const authorized = bearerOf(init);

    if (method === "POST" && /\/auth\/password\/(register|login)$/.test(path)) {
      const kind = path.endsWith("/register") ? "register" : "login";
      ledger.auth.push({ kind, at: ++ledger.sequence });
      await wait(spec.authDelayMs);
      signedIn = true;
      return json({
        sessionToken: TOKEN,
        account: {
          customerContextRef: REF,
          name: null,
          phoneMasked: "(11) 9****-4321",
          since: "2026-10-01T18:24:14.000Z",
        },
      });
    }
    if (method === "GET" && /\/me$/.test(path)) {
      if (!authorized || !signedIn) return json({ code: "CUSTOMER_SESSION_REQUIRED" }, 401);
      await wait(spec.meDelayMs);
      return json({
        customerContextRef: REF,
        name: "Cliente Qualidade",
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
      const coupon = {
        code: spec.coupon.code,
        headline: "10% no primeiro pedido",
        description: "Para quem pede pela primeira vez nesta loja.",
        type: "PERCENT",
        percentOff: spec.coupon.percentOff,
        amountOffCents: null,
        minSubtotalCents: 0,
        appliesToPickup: true,
        appliesToDelivery: true,
        endsAt: null,
        isWelcome: true,
        firstOrderOnly: true,
      };
      // A API anterior (`legacy-returning`) nao conhece elegibilidade.
      if (authorized && spec.account !== "legacy-returning") {
        coupon.eligibility = spec.account === "returning" ? "FIRST_ORDER_USED" : "ELIGIBLE";
      }
      return json({ coupons: [coupon] });
    }
    if (method === "POST" && path.endsWith("/quote")) {
      const body = JSON.parse(String(init.body ?? "{}"));
      const entry = {
        at: ++ledger.sequence,
        authorized,
        couponCode: body.couponCode ?? null,
        customerContextRef: body.customerContextRef ?? null,
        answeredAt: null,
        applied: null,
        reason: null,
      };
      ledger.quotes.push(entry);
      // LATENCIA ALTERNADA nas cotacoes com conta: a segunda de um par
      // concorrente responde ANTES da primeira, como a rede faz quando quer.
      const authorizedCount = ledger.quotes.filter((quote) => quote.authorized).length;
      await wait(
        authorized
          ? authorizedCount % 2 === 1 ? spec.quoteDelayMs * 2 : spec.quoteDelayMs
          : spec.quoteDelayMs,
      );
      const response = await inner(input, init);
      const quote = await response.json();
      if (authorized && spec.account === "returning" && quote.coupon?.applied && quote.coupon.code) {
        // O contrato de 02/10: a conta dona recebe o MOTIVO; o token sai sem
        // cupom e o total volta a ser o cheio.
        quote.coupon = { applied: false, code: null, discountCents: 0, rule: null, reason: "FIRST_ORDER_ONLY" };
        quote.quoteToken = String(quote.quoteToken).replace(/\+coupon:.*$/, "");
        quote.totals = {
          ...quote.totals,
          discountCents: 0,
          totalCents: quote.totals.subtotalCents + quote.totals.feeCents,
        };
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
        customerContextRef: body.customerContextRef ?? null,
        quoteToken: body.quoteToken ?? null,
        tokenCoupon,
        hasConfirmedField: Object.prototype.hasOwnProperty.call(body, "confirmedCouponCode"),
        confirmedCouponCode: body.confirmedCouponCode ?? null,
        paymentIntent: body.paymentIntent ?? null,
        status: null,
        couponReason: null,
      };
      ledger.orders.push(record);
      await wait(spec.orderDelayMs);
      // A DEFESA EM PROFUNDIDADE DO SERVIDOR (contrato de 02/10): o codigo que
      // a pessoa confirmou e o do token tem de ser o mesmo — ou nenhum dos dois.
      if (record.hasConfirmedField && normalize(record.confirmedCouponCode) !== normalize(tokenCoupon ?? "")) {
        record.status = 422;
        record.couponReason = "QUOTE_STALE";
        return json({
          code: "PUBLIC_COUPON_UNAVAILABLE",
          message: "Este cupom precisa ser conferido de novo.",
          couponReason: "QUOTE_STALE",
        }, 422);
      }
      if (authorized && (spec.account === "returning" || spec.account === "legacy-returning") && tokenCoupon) {
        record.status = 422;
        record.couponReason = "FIRST_ORDER_ONLY";
        return json({
          code: "PUBLIC_COUPON_UNAVAILABLE",
          message: "Este cupom não está disponível para este pedido.",
          couponReason: "FIRST_ORDER_ONLY",
        }, 422);
      }
      const response = await inner(input, init);
      record.status = response.status;
      // O que a cobranca dublada devolveu (Pix: o valor e o copia-e-cola).
      const charged = await response.clone().json().catch(() => null);
      record.chargedTotalCents = typeof charged?.totalCents === "number" ? charged.totalCents : null;
      record.pixCharge = Boolean(charged?.payment?.qrCodeText);
      return response;
    }
    return inner(input, init);
  };
}

/** O que a tela diz AGORA sobre dinheiro e cupom — lido, nunca inferido. */
function screenFacts() {
  const text = (selector) =>
    document.querySelector(selector)?.textContent?.replace(/\s+/g, " ").trim() ?? null;
  const submit = document.querySelector(".shop-bar button[type='submit']");
  return {
    discountRow: text(".shop-co__row.is-discount") ?? text(".shop-cart__discount"),
    totalRow: text(".shop-co__row.is-total") ?? null,
    submitLabel: submit ? submit.textContent.replace(/\s+/g, " ").trim() : null,
    chip: text(".shop-coupon-chip"),
    refusal: text(".shop-coupon-refusal"),
    live: text("span.shop-sr[role='status'][aria-live='polite']"),
  };
}

const digits = (value) => (value ?? "").replace(/\D/g, "");

/** A forma do checkout e o verbo do rodape, lidos na pagina. */
function singlePageFacts() {
  const form = document.querySelector("form.shop-co");
  const verb = document.querySelector(".shop-bar button");
  const rect = verb?.getBoundingClientRect();
  let reachable = false;
  if (verb && rect && rect.width > 0 && rect.height > 0) {
    // SEM ROLAR: o centro do verbo dentro da janela e o elemento que o
    // navegador acha ali e o proprio verbo (nada por cima dele).
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const inside = x >= 0 && y >= 0 && x < innerWidth && y < innerHeight;
    const hit = inside ? document.elementFromPoint(x, y) : null;
    reachable = Boolean(hit && (hit === verb || verb.contains(hit)));
  }
  return {
    step: form?.getAttribute("data-checkout-step") ?? null,
    stepChips: Boolean(document.querySelector(".shop-checkout-steps")),
    verb: verb ? verb.textContent.replace(/\s+/g, " ").trim() : null,
    verbType: verb?.getAttribute("type") ?? null,
    verbReachable: reachable,
    verbRect: rect ? [Math.round(rect.left), Math.round(rect.top), Math.round(rect.width), Math.round(rect.height)] : null,
    viewport: [innerWidth, innerHeight],
  };
}

async function driveAccountSingle(session, cdp) {
  await session.waitFor(".shop-card__add", 12_000);
  await session.tap(".shop-card__add", { label: "Adicionar item" });
  const scope = await openOrderSurface(session);
  await session.tap(`${scope} .shop-order__cta`, { label: "Continuar (sacola)" });
  await session.waitFor(".shop-co", 10_000);
  await new Promise((done) => setTimeout(done, 400));
  const before = await evaluate(cdp, singlePageFacts);
  await session.tapByText(".shop-bar button", "Entrar para fazer o pedido", { label: "Entrar para fazer o pedido" });
  await session.waitFor(".shop-entry__form", 10_000);
  await session.fill(".shop-entry__form input[type='tel']", "11987654321", { label: "Celular" });
  await session.fill(".shop-entry__form input[type='password']", "senha5", { label: "Senha" });
  await session.tap(".shop-entry__submit", { label: "Entrar" });
  await session.waitFor(".shop-co .shop-checkout-payment", 15_000);
  await waitForCondition(
    cdp,
    () => Boolean(document.querySelector(".shop-bar button[type='submit']")),
    null,
    10_000,
    "verbo de envio depois da entrada",
  );
  await new Promise((done) => setTimeout(done, 400));
  const after = await evaluate(cdp, singlePageFacts);
  if (await session.visible(".shop-change__choice label:first-child")) {
    await session.tap(".shop-change__choice label:first-child", { label: "Levo o valor exato" });
  }
  await session.advanceClock(4_000);
  await session.tap(".shop-bar button[type='submit']", { label: "Fazer pedido" });
  await waitForCondition(
    cdp,
    () => Boolean(document.querySelector("[data-screen='tracking'], [data-screen='pix'], .shop-done2")),
    null,
    20_000,
    "confirmacao do pedido com a conta",
  );
  const ledger = await evaluate(cdp, () => globalThis.__menuGate.account);
  return { before, after, ledger, done: true };
}

/**
 * A CONTA QUE JA PEDIU ABRE A LOJA (UX m6). Nada a tocar: a prova e o que NAO
 * acontece (o pop-up) e o que o livro e o aparelho registram.
 */
async function driveWelcomeReturning(session, cdp) {
  await session.waitFor(".shop-card__add", 12_000);
  await waitForCondition(
    cdp,
    () => globalThis.__menuGate.account.couponLists.some((entry) => entry.authorized),
    null,
    10_000,
    "lista de cupons lida com a conta",
  );
  // A JANELA EM QUE O POP-UP NAO PODE APARECER: 3 s depois de a resposta da
  // lista chegar, tempo de sobra para a fila do App pinta-lo se fosse pintar.
  let popupSeen = false;
  const deadline = Date.now() + 3_000;
  while (Date.now() < deadline) {
    if (await evaluate(cdp, () => Boolean(document.querySelector(".shop-welcome")))) {
      popupSeen = true;
      break;
    }
    await new Promise((done) => setTimeout(done, 150));
  }
  const facts = await evaluate(cdp, (slug) => {
    let seen = null;
    try {
      seen = JSON.parse(localStorage.getItem(`shop:welcome-seen:v2:${encodeURIComponent(slug)}`) ?? "null");
    } catch {
      seen = "ilegivel";
    }
    return {
      ledger: globalThis.__menuGate.account,
      seen,
      runtimeErrors: globalThis.__menuGate?.runtimeErrors ?? [],
    };
  }, SLUG);
  return { popupSeen, ...facts };
}

/** O VEREDITO do caso da conta que ja pediu: sem pop-up, cupom marcado. */
function verdictWelcomeReturning(result) {
  const problems = [];
  const authorizedLists = result.ledger.couponLists.filter((entry) => entry.authorized);
  if (!authorizedLists.length) problems.push("NO_ACCOUNT_COUPON_LIST: a loja nao perguntou a lista de cupons com a conta antes de decidir o pop-up");
  if (result.popupSeen) problems.push("WELCOME_SHOWN_TO_RETURNING: o pop-up de boas-vindas apareceu para a conta que ja pediu");
  const campaign = typeof result.seen?.campaign === "string" ? result.seen.campaign : "";
  if (result.seen?.version !== 2 || !campaign.includes(`"${COUPON}"`)) {
    problems.push(`WELCOME_NOT_MARKED_SEEN: o aparelho nao marcou o cupom como visto (${JSON.stringify(result.seen)})`);
  }
  if (result.ledger.orders.length) problems.push(`UNEXPECTED_ORDER: ${result.ledger.orders.length} envio(s) sem a pessoa pedir`);
  return problems;
}

/** O VEREDITO do caso de pagina unica com conta exigida. */
function verdictAccountSingle(result) {
  const problems = [];
  const { before, after, ledger } = result;
  if (before.step !== null || before.stepChips) problems.push(`SINGLE_TURNED_STEPS: a conta exigida virou etapas (${JSON.stringify(before)})`);
  if (!/Entrar para fazer o pedido/.test(before.verb ?? "") || before.verbType !== "button") problems.push(`SIGN_IN_VERB: o rodape sem conta diz ${JSON.stringify(before.verb)} (${before.verbType})`);
  if (!before.verbReachable) problems.push(`SIGN_IN_VERB_UNREACHABLE: o verbo nao esta alcancavel sem rolar (${JSON.stringify(before)})`);
  if (after.step !== null || after.stepChips) problems.push(`RETURN_TURNED_STEPS: a volta da entrada virou etapas (${JSON.stringify(after)})`);
  if (after.verbType !== "submit") problems.push(`RETURN_VERB: depois da entrada o rodape e ${JSON.stringify(after.verb)} (${after.verbType})`);
  if (!after.verbReachable) problems.push(`RETURN_VERB_UNREACHABLE: o verbo de envio nao esta alcancavel sem rolar (${JSON.stringify(after)})`);
  if (ledger.auth.length !== 1) problems.push(`AUTH_COUNT: ${ledger.auth.length} entradas`);
  const sent = ledger.orders.at(-1) ?? null;
  if (ledger.orders.length !== 1 || !sent?.authorized || (sent.status !== 200 && sent.status !== 202)) problems.push(`ORDER: ${JSON.stringify(ledger.orders)}`);
  if (!result.done) problems.push("NO_CONFIRMATION: o pedido nao chegou a confirmacao");
  return problems;
}

async function driveCase(session, cdp, testCase) {
  await session.waitFor(".shop-card__add", 12_000);

  // 1. O CUPOM ENTRA — pelo pop-up de boas-vindas (aparelho novo) ou pela
  //    tela Cupons, com a sacola ja montada.
  let welcomeDismissFocus = null;
  if (testCase.entry === "welcome") {
    await session.waitFor(".shop-welcome .shop-action", 12_000);
    await session.tap(".shop-welcome .shop-action", { label: "Usar este cupom (pop-up)" });
    await waitForCondition(cdp, () => !document.querySelector(".shop-welcome"), null, 5_000, "pop-up fechado");
    await session.tap(".shop-card__add", { label: "Adicionar item" });
  } else {
    // O pop-up tambem aparece aqui (aparelho novo, sempre); a pessoa o
    // dispensa e vai escolher o cupom na lista.
    await session.waitFor(".shop-welcome__later", 12_000);
    await session.tap(".shop-welcome__later", { label: "Agora nao (pop-up)" });
    await waitForCondition(cdp, () => !document.querySelector(".shop-welcome"), null, 5_000, "pop-up fechado");
    // O FOCO DEPOIS DO "AGORA NAO" (UX m12): o pop-up abre sozinho, sem botao de
    // origem, e o foco caia no `body` (o proximo Tab recomecava do topo). O App
    // o entrega ao titulo da home num quadro de animacao depois da folha sair.
    welcomeDismissFocus = await waitForCondition(
      cdp,
      () => {
        const active = document.activeElement;
        if (!active || active === document.body) return false;
        return active.getAttribute("data-step-title") ?? active.tagName.toLowerCase();
      },
      null,
      3_000,
      "foco depois de fechar o pop-up",
    ).catch(() => "body");
    await session.tap(".shop-card__add", { label: "Adicionar item" });
    await session.tapByText(".shop-tabbar a, .shop-tabbar button", "Cupons", { label: "Aba Cupons" });
    await session.waitFor(".shop-coupons__card", 10_000);
    await session.tapByLabel(".shop-coupons__actions button", `Aplicar ${COUPON}`, { label: "Aplicar o cupom da lista" });
    // Aplicado com sacola cheia, a tela de cupons leva a pessoa a sacola.
    await session.waitFor(".shop-cart .shop-order__cta", 10_000);
  }

  // 2. A SACOLA MOSTRA O DESCONTO (visitante, cotacao anonima).
  if (!(await session.visible(".shop-cart"))) {
    await session.tap(".shop-orderbar__btn", { label: "Ver sacola" });
  }
  await session.waitFor(".shop-cart .shop-order__cta", 10_000);
  await waitForCondition(
    cdp,
    () => Boolean(document.querySelector(".shop-cart__discount")),
    null,
    10_000,
    "desconto na sacola (visitante)",
  );
  const bagBefore = await evaluate(cdp, screenFacts);
  let bagAfterReload = null;
  if (testCase.reloadAfterBag) {
    // A ABA RECARREGA. O livro do duble recomeca com a pagina (as cotacoes de
    // antes ficam no `bagBefore`); a sacola volta do localStorage e o cupom
    // escolhido tem de voltar com ela — conferido de novo pela cotacao.
    await cdp.send("Page.reload", { ignoreCache: true });
    // A rota da sacola (`/sacola`) volta como estava: o recarregar pode cair
    // direto nela, sem o cardapio na tela.
    await session.waitFor(".shop-cart .shop-order__cta, .shop-card__add", 12_000);
    if (!(await session.visible(".shop-cart"))) {
      await session.tap(".shop-orderbar__btn", { label: "Ver sacola (depois de recarregar)" });
    }
    await session.waitFor(".shop-cart .shop-order__cta", 10_000);
    await waitForCondition(
      cdp,
      () => Boolean(document.querySelector(".shop-cart__discount")),
      null,
      10_000,
      "desconto na sacola depois de recarregar",
    ).catch(() => null);
    bagAfterReload = await evaluate(cdp, screenFacts);
  }

  // 3. CHECKOUT → a conta e exigida no avanco do passo.
  await session.tap(".shop-cart .shop-order__cta", { label: "Continuar (sacola)" });
  await session.waitFor(".shop-co", 10_000);
  if (testCase.switchToDelivery) {
    // A pessoa decide receber em casa DEPOIS de ver o desconto na sacola: o
    // cupom escolhido tem de atravessar a troca de modalidade e o endereco.
    await session.tapByText(".shop-choice", "Entrega", { label: "Entrega no endereco" });
    await session.waitFor(".shop-field input[autocomplete='postal-code']", 10_000);
    await session.fill(".shop-field input[autocomplete='postal-code']", "01001000", { label: "CEP" });
    await session.fill(".shop-field input[inputmode='numeric']:not([autocomplete])", "1024", { label: "Numero" });
    await waitForCondition(
      cdp,
      () => {
        const submit = document.querySelector(".shop-bar button[type='submit']");
        return Boolean(document.querySelector(".shop-quote")) && Boolean(submit) && !submit.disabled;
      },
      null,
      10_000,
      "cotacao de entrega pronta",
    );
    const approximate = ".shop-check:not(.shop-address__without-number)";
    if (await session.visible(approximate)) await session.tap(approximate, { label: "Conferi a rua e o numero" });
    await session.tap(".shop-bar button[type='submit']", { label: "Usar este endereco" });
    await session.waitFor(".shop-co", 10_000);
    await new Promise((done) => setTimeout(done, 400));
  }
  await session.tapByText(".shop-bar button", "Continuar", { label: "Continuar (checkout, passo 1)" });
  await session.waitFor(".shop-entry__form", 10_000);

  // 4. CADASTRO ou LOGIN, com o Turnstile dublado.
  if (testCase.auth === "register") {
    await session.tapByText(".shop-entry__guest", "Criar uma conta", { label: "Criar uma conta" });
  }
  await session.fill(".shop-entry__form input[type='tel']", "11987654321", { label: "Celular" });
  await session.fill(".shop-entry__form input[type='password']", "senha5", { label: "Senha" });
  await session.tap(".shop-entry__submit", {
    label: testCase.auth === "register" ? "Criar minha conta" : "Entrar",
  });

  // 5. DE VOLTA AO CHECKOUT, ja com a conta. O passo de pagamento.
  await session.waitFor(".shop-co .shop-checkout-payment", 15_000);
  // Espera a cotacao COM a conta ter respondido (a tela de agora e a da conta).
  await waitForCondition(
    cdp,
    () => {
      const quotes = globalThis.__menuGate.account.quotes.filter((quote) => quote.authorized);
      return quotes.length > 0 && quotes.every((quote) => quote.answeredAt !== null);
    },
    null,
    10_000,
    "cotacao com a conta respondida",
  );
  await new Promise((done) => setTimeout(done, 400));
  if (testCase.pay === "pix") {
    await session.tapByText(".shop-pay__card", "Pix", { label: "Pagar com Pix agora" });
    await session.waitFor(".shop-pay__expand .shop-pay__note", 10_000);
  } else if (await session.visible(".shop-change__choice label:first-child")) {
    await session.tap(".shop-change__choice label:first-child", { label: "Levo o valor exato" });
  }
  await session.tapByText(".shop-bar button", "Continuar", { label: "Continuar (pagamento)" });
  await session.waitFor(".shop-co .shop-co__discount, .shop-co .shop-review, .shop-bar button[type='submit']", 10_000);
  await new Promise((done) => setTimeout(done, 300));
  const review = await evaluate(cdp, screenFacts);

  // 6. O CLIENTE QUE JA PEDIU: a recusa tem de estar AQUI, antes do envio.
  let removedCoupon = false;
  if (testCase.account === "returning" && review.refusal && !testCase.submitWithRefusal) {
    await session.tapByText(".shop-coupon-refusal button", "Remover", { label: "Remover cupom (recusado)" });
    removedCoupon = true;
    await new Promise((done) => setTimeout(done, 600));
  }
  const beforeSubmit = await evaluate(cdp, screenFacts);

  await session.advanceClock(4_000);
  await session.tap(".shop-bar button[type='submit']", { label: "Fazer pedido" });
  // O envio termina em confirmacao, ou na saida do cupom ao lado dele (recusa
  // ja conhecida: nada sai pela rede; 422 do envio: nada nasceu).
  const outcome = await waitForCondition(
    cdp,
    () => {
      if (document.querySelector("[data-screen='tracking'], [data-screen='pix'], .shop-done2")) return "done";
      if (document.querySelector(".shop-coupon-refusal__fix")) return "remediation";
      return false;
    },
    null,
    20_000,
    "desfecho do envio",
  );
  let remediation = null;
  if (outcome === "remediation") {
    remediation = await evaluate(cdp, () => ({
      ordersBefore: globalThis.__menuGate.account.orders.length,
      card: document.querySelector(".shop-coupon-refusal")?.textContent?.replace(/\s+/g, " ").trim() ?? null,
      fix: document.querySelector(".shop-coupon-refusal__fix")?.textContent?.replace(/\s+/g, " ").trim() ?? null,
      focused: document.activeElement?.classList?.contains("shop-coupon-refusal__fix") ?? false,
      alert: document.querySelector(".shop-coupon-refusal [role='alert']")?.textContent?.trim() ?? null,
    }));
    await session.tap(".shop-coupon-refusal__fix", { label: "Remover cupom e fazer o pedido" });
    await waitForCondition(
      cdp,
      () => Boolean(document.querySelector("[data-screen='tracking'], [data-screen='pix'], .shop-done2")),
      null,
      20_000,
      "pedido refeito sem o cupom",
    );
  }
  if (testCase.pay === "pix") {
    // A tela do Pix chega num pedaco preguicoso: o copia-e-cola vem logo depois.
    await session.waitFor(".shop-pix__code", 15_000).catch(() => null);
  }
  const after = await evaluate(cdp, () => ({
    ledger: globalThis.__menuGate.account,
    order: globalThis.__menuGate.order,
    done: Boolean(document.querySelector("[data-screen='tracking'], [data-screen='pix'], .shop-done2")),
    pixCode: document.querySelector(".shop-pix__code")?.textContent?.trim() ?? null,
    confirmationTotal:
      document.querySelector(".shop-order__items h2 > span, .shop-order__amount")?.textContent?.trim() ?? null,
  }));
  return { bagBefore, bagAfterReload, review, beforeSubmit, removedCoupon, remediation, welcomeDismissFocus, ...after };
}

/**
 * O VEREDITO de um caso — so com o que o duble anotou e o que a tela mostrou.
 */
function verdict(testCase, result) {
  const problems = [];
  const accountQuotes = result.ledger.quotes.filter((quote) => quote.authorized);
  const sent = result.ledger.orders.at(-1) ?? null;
  if (testCase.entry === "coupons" && result.welcomeDismissFocus !== "menu") {
    problems.push(`WELCOME_DISMISS_FOCUS: depois do "Agora nao" o foco ficou em ${JSON.stringify(result.welcomeDismissFocus)}, nao no titulo da home`);
  }
  if (!result.bagBefore.discountRow) problems.push("BAG_DISCOUNT_MISSING: a sacola do visitante nao mostrou o desconto");
  if (testCase.reloadAfterBag && !result.bagAfterReload?.discountRow) {
    problems.push(`RELOAD_LOST_COUPON: depois de recarregar a aba a sacola voltou sem o desconto (${JSON.stringify(result.bagAfterReload)})`);
  }
  if (!accountQuotes.length) problems.push("NO_ACCOUNT_QUOTE: depois da conta nenhuma cotacao saiu com o Bearer");
  if (testCase.account === "new") {
    // Toda cotacao com a conta leva o codigo escolhido: a ultima a responder
    // e a que fica na tela, e ela nao pode ser uma cotacao sem cupom.
    const withoutCoupon = accountQuotes.filter((quote) => !quote.couponCode);
    if (withoutCoupon.length) problems.push(`ACCOUNT_QUOTE_WITHOUT_COUPON: ${withoutCoupon.length} cotacao(oes) com a conta sairam sem o cupom escolhido`);
    if (!sent) problems.push("ORDER_NOT_SENT: o pedido nao chegou ao servidor");
    else {
      if (sent.tokenCoupon !== COUPON) problems.push(`ORDER_TOKEN_WITHOUT_COUPON: o token enviado leva ${JSON.stringify(sent.tokenCoupon)} (cupom perdido no caminho)`);
      if (sent.confirmedCouponCode !== COUPON) problems.push(`ORDER_WITHOUT_CONFIRMED_COUPON: confirmedCouponCode=${JSON.stringify(sent.confirmedCouponCode)}`);
      if (sent.status !== 200 && sent.status !== 202) problems.push(`ORDER_REFUSED: status ${sent.status} (${sent.couponReason})`);
    }
    if (!result.done) problems.push("NO_CONFIRMATION: o pedido nao chegou a confirmacao");
    if (!result.review.discountRow) problems.push(`REVIEW_WITHOUT_DISCOUNT: a revisao do pedido nao mostra o desconto (${JSON.stringify(result.review)})`);
    if (result.order && result.order.discountCents <= 0) problems.push(`ORDER_FULL_PRICE: o servidor fechou sem desconto (${JSON.stringify(result.order)})`);
    if (result.order && digits(result.beforeSubmit.submitLabel).length && !digits(result.beforeSubmit.submitLabel).endsWith(String(result.order.totalCents))) {
      problems.push(`TOTAL_MISMATCH: o botao mostrava ${JSON.stringify(result.beforeSubmit.submitLabel)} e o servidor fechou ${result.order.totalCents}`);
    }
    if (testCase.pay === "pix") {
      // O DINHEIRO ONLINE (F4): um pedido so, Pix de verdade no corpo, e a
      // cobranca pelo total COM desconto — o mesmo que o servidor fechou.
      if (result.ledger.orders.length !== 1) problems.push(`PIX_ORDER_COUNT: ${result.ledger.orders.length} envios (esperado 1 pedido e 1 cobranca)`);
      if (sent && sent.paymentIntent !== "PIX_ONLINE") problems.push(`PIX_INTENT: o corpo saiu com ${JSON.stringify(sent.paymentIntent)}`);
      if (sent && !sent.pixCharge) problems.push("PIX_CHARGE_MISSING: a cobranca Pix nao saiu (sem copia-e-cola)");
      if (sent && result.order && sent.chargedTotalCents !== result.order.totalCents) problems.push(`PIX_CHARGE_TOTAL: cobranca de ${sent.chargedTotalCents} para um pedido de ${result.order.totalCents}`);
      if (result.order && !(result.order.discountCents > 0 && result.order.totalCents < result.order.subtotalCents + (result.order.feeCents ?? 0))) {
        problems.push(`PIX_FULL_PRICE: a cobranca saiu sem o desconto (${JSON.stringify(result.order)})`);
      }
      if (!result.pixCode || result.pixCode.length < 40) problems.push(`PIX_CODE_MISSING: a confirmacao nao trouxe o copia-e-cola (${JSON.stringify(result.pixCode)})`);
    }
  } else if (testCase.account === "returning") {
    // A CONTA QUE JA PEDIU: a recusa nasce na cotacao com a conta, com o
    // motivo, e o "aplicado" nunca aparece depois do login.
    const refusedQuote = accountQuotes.find((quote) => quote.couponCode && quote.applied === false && quote.reason === "FIRST_ORDER_ONLY");
    if (!refusedQuote) problems.push("NO_ACCOUNT_REFUSAL_QUOTE: a cotacao com a conta nao levou o cupom para ser decidido");
    if (result.review.chip) problems.push(`REVIEW_SAYS_APPLIED: a revisao mostra o cupom como aplicado (${result.review.chip})`);
    if (!result.review.refusal || !/1º pedido/.test(result.review.refusal)) problems.push(`REVIEW_WITHOUT_REASON: a revisao nao mostra a recusa com o motivo (${JSON.stringify(result.review.refusal)})`);
    if (result.review.discountRow) problems.push(`REVIEW_SHOWS_DISCOUNT: a revisao mostra desconto que o token nao leva (${result.review.discountRow})`);
    if (!/Cupom QUALIDADE10 não aplicado\. Só no 1º pedido/.test(result.review.live ?? "")) problems.push(`REFUSAL_NOT_ANNOUNCED: a regiao viva nao disse a recusa (${JSON.stringify(result.review.live)})`);
    if (testCase.submitWithRefusal) {
      // "Fazer pedido" com a recusa a vista: NENHUM envio antes da escolha da
      // pessoa, e a saida promete o total cheio que o pedido de fato tem.
      if (!result.remediation) problems.push("NO_REMEDIATION: tocar em Fazer pedido com o cupom recusado nao mostrou a saida ao lado dele");
      else {
        if (result.remediation.ordersBefore !== 0) problems.push(`SENT_BEFORE_CHOICE: ${result.remediation.ordersBefore} envio(s) antes de a pessoa escolher tirar o cupom`);
        if (!/Remover cupom e fazer o pedido · R\$ 32,00/.test(result.remediation.fix ?? "")) problems.push(`REMEDIATION_COPY: ${JSON.stringify(result.remediation.fix)}`);
        if (!result.remediation.focused) problems.push("REMEDIATION_NOT_FOCUSED: o foco nao foi para a saida");
      }
    } else if (!result.removedCoupon) problems.push("NO_REMOVE_ACTION: nao havia 'Remover' ao lado do cupom recusado");
    if (result.ledger.orders.length !== 1) problems.push(`ORDER_COUNT: ${result.ledger.orders.length} envios (esperado 1, sem cupom)`);
    if (!sent) problems.push("ORDER_NOT_SENT: o pedido sem cupom nao saiu");
    else {
      if (sent.tokenCoupon) problems.push(`ORDER_WITH_REFUSED_COUPON: ${sent.tokenCoupon}`);
      if (sent.hasConfirmedField) problems.push(`CONFIRMED_WITHOUT_COUPON: ${JSON.stringify(sent.confirmedCouponCode)}`);
      if (sent.status !== 200 && sent.status !== 202) problems.push(`ORDER_REFUSED: status ${sent.status}`);
    }
    if (!result.done) problems.push("NO_CONFIRMATION: o pedido nao chegou a confirmacao");
    if (result.order && result.order.totalCents !== 3_200) problems.push(`TOTAL_MISMATCH: o servidor fechou ${result.order.totalCents}, a tela prometia R$ 32,00`);
    if (!testCase.submitWithRefusal && result.order && digits(result.beforeSubmit.submitLabel).length && !digits(result.beforeSubmit.submitLabel).endsWith(String(result.order.totalCents))) {
      problems.push(`TOTAL_MISMATCH: o botao mostrava ${JSON.stringify(result.beforeSubmit.submitLabel)} e o servidor fechou ${result.order.totalCents}`);
    }
  } else {
    // API ANTERIOR: a cotacao ainda promete o cupom e so o envio recusa. A
    // recusa (com o motivo) aparece AO LADO do cupom, o foco vai para a saida,
    // e "Remover cupom e fazer o pedido" recota sem ele e pede pelo total
    // cheio — o mesmo do botao da saida.
    const [first, second] = result.ledger.orders;
    if (!first || first.status !== 422 || first.tokenCoupon !== COUPON) problems.push(`FIRST_SEND: ${JSON.stringify(first)}`);
    if (!result.remediation) problems.push("NO_REMEDIATION: o 422 do envio nao mostrou a saida ao lado do cupom");
    else {
      if (!/Só no 1º pedido/.test(result.remediation.card ?? "")) problems.push(`REMEDIATION_WITHOUT_REASON: ${JSON.stringify(result.remediation.card)}`);
      if (!/Remover cupom e fazer o pedido · R\$ 32,00/.test(result.remediation.fix ?? "")) problems.push(`REMEDIATION_COPY: ${JSON.stringify(result.remediation.fix)}`);
      if (!result.remediation.focused) problems.push("REMEDIATION_NOT_FOCUSED: o foco nao foi para a saida");
    }
    if (!second || second.tokenCoupon || second.status !== 200) problems.push(`SECOND_SEND: ${JSON.stringify(second)}`);
    if (result.ledger.orders.length !== 2) problems.push(`ORDER_COUNT: ${result.ledger.orders.length}`);
    if (!result.done) problems.push("NO_CONFIRMATION: o pedido nao chegou a confirmacao");
    if (result.order && result.order.totalCents !== 3_200) problems.push(`TOTAL_MISMATCH: o servidor fechou ${result.order.totalCents}, a saida prometia R$ 32,00`);
  }
  return problems;
}

async function runCase(browserUrl, previewUrl, testCase) {
  const target = await requestJson(`${browserUrl}/json/new?about:blank`, { method: "PUT" });
  const cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
  const result = { id: testCase.id, title: testCase.title, status: "FAILED" };
  try {
    await Promise.all([cdp.send("Page.enable"), cdp.send("Runtime.enable"), cdp.send("Network.enable")]);
    await cdp.send("Network.setBypassServiceWorker", { bypass: true });
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [
        { name: "prefers-reduced-motion", value: "reduce" },
        { name: "prefers-color-scheme", value: "light" },
      ],
    });
    const caseViewport = testCase.viewport ?? viewport;
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: caseViewport.width,
      height: caseViewport.height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source:
        // O caso do RECARREGAR guarda o armazenamento entre as cargas da MESMA
        // aba (como o aparelho de verdade); a primeira carga limpa o
        // localStorage herdado do perfil, como os outros casos.
        (testCase.reloadAfterBag
          ? `if (!sessionStorage.getItem('coupon-journey-started')) {
        localStorage.clear();
        sessionStorage.setItem('coupon-journey-started', 'yes');
      }
`
          : "") +
        deterministicEnvironmentSource({
          epoch: CLOCK_EPOCH,
          slug: SLUG,
          menu: MENU_FIXTURE,
          // O caso do Pix (F4): a mesma filial, com Pix online oferecido
          // (a politica do percurso `pix-online` do gate de navegador) e o
          // acompanhamento esperando o pagamento.
          store: testCase.flow === "account-single"
            ? SINGLE_ACCOUNT_STORE_FIXTURE
            : testCase.pay === "pix"
            ? { ...ACCOUNT_STORE_FIXTURE, onlinePayment: { pix: "offered", requiredAboveCents: 0, card: null } }
            : ACCOUNT_STORE_FIXTURE,
          ...(testCase.pay === "pix" ? { tracking: { paymentStatus: "PENDING", awaitingPayment: true } } : {}),
          quote: QUOTE_FIXTURE,
          publicLink: true,
          preserveStorage: Boolean(testCase.reloadAfterBag),
        }) +
        `\n(${accountServer.toString()})(${JSON.stringify({
          coupon: PUBLIC_LINK_COUPON,
          account: testCase.account,
          authDelayMs: 180,
          meDelayMs: 120,
          quoteDelayMs: 220,
          orderDelayMs: 150,
          restoredSession: Boolean(testCase.restoredSession),
          // O escopo da sessao e o da loja (state/customer-session.ts):
          // `tenantRef`, ou o slug quando a carga nao traz um.
          sessionScope: ACCOUNT_STORE_FIXTURE.tenantRef ?? SLUG,
        })});`,
    });
    await cdp.send("Page.navigate", { url: `${previewUrl}/pedir/${SLUG}` });
    const session = createSession({ cdp, viewport: caseViewport, journey: { id: `coupon-journey-${testCase.id}` } });
    if (testCase.flow === "account-single") {
      const single = await driveAccountSingle(session, cdp);
      const problems = verdictAccountSingle(single);
      Object.assign(result, {
        status: problems.length ? "FAILED" : "PASS",
        problems,
        before: single.before,
        after: single.after,
        auth: single.ledger.auth,
        orders: single.ledger.orders,
      });
      return result;
    }
    if (testCase.flow === "welcome-returning") {
      const returning = await driveWelcomeReturning(session, cdp);
      const problems = verdictWelcomeReturning(returning);
      Object.assign(result, {
        status: problems.length ? "FAILED" : "PASS",
        problems,
        popupSeen: returning.popupSeen,
        welcomeSeen: returning.seen,
        couponLists: returning.ledger.couponLists,
        auth: returning.ledger.auth,
        runtimeErrors: returning.runtimeErrors,
      });
      return result;
    }
    const outcome = await driveCase(session, cdp, testCase);
    const problems = verdict(testCase, outcome);
    Object.assign(result, {
      status: problems.length ? "FAILED" : "PASS",
      problems,
      bag: outcome.bagBefore,
      bagAfterReload: outcome.bagAfterReload,
      review: outcome.review,
      beforeSubmit: outcome.beforeSubmit,
      remediation: outcome.remediation,
      quotes: outcome.ledger.quotes,
      orders: outcome.ledger.orders,
      auth: outcome.ledger.auth,
      couponLists: outcome.ledger.couponLists,
      serverOrder: outcome.order,
      confirmationTotal: outcome.confirmationTotal,
      welcomeDismissFocus: outcome.welcomeDismissFocus,
    });
  } catch (error) {
    result.error = String(error?.message ?? error).slice(0, 2_000);
    try {
      result.ledger = await evaluate(cdp, () => globalThis.__menuGate?.account ?? null);
      result.screen = await evaluate(cdp, screenFacts);
      result.runtimeErrors = await evaluate(cdp, () => globalThis.__menuGate?.runtimeErrors ?? []);
    } catch {
      /* a aba morreu junto: o erro acima ja diz onde */
    }
  } finally {
    cdp.close();
    await fetch(`${browserUrl}/json/close/${target.id}`, { signal: AbortSignal.timeout(3_000) }).catch(() => {});
  }
  return result;
}

async function main() {
  assert(
    existsSync(join(distribution, "index.html")),
    `MENU_COUPON_JOURNEY_BUILD_MISSING: construa a loja antes (${distribution})`,
  );
  const report = {
    schema: "mawall-menu-coupon-journey/1",
    startedAt: new Date().toISOString(),
    sourceSha: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
    distribution,
    proof:
      "Artefato construido, servidor de producao da loja e Chromium; backend (conta, cotacao, envio) e Turnstile sao dubles com latencia. Nao e um iPhone fisico.",
    cases: [],
  };
  let preview;
  let browser;
  let artifact;
  let profile;
  try {
    artifact = await mkdtemp(join(tmpdir(), "mawall-coupon-journey-dist-"));
    profile = await mkdtemp(join(tmpdir(), "mawall-coupon-journey-browser-"));
    await cp(distribution, artifact, { recursive: true });
    report.htmlSha256 = createHash("sha256").update(await readFile(join(artifact, "index.html"))).digest("hex");
    preview = createSpaServer(artifact);
    const port = await availablePort();
    await new Promise((done, reject) => preview.once("error", reject).listen(port, "127.0.0.1", done));
    const previewUrl = `http://127.0.0.1:${port}`;
    await waitForHttp(`${previewUrl}/pedir/${SLUG}`, 20_000, "MENU_COUPON_JOURNEY_SERVER_NOT_READY");
    const debuggingPort = await availablePort();
    browser = launchBrowser({ debuggingPort, userDataDirectory: profile });
    const browserUrl = `http://127.0.0.1:${debuggingPort}`;
    const version = await waitForBrowserJson({
      url: `${browserUrl}/json/version`,
      timeoutMs: 60_000,
      browser,
      browserOutput: captureOutput(browser),
      code: "MENU_COUPON_JOURNEY_BROWSER_NOT_READY",
    });
    report.browser = version.Browser;
    const selected = requestedCases.length ? CASES.filter((testCase) => requestedCases.includes(testCase.id)) : CASES;
    assert(selected.length > 0, "MENU_COUPON_JOURNEY_UNKNOWN_CASE");
    for (const testCase of selected) {
      console.log(`Caso ${testCase.id}…`);
      let timeout;
      const result = await Promise.race([
        runCase(browserUrl, previewUrl, testCase),
        new Promise((resolveTimeout) => {
          timeout = setTimeout(
            () => resolveTimeout({ id: testCase.id, status: "FAILED", error: "MENU_COUPON_JOURNEY_CASE_TIMEOUT" }),
            150_000,
          );
        }),
      ]).finally(() => clearTimeout(timeout));
      report.cases.push(result);
      console.log(`  ${result.status}${result.problems?.length ? `: ${result.problems.join(" | ")}` : ""}${result.error ? `: ${result.error}` : ""}`);
    }
    report.status = report.cases.every((testCase) => testCase.status === "PASS") ? "PASS" : "FAILED";
  } catch (error) {
    report.status = "FAILED";
    report.error = String(error?.message ?? error).slice(0, 2_000);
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
      assert(actual.split(sep).at(-1).startsWith("mawall-coupon-journey-"));
      await rm(actual, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
    }
    report.finishedAt = new Date().toISOString();
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, JSON.stringify(report, null, 2) + "\n");
  }
  console.log(`menu-coupon-journey: ${report.status} (${report.cases.length} caso(s)) — relatorio em ${output}`);
  if (report.status !== "PASS") process.exitCode = 1;
}

const isEntrypoint = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) await main();

export { ACCOUNT_STORE_FIXTURE, CASES, accountServer, verdict, verdictAccountSingle, verdictWelcomeReturning };
