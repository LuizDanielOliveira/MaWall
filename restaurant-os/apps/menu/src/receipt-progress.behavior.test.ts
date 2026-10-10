import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { React, act, loadComponent, mount } from "../../web/src/lib/test-support/component-harness.mjs";
import { pathFor } from "./state/steps.ts";
import type { OrderViewModel } from "./state/order-view.ts";
import { doneViewFor } from "./state/order-view.ts";

// Exercise the real receipt DOM before the first tracking response arrives.
// No production API or payment is contacted by these fixtures.
let trackReply: Record<string, unknown> | null = null;
const { DoneScreen } = loadComponent(
  fileURLToPath(new URL("./screens/DoneScreen.tsx", import.meta.url)),
  // A tela le o acompanhamento por `trackOrder` (onda R4: `paymentView=v2`).
  { "../api": { api: { trackOrder: () => trackReply ? Promise.resolve(trackReply) : new Promise(() => {}) },
    ShopError: class ShopError extends Error {}, newClientRequestId: () => "test-receipt" } },
);
const noop = () => {};
window.matchMedia = (media: string) => ({
  media, matches: true, onchange: null, addEventListener: noop,
  removeEventListener: noop, addListener: noop, removeListener: noop,
  dispatchEvent: () => true,
});
window.scrollTo = noop;

const base = {
  slug: "receipt-test", token: "receipt-proof-token", initialStep: "PENDING_REVIEW",
  initialTotalCents: 3200, fulfillment: "PICKUP", paymentLabel: "Cartão na retirada",
  store: { name: "Loja de teste", currency: "BRL", locale: "pt-BR",
    timezone: "America/Sao_Paulo", prepMinutes: { min: 20, max: 40 }, contactPhone: null,
    addressLabel: null, directions: null, pickupOnly: false },
  charge: null, cardChallenge: null, scheduledFor: null, awaitingOnlinePayment: false,
  newOrderBlocked: false, onTrackingConfirmed: noop, onOrderSettled: noop,
  onNewOrder: noop, onViewMenu: noop,
};

test("the presentation receives only the placement payment label and loses it with placement memory", async () => {
  const projections: OrderViewModel[] = [];
  const renderView = (view: OrderViewModel) => { projections.push(view); return null; };
  const screen = await mount(DoneScreen, { ...base, fulfillment: "DELIVERY", paymentLabel: "Vale-refeição", renderView });
  try {
    assert.equal(projections.at(-1)?.paymentLabel, "Vale-refeição");
    assert.equal(projections.at(-1)?.totalCents, 3200);
    assert.equal(projections.at(-1)?.paymentStatus, null);
    await screen.render({ ...base, fulfillment: null, paymentLabel: null, renderView });
    assert.equal(projections.at(-1)?.paymentLabel, null, "a reopened link cannot infer the payment intent");
    assert.equal(projections.at(-1)?.totalCents, 3200);
  } finally { await screen.unmount(); }
});

test("the bank challenge opens its root document from the final tracking URL with a fresh one-use registry", async () => {
  const previousUrl = window.location.href;
  const previousOpen = window.open;
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const opened: Array<{ url: string; target: string | undefined }> = [];
  const issuer = "https://acs.issuer.example/challenge";
  const creq = "fixture+creq/value==";
  const trackingPath = pathFor(base.slug, { step: "done", token: base.token });
  window.history.replaceState(null, "", trackingPath);
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: window.localStorage });
  window.open = (url, target) => { opened.push({ url: String(url), target }); return null; };
  const before = Date.now();
  trackReply = { journeyStep: "PENDING_REVIEW", fulfillment: "PICKUP", totalCents: 3200, promisedWindow: null, placedAt: new Date().toISOString(), serverNow: new Date().toISOString(), rejectReason: null, paymentStatus: "PENDING", awaitingPayment: true };
  // O desafio do banco e conteudo PRONTO que o acompanhamento so posiciona.
  const screen = await mount(DoneScreen, { ...base, cardChallenge: { url: issuer, creq }, renderView: (view: OrderViewModel) => view.challengeContent });
  const keys: string[] = [];
  try {
    const button = screen.element.querySelector<HTMLButtonElement>(".shop-bank-confirmation .shop-action");
    assert.ok(button);
    assert.equal(opened.length, 0, "opening the receipt must not open the bank automatically");
    for (let gesture = 0; gesture < 2; gesture++) {
      await act(async () => button.click());
      assert.equal(opened.length, gesture + 1);
      const target = new URL(opened[gesture].url, window.location.href);
      assert.equal(window.location.pathname, trackingPath);
      assert.equal(target.pathname, "/3ds.html", "a relative link resolves under the tracking route and the production server returns 404");
      assert.equal(target.origin, window.location.origin);
      assert.equal(target.search, "");
      assert.match(target.hash, /^#k=[0-9a-f]{32}$/);
      assert.equal(opened[gesture].target, "_blank");
      assert.ok(!opened[gesture].url.includes(issuer));
      assert.ok(!opened[gesture].url.includes(creq));
      const key = `mawall.3ds.${target.hash.slice(3)}`;
      keys.push(key);
      const record = JSON.parse(localStorage.getItem(key)!);
      assert.equal(record.u, issuer);
      assert.equal(record.c, creq);
      assert.ok(record.exp >= before + 600_000);
      assert.ok(record.exp <= Date.now() + 600_000);
      // The challenge document consumes this key before posting. A second
      // explicit gesture must create a new key, not revive that old record.
      localStorage.removeItem(key);
      assert.equal(localStorage.getItem(key), null);
    }
    assert.notEqual(keys[0], keys[1]);
  } finally {
    await screen.unmount();
    trackReply = null;
    for (const key of keys) localStorage.removeItem(key);
    window.open = previousOpen;
    window.history.replaceState(null, "", previousUrl);
    if (previousStorage) Object.defineProperty(globalThis, "localStorage", previousStorage);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

/*
 * O RECIBO NO ACOMPANHAMENTO QUE O CLIENTE VE (correcao da R1+R2, C1).
 *
 * Estes casos provavam a escada do render ANTIGO do DoneScreen, que nenhum
 * caminho de producao montava (o App sempre passa `renderView`). Agora provam
 * a MESMA regra no render de verdade — o `TrackingScreen` alimentado pelo
 * motor do DoneScreen: receber o pedido nunca e afirmar que a loja o aprovou,
 * o pagamento retido fica no futuro, agendar nao e aprovar, e a recusa nao
 * mostra progresso nenhum.
 */
let shell: Record<string, unknown> = {};
const { TrackingScreen } = loadComponent(
  fileURLToPath(new URL("./screens/TrackingScreen.tsx", import.meta.url)),
  {
    "../state/shop-shell": { useShopShell: () => shell },
    "../api-review": { reviewApi: { receivedEligibility: async () => ({ canReview: false, review: null }) } },
  },
);
const real = (view: OrderViewModel) => React.createElement(TrackingScreen, { view });
const receiptStore = { ...base.store, slug: base.slug, capabilities: {}, tracking: { showsItems: false, showsMap: false, showsCourier: false } };
async function receipt(props: Record<string, unknown>) {
  shell = { account: null, notify: noop, notificationsEnabled: true, setNotificationsEnabled: noop, goTo: noop };
  return mount(DoneScreen, { ...base, store: receiptStore, ...props, renderView: real });
}
const timelineText = (root: HTMLElement) => root.querySelector(".shop-order__timeline")?.textContent ?? "";
const currentRung = (root: HTMLElement) => root.querySelector('.shop-order__timeline [aria-current="step"]')?.textContent ?? "";

for (const fulfillment of ["PICKUP", "DELIVERY", null]) {
  test(`receipt pending approval distinguishes receipt from acceptance (${fulfillment})`, async () => {
    const screen = await receipt({ fulfillment });
    try {
      assert.match(currentRung(screen.element), /Pedido enviado/);
      assert.match(currentRung(screen.element), /aguardando a loja confirmar/);
      assert.doesNotMatch(timelineText(screen.element), /confirmado pela loja/i);
      assert.match(screen.element.textContent ?? "", /Aguardando a confirmação da loja/);
    } finally { await screen.unmount(); }
  });
}

test("pending online payment keeps approval in the future", async () => {
  const screen = await receipt({ awaitingOnlinePayment: true, onlineMethod: "PIX" });
  try {
    assert.match(currentRung(screen.element), /aguardando o pagamento/);
    assert.doesNotMatch(timelineText(screen.element), /confirmado pela loja|aguardando a loja confirmar/i);
  } finally { await screen.unmount(); }
});

test("scheduling does not imply restaurant acceptance", async () => {
  const screen = await receipt({ scheduledFor: "2026-09-20T16:00:00-03:00" });
  try {
    assert.match(screen.element.textContent ?? "", /16:00/);
    assert.match(currentRung(screen.element), /aguardando a loja confirmar/);
    assert.doesNotMatch(timelineText(screen.element), /confirmado pela loja/i);
  } finally { await screen.unmount(); }
});

test("server acceptance is the first state that claims confirmed approval", async () => {
  trackReply = { journeyStep: "ACEITO", fulfillment: "PICKUP", totalCents: 3200, promisedWindow: null,
    placedAt: "2026-10-02T15:00:00.000Z", acceptedAt: "2026-10-02T15:02:00.000Z", serverNow: "2026-10-02T15:03:00.000Z",
    rejectReason: null, paymentStatus: null, awaitingPayment: false };
  const screen = await receipt({ initialStep: "ACEITO" });
  try {
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    const sent = screen.element.querySelector(".shop-order__timeline li.is-done");
    assert.match(sent?.textContent ?? "", /Pedido enviado/);
    assert.match(timelineText(screen.element), /confirmado pela loja/);
    assert.doesNotMatch(timelineText(screen.element), /aguardando a loja confirmar/);
  } finally { await screen.unmount(); trackReply = null; }
});

for (const initialStep of ["RECUSADO", "EXPIRADO", "CANCELADO"]) {
  test(`a terminal refusal never shows progress toward approval (${initialStep})`, async () => {
    const screen = await receipt({ initialStep, awaitingOnlinePayment: true, scheduledFor: "2026-09-20T16:00:00-03:00" });
    try {
      assert.equal(screen.element.querySelector(".shop-order__timeline"), null);
      assert.doesNotMatch(screen.element.textContent ?? "", /confirmado pela loja|recebeu e confirmou/i);
    } finally { await screen.unmount(); }
  });
}

test("a refused card (CARD_REFUSED, R4) titles the ending by the card and drops the payment card that said the deadline ended", async () => {
  const refusedReply = (journeyStep: string) => ({ journeyStep, fulfillment: "PICKUP", totalCents: 3200, promisedWindow: null,
    placedAt: new Date().toISOString(), serverNow: new Date().toISOString(),
    rejectReason: journeyStep === "RECUSADO" ? "Pagamento com cartão recusado. Nada foi cobrado." : null, paymentStatus: "CARD_REFUSED" });
  const projectionFor = async (props: Record<string, unknown>, journeyStep = "RECUSADO") => {
    trackReply = refusedReply(journeyStep);
    const projections: OrderViewModel[] = [];
    const screen = await mount(DoneScreen, { ...base, onlineMethod: "CARD", ...props,
      renderView: (view: OrderViewModel) => { projections.push(view); return null; } });
    try {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
      return projections.at(-1)!;
    } finally { await screen.unmount(); trackReply = null; }
  };
  let retries = 0;
  const withPix = await projectionFor({ pixOnline: true, onReorder: () => { retries++; } });
  assert.equal(withPix.paymentStatus, "CARD_REFUSED");
  assert.equal(withPix.refused, true);
  assert.equal(withPix.title, "Cartão recusado");
  assert.equal(withPix.body, "Nada foi cobrado. Peça de novo com Pix ou outro cartão.");
  assert.equal(withPix.paymentContent, null, "no third 'nothing was charged' and no 'the deadline ended'");
  // Pedido morto (revisao de UX da R4, m4): nada de compartilhar, copiar,
  // guardar o link nem cancelar.
  assert.equal(withPix.shareActions, null);
  assert.equal(withPix.canCancel, false);
  withPix.onReorder?.();
  assert.equal(retries, 1);
  // Filial sem Pix online (M2): a frase nao promete Pix.
  const withoutPix = await projectionFor({ onReorder: null });
  assert.equal(withoutPix.body, "Nada foi cobrado. Peça de novo com outro cartão.");
  assert.equal(withoutPix.onReorder, null);
  // A CORRIDA (m4): o ticket ainda em revisao quando a cobranca ja recusou.
  // O desfecho e o mesmo, e "Cancelar pedido" nao aparece ao lado do
  // "Pedir de novo".
  const racing = await projectionFor({ pixOnline: true, onReorder: noop }, "PENDING_REVIEW");
  assert.equal(racing.refused, true);
  assert.equal(racing.title, "Cartão recusado");
  assert.equal(racing.canCancel, false);
  assert.equal(racing.shareActions, null);
});

/*
 * "NADA FOI COBRADO" SO QUANDO E VERDADE (N1 da revisao de pagamento da R5).
 *
 * O ticket PAGO que a loja recusa ou que expira ganha a devolucao, e o corpo
 * do desfecho dizia "Nada foi cobrado" enquanto o bloco de pagamento, logo
 * abaixo, falava em devolucao. A matriz e a do acompanhamento: cada estado
 * que `publicPaymentStatus` devolve, nos dois desfechos que diziam isso, pelo
 * motor de verdade (DoneScreen) desenhado pela tela de verdade (TrackingScreen)
 * — quem reabriu o link, sem memoria da forma de pagamento.
 */
const NOTHING_CHARGED_BODY: Record<string, string> = {
  RECUSADO: "Nada foi cobrado. Fale com o restaurante para entender.",
  EXPIRADO: "Nada foi cobrado. Se ainda quiser, faça um novo pedido.",
};
const REFUND_BODY = "O valor pago volta pela mesma forma. Veja abaixo.";
const UNSURE_BODY = "Se houve cobrança, o valor volta. Veja abaixo.";
const endingCases: Array<[string | null, { body: (step: string) => string; title?: string; note: RegExp | null }]> = [
  // Sem cobranca online (dinheiro, maquininha): nao ha bloco de pagamento.
  [null, { body: (step) => NOTHING_CHARGED_BODY[step], note: null }],
  // Venceu, falhou ou foi cancelada sem `paidAt`: nada capturado.
  ["EXPIRED", { body: (step) => NOTHING_CHARGED_BODY[step], note: /./ }],
  // O emissor recusou na hora: o desfecho e do cartao, e diz isso.
  ["CARD_REFUSED", { body: () => "Nada foi cobrado. Peça de novo com outro cartão.", title: "Cartão recusado", note: null }],
  // A tela nao sabe: o Pix pode ter saido do banco agora.
  ["PENDING", { body: () => UNSURE_BODY, note: /se (houve cobrança|você já pagou)/i }],
  // Dinheiro que entrou — antes da intencao de estorno, voltando, ou devolvido.
  ["PAID", { body: () => REFUND_BODY, note: /./ }],
  ["REFUND_PENDING", { body: () => REFUND_BODY, note: /devolução pendente/ }],
  ["REFUNDED", { body: () => REFUND_BODY, note: /devolvido pela mesma forma/ }],
];
for (const journeyStep of ["RECUSADO", "EXPIRADO"]) {
  for (const [paymentStatus, expected] of endingCases) {
    test(`the ${journeyStep} ending says "nothing was charged" only when nothing was captured (${paymentStatus})`, async () => {
      trackReply = { journeyStep, fulfillment: "PICKUP", totalCents: 3200, promisedWindow: null,
        placedAt: new Date().toISOString(), serverNow: new Date().toISOString(),
        rejectReason: null, paymentStatus, awaitingPayment: false };
      const screen = await receipt({ initialStep: null, fulfillment: null, paymentLabel: null });
      try {
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
        const ending = screen.element.querySelector(".shop-order__ending");
        assert.ok(ending, "the bad ending card is drawn");
        if (expected.title) assert.equal(ending.querySelector("h2")?.textContent, expected.title);
        assert.equal(ending.querySelector("h2 + p")?.textContent, expected.body(journeyStep));
        const note = screen.element.querySelector(".shop-pix[role='note']");
        if (expected.note) {
          // O corpo aponta para o bloco ("Veja abaixo"), e o bloco existe.
          assert.ok(note, "the payment block the body points to is on screen");
          assert.match(note.textContent ?? "", expected.note);
        } else {
          // Booleano de proposito: uma falha com o elemento do jsdom no
          // `actual` faria o assert inspecionar a arvore inteira do DOM.
          assert.equal(note === null, true, "no payment block");
        }
        if (!["EXPIRED", "CARD_REFUSED", null].includes(paymentStatus)) {
          // Em lugar NENHUM da tela: nem no corpo, nem no bloco, nem no rodape.
          assert.doesNotMatch(screen.element.textContent ?? "", /nada foi cobrado|sem cobrança/i);
        }
      } finally { await screen.unmount(); trackReply = null; }
    });
  }
}

/*
 * O BLOCO DE PAGAMENTO DE UM PEDIDO PAGO QUE NAO SEGUE (09/10/2026).
 *
 * Recusado ou expirado ainda `PAID` dizia "Pagamento confirmado. A loja ja foi
 * avisada." — a loja NAO aceitou, e a devolucao e aberta pelo servidor na
 * mesma transacao da recusa e da expiracao. Cancelado pago sem devolucao
 * aberta e devolucao pelo caixa da loja.
 */
for (const [journeyStep, note] of [
  ["RECUSADO", /^Pagamento por PixHá uma devolução pendente deste pagamento\. Acompanhe por aqui\.$/],
  ["EXPIRADO", /^Pagamento por PixHá uma devolução pendente deste pagamento\. Acompanhe por aqui\.$/],
  ["CANCELADO", /^Pagamento por PixPagamento recebido\. Fale com o restaurante para a devolução\.$/],
] as const) {
  test(`a paid ${journeyStep} ticket never says the payment was confirmed to the store`, async () => {
    trackReply = { journeyStep, fulfillment: "PICKUP", totalCents: 3200, promisedWindow: null,
      placedAt: new Date().toISOString(), serverNow: new Date().toISOString(),
      rejectReason: null, paymentStatus: "PAID", awaitingPayment: false, paymentAction: null };
    const screen = await receipt({ onlineMethod: "PIX", awaitingOnlinePayment: true });
    try {
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
      assert.ok(screen.element.querySelector(".shop-order__ending"), "the bad ending card is drawn");
      const block = screen.element.querySelector(".shop-pix[role='note']");
      assert.ok(block, "the payment block is on screen");
      assert.match(block.textContent ?? "", note);
      assert.doesNotMatch(screen.element.textContent ?? "", /Pagamento confirmado|Pagamento aprovado|A loja já foi avisada/);
    } finally { await screen.unmount(); trackReply = null; }
  });
}

/*
 * UM DESFECHO RUIM NUNCA APRESENTA PIX PAGAVEL (09/10/2026).
 *
 * O pedido nasce com o QR do envio na memoria da aba (`charge`). Quando a
 * leitura diz recusado/expirado com o Pix ainda PENDING — ou sem estado, como
 * uma API anterior que nem manda `paymentAction` —, o App escolhia a tela do
 * Pix (`doneViewFor`): sem o cartao do desfecho, com "Abra o app do seu
 * banco" e "Ja fiz o pagamento", e no caso sem estado o copia-e-cola inteiro.
 * Aqui a escolha e a do App de verdade (`doneViewFor`); a tela do Pix entra
 * como a casca que ela e para esta pergunta — o lugar onde o App poe o
 * `pixCode` que o `DoneScreen` monta —, e o acompanhamento e o real.
 */
const appView = (view: OrderViewModel) =>
  doneViewFor(view, false) === "pix"
    ? React.createElement("main", { "data-screen": "pix" }, view.pixCode ?? view.paymentContent)
    : React.createElement(TrackingScreen, { view });
const sessionPix = () => ({
  ...base, store: receiptStore, fulfillment: "PICKUP", awaitingOnlinePayment: true, onlineMethod: "PIX",
  charge: { qrCodeText: "00020126-pix-de-teste-do-recibo", qrCodeImageUrl: null,
    expiresAt: new Date(Date.now() + 20 * 60_000).toISOString() },
  renderView: appView,
});

test("the live order still shows its payable Pix code (the harness can see a code)", async () => {
  shell = { account: null, notify: noop, notificationsEnabled: true, setNotificationsEnabled: noop, goTo: noop };
  // Sem resposta do acompanhamento (a promessa nunca resolve): o pedido vivo.
  const screen = await mount(DoneScreen, sessionPix());
  try {
    assert.ok(screen.element.querySelector("[data-screen='pix'] .shop-pix__code"));
  } finally { await screen.unmount(); }
});

for (const journeyStep of ["RECUSADO", "EXPIRADO"]) {
  for (const paymentStatus of ["PENDING", null]) {
    test(`a ${journeyStep} ticket with the Pix still ${paymentStatus} shows the ending, never a payable code`, async () => {
      shell = { account: null, notify: noop, notificationsEnabled: true, setNotificationsEnabled: noop, goTo: noop };
      // Sem `paymentAction` de proposito: a API anterior nao manda o campo, e o
      // QR da sessao so morre se a tela o matar.
      trackReply = { journeyStep, fulfillment: "PICKUP", totalCents: 3200, promisedWindow: null,
        placedAt: new Date().toISOString(), serverNow: new Date().toISOString(),
        rejectReason: null, paymentStatus, awaitingPayment: false };
      const screen = await mount(DoneScreen, sessionPix());
      try {
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
        // Booleanos de proposito: um elemento do jsdom no `actual` de uma falha
        // faz o assert inspecionar o DOM inteiro (gigabytes, processo morto).
        assert.equal(screen.element.querySelector("[data-screen='pix']") === null, true, "the Pix screen is gone");
        assert.equal(screen.element.querySelector(".shop-pix__code") === null, true, "no copy-and-paste code");
        assert.equal(screen.element.querySelector("img.shop-pix__qr") === null, true, "no QR image");
        assert.ok(screen.element.querySelector(".shop-order__ending"), "the ending card is drawn");
        assert.doesNotMatch(screen.element.textContent ?? "", /Copiar código Pix|00020126-pix-de-teste/);
      } finally { await screen.unmount(); trackReply = null; }
    });
  }
}
